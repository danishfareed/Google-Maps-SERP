/**
 * reviewReport.ts
 *
 * Turns the response of GET /api/reviews/[id] into the report that the page and every
 * export show. The analysis is computed from the stored reviews of the selected run, so
 * all of them always describe the same reviews.
 */

import { analyzeRun, type ReviewScores } from './reviewAnalyzer';
import { summarizeStars } from './reviewAnalyzerCompute';
import type { ReviewAnalysisResult } from './reviewAnalyzerTypes';
import { resolveReviewAge } from './reviewDates';
import type { RatingDistribution, ScrapedReview } from './reviewParse';

export interface ReviewCollectionInfo {
    collected: number;
    total: number;
    limited?: boolean;
    message?: string;
    capturedAt?: string;
    ratingDistribution?: RatingDistribution;
    topics?: { label: string; count: number }[];
    newReviews?: number;
    carriedOver?: number;
}

export interface ReviewRunInfo {
    runId: string;
    runAt: string;
    reviewCount: number;
    label: string;
}

/** What the Google profile showed when a run was made. */
export interface ProfileSnapshotInfo {
    runId: string;
    capturedAt: string;
    totalReviews: number;
    averageRating: number;
    ratingDistribution?: RatingDistribution;
    limited?: boolean;
}

/** Response of GET /api/reviews/[id]. */
export interface ReviewAnalysisDetail {
    id: string;
    businessName: string;
    businessUrl: string;
    totalReviews: number;
    averageRating: number;
    status: string;
    error?: string | null;
    createdAt: string;
    reviews: (ScrapedReview & { id: string })[];
    runs: ReviewRunInfo[];
    activeRunId: string | null;
    collection: ReviewCollectionInfo | null;
    snapshots?: ProfileSnapshotInfo[];
}

export type ReportReview = ScrapedReview & ReviewScores & { id: string };

/** Difference between the Google profile at this run and at the run before it. */
export interface ProfileChange {
    since: string;
    reviews: number;
    averageBefore: number;
    averageNow: number;
    byStars: { rating: number; change: number }[];
}

export interface ReviewReport {
    id: string;
    businessName: string;
    businessUrl: string;
    /** Rating and review count shown on the Google profile. */
    googleRating: number | null;
    googleTotal: number | null;
    /** Null when this is the first run that recorded the profile. */
    change: ProfileChange | null;
    capturedAt: string;
    analysis: ReviewAnalysisResult;
    reviews: ReportReview[];
    /** Topics Google itself lists for the profile. */
    topics: { label: string; count: number }[];
}

export function buildReviewReport(detail: ReviewAnalysisDetail): ReviewReport {
    const { collection } = detail;
    const run = detail.runs?.find(r => r.runId === detail.activeRunId);
    const snapshots = detail.snapshots ?? [];
    const position = snapshots.findIndex(s => s.runId === detail.activeRunId);
    const profile = position >= 0 ? snapshots[position] : undefined;
    const googleRating = profile?.averageRating || detail.averageRating;
    const capturedAt = collection?.capturedAt ?? profile?.capturedAt ?? run?.runAt ?? detail.createdAt;
    const { analysis, reviews } = analyzeRun(detail.reviews || [], {
        capturedAt,
        businessName: detail.businessName,
        totalReviews: collection?.total || profile?.totalReviews || detail.totalReviews,
        ratingDistribution: collection?.ratingDistribution ?? profile?.ratingDistribution,
        limited: collection?.limited ?? profile?.limited,
    });
    return {
        id: detail.id,
        businessName: detail.businessName,
        businessUrl: detail.businessUrl,
        googleRating: googleRating > 0 ? googleRating : null,
        googleTotal: analysis.coverage?.total ?? null,
        change: position > 0 ? compareProfiles(snapshots[position - 1], snapshots[position]) : null,
        capturedAt,
        analysis,
        reviews,
        topics: collection?.topics ?? [],
    };
}

function compareProfiles(before: ProfileSnapshotInfo, now: ProfileSnapshotInfo): ProfileChange | null {
    if (!(before.totalReviews > 0 && now.totalReviews > 0)) return null;
    const oldStars = before.ratingDistribution;
    const newStars = now.ratingDistribution;
    const change = { since: before.capturedAt, reviews: now.totalReviews - before.totalReviews };
    if (!oldStars || !newStars) return { ...change, averageBefore: before.averageRating, averageNow: now.averageRating, byStars: [] };
    return {
        ...change,
        averageBefore: summarizeStars(oldStars, true).average,
        averageNow: summarizeStars(newStars, true).average,
        byStars: ([5, 4, 3, 2, 1] as const).map(rating => ({ rating, change: newStars[rating] - oldStars[rating] })).filter(s => s.change !== 0),
    };
}

/** "+12 reviews (5★ +10, 1★ +2), average 4.31 to 4.35" */
export function describeChange({ reviews, byStars, averageBefore, averageNow }: ProfileChange): string {
    const perStar = byStars.map(s => `${s.rating}★ ${formatSigned(s.change)}`).join(', ');
    const count = reviews === 0 ? 'the same number of reviews' : `${formatSigned(reviews)} review${Math.abs(reviews) === 1 ? '' : 's'}`;
    const [before, now] = [averageBefore, averageNow].map(value => value.toFixed(byStars.length ? 2 : 1));
    return `${count}${perStar ? ` (${perStar})` : ''}, average ${before === now ? `unchanged at ${now}` : `${before} to ${now}`}`;
}

/** Best known date of a review and how precise it is. */
export function reviewDate(review: ScrapedReview, capturedAt: string): { date: Date; precision: 'exact' | 'day' | 'week' | 'month' | 'year' } | null {
    const age = resolveReviewAge(review, new Date(capturedAt));
    if (!age) return null;
    return { date: age.estimated, precision: review.publishedAt && !review.publishedAtEstimated ? 'exact' : age.precision };
}

export function newestFirst(reviews: ReportReview[], capturedAt: string): ReportReview[] {
    const time = new Map(reviews.map(r => [r, reviewDate(r, capturedAt)?.date.getTime() ?? 0]));
    return [...reviews].sort((a, b) => time.get(b)! - time.get(a)!);
}

export const countReviews = (count: number): string => `${count.toLocaleString('en-US')} review${count === 1 ? '' : 's'}`;

/** "1,020 of 1,799 reviews (56.7%)", or just the count when all of them were read. */
export function describeBasis(report: ReviewReport): string {
    const { coverage } = report.analysis;
    const collected = coverage?.collected ?? report.reviews.length;
    if (!coverage?.total || coverage.total <= collected) return countReviews(collected);
    return `${collected.toLocaleString('en-US')} of ${coverage.total.toLocaleString('en-US')} reviews (${coverage.percentage}%)`;
}

/** Figures that depend on when reviews came in; unknown when Google showed only a selection of them. */
export function reviewFlow({ analysis: { coverage, ratings, temporal } }: ReviewReport): { perMonth: number | null; freshness: number | null; busiestMonth: string | null; weightedRating: number | null } {
    return coverage?.isSelection
        ? { perMonth: null, freshness: null, busiestMonth: null, weightedRating: null }
        : { perMonth: ratings.ratingVelocity, freshness: temporal.recencyScore, busiestMonth: temporal.busiestMonth, weightedRating: ratings.weightedRating };
}

export const formatPercent = (value: number | null | undefined): string => value == null ? 'N/A' : `${value}%`;
export const formatSigned = (value: number): string => value > 0 ? `+${value}` : `${value}`;
export const stars = (rating: number): string => '★'.repeat(rating) + '☆'.repeat(5 - rating);
