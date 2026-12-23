import { NextResponse } from 'next/server';
import type { MarketBusiness } from '@/lib/marketAnalysis';
import { round } from '@/lib/rankMetrics';
import { hasTarget, loadScanReport, reportErrorResponse } from '@/lib/scanReport';

function toEntry(biz: MarketBusiness) {
    return {
        name: biz.label,
        sov: round(biz.shareOfVoice, 2),
        visibility: round(biz.visibility, 2),
        solv: round(biz.solv, 2),
        appearances: biz.appearances,
        coveragePercent: round(biz.coverage, 2),
        isTarget: biz.isTarget,
    };
}

// Share of Voice (SOV): the % of all modelled clicks on the grid that go to a business. Clicks
// are modelled from the position at every captured point, and the shares add up to 100.
export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    try {
        const { scan, run, market } = await loadScanReport(id, new URL(request.url).searchParams.get('runId'));
        const { summary, target } = market;

        const notSeen = { name: scan.businessName, sov: 0, visibility: 0, solv: 0, appearances: 0, coveragePercent: 0, isTarget: true };
        const targetEntry = target ? toEntry(target) : hasTarget(scan) ? notSeen : null;

        const between = (from: number, to: number) =>
            market.points.filter(p => p.targetRank !== null && p.targetRank >= from && p.targetRank <= to).length;

        return NextResponse.json({
            scanId: id,
            keyword: scan.keyword,
            businessName: scan.businessName,
            runId: run?.runId ?? null,
            totalPoints: summary.totalPoints,
            capturedPoints: summary.capturedPoints,
            targetSOV: targetEntry?.sov ?? 0,
            targetEntry,
            leaderboard: market.businesses.slice(0, 20).map(toEntry),
            // Each point is in one bucket: 1-3, 4-5, 6-10, 11-20, not in the results, no data
            distribution: {
                top3: between(1, 3),
                top5: between(4, 5),
                top10: between(6, 10),
                top20: between(11, 20),
                notFound: summary.capturedPoints - between(1, 20),
                notCaptured: summary.failedPoints,
            },
        });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to calculate share of voice', 'API', { scanId: id });
    }
}
