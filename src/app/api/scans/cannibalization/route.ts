import { NextResponse } from 'next/server';
import { normalizeName } from '@/lib/businessIdentity';
import { round } from '@/lib/rankMetrics';
import { comparableRuns, listRunsByScan, loadRankHistory, type ScanRun } from '@/lib/runHistory';
import { findScansOf, reportErrorResponse } from '@/lib/scanReport';

const MIN_OVERLAP = 0.3;
const MIN_SIMILARITY = 0.3;
const SAME_AREA_KM = 0.5;

type TrackedScan = Awaited<ReturnType<typeof findScansOf>>[number] & { run: ScanRun };

/**
 * Finds scans of one business that compete with each other: similar keywords on overlapping areas.
 * Different keywords on the same area, or one keyword in two cities, are normal tracking.
 */
export async function GET(request: Request) {
    const businessName = new URL(request.url).searchParams.get('businessName');
    if (!businessName) {
        return NextResponse.json({ error: 'businessName is required' }, { status: 400 });
    }

    try {
        const found = await findScansOf(businessName);
        const runs = await listRunsByScan(found.map(scan => scan.id));
        const scans: TrackedScan[] = found.flatMap(scan => {
            const run = comparableRuns(scan, runs.get(scan.id)!).pop();
            return run ? [{ ...scan, run }] : [];
        });

        if (scans.length < 2) {
            return NextResponse.json({
                businessName,
                totalScans: scans.length,
                cannibalization: [],
                message: 'Need at least 2 completed scans to detect cannibalization',
            });
        }

        const pairs: Array<{ a: TrackedScan; b: TrackedScan; overlap: number; similarity: number }> = [];
        scans.forEach((a, i) => scans.slice(i + 1).forEach(b => {
            const overlap = areaOverlap(a, b);
            const similarity = jaccardSimilarity(words(a.keyword), words(b.keyword));
            if (overlap >= MIN_OVERLAP && similarity >= MIN_SIMILARITY) pairs.push({ a, b, overlap, similarity });
        }));

        const points = new Map<string, Array<{ lat: number; lng: number }>>();
        for (const scan of new Set(pairs.flatMap(p => [p.a, p.b]))) {
            points.set(scan.id, (await loadRankHistory(scan.id, [scan.run]))[0].points);
        }

        const severityOrder = { high: 0, medium: 1, low: 2 };
        const conflicts = pairs.map(({ a, b, overlap, similarity }) => ({
            scanA: describeScan(a),
            scanB: describeScan(b),
            overlapRatio: Math.round(overlap * 100),
            keywordSimilarity: Math.round(similarity * 100),
            overlappingPoints: countOverlappingPoints(points.get(a.id)!, points.get(b.id)!),
            severity: overlap > 0.7 && similarity > 0.7 ? 'high' as const
                : overlap > 0.5 || similarity > 0.5 ? 'medium' as const : 'low' as const,
            recommendation: recommend(a, b, similarity),
        })).sort((x, y) => severityOrder[x.severity] - severityOrder[y.severity]
            || y.keywordSimilarity + y.overlapRatio - x.keywordSimilarity - x.overlapRatio);

        return NextResponse.json({
            businessName,
            totalScans: scans.length,
            cannibalization: conflicts,
        });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to detect cannibalization', 'API');
    }
}

function describeScan({ id, keyword, gridSize, run: { summary } }: TrackedScan) {
    return {
        id, keyword, gridSize,
        avgRank: round(summary.avgRank),
        atgr: round(summary.atgr),
        coverage: round(summary.coverage),
    };
}

function words(keyword: string): string[] {
    return normalizeName(keyword).split(' ').filter(Boolean);
}

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Share of the smaller scan circle that lies inside the other one, 0-1. */
function areaOverlap(a: TrackedScan, b: TrackedScan): number {
    const d = haversine(a.centerLat, a.centerLng, b.centerLat, b.centerLng);
    const [r, R] = a.radius < b.radius ? [a.radius, b.radius] : [b.radius, a.radius];
    if (r <= 0 || d >= r + R) return 0;
    if (d <= R - r) return 1;

    const cos = (x: number) => Math.acos(Math.min(1, Math.max(-1, x)));
    const lens = r * r * cos((d * d + r * r - R * R) / (2 * d * r))
        + R * R * cos((d * d + R * R - r * r) / (2 * d * R))
        - 0.5 * Math.sqrt(Math.max(0, (-d + r + R) * (d + r - R) * (d - r + R) * (d + r + R)));
    return lens / (Math.PI * r * r);
}

function jaccardSimilarity(a: string[], b: string[]): number {
    const setA = new Set(a);
    const setB = new Set(b);
    const intersection = [...setA].filter(x => setB.has(x)).length;
    const union = new Set([...setA, ...setB]).size;
    return union === 0 ? 0 : intersection / union;
}

/** Points of `a` with a point of `b` close enough to give the same results. */
function countOverlappingPoints(a: Array<{ lat: number; lng: number }>, b: Array<{ lat: number; lng: number }>): number {
    return a.filter(pa => b.some(pb => haversine(pa.lat, pa.lng, pb.lat, pb.lng) <= SAME_AREA_KM)).length;
}

function recommend(a: TrackedScan, b: TrackedScan, similarity: number): string {
    if (similarity === 1) {
        return `Both scans track "${a.keyword}" on the same area. Keep the one with the grid you need and delete the other, so the history stays in one place.`;
    }
    const position = (scan: TrackedScan) => scan.run.summary.avgRank === null
        ? 'is not in the results'
        : `averages #${round(scan.run.summary.avgRank)} on ${Math.round(scan.run.summary.coverage)}% of the grid`;
    return `The keywords are close and cover the same area: the business ${position(a)} for "${a.keyword}" and ${position(b)} for "${b.keyword}". If both move together, tracking one of them is enough.`;
}
