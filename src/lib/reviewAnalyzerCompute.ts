/**
 * reviewAnalyzerCompute.ts
 *
 * Enrichment of single reviews, the shared timeline, and the compute functions for
 * overview, sentiment, ratings and responses.
 */

import { analyzeSentiment, SentimentResult } from './sentimentEngine';
import { OverviewMetrics, SentimentMetrics, RatingMetrics, ResponseMetrics, ReviewCoverage } from './reviewAnalyzerTypes';
import { monthLabel, parseReviewAge, resolveReviewAge, ReviewAge, yearLabel } from './reviewDates';
import type { RatingDistribution, ScrapedReview } from './reviewParse';

export const SUSPICIOUS_THRESHOLD = 50;
const DAY_MS = 86_400_000;

export interface EnrichedReview extends ScrapedReview {
    sentimentResult: SentimentResult;
    sentimentScore: number;
    sentimentLabel: string;
    wordCount: number;
    fakeScore: number;
    fakeReasons: string[];
    age: ReviewAge | null;
}

export interface TimelineMonth {
    monthsAgo: number;
    month: string;
    reviews: EnrichedReview[];
    /** The collected reviews end inside this month, so its count is a lower bound. */
    incomplete: boolean;
}

export interface Timeline {
    /** Oldest first. Covers at most the last 12 months, the range Google dates by month. */
    months: TimelineMonth[];
    years: { yearsAgo: number; period: string; reviews: EnrichedReview[] }[];
    dated: number;
}

export interface StarSummary {
    counts: RatingDistribution;
    total: number;
    average: number;
    /** Google's own counts for every review, not only the collected ones. */
    fromGoogle: boolean;
}

export interface AnalysisContext {
    capturedAt: Date;
    stars: StarSummary;
    businessName?: string;
    coverage: ReviewCoverage;
    timeline: Timeline;
}

export const mean = (values: number[]): number => values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
export const percent = (part: number, whole: number): number => whole > 0 ? (part / whole) * 100 : 0;
export const round = (value: number, digits = 0): number => parseFloat(value.toFixed(digits));

export function median(values: number[]): number {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const STARS = [1, 2, 3, 4, 5] as (keyof RatingDistribution)[];

export function countStars(reviews: { rating: number }[]): RatingDistribution {
    const counts: RatingDistribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    reviews.forEach(r => { counts[r.rating as keyof RatingDistribution]++; });
    return counts;
}

export function summarizeStars(counts: RatingDistribution, fromGoogle: boolean): StarSummary {
    const total = STARS.reduce((sum, star) => sum + counts[star], 0);
    return { counts, total, fromGoogle, average: total ? STARS.reduce((sum, star) => sum + star * counts[star], 0) / total : 0 };
}

export const clip = (text: string, max: number): string => text.length <= max ? text : `${text.slice(0, max).toWellFormed().trimEnd()}...`;

/** A Google account can hold one review per place, so its id identifies the review. */
export function reviewerKey(review: { reviewerUrl?: string | null; reviewerName: string }): string {
    const contributor = review.reviewerUrl?.match(/contrib\/(\d+)/)?.[1];
    return contributor ? `id:${contributor}` : `name:${review.reviewerName.toLowerCase().trim()}`;
}

/** Reviews read in this run. What earlier runs read says nothing about the owner replies of today. */
export const readNow = <T extends ScrapedReview>(reviews: T[]): T[] => reviews.filter(r => !r.carriedOver);

export const normalizeReviewText = (text?: string | null): string =>
    (text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// ============================================================
// ENRICHMENT
// ============================================================

export function enrichReviews(reviews: ScrapedReview[], capturedAt: Date = new Date()): EnrichedReview[] {
    const enriched = reviews.map(r => {
        const sentimentResult = analyzeSentiment(r.text, r.rating);
        return {
            ...r,
            sentimentResult,
            sentimentScore: sentimentResult.compound,
            sentimentLabel: sentimentResult.label,
            wordCount: r.text?.trim() ? r.text.trim().split(/\s+/).length : 0,
            fakeScore: 0,
            fakeReasons: [] as string[],
            age: resolveReviewAge(r, capturedAt),
        };
    });

    const copied = findCopiedTexts(enriched);
    const spikes = new Set(findSpikes(buildTimeline(enriched)).map(s => s.monthsAgo));
    enriched.forEach(r => {
        const { score, reasons } = scoreSuspicion(r, {
            copied: copied.has(normalizeReviewText(r.text)),
            inSpike: r.age !== null && r.age.precision !== 'year' && spikes.has(r.age.months),
        });
        r.fakeScore = score;
        r.fakeReasons = reasons;
    });
    return enriched;
}

/** Texts long enough to be distinctive that two or more different reviewers posted. */
export function findCopiedTexts(reviews: ScrapedReview[]): Set<string> {
    const authors = new Map<string, Set<string>>();
    reviews.forEach(r => {
        const text = normalizeReviewText(r.text);
        if (text.length < 25) return;
        if (!authors.has(text)) authors.set(text, new Set());
        authors.get(text)!.add(reviewerKey(r));
    });
    return new Set([...authors].filter(([, who]) => who.size > 1).map(([text]) => text));
}

const GENERIC_TEXTS = new Set(['great place', 'nice place', 'good place', 'good', 'nice', 'great', 'excellent', 'best', 'best place', 'highly recommend',
    'highly recommended', 'wonderful place', 'amazing place', 'amazing', 'perfect', 'good service', 'great service', 'nice service', 'recommended']);

/**
 * Suspicion score from independent signals. Star-only and short reviews are normal on
 * Google, and missing profile data is not evidence, so neither can flag a review alone.
 */
function scoreSuspicion(review: EnrichedReview, corpus: { copied: boolean; inSpike: boolean }): { score: number; reasons: string[] } {
    let score = 0;
    const reasons: string[] = [];
    const add = (points: number, reason: string) => { score += points; reasons.push(reason); };

    const text = review.text?.trim() || '';
    const generic = GENERIC_TEXTS.has(normalizeReviewText(text));
    const thin = text.length < 20;
    const profileKnown = review.reviewCount != null;
    const newAccount = profileKnown && review.reviewCount! <= 1;

    if (corpus.copied) add(40, 'Same text posted by another reviewer');
    if (newAccount) add(20, 'Only review this account has written');
    else if (profileKnown && review.reviewCount! <= 3) add(8, 'Account has written very few reviews');
    if (profileKnown && !review.photoCount) add(5, 'Account has never posted a photo');

    if (!text) add(10, 'Stars only, no text');
    else if (generic) add(10, 'Generic text with no detail');
    else if (thin) add(6, 'Very short text');

    if (newAccount && thin && (review.rating === 1 || review.rating === 5)) add(10, 'Extreme rating from a new account without any detail');
    if (newAccount && corpus.inSpike) add(15, 'New account that posted during an unusual surge of reviews');
    if (contradictsStars(review)) add(15, `${review.rating}-star rating but the text says the opposite`);

    const words = normalizeReviewText(text).split(' ').filter(Boolean);
    if (words.length >= 12 && new Set(words).size / words.length < 0.45) add(10, 'Highly repetitive text');

    return { score: Math.min(score, 100), reasons };
}

/** The words clearly point the other way than the stars. */
export function contradictsStars(review: EnrichedReview): boolean {
    const { textScore, positiveWords, negativeWords } = review.sentimentResult;
    if (review.rating >= 4) return textScore <= -0.5 && negativeWords.length >= 2;
    if (review.rating <= 2) return textScore >= 0.6 && positiveWords.length >= 2;
    return false;
}

// ============================================================
// TIMELINE
// ============================================================

export function buildTimeline(reviews: EnrichedReview[], options: { capturedAt?: Date; isPartial?: boolean } = {}): Timeline {
    const capturedAt = options.capturedAt || new Date();
    const dated = reviews.filter(r => r.age !== null);
    const recent = dated.filter(r => r.age!.precision !== 'year' && r.age!.months < 12);

    const yearOf = (r: EnrichedReview) => Math.floor(r.age!.months / 12);
    const oldestYear = dated.length ? Math.max(...dated.map(yearOf)) : -1;
    const years = Array.from({ length: oldestYear + 1 }, (_, yearsAgo) => ({
        yearsAgo, period: yearLabel(yearsAgo), reviews: dated.filter(r => yearOf(r) === yearsAgo),
    }));

    if (!recent.length) return { months: [], years, dated: dated.length };

    // With reviews older than a year the last 12 months are fully covered. Otherwise the
    // series starts at the first known review: earlier months are unknown, not empty.
    const reachesBackAYear = oldestYear >= 1;
    const oldest = reachesBackAYear ? 11 : Math.max(...recent.map(r => r.age!.months));
    const months: TimelineMonth[] = [];
    for (let monthsAgo = oldest; monthsAgo >= 0; monthsAgo--) {
        months.push({
            monthsAgo,
            month: monthLabel(monthsAgo, capturedAt),
            reviews: recent.filter(r => r.age!.months === monthsAgo),
            incomplete: !reachesBackAYear && monthsAgo === oldest && Boolean(options.isPartial),
        });
    }
    return { months, years, dated: dated.length };
}

export function completeMonths(timeline: Timeline): TimelineMonth[] {
    const complete = timeline.months.filter(m => !m.incomplete);
    return complete.length ? complete : timeline.months;
}

/** Months with several times the usual volume. Needs half a year to know what is usual. */
export function findSpikes(timeline: Timeline): (TimelineMonth & { usual: number })[] {
    const months = completeMonths(timeline);
    if (months.length < 6) return [];
    const usual = median(months.map(m => m.reviews.length));
    return months.filter(m => m.reviews.length >= 10 && m.reviews.length > Math.max(usual, 1) * 3).map(m => ({ ...m, usual }));
}

export interface RatingShift {
    direction: 'IMPROVING' | 'DECLINING' | 'STABLE' | 'NOT ENOUGH DATA';
    recentAverage: number | null;
    recentCount: number;
}

/**
 * Compares the last three months with everything before them. A change counts only when
 * it is both noticeable (0.2 stars) and larger than what chance produces at that volume.
 */
export function ratingShift(reviews: EnrichedReview[], isSelection = false): RatingShift {
    const dated = reviews.filter(r => r.age !== null);
    const recent = dated.filter(r => r.age!.months < 3).map(r => r.rating);
    const earlier = dated.filter(r => r.age!.months >= 3).map(r => r.rating);
    const recentAverage = recent.length ? mean(recent) : null;
    if (isSelection || recent.length < 8 || earlier.length < 8) return { direction: 'NOT ENOUGH DATA', recentAverage, recentCount: recent.length };

    const spread = (values: number[]) => { const m = mean(values); return mean(values.map(v => (v - m) ** 2)); };
    const delta = mean(recent) - mean(earlier);
    const noise = Math.sqrt(spread(recent) / recent.length + spread(earlier) / earlier.length);
    const significant = Math.abs(delta) >= 0.2 && Math.abs(delta) > 1.64 * noise;
    return { direction: !significant ? 'STABLE' : delta > 0 ? 'IMPROVING' : 'DECLINING', recentAverage, recentCount: recent.length };
}

// ============================================================
// OVERVIEW
// ============================================================

export function computeOverview(reviews: EnrichedReview[], context: AnalysisContext): OverviewMetrics {
    const { counts, total, average: avgRating } = context.stars;
    const avgSentiment = mean(reviews.map(r => r.sentimentScore));
    const current = readNow(reviews);
    const responseRate = percent(current.filter(r => r.responseText).length, current.length);
    const fakePercent = percent(reviews.filter(r => r.fakeScore >= SUSPICIOUS_THRESHOLD).length, reviews.length);
    const negativeRate = percent(counts[1] + counts[2], total);

    // Stars mapped to the 0-10 recommendation scale: 5★ promoters, 4★ passives, 1-3★ detractors.
    const nps = Math.round(percent(counts[5] - counts[1] - counts[2] - counts[3], total));
    // Share of the possible star range that was reached: all 1★ = 0, all 5★ = 100.
    const csi = Math.round(((avgRating - 1) / 4) * 100);
    const textRate = percent(reviews.filter(r => r.text && r.text.trim().length > 10).length, reviews.length);
    const engagement = Math.round(responseRate * 0.5 + textRate * 0.5);

    let health = 50;
    health += (avgRating - 3) * 10;
    health += Math.max(-12, Math.min(12, avgSentiment * 15));
    // Replies count from 10 reviews read in this run on; with fewer, half the points are given
    health += current.length >= 10 ? Math.min(responseRate / 4, 12) : 6;
    health -= fakePercent / 4;
    health += Math.max(-8, Math.min(8, nps / 10));
    health = Math.max(0, Math.min(100, health));

    const strengths: string[] = [];
    const weaknesses: string[] = [];
    const risks: string[] = [];

    if (total >= 10) {
        if (avgRating >= 4.5) strengths.push(`Excellent average rating (${avgRating.toFixed(2)}★)`);
        else if (avgRating >= 4.0) strengths.push(`Strong average rating (${avgRating.toFixed(2)}★)`);
        else if (avgRating < 3.5) weaknesses.push(`Low average rating (${avgRating.toFixed(2)}★)`);
        if (nps > 50) strengths.push(`Many more promoters than detractors (estimated NPS ${nps})`);
        else if (nps < 0) weaknesses.push(`More detractors than promoters (estimated NPS ${nps})`);
        if (negativeRate > 20) risks.push(`${negativeRate.toFixed(0)}% of reviews are 1-2 stars`);
    }
    if (current.length >= 10) {
        const which = current.length < reviews.length ? 'the reviews read in this run' : 'reviews';
        if (responseRate > 80) strengths.push(`Owner replies to ${responseRate.toFixed(0)}% of ${which}`);
        else if (responseRate > 50) strengths.push(`Owner replies to more than half of the reviews${current.length < reviews.length ? ' read in this run' : ''} (${responseRate.toFixed(0)}%)`);
        else if (responseRate < 30) weaknesses.push(`Owner replies to only ${responseRate.toFixed(0)}% of ${which}`);
    }
    if (reviews.length >= 10) {
        if (avgSentiment > 0.4) strengths.push('Customers describe the business in clearly positive terms');
        else if (avgSentiment < -0.05) weaknesses.push('Negative sentiment outweighs positive sentiment');
        if (textRate > 70) strengths.push(`${textRate.toFixed(0)}% of reviews contain a written comment`);
        else if (textRate < 30) weaknesses.push(`Only ${textRate.toFixed(0)}% of reviews contain a written comment`);
        if (fakePercent > 10) risks.push(`${fakePercent.toFixed(0)}% of reviews show several suspicious signals`);
    }
    const unresponded = current.filter(r => r.rating <= 2 && !r.responseText).length;
    if (unresponded > 0) risks.push(`${unresponded} negative review${unresponded === 1 ? '' : 's'} without an owner reply`);

    const { direction } = ratingShift(reviews, context.coverage.isSelection);
    const momentum = { IMPROVING: 'RISING', DECLINING: 'FALLING', STABLE: 'STABLE', 'NOT ENOUGH DATA': 'UNKNOWN' }[direction];
    if (direction === 'DECLINING') risks.push('Ratings of the last three months are lower than before');

    const grade = health >= 90 ? 'A+' : health >= 80 ? 'A' : health >= 70 ? 'B+' :
        health >= 60 ? 'B' : health >= 50 ? 'C' : health >= 40 ? 'D' : 'F';

    return {
        healthScore: Math.round(health), totalReviews: reviews.length,
        averageRating: round(avgRating, 2), ratingMedian: medianStars(context.stars),
        sentimentScore: round(avgSentiment, 3),
        responseRate: round(responseRate, 1),
        fakeReviewPercentage: round(fakePercent, 1),
        strengthsSummary: strengths, weaknessesSummary: weaknesses, riskAlerts: risks,
        gradeLabel: context.coverage.confidence === 'LOW' ? `${grade} (low data)` : grade,
        netPromoterScore: nps, customerSatisfactionIndex: csi,
        reviewAuthenticityScore: Math.round(100 - fakePercent), engagementScore: engagement,
        reputationMomentum: momentum,
    };
}

function medianStars({ counts, total }: StarSummary): number {
    const starAt = (position: number) => {
        let seen = 0;
        return STARS.find(star => (seen += counts[star]) >= position) ?? 5;
    };
    return (starAt(Math.floor((total + 1) / 2)) + starAt(Math.ceil((total + 1) / 2))) / 2;
}

// ============================================================
// SENTIMENT
// ============================================================

export function computeSentiment(reviews: EnrichedReview[], context: AnalysisContext): SentimentMetrics {
    const withLabel = (label: string) => reviews.filter(r => r.sentimentLabel === label);
    const positive = withLabel('POSITIVE');
    const negative = withLabel('NEGATIVE');
    const overall = mean(reviews.map(r => r.sentimentScore));

    const textReviews = reviews.filter(r => r.text?.trim());
    const quote = (r?: EnrichedReview) => r ? { text: clip(r.text!, 300), score: r.sentimentScore, reviewer: r.reviewerName } : null;
    // Prefer a comment with some substance over a one-word review with the same score.
    const strongest = (pool: EnrichedReview[], sign: number) => [...pool].sort((a, b) =>
        sign * (b.sentimentScore - a.sentimentScore) || Math.min(b.wordCount, 60) - Math.min(a.wordCount, 60))[0];
    const mostPositive = strongest(textReviews.filter(r => r.sentimentLabel === 'POSITIVE'), 1);
    const mostNegative = strongest(textReviews.filter(r => r.sentimentLabel === 'NEGATIVE'), -1);

    const emotionCounts = new Map<string, number>();
    textReviews.forEach(r => emotionCounts.set(r.sentimentResult.emotion, (emotionCounts.get(r.sentimentResult.emotion) || 0) + 1));
    const emotionBreakdown = [...emotionCounts]
        .map(([emotion, count]) => ({ emotion, count, percentage: round(percent(count, textReviews.length), 1) }))
        .sort((a, b) => b.count - a.count);

    const sentimentByRating = [1, 2, 3, 4, 5]
        .map(rating => ({ rating, scores: reviews.filter(r => r.rating === rating).map(r => r.sentimentScore) }))
        .filter(({ scores }) => scores.length)
        .map(({ rating, scores }) => ({ rating, avgSentiment: round(mean(scores), 3) }));

    // Judged on the words alone. The label already contains the rating and would agree with itself.
    const judged = textReviews.filter(r => r.rating !== 3 && Math.abs(r.sentimentResult.textScore) >= 0.2);
    const agreeing = judged.filter(r => (r.rating >= 4) === (r.sentimentResult.textScore > 0));

    const aspects = new Map<string, { positive: number; negative: number; neutral: number; reviewIndexes: number[] }>();
    reviews.forEach((r, index) => r.sentimentResult.aspects.forEach(a => {
        const entry = aspects.get(a.aspect) || { positive: 0, negative: 0, neutral: 0, reviewIndexes: [] };
        entry[a.sentiment as 'positive' | 'negative' | 'neutral']++;
        entry.reviewIndexes.push(index);
        aspects.set(a.aspect, entry);
    }));
    const aspectSentiments = [...aspects]
        .map(([aspect, data]) => ({ aspect, ...data, reviewIndexes: data.reviewIndexes.slice(0, 40) }))
        .sort((a, b) => (b.positive + b.negative + b.neutral) - (a.positive + a.negative + a.neutral));

    return {
        overallScore: round(overall, 3),
        overallLabel: overall >= 0.12 ? 'POSITIVE' : overall <= -0.12 ? 'NEGATIVE' : 'MIXED',
        positiveCount: positive.length, negativeCount: negative.length,
        neutralCount: withLabel('NEUTRAL').length, mixedCount: withLabel('MIXED').length,
        averagePositiveIntensity: round(mean(positive.map(r => r.sentimentScore)), 3),
        averageNegativeIntensity: round(mean(negative.map(r => Math.abs(r.sentimentScore))), 3),
        sentimentTrend: context.timeline.months.filter(m => m.reviews.length)
            .map(m => ({ period: m.month, score: round(mean(m.reviews.map(r => r.sentimentScore)), 3) })),
        mostPositiveReview: quote(mostPositive), mostNegativeReview: quote(mostNegative),
        emotionBreakdown, sentimentByRating,
        ratingTextAlignment: Math.round(percent(agreeing.length, judged.length)),
        sarcasmSuspectCount: reviews.filter(contradictsStars).length,
        aspectSentiments,
        textReviewCount: textReviews.length,
        otherLanguageCount: textReviews.filter(r => r.sentimentResult.language === 'other').length,
    };
}

// ============================================================
// RATINGS
// ============================================================

const PRIOR_MEAN = 3.5;     // cautious starting assumption for a business with few reviews
const PRIOR_WEIGHT = 10;    // the prior counts as much as this many reviews

export function computeRatings(reviews: EnrichedReview[], context: AnalysisContext): RatingMetrics {
    const { counts, total, average: avg } = context.stars;
    const distribution = STARS.map(rating => ({ rating, count: counts[rating], percentage: round(percent(counts[rating], total), 1) }));
    const stdDev = Math.sqrt(STARS.reduce((sum, star) => sum + counts[star] * (star - avg) ** 2, 0) / total);

    const months = completeMonths(context.timeline);
    const velocity = mean(months.map(m => m.reviews.length));
    const ratingTrend = context.timeline.months.filter(m => m.reviews.length)
        .map(m => ({ period: m.month, avgRating: round(mean(m.reviews.map(r => r.rating)), 2), count: m.reviews.length }));

    const shift = ratingShift(reviews, context.coverage.isSelection);
    const anomalyPeriods: { period: string; reason: string }[] = [];
    findSpikes(context.timeline).forEach(m => anomalyPeriods.push({ period: m.month, reason: `Spike: ${m.reviews.length} reviews (usually ${round(m.usual)})` }));
    ratingTrend.filter(m => m.count >= 5 && m.avgRating < avg - 0.75)
        .forEach(m => anomalyPeriods.push({ period: m.period, reason: `Rating drop: ${m.avgRating} (average ${avg.toFixed(1)})` }));

    // A review loses half its weight every 12 months.
    const weights = reviews.map(r => r.age ? 0.5 ** (((r.age.minDays + r.age.maxDays) / 2) / 365.25) : null);
    const knownWeights = weights.filter((w): w is number => w !== null);
    const fallback = knownWeights.length ? mean(knownWeights) : 1;
    const weightSum = weights.reduce<number>((s, w) => s + (w ?? fallback), 0);
    const weightedRating = reviews.reduce((s, r, i) => s + r.rating * (weights[i] ?? fallback), 0) / weightSum;

    const bayesian = (total * avg + PRIOR_WEIGHT * PRIOR_MEAN) / (total + PRIOR_WEIGHT);
    const shares = distribution.map(d => d.count / total).filter(p => p > 0);
    const entropy = Math.max(0, -shares.reduce((s, p) => s + p * Math.log2(p), 0));
    const low = counts[1] + counts[2];
    const high = counts[4] + counts[5];

    return {
        distribution, standardDeviation: round(stdDev, 2), ratingTrend,
        ratingVelocity: round(velocity, 1), improvingOrDeclining: shift.direction,
        fiveStarRatio: round(percent(counts[5], total), 1),
        oneStarRatio: round(percent(counts[1], total), 1),
        polarizationIndex: round((2 * Math.min(low, high)) / total, 2),
        recentVsOverallDelta: shift.recentAverage === null ? 0 : round(shift.recentAverage - avg, 2),
        anomalyPeriods,
        weightedRating: round(weightedRating, 2),
        bayesianAverage: round(bayesian, 2),
        ratingEntropy: round(entropy, 3),
    };
}

// ============================================================
// RESPONSES
// ============================================================

const EMPATHY = /\b(sorry|apologi[sz]e|apologi[sz]es|apology|apologies|regret|understand|sincerely|disappointed to hear|sad to hear|unfortunate|we hear you|take (this|your|all) [\w ]{0,20}seriously)\b/i;
const RESOLUTION = /\b(contact us|reach out|call us|email us|e-?mail|get in touch|in touch|follow up|resolve|make (it|this|things) right|refund|compensat\w+|investigat\w+|look into|looking into|address (this|your|the)|addressing|opportunity to|replace|speak with you|discuss)\b/i;
const DEFENSIVE = /\b(untrue|not true|false (claim|review|accusation|information)|incorrect|inaccurate|never happened|you are wrong|you're wrong|disagree|no record|our records (show|indicate)|fake review|lying|slander|defamat\w+|competitor)\b/i;

export function computeResponses(all: EnrichedReview[], context: AnalysisContext): ResponseMetrics {
    const reviews = readNow(all);
    const responded = reviews.filter(r => r.responseText?.trim());
    const negatives = reviews.filter(r => r.rating <= 2);
    const positives = reviews.filter(r => r.rating >= 4);
    const critical = responded.filter(r => r.rating <= 3);
    const rate = (pool: EnrichedReview[]) => pool.length ? round(percent(pool.filter(r => r.responseText?.trim()).length, pool.length), 1) : null;
    const share = (pool: EnrichedReview[], pattern: RegExp) => pool.length ? round(percent(pool.filter(r => pattern.test(r.responseText!)).length, pool.length), 1) : null;

    const averageLength = mean(responded.map(r => r.responseText!.length));
    const templateRate = percent(countTemplated(responded), responded.length);
    const personalizedRate = percent(responded.filter(mentionsReviewer).length, responded.length);
    const empathy = share(critical, EMPATHY);
    const resolution = share(critical, RESOLUTION);
    const defensive = share(critical, DEFENSIVE);

    // Only the parts that can be measured count towards the composite.
    const parts: [number, number][] = [
        [personalizedRate, 0.25], [100 - templateRate, 0.25], [Math.min(averageLength / 2, 100), 0.15],
    ];
    if (empathy !== null) parts.push([empathy, 0.2]);
    if (resolution !== null && defensive !== null) parts.push([Math.max(0, resolution - defensive), 0.15]);
    const quality = responded.length ? parts.reduce((s, [v, w]) => s + v * w, 0) / parts.reduce((s, [, w]) => s + w, 0) : null;

    const unresponded = negatives.filter(r => !r.responseText?.trim())
        .sort((a, b) => (a.age?.minDays ?? Infinity) - (b.age?.minDays ?? Infinity) || a.rating - b.rating);

    return {
        basis: reviews.length,
        keptWithoutReply: all.filter(r => r.carriedOver && r.rating <= 2 && !r.responseText?.trim()).length,
        totalResponses: responded.length,
        responseRate: round(percent(responded.length, reviews.length), 1),
        responseRateNegative: rate(negatives),
        responseRatePositive: rate(positives),
        averageResponseLength: Math.round(averageLength),
        templateDetectionRate: round(templateRate, 1),
        empathyScore: empathy === null ? null : Math.round(empathy),
        resolutionLanguageRate: resolution,
        defensiveLanguageRate: defensive,
        personalizedRate: round(personalizedRate, 1),
        respondedByRating: [1, 2, 3, 4, 5].map(rating => {
            const pool = reviews.filter(r => r.rating === rating);
            return { rating, responseRate: rate(pool) ?? 0, count: pool.length };
        }),
        unrespondedNegatives: unresponded.slice(0, 10).map(r => ({
            reviewer: r.reviewerName, text: r.text ? clip(r.text, 200) : 'No text',
            rating: r.rating, date: r.publishedDate || 'Unknown',
        })),
        averageResponseTime: estimateResponseTime(responded, context.capturedAt),
        responseQualityScore: quality === null ? null : Math.round(quality),
        negativeReviewCount: negatives.length,
    };
}

function mentionsReviewer(review: EnrichedReview): boolean {
    const names = normalizeReviewText(review.reviewerName).split(' ').filter(n => n.length >= 3);
    const words = new Set(normalizeReviewText(review.responseText).split(' '));
    return names.some(n => words.has(n));
}

/** A reply is templated when most of it consists of sentences used in at least three replies. */
function countTemplated(responded: EnrichedReview[]): number {
    const replies = responded.map(r => {
        const names = new Set(normalizeReviewText(r.reviewerName).split(' '));
        return r.responseText!.split(/[.!?\n]+/)
            .map(s => normalizeReviewText(s).split(' ').filter(w => w && !names.has(w)).join(' '))
            .filter(s => s.split(' ').length >= 3);
    });
    const usage = new Map<string, number>();
    replies.forEach(sentences => new Set(sentences).forEach(s => usage.set(s, (usage.get(s) || 0) + 1)));
    return replies.filter(sentences => {
        const total = sentences.reduce((n, s) => n + s.length, 0);
        const reused = sentences.filter(s => usage.get(s)! >= 3).reduce((n, s) => n + s.length, 0);
        return total > 0 && reused / total >= 0.7;
    }).length;
}

/** Median delay from the exact timestamps, or an estimate from the relative dates. */
function estimateResponseTime(responded: EnrichedReview[], capturedAt: Date): string {
    const delays = responded
        .filter(r => r.publishedAt && r.responseAt && !r.publishedAtEstimated)
        .map(r => (Date.parse(r.responseAt!) - Date.parse(r.publishedAt!)) / DAY_MS)
        .filter(days => days >= 0);
    if (delays.length >= 3) return `${describeDelay(median(delays))} (median of ${delays.length} replies)`;

    // Relative dates ("2 weeks ago") only allow an estimate for recent reviews, where
    // Google still counts in days and weeks.
    const pairs = responded
        .map(r => ({ review: r.age, reply: r.age?.edited ? null : parseReviewAge(r.responseDate, capturedAt) }))
        .filter((p): p is { review: ReviewAge; reply: ReviewAge } => p.review !== null && p.reply !== null && p.reply.minDays <= p.review.maxDays);

    const middle = (age: ReviewAge) => (age.minDays + age.maxDays) / 2;
    const recent = pairs.filter(p => p.review.months === 0 && p.review.precision !== 'year' && p.reply.months === 0);
    if (recent.length >= 5) {
        const days = median(recent.map(p => Math.max(0, middle(p.review) - middle(p.reply))));
        return `${describeDelay(days)} (estimate, ${recent.length} recent replies)`;
    }
    const monthly = pairs.filter(p => p.review.precision === 'month');
    if (monthly.length >= 10) {
        const samePeriod = percent(monthly.filter(p => p.review.months === p.reply.months).length, monthly.length);
        return `${samePeriod.toFixed(0)}% within a month (estimate, ${monthly.length} replies)`;
    }
    return 'N/A';
}

function describeDelay(days: number): string {
    if (days < 1) return 'within a day';
    const [amount, unit] = days < 14 ? [Math.round(days), 'day'] : days < 60 ? [Math.round(days / 7), 'week'] : [Math.round(days / 30.44), 'month'];
    return `about ${amount} ${unit}${amount === 1 ? '' : 's'}`;
}
