import { NextResponse } from 'next/server';
import type { MarketBusiness } from '@/lib/marketAnalysis';
import { concentrationLabel, NOT_FOUND_RANK, round } from '@/lib/rankMetrics';
import { loadScanReport, reportErrorResponse } from '@/lib/scanReport';

const MAX_COMPETITORS = 20;

function toEntry(biz: MarketBusiness) {
    return {
        name: biz.name,
        placeId: biz.placeId ?? null,
        cid: biz.cid ?? null,
        appearances: biz.appearances,
        avgRank: round(biz.avgRank, 2),
        atgr: round(biz.atgr, 2),
        bestRank: biz.bestRank,
        // Places gained over "not in the results", summed over the grid
        dominanceScore: round(biz.ranks.reduce((sum, rank) => sum + Math.max(0, NOT_FOUND_RANK - rank), 0), 2),
        coveragePercent: round(biz.coverage, 2),
        solv: round(biz.solv, 2),
        shareOfVoice: round(biz.shareOfVoice, 2),
        address: biz.address ?? null,
        rating: biz.rating ?? null,
        reviews: biz.reviews ?? null,
        type: biz.category ?? null,
    };
}

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    try {
        const { run, market } = await loadScanReport(id, new URL(request.url).searchParams.get('runId'));

        const competitors = market.competitors
            .map(toEntry)
            .sort((a, b) => b.dominanceScore - a.dominanceScore || a.avgRank - b.avgRank)
            .slice(0, MAX_COMPETITORS);

        return NextResponse.json({
            competitors,
            target: market.target ? toEntry(market.target) : null,
            totalGridPoints: market.capturedPoints,
            failedGridPoints: market.summary.failedPoints,
            uniqueCompetitors: market.competitors.length,
            marketConcentration: market.hhi,
            marketConcentrationLabel: concentrationLabel(market.hhi, market.capturedPoints),
            runId: run?.runId ?? null,
        });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to analyze competitors', 'SCANNER', { scanId: id });
    }
}
