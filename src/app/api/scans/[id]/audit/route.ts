import { NextResponse } from 'next/server';
import { reviewStats, type Market, type MarketBusiness } from '@/lib/marketAnalysis';
import { mean, NOT_FOUND_RANK, round } from '@/lib/rankMetrics';
import { hasTarget, loadScanReport, ReportError, reportErrorResponse } from '@/lib/scanReport';

interface AuditCategory {
    name: string;
    /** 0-100, or null when the scan holds no data to judge this by. */
    score: number | null;
    maxScore: number;
    tips: string[];
}

const RIVALS = 5;

function visibilityCategory({ summary }: Market): AuditCategory {
    const { foundPoints, capturedPoints, coverage } = summary;
    const tips = [`Found at ${foundPoints} of ${capturedPoints} captured grid points.`];
    if (foundPoints === capturedPoints) tips.push('Your business appears everywhere on this grid.');
    else if (coverage < 50) tips.push('More than half of the area does not see your listing. Check the weakest quadrants in the heatmap first.');
    return { name: 'Visibility', score: Math.round(coverage), maxScore: 100, tips };
}

/** Average position over the whole grid: #1 everywhere scores 100, not found anywhere 0. */
function rankingsCategory({ summary }: Market): AuditCategory {
    const { avgRank, atgr, solv, capturedPoints } = summary;
    const tips = avgRank === null
        ? [`Not in the results at any of the ${capturedPoints} captured points. Check that the tracked name or Place ID matches the Google listing.`]
        : [
            `Average rank ${round(avgRank)} where you appear, ${round(atgr)} over the whole grid with "not found" counted as ${NOT_FOUND_RANK}.`,
            `In the top 3 at ${round(solv)}% of the points.`,
        ];
    return { name: 'Rankings', score: Math.round((NOT_FOUND_RANK - atgr!) / (NOT_FOUND_RANK - 1) * 100), maxScore: 100, tips };
}

/** Review count against the median of the competitors that reach the top 10. */
function reviewsCategory({ target, competitors }: Market): AuditCategory {
    const top10 = reviewStats(competitors.filter(b => b.bestRank <= 10));
    const category = { name: 'Reviews', maxScore: 100 };
    if (target?.reviews === undefined || top10.medianReviews === null) {
        return { ...category, score: null, tips: ['This scan holds no usable review counts to compare.'] };
    }
    const median = Math.round(top10.medianReviews);
    return {
        ...category,
        score: Math.round(Math.min(1, target.reviews / Math.max(median, 1)) * 100),
        tips: [target.reviews < median
            ? `You have ${target.reviews} reviews; competitors in the top 10 have a median of ${median}. Ask recent customers for reviews.`
            : `Your ${target.reviews} reviews meet or exceed the median of ${median} of the competitors in the top 10.`],
    };
}

/** Which details the search results show for the listing, among those shown for other businesses. */
function profileCategory({ target, competitors }: Market): AuditCategory {
    const category = { name: 'Profile Completeness', maxScore: 100 };
    if (!target) return { ...category, score: null, tips: ['Your listing was not in the results, so its details are unknown.'] };

    const details: Array<[label: string, read: (b: MarketBusiness) => unknown]> = [
        ['rating', b => b.rating],
        ['category', b => b.category],
        ['phone', b => b.phone],
        ['website', b => b.website],
    ];
    // A service-area business hides its address on purpose.
    if (target.isSAB === false) details.push(['address', b => b.address]);

    // A detail that is missing for nearly everybody was not captured, which says nothing about you.
    const judged = details.filter(([, read]) =>
        read(target) || competitors.filter(b => read(b)).length >= competitors.length * 0.25);
    if (judged.length === 0) return { ...category, score: null, tips: ['This scan holds no profile details.'] };

    const shown = judged.filter(([, read]) => read(target)).map(([label]) => label);
    const missing = judged.filter(([, read]) => !read(target)).map(([label]) => label);
    const tips: string[] = [];
    if (shown.length > 0) tips.push(`Shown in the search results: ${shown.join(', ')}.`);
    if (missing.length > 0) tips.push(`Not shown for your listing, but for others here: ${missing.join(', ')}. Complete them in your profile.`);
    return { ...category, score: Math.round((shown.length / judged.length) * 100), maxScore: 100, tips };
}

/** Head-to-head results against the strongest rivals: who is higher at each point. */
function competitiveCategory(market: Market): AuditCategory {
    const captured = market.points.filter(p => p.status !== 'not_captured');
    let won = 0, lost = 0;
    const duels = market.competitors.slice(0, RIVALS).map(rival => {
        let ahead = 0, behind = 0;
        for (const point of captured) {
            const own = point.targetRank ?? Infinity;
            const theirs = point.entries.find(e => e.business === rival)?.rank ?? Infinity;
            if (own < theirs) ahead++;
            else if (theirs < own) behind++;
        }
        won += ahead;
        lost += behind;
        return { rival, ahead, behind };
    });

    const category = { name: 'Competitive Position', maxScore: 100 };
    if (won + lost === 0) return { ...category, score: null, tips: ['No competitor to compare with.'] };

    const toughest = duels.reduce((a, b) => (b.behind - b.ahead > a.behind - a.ahead ? b : a));
    return {
        ...category,
        score: Math.round((won / (won + lost)) * 100),
        tips: [
            `Compared with the ${duels.length} strongest competitors you are ahead in ${Math.round((won / (won + lost)) * 100)}% of the point-by-point comparisons.`,
            toughest.behind > toughest.ahead
                ? `${toughest.rival.label} is ahead of you at ${toughest.behind} of ${captured.length} points.`
                : 'None of them is ahead of you at most of the points.',
        ],
    };
}

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    try {
        const { scan, run, market } = await loadScanReport(
            id, new URL(request.url).searchParams.get('runId'), { finishedOnly: true });

        if (!hasTarget(scan)) {
            throw new ReportError(400, 'No business name tracked for this scan. Set businessName to generate an audit.');
        }
        const { summary, target, competitors } = market;
        if (summary.capturedPoints === 0) {
            throw new ReportError(404, 'No grid point of this run could be captured, so there is nothing to audit');
        }

        const categories = [
            visibilityCategory(market),
            rankingsCategory(market),
            reviewsCategory(market),
            profileCategory(market),
            competitiveCategory(market),
        ];
        const scores = categories.map(c => c.score).filter((score): score is number => score !== null);
        const { avgReviews, avgRating } = reviewStats(competitors);

        return NextResponse.json({
            business: {
                name: scan.businessName ?? target?.name ?? null,
                avgRank: round(summary.avgRank, 2),
                atgr: round(summary.atgr, 2),
                appearances: summary.foundPoints,
                totalPoints: summary.capturedPoints,
                failedPoints: summary.failedPoints,
            },
            audit: {
                overallScore: Math.round(mean(scores)!),
                categories,
            },
            competitorBenchmark: {
                yourAvgRank: round(summary.avgRank, 2),
                competitorAvgRank: round(mean(competitors.map(b => b.avgRank)), 2),
                yourReviews: target?.reviews ?? null,
                competitorAvgReviews: round(avgReviews, 0),
                yourRating: target?.rating ?? null,
                competitorAvgRating: round(avgRating, 2),
            },
            runId: run!.runId,
        });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to generate audit', 'API', { scanId: id });
    }
}
