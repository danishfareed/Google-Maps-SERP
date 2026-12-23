import { NextResponse } from 'next/server';
import { mean, round } from '@/lib/rankMetrics';
import { comparableRuns, listRunsByScan } from '@/lib/runHistory';
import { findScansOf, reportErrorResponse } from '@/lib/scanReport';

/** Positions gained or lost over the whole grid before a scan counts as moving. */
const TREND_THRESHOLD = 0.5;

/** Every keyword tracked for a business, with the figures of its latest finished run. */
export async function GET(request: Request) {
    const businessName = new URL(request.url).searchParams.get('businessName');
    if (!businessName) {
        return NextResponse.json(
            { error: 'Missing required query parameter: businessName' },
            { status: 400 }
        );
    }

    try {
        const scans = await findScansOf(businessName);
        const runsByScan = await listRunsByScan(scans.map(scan => scan.id));

        const locations = scans.flatMap(scan => {
            const runs = comparableRuns(scan, runsByScan.get(scan.id)!);
            const latest = runs[runs.length - 1];
            if (!latest) return [];

            const previous = runs[runs.length - 2];
            const gain = previous ? previous.summary.atgr! - latest.summary.atgr! : 0;
            return [{
                scanId: scan.id,
                keyword: scan.keyword,
                centerLat: scan.centerLat,
                centerLng: scan.centerLng,
                avgRank: round(latest.summary.avgRank, 2),
                atgr: round(latest.summary.atgr, 2),
                visibilityScore: round(latest.summary.visibility, 2),
                coverage: round(latest.summary.coverage, 2),
                solv: round(latest.summary.solv, 2),
                capturedPoints: latest.summary.capturedPoints,
                runCount: runs.length,
                lastRunAt: latest.runAt,
                gridSize: scan.gridSize,
                radius: scan.radius,
                trend: gain > TREND_THRESHOLD ? 'improving' as const : gain < -TREND_THRESHOLD ? 'declining' as const : 'stable' as const,
            }];
        });

        if (locations.length === 0) {
            return NextResponse.json(
                { error: 'No completed scans found for this business', businessName },
                { status: 404 }
            );
        }

        const ranked = locations.filter(l => l.avgRank !== null);
        // Best and worst by the whole-grid average: one lucky #2 does not make the best keyword
        const pick = (better: (a: number, b: number) => boolean) => {
            if (ranked.length === 0) return { keyword: '', avgRank: null, atgr: null };
            const { keyword, avgRank, atgr } = ranked.reduce((a, b) => (better(b.atgr!, a.atgr!) ? b : a));
            return { keyword, avgRank, atgr };
        };

        return NextResponse.json({
            businessName,
            locations,
            aggregate: {
                totalScans: locations.length,
                overallAvgRank: round(mean(ranked.map(l => l.avgRank!)), 2),
                overallAtgr: round(mean(locations.map(l => l.atgr!)), 2),
                overallVisibility: round(mean(locations.map(l => l.visibilityScore)), 2),
                overallCoverage: round(mean(locations.map(l => l.coverage)), 2),
                overallSolv: round(mean(locations.map(l => l.solv)), 2),
                bestKeyword: pick((a, b) => a < b),
                worstKeyword: pick((a, b) => a > b),
            },
        });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to generate overview', 'API');
    }
}
