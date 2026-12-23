/**
 * The one definition of every ranking figure the app shows. Safe to import in the browser and on
 * the server.
 *
 * A grid point is in one of three states:
 *   ranked        the tracked business is in the results; `rank` is its 1-based organic position
 *   not_found     results were captured and the business is not among them
 *   not_captured  nothing is known: the point failed (`error` is set), or it was stored without a
 *                 single result, which is how older versions recorded a failed point
 *
 * Points that were not captured are left out of every figure except `totalPoints` and
 * `failedPoints`. For the captured points:
 *   avgRank     mean position where the business was found; says nothing about where it was not,
 *               so show it together with `coverage`
 *   coverage    % of points where the business was found
 *   atgr        average total grid rank: mean position over all captured points, with
 *               "not found" counted as 21
 *   solv        share of local voice: % of points where the business is in the top 3
 *   visibility  click-weighted visibility: 100 when the business is #1 everywhere, 0 when it is
 *               nowhere in the top 20
 */

/** Position that stands for "not in the results" wherever a number is unavoidable. */
export const NOT_FOUND_RANK = 21;

/** Modelled click-through rate by position (industry averages, not measured for this business). */
const CTR_TOP_10 = [0.325, 0.175, 0.115, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.015];
const CTR_11_TO_20 = 0.005;

export function ctrForRank(rank: number | null | undefined): number {
    if (!isRank(rank)) return 0;
    if (rank <= 10) return CTR_TOP_10[rank - 1];
    return rank <= 20 ? CTR_11_TO_20 : 0;
}

/** Click-weighted visibility of one position on a 0-100 scale. */
export function visibilityForRank(rank: number | null | undefined): number {
    return (ctrForRank(rank) / CTR_TOP_10[0]) * 100;
}

export type PointStatus = 'ranked' | 'not_found' | 'not_captured';

export interface RankPoint {
    rank?: number | null;
    error?: string | null;
    /** JSON string or parsed list. Leave it out only when `captured` is given. */
    topResults?: unknown;
    captured?: boolean;
}

export function isRank(rank: unknown): rank is number {
    return typeof rank === 'number' && Number.isInteger(rank) && rank >= 1;
}

export function pointStatus(point: RankPoint): PointStatus {
    if (point.error) return 'not_captured';
    if (isRank(point.rank)) return 'ranked';
    if (point.captured !== undefined) return point.captured ? 'not_found' : 'not_captured';
    return hasResults(point.topResults) ? 'not_found' : 'not_captured';
}

function hasResults(topResults: unknown): boolean {
    if (Array.isArray(topResults)) return topResults.length > 0;
    if (typeof topResults !== 'string') return false;
    return !/^\s*(\[\s*\]|null|)\s*$/.test(topResults.slice(0, 32));
}

export interface RankSummary {
    totalPoints: number;
    capturedPoints: number;
    failedPoints: number;
    foundPoints: number;
    notFoundPoints: number;
    top3Points: number;
    top10Points: number;
    top20Points: number;
    /** Null when the business was not found at any captured point. */
    avgRank: number | null;
    /** Null when no point was captured. */
    atgr: number | null;
    coverage: number;
    solv: number;
    top10Pct: number;
    notFoundPct: number;
    visibility: number;
}

/** Number of points per position, for callers that let the database do the counting. */
export interface RankCounts {
    ranked: Iterable<readonly [rank: number, count: number]>;
    notFound: number;
    failed: number;
}

export function summarizeRankCounts({ ranked, notFound, failed }: RankCounts): RankSummary {
    let found = 0, top3 = 0, top10 = 0, top20 = 0, rankSum = 0, cappedSum = 0, ctrSum = 0;

    for (const [rank, count] of ranked) {
        found += count;
        rankSum += rank * count;
        cappedSum += Math.min(rank, NOT_FOUND_RANK) * count;
        ctrSum += ctrForRank(rank) * count;
        if (rank <= 3) top3 += count;
        if (rank <= 10) top10 += count;
        if (rank <= 20) top20 += count;
    }

    const captured = found + notFound;
    const pct = (count: number) => (captured > 0 ? (count / captured) * 100 : 0);

    return {
        totalPoints: captured + failed,
        capturedPoints: captured,
        failedPoints: failed,
        foundPoints: found,
        notFoundPoints: notFound,
        top3Points: top3,
        top10Points: top10,
        top20Points: top20,
        avgRank: found > 0 ? rankSum / found : null,
        atgr: captured > 0 ? (cappedSum + notFound * NOT_FOUND_RANK) / captured : null,
        coverage: pct(found),
        solv: pct(top3),
        top10Pct: pct(top10),
        notFoundPct: pct(notFound),
        visibility: captured > 0 ? (ctrSum / (captured * CTR_TOP_10[0])) * 100 : 0,
    };
}

export function summarizeRanks(points: Iterable<RankPoint>): RankSummary {
    const ranked = new Map<number, number>();
    let notFound = 0, failed = 0;

    for (const point of points) {
        const status = pointStatus(point);
        if (status === 'ranked') ranked.set(point.rank!, (ranked.get(point.rank!) ?? 0) + 1);
        else if (status === 'not_found') notFound++;
        else failed++;
    }
    return summarizeRankCounts({ ranked, notFound, failed });
}

export function round(value: number, decimals?: number): number;
export function round(value: number | null, decimals?: number): number | null;
export function round(value: number | null, decimals = 1): number | null {
    if (value === null || !Number.isFinite(value)) return null;
    const factor = 10 ** decimals;
    return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** The same summary with positions and percentages rounded for display or JSON. */
export function roundSummary(summary: RankSummary, decimals = 1): RankSummary {
    return {
        ...summary,
        avgRank: round(summary.avgRank, decimals),
        atgr: round(summary.atgr, decimals),
        coverage: round(summary.coverage, decimals),
        solv: round(summary.solv, decimals),
        top10Pct: round(summary.top10Pct, decimals),
        notFoundPct: round(summary.notFoundPct, decimals),
        visibility: round(summary.visibility, decimals),
    };
}

/**
 * Herfindahl-Hirschman index of a list of counts, 0-10000. The app applies it to the number of
 * #1 positions each business holds: 10000 when one business is #1 at every point.
 */
export function herfindahlIndex(counts: number[]): number {
    const total = counts.reduce((sum, n) => sum + n, 0);
    if (total <= 0) return 0;
    return Math.round(counts.reduce((sum, n) => sum + ((n / total) * 100) ** 2, 0));
}

/** With fewer points than this, even "everybody wins once" scores as a concentrated market. */
export const MIN_POINTS_FOR_HHI = 7;

export function concentrationLabel(hhi: number, capturedPoints: number): string {
    if (capturedPoints === 0) return 'No Data';
    if (capturedPoints < MIN_POINTS_FOR_HHI) return 'Too Few Points';
    if (hhi >= 2500) return 'Highly Concentrated';
    if (hhi >= 1500) return 'Moderately Concentrated';
    return 'Competitive';
}

export function mean(values: number[]): number | null {
    return values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

export function median(values: number[]): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function standardDeviation(values: number[]): number {
    const avg = mean(values);
    if (avg === null || values.length < 2) return 0;
    return Math.sqrt(values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / values.length);
}

/** Same location within about 10 m, whatever the float noise in the stored coordinates. */
export function coordKey(lat: number, lng: number): string {
    // Adding 0 turns -0 into 0, so both sides of the equator and meridian share a key.
    return `${(Math.round(lat * 1e4) / 1e4 + 0).toFixed(4)},${(Math.round(lng * 1e4) / 1e4 + 0).toFixed(4)}`;
}

export type Quadrant = 'NW' | 'NE' | 'SW' | 'SE';

/** Splits points at the median coordinate, which a single far-away point cannot shift. */
export function quadrantSplitter(points: Array<{ lat: number; lng: number }>): (p: { lat: number; lng: number }) => Quadrant {
    const midLat = median(points.map(p => p.lat)) ?? 0;
    const midLng = median(points.map(p => p.lng)) ?? 0;
    return p => `${p.lat >= midLat ? 'N' : 'S'}${p.lng >= midLng ? 'E' : 'W'}` as Quadrant;
}
