/**
 * Insight Engine - Local SEO intelligence for one scan run
 *
 * Every figure is computed from the captured grid points, using the definitions in rankMetrics.ts:
 * - HHI market concentration (Herfindahl-Hirschman Index) over the #1 positions
 * - CTR-weighted share of voice
 * - Geographic dominance (quadrant breakdown), for the market and for the tracked business
 * - Ranking consistency across the grid
 * - Review benchmarks of the businesses that hold the top spots
 * - Recommendations and opportunities, each backed by counts from the scan
 *
 * Unknown values stay unknown, and no advice is given on fewer than MIN_POINTS_FOR_ADVICE points.
 */

import { analyzeMarket, reviewStats, type Market, type MarketBusiness, type TargetRef } from './marketAnalysis';
import { concentrationLabel, mean, NOT_FOUND_RANK, quadrantSplitter, round, type Quadrant } from './rankMetrics';

export interface CompetitorData {
    name: string;
    rank?: number;
    rating?: number;
    /** Undefined when the review count is unknown. */
    reviews?: number;
    address?: string;
    category?: string;
    allCategories?: string[];
    profileCompleteness?: number;
    isSAB?: boolean;
    yearsInBusiness?: number;
    appearances?: number;
    bestRank?: number;
    worstRank?: number;
    /** Average position over all captured points, "not in the results" counted as 21. */
    atgr?: number;
    /** % of captured points where the business is in the results. */
    coverage?: number;
    /** % of the modelled clicks in this market. */
    shareOfVoice?: number;
}

export interface InsightResult {
    threatLevel: 'low' | 'medium' | 'high' | 'critical';
    /** Average threat score of the five strongest competitors, 0-100. */
    threatScore: number;
    /** % of all top-3 spots on the grid that are held by the three leading businesses. */
    marketSaturation: number;
    hhi: number; // Herfindahl-Hirschman Index over #1 positions (0-10000)
    hhiLabel: string;
    shareOfVoice: ShareOfVoiceEntry[];
    topThreats: CompetitorThreat[];
    opportunities: Opportunity[];
    recommendations: Recommendation[];
    categoryDominance: CategoryAnalysis[];
    geographicInsights: GeographicInsight[];
    rankingConsistency: RankingConsistency[];
    reviewBenchmarks: ReviewBenchmark;
    targetVsMarket: TargetVsMarket | null;
    /** Points the insights are based on; points that failed are not included. */
    capturedPoints: number;
    failedPoints: number;
}

export interface ShareOfVoiceEntry {
    name: string;
    sov: number; // CTR-weighted share percentage; all businesses together make 100
    appearances: number;
    avgRank: number;
    isTarget?: boolean;
}

export interface GeographicInsight {
    quadrant: string; // e.g. "NW", "NE", "SW", "SE"
    dominantBusiness: string;
    avgRank: number;
    competitorCount: number;
    gridPoints: number;
    /** Figures of the tracked business in this quadrant; undefined when none is tracked. */
    targetSolv?: number;
    targetCoverage?: number;
    targetAvgRank?: number | null;
}

export interface RankingConsistency {
    name: string;
    avgRank: number;
    stdDev: number;
    grade: 'A' | 'B' | 'C' | 'D' | 'F'; // A=very consistent, F=wildly inconsistent
    bestRank: number;
    worstRank: number;
    appearances: number;
    isTarget?: boolean;
}

/** Review figures of the competitors holding a top spot. 0 when the scan holds no review data. */
export interface ReviewBenchmark {
    top3AvgReviews: number;
    top3AvgRating: number;
    top3MinReviews: number;
    top3MedianReviews: number;
    top10AvgReviews: number;
    top10AvgRating: number;
    marketMedianReviews: number;
    marketMedianRating: number;
    /** Competitors that reach the top 3 somewhere on the grid, and how many have a known review count. */
    top3Businesses: number;
    top3SampleSize: number;
}

export interface TargetVsMarket {
    targetName: string;
    /** Averages over the points where a business appears; read them together with the appearances. */
    yourRank: number;
    marketAvgRank: number;
    /** The same over the whole grid, "not in the results" counted as 21. */
    yourAtgr: number;
    marketAvgAtgr: number;
    yourRating: number | null;
    marketAvgRating: number;
    yourReviews: number | null;
    marketAvgReviews: number;
    yourAppearances: number;
    marketAvgAppearances: number;
    yourTop3Count: number;
    yourProfileCompleteness: number | null;
    marketAvgProfileCompleteness: number;
    /** % of competitors with a worse average position over the whole grid. */
    rankPercentile: number;
    /** Null when your own or all other values are unknown. */
    reviewPercentile: number | null;
    ratingPercentile: number | null;
}

export interface CompetitorThreat {
    name: string;
    threatScore: number;
    avgRank: number;
    /** Share of voice in %. */
    marketShare: number;
    strengthFactors: string[];
    weaknesses: string[];
}

export interface Opportunity {
    type: 'category' | 'geographic' | 'review' | 'profile' | 'ranking';
    title: string;
    description: string;
    priority: 'low' | 'medium' | 'high';
    /** The share (%) of grid points, top-3 spots or businesses that the description refers to. */
    potentialImpact: number;
}

export interface Recommendation {
    action: string;
    reason: string;
    priority: number;
    estimatedImpact: 'low' | 'medium' | 'high';
}

export interface CategoryAnalysis {
    category: string;
    competitorCount: number;
    avgRating: number;
    avgReviews: number;
    dominantPlayer: string;
    yourPosition?: number;
}

export const MIN_POINTS_FOR_ADVICE = 5;

const QUADRANT_NAMES: Record<Quadrant, string> = {
    NW: 'north-west', NE: 'north-east', SW: 'south-west', SE: 'south-east',
};

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

function toCompetitorData(biz: MarketBusiness): CompetitorData {
    return {
        name: biz.label,
        rank: biz.avgRank,
        rating: biz.rating,
        reviews: biz.reviews,
        address: biz.address,
        category: biz.category,
        allCategories: biz.categories,
        profileCompleteness: biz.profileCompleteness,
        isSAB: biz.isSAB,
        yearsInBusiness: biz.yearsInBusiness,
        appearances: biz.appearances,
        bestRank: biz.bestRank,
        worstRank: biz.worstRank,
        atgr: biz.atgr,
        coverage: biz.coverage,
        shareOfVoice: biz.shareOfVoice,
    };
}

/** Fills in the grid-wide figures for profiles that only have an average and a point count. */
function withGridFigures(competitor: CompetitorData, gridPoints: number): CompetitorData {
    const points = Math.max(gridPoints, competitor.appearances ?? 0, 1);
    const appearances = competitor.appearances ?? 0;
    const rank = competitor.rank ?? NOT_FOUND_RANK;
    return {
        ...competitor,
        coverage: competitor.coverage ?? (appearances / points) * 100,
        atgr: competitor.atgr ?? (rank * appearances + NOT_FOUND_RANK * (points - appearances)) / points,
    };
}

/**
 * How strong a competitor is, 0-100. The weights are this app's own judgement, not a Google
 * figure: 35 position over the whole grid, 25 presence on the grid, 25 number of reviews
 * (logarithmic, full marks from 1000), 15 rating (from 2.0 to 5.0). A factor that is unknown is
 * left out and the others are scaled up.
 */
export function calculateThreatScore(competitor: CompetitorData, gridPoints: number): number {
    const { atgr, coverage, reviews, rating } = withGridFigures(competitor, gridPoints);

    const factors = [
        { weight: 35, value: 1 - (atgr! - 1) / (NOT_FOUND_RANK - 1) },
        { weight: 25, value: coverage! / 100 },
    ];
    if (reviews !== undefined) factors.push({ weight: 25, value: Math.log10(reviews + 1) / 3 });
    if (rating !== undefined) factors.push({ weight: 15, value: (rating - 2) / 3 });

    const total = factors.reduce((sum, f) => sum + f.weight * Math.min(1, Math.max(0, f.value)), 0);
    return Math.round((total / factors.reduce((sum, f) => sum + f.weight, 0)) * 100);
}

export function identifyStrengths(competitor: CompetitorData): string[] {
    const strengths: string[] = [];
    if ((competitor.rank ?? NOT_FOUND_RANK) <= 3) strengths.push(`Avg rank #${competitor.rank!.toFixed(1)}`);
    if ((competitor.coverage ?? 0) >= 50) strengths.push(`On ${Math.round(competitor.coverage!)}% of the grid`);
    if ((competitor.reviews ?? 0) >= 100) strengths.push(`${competitor.reviews} reviews`);
    if ((competitor.rating ?? 0) >= 4.5) strengths.push(`${competitor.rating} rating`);
    if ((competitor.profileCompleteness ?? 0) >= 70) strengths.push(`${competitor.profileCompleteness}% profile`);
    if (competitor.isSAB === false) strengths.push('Physical location');
    return strengths;
}

export function identifyWeaknesses(competitor: CompetitorData): string[] {
    const weaknesses: string[] = [];
    if (competitor.rating !== undefined && competitor.rating < 4.0) weaknesses.push(`Low rating (${competitor.rating})`);
    if (competitor.reviews !== undefined && competitor.reviews < 30) weaknesses.push(`Few reviews (${competitor.reviews})`);
    if (competitor.coverage !== undefined && competitor.coverage < 25) weaknesses.push('Local reach only');
    if ((competitor.rank ?? NOT_FOUND_RANK) > 10) weaknesses.push('Avg rank below top 10');
    if (competitor.isSAB) weaknesses.push('No storefront');
    return weaknesses;
}

/**
 * Analyze category dominance using ALL categories (primary + secondary)
 */
export function analyzeCategoryDominance(competitors: CompetitorData[]): CategoryAnalysis[] {
    const categoryMap = new Map<string, CompetitorData[]>();

    for (const c of competitors) {
        const cats = c.allCategories && c.allCategories.length > 0 ? c.allCategories : (c.category ? [c.category] : []);
        for (const cat of new Set(cats)) {
            const existing = categoryMap.get(cat);
            if (existing) existing.push(c);
            else categoryMap.set(cat, [c]);
        }
    }

    const position = (c: CompetitorData) => c.atgr ?? c.rank ?? NOT_FOUND_RANK;
    const known = (values: Array<number | undefined>) => mean(values.filter((v): v is number => v !== undefined)) ?? 0;

    return [...categoryMap.entries()]
        .map(([category, members]) => ({
            category,
            competitorCount: members.length,
            avgRating: round(known(members.map(c => c.rating))),
            avgReviews: Math.round(known(members.map(c => c.reviews))),
            dominantPlayer: members.reduce((best, c) => (position(c) < position(best) ? c : best)).name,
        }))
        .sort((a, b) => b.competitorCount - a.competitorCount || a.category.localeCompare(b.category));
}

function analyzeGeography(market: Market): GeographicInsight[] {
    const captured = market.points.filter(p => p.status !== 'not_captured');
    if (captured.length < 4) return [];

    const quadrantOf = quadrantSplitter(captured);
    return (['NW', 'NE', 'SW', 'SE'] as const).flatMap(quadrant => {
        const points = captured.filter(p => quadrantOf(p) === quadrant);
        if (points.length === 0) return [];

        const ranks = new Map<MarketBusiness, number[]>();
        for (const point of points) {
            for (const { business, rank } of point.entries) {
                const list = ranks.get(business);
                if (list) list.push(rank);
                else ranks.set(business, [rank]);
            }
        }

        // Leader: best average over all points of the quadrant, so that one lucky #1 does not win.
        const atgr = (list: number[]) =>
            (list.reduce((sum, r) => sum + Math.min(r, NOT_FOUND_RANK), 0) + (points.length - list.length) * NOT_FOUND_RANK) / points.length;
        let leader: { business: MarketBusiness; ranks: number[]; atgr: number } | null = null;
        for (const [business, list] of ranks) {
            const score = atgr(list);
            if (!leader || score < leader.atgr) leader = { business, ranks: list, atgr: score };
        }

        const targetRanks = points.map(p => p.targetRank).filter((r): r is number => r !== null);
        return [{
            quadrant,
            dominantBusiness: leader?.business.label ?? 'Unknown',
            avgRank: leader ? round(mean(leader.ranks)!) : 0,
            competitorCount: [...ranks.keys()].filter(b => !b.isTarget).length,
            gridPoints: points.length,
            ...(market.target ? {
                targetSolv: round((targetRanks.filter(r => r <= 3).length / points.length) * 100),
                targetCoverage: round((targetRanks.length / points.length) * 100),
                targetAvgRank: round(mean(targetRanks)),
            } : {}),
        }];
    });
}

/** Spread of the positions across the grid, for businesses seen often enough to judge. */
function analyzeRankingConsistency(market: Market): RankingConsistency[] {
    const minPoints = Math.max(3, Math.ceil(market.capturedPoints * 0.2));
    return market.businesses
        .filter(b => b.appearances >= (b.isTarget ? 3 : minPoints))
        .sort((a, b) => a.atgr - b.atgr)
        .map(b => ({
            name: b.label,
            avgRank: round(b.avgRank),
            stdDev: round(b.stdDev),
            grade: consistencyGrade(b.stdDev),
            bestRank: b.bestRank,
            worstRank: b.worstRank,
            appearances: b.appearances,
            isTarget: b.isTarget,
        }));
}

function consistencyGrade(stdDev: number): RankingConsistency['grade'] {
    if (stdDev >= 6) return 'F';
    if (stdDev >= 4) return 'D';
    if (stdDev >= 2.5) return 'C';
    if (stdDev >= 1) return 'B';
    return 'A';
}

function calculateReviewBenchmarks(market: Market): ReviewBenchmark {
    const top3 = reviewStats(market.competitors.filter(b => b.bestRank <= 3));
    const top10 = reviewStats(market.competitors.filter(b => b.bestRank <= 10));
    const all = reviewStats(market.competitors);
    return {
        top3AvgReviews: Math.round(top3.avgReviews ?? 0),
        top3AvgRating: round(top3.avgRating ?? 0),
        top3MinReviews: top3.minReviews ?? 0,
        top3MedianReviews: Math.round(top3.medianReviews ?? 0),
        top10AvgReviews: Math.round(top10.avgReviews ?? 0),
        top10AvgRating: round(top10.avgRating ?? 0),
        marketMedianReviews: Math.round(all.medianReviews ?? 0),
        marketMedianRating: round(all.medianRating ?? 0),
        top3Businesses: top3.businesses,
        top3SampleSize: top3.withReviewData,
    };
}

/** Whether enough review counts are known to compare the tracked business with the top 3. */
function hasSolidReviewData(benchmarks: ReviewBenchmark): boolean {
    return benchmarks.top3SampleSize >= 3 && benchmarks.top3SampleSize >= benchmarks.top3Businesses / 2;
}

function percentile(own: number | undefined, others: Array<number | undefined>, isBetter: (own: number, other: number) => boolean): number | null {
    const known = others.filter((v): v is number => v !== undefined);
    if (own === undefined || known.length === 0) return null;
    return pct(known.filter(other => isBetter(own, other)).length, known.length);
}

function buildTargetVsMarket(target: CompetitorData | null, top3Count: number, others: CompetitorData[]): TargetVsMarket | null {
    if (!target || others.length === 0) return null;
    const known = (pick: (c: CompetitorData) => number | undefined) =>
        mean(others.map(pick).filter((v): v is number => v !== undefined)) ?? 0;

    return {
        targetName: target.name,
        yourRank: round(target.rank ?? NOT_FOUND_RANK),
        marketAvgRank: round(known(c => c.rank)),
        yourAtgr: round(target.atgr ?? NOT_FOUND_RANK),
        marketAvgAtgr: round(known(c => c.atgr)),
        yourRating: target.rating ?? null,
        marketAvgRating: round(known(c => c.rating)),
        yourReviews: target.reviews ?? null,
        marketAvgReviews: Math.round(known(c => c.reviews)),
        yourAppearances: target.appearances ?? 0,
        marketAvgAppearances: round(known(c => c.appearances)),
        yourTop3Count: top3Count,
        yourProfileCompleteness: target.profileCompleteness ?? null,
        marketAvgProfileCompleteness: Math.round(known(c => c.profileCompleteness)),
        rankPercentile: percentile(target.atgr, others.map(c => c.atgr), (own, other) => own < other) ?? 0,
        reviewPercentile: percentile(target.reviews, others.map(c => c.reviews), (own, other) => own > other),
        ratingPercentile: percentile(target.rating, others.map(c => c.rating), (own, other) => own > other),
    };
}

/** Primary category of the businesses in the top 3, by the number of top-3 spots they hold. */
function topSpotCategory(market: Market): { category: string; share: number } | null {
    const spots = new Map<string, number>();
    let total = 0;
    for (const biz of market.competitors) {
        if (!biz.category || biz.top3Points === 0) continue;
        spots.set(biz.category, (spots.get(biz.category) ?? 0) + biz.top3Points);
        total += biz.top3Points;
    }
    const [leader] = [...spots.entries()].sort((a, b) => b[1] - a[1]);
    return leader && total > 0 ? { category: leader[0], share: pct(leader[1], total) } : null;
}

const hasCategory = (biz: MarketBusiness, category: string) =>
    biz.categories.some(c => c.toLowerCase() === category.toLowerCase());

/** Short factual profile, e.g. "209 reviews, rated 4.8, listed as Towing service". */
function describe(biz: MarketBusiness): string {
    return [
        biz.reviews !== undefined ? `${biz.reviews} reviews` : '',
        biz.rating !== undefined ? `rated ${biz.rating}` : '',
        biz.category ? `listed as ${biz.category}` : '',
    ].filter(Boolean).join(', ');
}

function generateRecommendations(market: Market, benchmarks: ReviewBenchmark, trackedName: string | null): Recommendation[] {
    const recs: Recommendation[] = [];
    const { target, capturedPoints: points, summary } = market;

    if (summary.failedPoints > 0 && summary.failedPoints >= summary.totalPoints * 0.1) {
        recs.push({
            action: 'Run this scan again for a complete picture',
            reason: `${summary.failedPoints} of ${summary.totalPoints} grid points could not be captured. They are left out of all figures here.`,
            priority: 0,
            estimatedImpact: 'low',
        });
    }

    if (points < MIN_POINTS_FOR_ADVICE) {
        if (points > 0) {
            recs.push({
                action: 'Scan a larger grid before acting on this report',
                reason: `Only ${points} grid point${points === 1 ? ' was' : 's were'} captured. That is too few to tell a pattern from chance.`,
                priority: 1,
                estimatedImpact: 'low',
            });
        }
        return recs;
    }

    const packCategory = topSpotCategory(market);

    if (!target) {
        if (trackedName) {
            recs.push({
                action: 'Check that the tracked business is set up correctly',
                reason: `"${trackedName}" is not in the results at any of the ${points} captured points. Compare the name or Place ID with the Google listing.`
                    + (packCategory ? ` If they are right, compare its primary category: ${packCategory.share}% of the top-3 spots here belong to businesses listed as "${packCategory.category}".` : ''),
                priority: 1,
                estimatedImpact: 'high',
            });
        }
    } else {
        if (packCategory && packCategory.share >= 40 && target.categories.length > 0 && !hasCategory(target, packCategory.category)) {
            recs.push({
                action: `Review your primary category against "${packCategory.category}"`,
                reason: `${packCategory.share}% of the top-3 spots are held by businesses listed as "${packCategory.category}". Your listing shows "${target.category}". Change it only if the other category describes your main service.`,
                priority: 2,
                estimatedImpact: 'high',
            });
        }

        if (target.reviews !== undefined && hasSolidReviewData(benchmarks)) {
            const { reviews } = target;
            if (reviews < benchmarks.top3MedianReviews) {
                recs.push({
                    action: `Close the review gap: ${benchmarks.top3MedianReviews - reviews} more to reach the typical top-3 business`,
                    reason: `You have ${reviews} reviews. The ${benchmarks.top3SampleSize} competitors that reach the top 3 on this grid have a median of ${benchmarks.top3MedianReviews}.`,
                    priority: 3,
                    estimatedImpact: reviews < benchmarks.top3MedianReviews / 2 ? 'high' : 'medium',
                });
            }
        }

        if (target.rating !== undefined && benchmarks.top3AvgRating > 0 && target.rating <= benchmarks.top3AvgRating - 0.2) {
            recs.push({
                action: `Work on your ${target.rating} rating`,
                reason: `Competitors that reach the top 3 average ${benchmarks.top3AvgRating}. Answer negative reviews and ask satisfied customers for feedback.`,
                priority: 4,
                estimatedImpact: 'medium',
            });
        }

        const rivals = market.competitors.filter(b => b.bestRank <= 10);
        const withWebsite = pct(rivals.filter(b => b.website).length, rivals.length);
        if (!target.website && rivals.length >= 5 && withWebsite >= 60) {
            recs.push({
                action: 'Add a website link to your profile',
                reason: `No website was shown on your listing in this scan, while ${withWebsite}% of the competitors in the top 10 have one.`,
                priority: 5,
                estimatedImpact: 'medium',
            });
        }
    }

    const leader = market.businesses.reduce<MarketBusiness | null>((best, b) => (!best || b.firstPlaces > best.firstPlaces ? b : best), null);
    const leaderShare = leader ? pct(leader.firstPlaces, points) : 0;
    if (leader && leaderShare >= 40) {
        const profile = describe(leader);
        recs.push(leader.isTarget ? {
            action: 'Protect your lead',
            reason: `You are #1 at ${leader.firstPlaces} of ${points} points (${leaderShare}%). `
                + (market.competitors[0] ? `The closest rival is ${market.competitors[0].label}, in the top 3 at ${pct(market.competitors[0].top3Points, points)}% of points.` : ''),
            priority: 6,
            estimatedImpact: 'medium',
        } : {
            action: `Study ${leader.label}, the business to beat`,
            reason: `It is #1 at ${leader.firstPlaces} of ${points} points (${leaderShare}%)${profile ? `: ${profile}` : ''}.`,
            priority: 6,
            estimatedImpact: 'medium',
        });
    }

    return recs.sort((a, b) => a.priority - b.priority);
}

function findOpportunities(market: Market, geography: GeographicInsight[], benchmarks: ReviewBenchmark): Opportunity[] {
    const { target, capturedPoints: points } = market;
    if (!target || points < MIN_POINTS_FOR_ADVICE) return [];

    const opps: Omit<Opportunity, 'priority'>[] = [];

    const withinReach = market.points.filter(p => p.targetRank !== null && p.targetRank > 3 && p.targetRank <= 10).length;
    if (withinReach >= 2 && pct(withinReach, points) >= 10) {
        opps.push({
            type: 'ranking',
            title: 'Within reach of the top 3',
            description: `You rank 4 to 10 at ${withinReach} of ${points} points. These areas need the smallest improvement to enter the local pack.`,
            potentialImpact: pct(withinReach, points),
        });
    }

    const areas = geography.filter(g => g.gridPoints >= 3 && g.targetSolv !== undefined);
    if (areas.length >= 2) {
        // Compare on top-3 presence, or on being found at all while no area reaches the top 3 often.
        const metric = areas.some(a => a.targetSolv! >= 20) ? 'targetSolv' as const : 'targetCoverage' as const;
        const best = areas.reduce((a, b) => (b[metric]! > a[metric]! ? b : a));
        const worst = areas.reduce((a, b) => (b[metric]! < a[metric]! ? b : a));
        if (best[metric]! - worst[metric]! >= 20) {
            const what = metric === 'targetSolv' ? 'in the top 3' : 'in the results';
            opps.push({
                type: 'geographic',
                title: `Weakest area: ${QUADRANT_NAMES[worst.quadrant as Quadrant]}`,
                description: `You are ${what} at ${Math.round(worst[metric]!)}% of the ${worst.gridPoints} points there, compared with ${Math.round(best[metric]!)}% in the ${QUADRANT_NAMES[best.quadrant as Quadrant]}. ${worst.dominantBusiness} leads the area.`,
                potentialImpact: 100 - Math.round(worst[metric]!),
            });
        }
    }

    if (target.reviews !== undefined && hasSolidReviewData(benchmarks)) {
        const holders = market.competitors.filter(b => b.top3Points > 0 && b.reviews !== undefined);
        const spots = holders.reduce((sum, b) => sum + b.top3Points, 0);
        const weaker = holders.filter(b => b.reviews! < target.reviews!).reduce((sum, b) => sum + b.top3Points, 0);
        if (pct(weaker, spots) >= 30) {
            opps.push({
                type: 'review',
                title: 'You have more reviews than businesses ranking above you',
                description: `${pct(weaker, spots)}% of the top-3 spots held by competitors belong to businesses with fewer reviews than your ${target.reviews}. Category, distance and profile content are the next things to compare.`,
                potentialImpact: pct(weaker, spots),
            });
        }
    }

    if (target.categories.length > 0) {
        const holders = market.competitors.filter(b => b.bestRank <= 3 && b.categories.length > 0);
        const used = new Map<string, number>();
        for (const biz of holders) for (const cat of biz.categories) used.set(cat, (used.get(cat) ?? 0) + 1);
        [...used.entries()]
            .filter(([cat, n]) => n >= 2 && pct(n, holders.length) >= 20 && !hasCategory(target, cat))
            .sort((a, b) => b[1] - a[1])
            .slice(0, 2)
            .forEach(([cat, n]) => opps.push({
                type: 'category',
                title: `Category to consider: ${cat}`,
                description: `${n} of the ${holders.length} competitors that reach the top 3 are listed as "${cat}", your listing is not. Add it if you offer that service.`,
                potentialImpact: pct(n, holders.length),
            }));
    }

    return opps
        .map(o => ({ ...o, priority: o.potentialImpact >= 50 ? 'high' as const : o.potentialImpact >= 25 ? 'medium' as const : 'low' as const }))
        .sort((a, b) => b.potentialImpact - a.potentialImpact);
}

function threatLevelOf(score: number): InsightResult['threatLevel'] {
    if (score >= 80) return 'critical';
    if (score >= 65) return 'high';
    if (score >= 45) return 'medium';
    return 'low';
}

/**
 * Main analysis function — generates comprehensive market intelligence.
 *
 * With `rawResults` (the stored points of one run, unchanged) everything is computed from them.
 * `competitors`, `gridPointCount` and `yourProfile` are only used on their own when there are no
 * raw results. `target` names the tracked business; without it the name in `yourProfile` is used.
 */
export function generateInsights(
    competitors: CompetitorData[],
    gridPointCount: number,
    yourProfile?: CompetitorData | null,
    rawResults?: Array<{ topResults: string; lat: number; lng: number; rank?: number | null; error?: string | null; cid?: string | null; placeId?: string | null }>,
    target?: TargetRef,
): InsightResult {
    const trackedName = target?.businessName ?? yourProfile?.name ?? null;
    const market = analyzeMarket(rawResults ?? [], target ?? { businessName: trackedName });

    const gridPoints = rawResults ? market.capturedPoints : gridPointCount;
    const others = (rawResults ? market.competitors.map(toCompetitorData) : competitors).map(c => withGridFigures(c, gridPoints));
    const own = market.target ? toCompetitorData(market.target) : yourProfile ? withGridFigures(yourProfile, gridPoints) : null;

    const geographicInsights = analyzeGeography(market);
    const reviewBenchmarks = calculateReviewBenchmarks(market);

    const topThreats: CompetitorThreat[] = others
        .map(c => ({ competitor: c, threatScore: calculateThreatScore(c, gridPoints) }))
        .sort((a, b) => b.threatScore - a.threatScore)
        .slice(0, 5)
        .map(({ competitor: c, threatScore }) => ({
            name: c.name,
            threatScore,
            avgRank: c.rank ?? NOT_FOUND_RANK,
            marketShare: c.shareOfVoice ?? c.coverage ?? 0,
            strengthFactors: identifyStrengths(c),
            weaknesses: identifyWeaknesses(c),
        }));
    const threatScore = Math.round(mean(topThreats.map(t => t.threatScore)) ?? 0);

    const top3Spots = market.businesses.map(b => b.top3Points).sort((a, b) => b - a);
    const allTop3Spots = top3Spots.reduce((sum, n) => sum + n, 0);

    return {
        threatLevel: threatLevelOf(threatScore),
        threatScore,
        marketSaturation: pct(top3Spots.slice(0, 3).reduce((sum, n) => sum + n, 0), allTop3Spots),
        hhi: market.hhi,
        hhiLabel: concentrationLabel(market.hhi, market.capturedPoints),
        shareOfVoice: market.businesses.map(b => ({
            name: b.label, sov: b.shareOfVoice, appearances: b.appearances, avgRank: b.avgRank, isTarget: b.isTarget,
        })),
        topThreats,
        opportunities: findOpportunities(market, geographicInsights, reviewBenchmarks),
        recommendations: rawResults ? generateRecommendations(market, reviewBenchmarks, trackedName) : [],
        categoryDominance: analyzeCategoryDominance(others),
        geographicInsights,
        rankingConsistency: analyzeRankingConsistency(market),
        reviewBenchmarks,
        targetVsMarket: buildTargetVsMarket(own, market.target?.top3Points ?? 0, others),
        capturedPoints: market.capturedPoints,
        failedPoints: market.summary.failedPoints,
    };
}
