/**
 * reviewAnalyzer.ts
 *
 * Entry point of the review analysis: cleaning, deduplication, orchestration.
 *
 * - sentimentEngine.ts        sentiment of a single text
 * - reviewDates.ts            relative ages ("a month ago") to time windows
 * - reviewAnalyzerCompute.ts  enrichment, timeline, overview, sentiment, ratings, responses
 * - reviewAnalyzerCompute2.ts content, legitimacy, temporal, actions, targets, reviewers
 */

import type { RatingDistribution, ScrapedReview } from './reviewParse';
import { ReviewAnalysisResult, ReviewCoverage } from './reviewAnalyzerTypes';
import {
    AnalysisContext, EnrichedReview, SUSPICIOUS_THRESHOLD, buildTimeline, computeOverview, computeRatings, computeResponses,
    computeSentiment, countStars, enrichReviews, normalizeReviewText, reviewerKey, summarizeStars
} from './reviewAnalyzerCompute';
import {
    computeActions, computeCompetitive, computeContent, computeLegitimacy, computeReviewer, computeTemporal
} from './reviewAnalyzerCompute2';

export type { ReviewAnalysisResult } from './reviewAnalyzerTypes';

export interface AnalyzeOptions {
    /** When the reviews were read from Google. Relative dates are resolved against it. */
    capturedAt?: Date | string | null;
    businessName?: string | null;
    /** Review count shown on the Google profile. */
    totalReviews?: number | null;
    /** Star counts Google publishes for all reviews; they win over counting the collected ones. */
    ratingDistribution?: RatingDistribution | null;
    /** Google showed only a selection of the reviews, so the newest ones may be missing. */
    limited?: boolean | null;
}

/** The analysis fields that are stored on each review row. */
export interface ReviewScores {
    sentimentScore: number;
    sentimentLabel: string;
    fakeScore: number;
    isLikelyFake: boolean;
    fakeReasons: string[];
}

export function analyzeReviews(reviews: ScrapedReview[], options: AnalyzeOptions = {}): ReviewAnalysisResult {
    return analyzeRun(reviews, options).analysis;
}

/**
 * Same analysis, plus the cleaned reviews it is based on with their scores. Every
 * `reviewIndexes` list in the result points into `reviews`.
 */
export function analyzeRun<T extends ScrapedReview>(rows: T[], options: AnalyzeOptions = {}): { analysis: ReviewAnalysisResult; reviews: (T & ReviewScores)[] } {
    const capturedAt = toDate(options.capturedAt);
    const readable = (rows || []).filter(isReview);
    const unique = deduplicateReviews(readable);
    const enriched = enrichReviews(unique, capturedAt);

    const collectedStars = summarizeStars(countStars(enriched), false);
    const googleStars = options.ratingDistribution ? summarizeStars(options.ratingDistribution, true) : null;
    const stars = googleStars?.total ? googleStars : collectedStars;

    const coverage = describeCoverage(enriched, {
        capturedAt,
        total: options.totalReviews,
        unreadableRemoved: (rows || []).length - readable.length,
        duplicatesRemoved: readable.length - unique.length,
        ratingSource: stars.fromGoogle ? 'google' : 'collected',
        limited: options.limited,
    });
    if (enriched.length === 0) return { analysis: getEmptyAnalysis(coverage), reviews: [] };

    const context: AnalysisContext = {
        capturedAt, coverage, stars,
        businessName: options.businessName || undefined,
        timeline: buildTimeline(enriched, { capturedAt, isPartial: coverage.isPartial }),
    };
    const overview = computeOverview(enriched, context);
    const sentiment = computeSentiment(enriched, context);
    const ratings = computeRatings(enriched, context);
    const responses = computeResponses(enriched, context);
    const legitimacy = computeLegitimacy(enriched, context);
    const content = computeContent(enriched, context);
    const temporal = computeTemporal(enriched, context);
    const actions = computeActions(enriched, { overview, sentiment, ratings, responses, legitimacy, content, temporal }, context);

    return {
        analysis: {
            coverage, overview, sentiment, ratings, responses, legitimacy, content, temporal, actions,
            competitive: computeCompetitive(overview, context),
            reviewer: computeReviewer(enriched),
        },
        reviews: unique.map((review, i) => ({ ...review, ...toScores(enriched[i]) })),
    };
}

/** Scores for storing on the review rows, in the order of the input. */
export function scoreReviews(reviews: ScrapedReview[], capturedAt?: Date | string | null): ReviewScores[] {
    return enrichReviews(reviews, toDate(capturedAt)).map(toScores);
}

function toScores(review: EnrichedReview): ReviewScores {
    return {
        sentimentScore: review.sentimentScore,
        sentimentLabel: review.sentimentLabel,
        fakeScore: review.fakeScore,
        isLikelyFake: review.fakeScore >= SUSPICIOUS_THRESHOLD,
        fakeReasons: review.fakeReasons,
    };
}

function toDate(value?: Date | string | null): Date {
    const date = value ? new Date(value) : new Date();
    return Number.isNaN(date.getTime()) ? new Date() : date;
}

// ============================================================
// CLEANING
// ============================================================

/** The reviews a report on these rows is based on. */
export const uniqueReviews = <T extends ScrapedReview>(rows: T[]): T[] => deduplicateReviews(rows.filter(isReview));

/**
 * Older scrapes stored fragments of Google's response as reviews: rows without a profile
 * or a date whose "text" repeats an internal id. They must not count.
 */
export function isReview(row: ScrapedReview): boolean {
    if (!(row.rating >= 1 && row.rating <= 5)) return false;
    if (/^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(row.text?.trim() || '')) return false;
    if (row.reviewerUrl || row.publishedDate || row.publishedAt) return true;
    const name = row.reviewerName?.trim() || '';
    const text = row.text?.trim() || '';
    return name !== '' && name !== 'Anonymous' && name !== text && !/^[A-Za-z0-9_-]{16,}$/.test(name) && !/^[A-Z0-9]+(_[A-Z0-9]+)+$/.test(name);
}

/**
 * One review per reviewer. Without a profile link, reviews are the same only when name,
 * stars and text all match, and the more complete copy is kept.
 */
function deduplicateReviews<T extends ScrapedReview>(reviews: T[]): T[] {
    const seen = new Map<string, T>();
    for (const review of reviews) {
        const reviewer = reviewerKey(review);
        const key = reviewer.startsWith('id:') ? reviewer
            : review.reviewId ? `review:${review.reviewId}`
            : `${reviewer}|${review.rating}|${normalizeReviewText(review.text).substring(0, 80)}|${review.text ? '' : review.publishedDate || ''}`;
        const existing = seen.get(key);
        if (!existing || completeness(review) > completeness(existing)) seen.set(key, review);
    }
    return [...seen.values()];
}

function completeness(review: ScrapedReview): number {
    return (review.text?.length || 0) + (review.responseText ? 10_000 : 0) + (review.publishedDate ? 5_000 : 0);
}

function describeCoverage(reviews: EnrichedReview[], input: {
    capturedAt: Date; total?: number | null; unreadableRemoved: number; duplicatesRemoved: number; ratingSource: 'google' | 'collected'; limited?: boolean | null;
}): ReviewCoverage {
    const collected = reviews.length;
    const total = input.total && input.total > 0 ? input.total : null;
    const percentage = total ? Math.min(100, Math.round((collected / total) * 1000) / 10) : null;
    const isPartial = percentage !== null && percentage < 95;
    const kept = reviews.filter(r => r.carriedOver);
    const readings = kept.flatMap(r => r.readAt ?? []).sort();
    return {
        collected, total, percentage, isPartial,
        isSelection: isPartial && Boolean(input.limited),
        duplicatesRemoved: input.duplicatesRemoved,
        unreadableRemoved: input.unreadableRemoved,
        undated: reviews.filter(r => !r.age).length,
        withText: reviews.filter(r => r.text?.trim()).length,
        kept: kept.length,
        keptReadAt: readings.length ? { oldest: readings[0], newest: readings[readings.length - 1] } : null,
        confidence: collected === 0 ? 'NONE' : collected < 10 ? 'LOW' : collected < 50 ? 'MEDIUM' : 'HIGH',
        ratingSource: input.ratingSource,
        capturedAt: input.capturedAt.toISOString(),
    };
}

function getEmptyAnalysis(coverage: ReviewCoverage): ReviewAnalysisResult {
    return {
        coverage,
        overview: { healthScore: 0, totalReviews: 0, averageRating: 0, ratingMedian: 0, sentimentScore: 0, responseRate: 0, fakeReviewPercentage: 0, strengthsSummary: [], weaknessesSummary: ['No reviews to analyze'], riskAlerts: [], gradeLabel: 'N/A', netPromoterScore: 0, customerSatisfactionIndex: 0, reviewAuthenticityScore: 0, engagementScore: 0, reputationMomentum: 'UNKNOWN' },
        sentiment: { overallScore: 0, overallLabel: 'N/A', positiveCount: 0, negativeCount: 0, neutralCount: 0, mixedCount: 0, averagePositiveIntensity: 0, averageNegativeIntensity: 0, sentimentTrend: [], mostPositiveReview: null, mostNegativeReview: null, emotionBreakdown: [], sentimentByRating: [], ratingTextAlignment: 0, sarcasmSuspectCount: 0, aspectSentiments: [] },
        ratings: { distribution: [], standardDeviation: 0, ratingTrend: [], ratingVelocity: 0, improvingOrDeclining: 'N/A', fiveStarRatio: 0, oneStarRatio: 0, polarizationIndex: 0, recentVsOverallDelta: 0, anomalyPeriods: [], weightedRating: 0, bayesianAverage: 0, ratingEntropy: 0 },
        responses: { totalResponses: 0, responseRate: 0, responseRateNegative: null, responseRatePositive: null, averageResponseLength: 0, templateDetectionRate: 0, empathyScore: null, resolutionLanguageRate: null, defensiveLanguageRate: null, personalizedRate: 0, respondedByRating: [], unrespondedNegatives: [], averageResponseTime: 'N/A', responseQualityScore: null },
        legitimacy: { overallTrustScore: 0, totalSuspicious: 0, suspiciousPercentage: 0, noProfileReviewers: 0, oneReviewOnly: 0, oneReviewPercentage: 0, lowEffortReviews: 0, lowEffortPercentage: 0, ratingOnlyReviews: 0, ratingOnlyPercentage: 0, photolessReviewers: 0, photolessPercentage: 0, velocitySpikes: [], suspiciousPatterns: [], fakeScoreDistribution: [], topSuspiciousReviews: [], reviewerDiversityIndex: 0, duplicateContentCount: 0, averageReviewerExperience: 0 },
        content: { topKeywords: [], topPhrases: [], complaintThemes: [], praiseThemes: [], averageWordCount: 0, medianWordCount: 0, longReviewsCount: 0, shortReviewsCount: 0, languageQualityScore: 0, questionCount: 0, emojiUsageRate: 0, mentionedStaff: [], readabilityScore: 0, averageSentenceLength: 0, uniqueWordRatio: 0, trigrams: [], servicesMentioned: [], competitorMentions: [] },
        temporal: { reviewsPerMonth: [], averageReviewsPerMonth: 0, busiestMonth: 'N/A', slowestMonth: 'N/A', longestGap: null, recentTrend: 'N/A', dayOfWeekDistribution: [], recencyScore: 0, burstPeriods: [], seasonalPattern: null, firstReviewDate: 'N/A', lastReviewDate: 'N/A', reviewLifespan: 0, growthRate: 0 },
        actions: { priorityIssues: [], recommendedActions: [], suggestedResponses: [], overallRecommendation: 'No reviews available for analysis.', quickWins: [], longTermStrategies: [] },
        competitive: { industryBenchmark: [], strengthsVsCompetitors: [], weaknessesVsCompetitors: [], marketPositioning: 'Unknown' },
        reviewer: { averageReviewsPerReviewer: 0, averagePhotosPerReviewer: 0, topReviewers: [], returningReviewers: 0, reviewerLoyaltyIndicators: [] },
    };
}
