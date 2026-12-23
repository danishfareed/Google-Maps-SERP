import { NextResponse } from 'next/server';
import { generateInsights } from '@/lib/insightEngine';
import { round } from '@/lib/rankMetrics';
import { hasTarget, loadScanReport, reportErrorResponse } from '@/lib/scanReport';

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    try {
        const { scan, run, rows, market } = await loadScanReport(
            id, new URL(request.url).searchParams.get('runId'), { finishedOnly: true });

        const s = market.summary;
        const tracked = hasTarget(scan);
        const metrics = {
            avgRank: round(s.avgRank),
            atgr: tracked ? round(s.atgr) : null,
            visibilityScore: round(s.visibility),
            coveragePct: round(s.coverage),
            top3Pct: round(s.solv),
            top10Pct: round(s.top10Pct),
            notFoundPct: round(s.notFoundPct),
            totalPoints: s.totalPoints,
            capturedPoints: s.capturedPoints,
            failedPoints: s.failedPoints,
        };

        const topCompetitors = [...market.competitors]
            .sort((a, b) => b.appearances - a.appearances || a.avgRank - b.avgRank)
            .slice(0, 10)
            .map(biz => ({
                name: biz.label,
                avgRank: round(biz.avgRank),
                appearances: biz.appearances,
                coveragePct: round(biz.coverage),
                top3Pct: round(biz.solv),
            }));

        const business = scan.businessName || market.target?.name || 'The tracked business';
        const sentences: string[] = [];

        if (s.capturedPoints === 0) {
            sentences.push(`None of the ${s.totalPoints} grid points for '${scan.keyword}' could be captured, so there are no rankings to report.`);
        } else if (!tracked) {
            sentences.push(`This scan of '${scan.keyword}' does not track a business. ${s.capturedPoints} grid points were captured with ${market.businesses.length} different businesses.`);
            if (market.businesses[0]) {
                sentences.push(`${market.businesses[0].label} has the highest share of voice (${round(market.businesses[0].shareOfVoice)}%).`);
            }
        } else if (s.foundPoints === 0) {
            sentences.push(`${business} was not found at any of the ${s.capturedPoints} captured grid points for '${scan.keyword}'.`);
        } else {
            sentences.push(
                `${business} was found at ${s.foundPoints} of ${s.capturedPoints} grid points (${metrics.coveragePct}%) for '${scan.keyword}', with an average rank of ${metrics.avgRank} where it appears.`,
                `It is in the top 3 at ${metrics.top3Pct}% of the points (${s.top3Points}) and in the top 10 at ${metrics.top10Pct}% (${s.top10Points}).`,
                `Click-weighted visibility: ${metrics.visibilityScore}% of what #1 at every point would get.`,
            );
        }
        if (s.failedPoints > 0 && s.capturedPoints > 0) {
            sentences.push(`${s.failedPoints} of ${s.totalPoints} points could not be captured and are not included.`);
        }

        const { recommendations } = generateInsights([], s.capturedPoints, null, rows, scan);
        const capturedTimes = rows.map(r => r.capturedAt).sort();

        return NextResponse.json({
            scan: {
                keyword: scan.keyword,
                businessName: scan.businessName,
                gridSize: scan.gridSize,
                radius: scan.radius,
                status: scan.status,
                runId: run!.runId,
                startedAt: run!.runAt,
                completedAt: capturedTimes[capturedTimes.length - 1] ?? null,
            },
            metrics,
            topCompetitors,
            summary: sentences.join(' '),
            recommendations: recommendations.slice(0, 5).map(r => `${r.action}. ${r.reason}`),
        });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to generate scan summary', 'API', { scanId: id });
    }
}
