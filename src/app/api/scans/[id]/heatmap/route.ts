import { NextResponse } from 'next/server';
import { NOT_FOUND_RANK, quadrantSplitter, round, summarizeRanks, visibilityForRank, type Quadrant } from '@/lib/rankMetrics';
import { loadScanReport, reportErrorResponse } from '@/lib/scanReport';

const NO_DATA = { color: '#9ca3af', intensity: 0 };

function heat(rank: number): { color: string; intensity: number } {
    if (rank <= 3) return { color: '#22c55e', intensity: 1.0 };
    if (rank <= 7) return { color: '#eab308', intensity: 0.75 };
    if (rank <= 13) return { color: '#f97316', intensity: 0.5 };
    if (rank <= 20) return { color: '#ef4444', intensity: 0.3 };
    return { color: '#991b1b', intensity: 0.1 };
}

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    try {
        const { scan, run, rows, market } = await loadScanReport(id, new URL(request.url).searchParams.get('runId'));

        const points = market.points.map((point, i) => {
            const captured = point.status !== 'not_captured';
            // 21 stands for "not in the results"; null for a point without data
            const rank = captured ? point.targetRank ?? NOT_FOUND_RANK : null;
            const leader = point.entries.reduce<typeof point.entries[number] | null>(
                (best, entry) => (!best || entry.rank < best.rank ? entry : best), null);
            return {
                lat: point.lat,
                lng: point.lng,
                rank,
                status: point.status,
                visibility: round(visibilityForRank(point.targetRank), 2),
                ...(rank === null ? NO_DATA : heat(rank)),
                topCompetitor: leader
                    ? { name: leader.business.name, rating: leader.business.rating ?? null, reviews: leader.business.reviews ?? null }
                    : null,
                targetName: rows[i].targetName,
                error: rows[i].error,
            };
        });

        const quadrantOf = quadrantSplitter(market.points);
        const quadrants = Object.fromEntries((['NE', 'NW', 'SE', 'SW'] as Quadrant[]).map(quadrant => {
            const inside = market.points.filter(p => quadrantOf(p) === quadrant);
            const summary = summarizeRanks(inside.map(p => ({ rank: p.targetRank, captured: p.status !== 'not_captured' })));
            return [quadrant, {
                points: summary.capturedPoints,
                failedPoints: summary.failedPoints,
                avgRank: round(summary.avgRank),
                atgr: round(summary.atgr),
                coverage: round(summary.coverage),
                solv: round(summary.solv),
                totalRank: inside.reduce((sum, p) => sum + (p.targetRank ?? 0), 0),
            }];
        }));

        return NextResponse.json({
            scanId: id,
            keyword: scan.keyword,
            businessName: scan.businessName,
            runId: run?.runId ?? null,
            totalPoints: market.summary.totalPoints,
            capturedPoints: market.summary.capturedPoints,
            avgVisibility: round(market.summary.visibility, 2),
            quadrants,
            points,
        });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to generate heatmap data', 'API', { scanId: id });
    }
}
