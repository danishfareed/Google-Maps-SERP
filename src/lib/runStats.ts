/** Numbers derived from the grid points of one scan run. Pure, no database access. */

export interface PointRow {
    lat: number;
    lng: number;
    rank: number | null;
    error?: string | null;
    capturedAt?: Date | string | number | null;
}

export interface RunSummary {
    total: number;
    /** Points where Google's results were read. */
    captured: number;
    /** Points whose rank is unknown because the page could not be read. */
    failed: number;
    ranked: number;
    /** Mean rank over the points where the business appears, null when it appears nowhere. */
    avgRank: number | null;
    /** Share of captured points where the business appears, 0-100. */
    visibility: number | null;
    top3: number;
}

export interface RunComparison {
    /** Points captured in both runs, the only ones that can be compared. */
    points: number;
    previousAvg: number;
    currentAvg: number;
    /** Positions gained on average. Positive = better. */
    change: number;
    previousRanked: number;
    currentRanked: number;
}

/** Position assumed for "not in the list of 20" when averaging movement. */
const UNRANKED_POSITION = 21;

export function pointKey(lat: number, lng: number): string {
    return `${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/** Keep the newest row per coordinate; older versions could store a point several times. */
export function latestPerPoint<T extends PointRow>(rows: T[]): T[] {
    const time = (row: T) => (row.capturedAt ? new Date(row.capturedAt).getTime() : 0);
    const byPoint = new Map<string, T>();
    for (const row of rows) {
        const key = pointKey(row.lat, row.lng);
        const kept = byPoint.get(key);
        if (!kept || time(row) >= time(kept)) byPoint.set(key, row);
    }
    return [...byPoint.values()];
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

export function summarizeRun(rows: PointRow[]): RunSummary {
    const points = latestPerPoint(rows);
    const captured = points.filter(p => !p.error);
    const ranks = captured.filter(p => p.rank !== null).map(p => p.rank as number);
    return {
        total: points.length,
        captured: captured.length,
        failed: points.length - captured.length,
        ranked: ranks.length,
        avgRank: ranks.length > 0 ? Math.round(mean(ranks) * 10) / 10 : null,
        visibility: captured.length > 0 ? Math.round((ranks.length / captured.length) * 100) : null,
        top3: ranks.filter(r => r <= 3).length,
    };
}

/**
 * Compare two runs point by point. A point where the business is missing counts
 * as one place below the list, so dropping off the map lowers the average
 * instead of quietly leaving it. Points unreadable in either run are left out.
 */
export function compareRuns(previous: PointRow[], current: PointRow[]): RunComparison | null {
    const before = new Map(latestPerPoint(previous).filter(p => !p.error).map(p => [pointKey(p.lat, p.lng), p.rank]));
    const pairs = latestPerPoint(current)
        .filter(p => !p.error && before.has(pointKey(p.lat, p.lng)))
        .map(p => [before.get(pointKey(p.lat, p.lng)) ?? null, p.rank] as const);
    if (pairs.length === 0) return null;

    const deepest = Math.max(0, ...pairs.flat().map(r => r ?? 0));
    const missing = Math.max(UNRANKED_POSITION, deepest + 1);
    const previousAvg = mean(pairs.map(([was]) => was ?? missing));
    const currentAvg = mean(pairs.map(([, is]) => is ?? missing));
    return {
        points: pairs.length,
        previousAvg,
        currentAvg,
        change: previousAvg - currentAvg,
        previousRanked: pairs.filter(([was]) => was !== null).length,
        currentRanked: pairs.filter(([, is]) => is !== null).length,
    };
}
