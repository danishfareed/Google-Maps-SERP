/**
 * reviewAnalyzerTypes.ts — All type definitions for the deep analysis engine.
 */

export interface ReviewCoverage {
    collected: number;                 // reviews behind every metric (after cleaning)
    total: number | null;              // review count shown by Google, null when unknown
    percentage: number | null;
    isPartial: boolean;                // a meaningful share of the reviews is missing
    isSelection?: boolean;             // Google chose which reviews to show: no conclusions about volume over time
    duplicatesRemoved: number;
    unreadableRemoved: number;         // rows that were not reviews (scraper noise)
    undated: number;                   // reviews without a usable date
    withText: number;
    kept?: number;                     // reviews from earlier runs that this run could not see
    keptReadAt?: { oldest: string; newest: string } | null;  // when the kept reviews were last read from Google
    confidence: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';
    ratingSource?: 'google' | 'collected'; // star figures: Google's counts for all reviews, or the collected ones
    capturedAt: string;                // the moment all relative dates refer to
}

export interface ReviewAnalysisResult {
    coverage?: ReviewCoverage;         // absent on analyses stored by older versions
    overview: OverviewMetrics;
    sentiment: SentimentMetrics;
    ratings: RatingMetrics;
    responses: ResponseMetrics;
    legitimacy: LegitimacyMetrics;
    content: ContentMetrics;
    temporal: TemporalMetrics;
    actions: ActionMetrics;
    competitive: CompetitiveMetrics;
    reviewer: ReviewerMetrics;
}

export interface OverviewMetrics {
    healthScore: number;
    totalReviews: number;
    averageRating: number;
    ratingMedian: number;
    sentimentScore: number;
    responseRate: number;
    fakeReviewPercentage: number;
    strengthsSummary: string[];
    weaknessesSummary: string[];
    riskAlerts: string[];
    gradeLabel: string;
    netPromoterScore: number;          // -100 to 100, estimated: 5★ promoters minus 1-3★ detractors
    customerSatisfactionIndex: number; // 0-100
    reviewAuthenticityScore: number;   // 0-100
    engagementScore: number;           // 0-100
    reputationMomentum: string;        // RISING, FALLING, STABLE, UNKNOWN
}

export interface SentimentMetrics {
    overallScore: number;
    overallLabel: string;
    positiveCount: number;
    negativeCount: number;
    neutralCount: number;
    mixedCount: number;
    averagePositiveIntensity: number;
    averageNegativeIntensity: number;
    sentimentTrend: { period: string; score: number }[];
    mostPositiveReview: { text: string; score: number; reviewer: string } | null;
    mostNegativeReview: { text: string; score: number; reviewer: string } | null;
    emotionBreakdown: { emotion: string; count: number; percentage: number }[];
    sentimentByRating: { rating: number; avgSentiment: number }[];
    ratingTextAlignment: number;       // 0-100 how well ratings match text sentiment
    sarcasmSuspectCount: number;       // reviews whose words point the opposite way to the stars
    aspectSentiments: { aspect: string; positive: number; negative: number; neutral: number; reviewIndexes?: number[] }[];
    textReviewCount?: number;          // reviews the sentiment was read from; the rest rely on stars only
    otherLanguageCount?: number;       // text the lexicon does not cover, judged by stars
}

export interface RatingMetrics {
    distribution: { rating: number; count: number; percentage: number }[];
    standardDeviation: number;
    ratingTrend: { period: string; avgRating: number; count: number }[];
    ratingVelocity: number;
    improvingOrDeclining: string;      // IMPROVING, DECLINING, STABLE, NOT ENOUGH DATA
    fiveStarRatio: number;
    oneStarRatio: number;
    polarizationIndex: number;         // 0 = agreement, 1 = evenly split between 1-2★ and 4-5★
    recentVsOverallDelta: number;
    anomalyPeriods: { period: string; reason: string }[];
    weightedRating: number;            // recency-weighted
    bayesianAverage: number;           // Bayesian average (IMDB formula)
    ratingEntropy: number;             // information entropy of distribution
}

/** Based only on reviews read in this run: an older reading cannot tell whether the owner has replied since. */
export interface ResponseMetrics {
    basis?: number;                    // reviews read in this run
    keptWithoutReply?: number;         // kept 1-2★ reviews that had no reply when they were last read
    totalResponses: number;
    responseRate: number;
    responseRateNegative: number | null;  // null when there are no such reviews
    responseRatePositive: number | null;
    averageResponseLength: number;
    templateDetectionRate: number;
    empathyScore: number | null;          // share of replies to 1-3★ reviews that apologise or acknowledge
    resolutionLanguageRate: number | null;
    defensiveLanguageRate: number | null;
    personalizedRate: number;
    respondedByRating: { rating: number; responseRate: number; count?: number }[];
    unrespondedNegatives: { reviewer: string; text: string; rating: number; date: string }[];
    averageResponseTime: string;       // estimated
    responseQualityScore: number | null;  // 0-100 overall quality, null without replies
    negativeReviewCount?: number;
}

export interface LegitimacyMetrics {
    overallTrustScore: number;
    totalSuspicious: number;
    suspiciousPercentage: number;
    noProfileReviewers: number;
    oneReviewOnly: number;
    oneReviewPercentage: number;
    lowEffortReviews: number;
    lowEffortPercentage: number;
    ratingOnlyReviews: number;
    ratingOnlyPercentage: number;
    photolessReviewers: number;        // of the reviewers whose profile data is known
    photolessPercentage: number;
    velocitySpikes: { period: string; count: number; normal: number }[];
    suspiciousPatterns: string[];
    fakeScoreDistribution: { range: string; count: number }[];
    topSuspiciousReviews: { reviewer: string; rating: number; text: string; score: number; reasons: string[] }[];
    reviewerDiversityIndex: number;    // 0-1 Shannon diversity
    duplicateContentCount: number;
    averageReviewerExperience: number; // avg review count of reviewers
}

export interface ContentMetrics {
    topKeywords: { word: string; count: number; sentiment: string }[];   // count = reviews that mention it
    topPhrases: { phrase: string; count: number }[];
    complaintThemes: { theme: string; count: number; examples: string[]; reviewIndexes?: number[] }[];
    praiseThemes: { theme: string; count: number; examples: string[]; reviewIndexes?: number[] }[];
    averageWordCount: number;
    medianWordCount: number;
    longReviewsCount: number;
    shortReviewsCount: number;
    languageQualityScore: number;
    questionCount: number;
    emojiUsageRate: number;
    mentionedStaff: string[];
    staffMentions?: { name: string; count: number; avgRating: number }[];
    readabilityScore: number;          // Flesch-Kincaid
    averageSentenceLength: number;
    uniqueWordRatio: number;           // vocabulary diversity
    trigrams: { phrase: string; count: number }[];
    servicesMentioned: { service: string; count: number; sentiment: string }[];
    competitorMentions: string[];
}

export interface TemporalMetrics {
    reviewsPerMonth: { month: string; count: number; avgRating?: number | null; incomplete?: boolean }[];  // last 12 months
    reviewsPerYear?: { period: string; count: number; avgRating: number | null }[];
    averageReviewsPerMonth: number;
    busiestMonth: string;
    slowestMonth: string;
    longestGap: { start: string; end: string; days: number } | null;
    recentTrend: string;
    dayOfWeekDistribution: { day: string; count: number }[];  // needs exact dates, empty when Google gave only relative ones
    recencyScore: number;
    burstPeriods: { period: string; count: number; avgMonthly: number }[];
    seasonalPattern: string | null;    // null without a clear pattern in two years of exact dates
    firstReviewDate: string;
    lastReviewDate: string;
    reviewLifespan: number;            // months
    growthRate: number;                // % change, last 3 months vs the 3 before
    datedReviews?: number;
}

export interface ActionMetrics {
    priorityIssues: { issue: string; severity: string; evidence: string; suggestion: string }[];
    recommendedActions: { action: string; priority: string; impact: string }[];
    suggestedResponses: { reviewerName: string; reviewText: string; rating: number; sentiment: string; suggestedResponse: string }[];
    overallRecommendation: string;
    quickWins: string[];
    longTermStrategies: string[];
}

export interface CompetitiveMetrics {
    industryBenchmark: { metric: string; yours: number; benchmark: number; verdict: string }[];  // recommended targets, not measured averages
    strengthsVsCompetitors: string[];
    weaknessesVsCompetitors: string[];
    marketPositioning: string;
}

export interface ReviewerMetrics {
    averageReviewsPerReviewer: number;
    averagePhotosPerReviewer: number;
    topReviewers: { name: string; reviewCount: number; avgRating: number }[];  // by reviews written on Google; avgRating = stars given here
    returningReviewers: number;        // reviewers who updated reviews
    reviewerLoyaltyIndicators: string[];
}
