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
    /** The latest saved run. `totalReviews` and `averageRating` are Google's figures of this run. */
    currentRunId?: string | null;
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
    /** Rating and review count the Google profile showed at this run, null when they were not recorded. */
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
    // The figures on the record itself belong to the latest run and must not be shown for an older one
    const latest = detail.activeRunId === (detail.currentRunId ?? null) ? detail : undefined;
    const googleRating = profile?.averageRating || latest?.averageRating || 0;
    const capturedAt = collection?.capturedAt ?? profile?.capturedAt ?? run?.runAt ?? detail.createdAt;
    const { analysis, reviews } = analyzeRun(detail.reviews || [], {
        capturedAt,
        businessName: detail.businessName,
        totalReviews: collection?.total || profile?.totalReviews || latest?.totalReviews,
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
export const longDate = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

/** "269 of 306 reviews", or just the count when all of them are there. */
export function describeCount(collected: number, total: number | null | undefined, kept = 0): string {
    if (!total) return `${countReviews(collected)} (Google's total was not recorded)`;
    if (total > collected) return `${collected.toLocaleString('en-US')} of ${countReviews(total)}`;
    if (total === collected) return countReviews(collected);
    return `${countReviews(collected)} (Google ${kept ? `now shows ${total.toLocaleString('en-US')}, so some have been removed` : `counts ${total.toLocaleString('en-US')}`})`;
}

/** "1,020 of 1,799 reviews (56.7%)" */
export function describeBasis(report: ReviewReport): string {
    const { coverage } = report.analysis;
    const collected = coverage?.collected ?? report.reviews.length;
    const count = describeCount(collected, coverage?.total, coverage?.kept);
    return coverage?.total && coverage.total > collected ? `${count} (${coverage.percentage}%)` : count;
}

/** How many reviews of a report were read in its run and how many come from earlier ones. */
export function readingCounts({ analysis: { coverage }, reviews }: ReviewReport): { now: number; kept: number } {
    const kept = coverage?.kept ?? 0;
    return { now: (coverage?.collected ?? reviews.length) - kept, kept };
}

/** "read on December 22, 2026", or which part was read then and which part earlier. */
export function describeReading(report: ReviewReport): string {
    const { now, kept } = readingCounts(report);
    const readOn = `read on ${longDate(report.capturedAt)}`;
    if (!kept) return readOn;
    const lastRead = describeLastRead(report);
    return `${now.toLocaleString('en-US')} ${readOn}, ${kept.toLocaleString('en-US')} kept from earlier runs${lastRead && ` (${lastRead})`}`;
}

/** "last read February 16, 2026", or the range when the kept reviews come from several runs. */
function describeLastRead({ analysis: { coverage } }: ReviewReport): string {
    if (!coverage?.keptReadAt) return '';
    const [oldest, newest] = [coverage.keptReadAt.oldest, coverage.keptReadAt.newest].map(longDate);
    return oldest === newest ? `last read ${newest}` : `last read between ${oldest} and ${newest}`;
}

/** What the reply figures are based on; null when every review was read in this run. */
export function describeReplyBasis(report: ReviewReport): string | null {
    const { now, kept } = readingCounts(report);
    if (!kept) return null;
    const lastRead = describeLastRead(report);
    const negatives = report.analysis.responses.keptWithoutReply ?? 0;
    return `Based on the ${countReviews(now)} read on ${longDate(report.capturedAt)}. The other ${kept.toLocaleString('en-US')} ${kept === 1 ? 'was' : 'were'} ${lastRead || 'read in earlier runs'}, and the owner may have replied since.`
        + (negatives ? ` ${negatives.toLocaleString('en-US')} negative ${negatives === 1 ? 'review' : 'reviews'} among them had no reply at that time.` : '');
}

/** When the text and the owner reply of a review were last read. Null when an older version did not record it. */
export const lastReadAt = (review: ScrapedReview, capturedAt: string): string | null => review.carriedOver ? review.readAt ?? null : capturedAt;

/** Figures that depend on when reviews came in; unknown when Google showed only a selection of them. */
export function reviewFlow({ analysis: { coverage, ratings, temporal } }: ReviewReport): { perMonth: number | null; freshness: number | null; busiestMonth: string | null; weightedRating: number | null } {
    return coverage?.isSelection
        ? { perMonth: null, freshness: null, busiestMonth: null, weightedRating: null }
        : { perMonth: ratings.ratingVelocity, freshness: temporal.recencyScore, busiestMonth: temporal.busiestMonth, weightedRating: ratings.weightedRating };
}

export const formatPercent = (value: number | null | undefined): string => value == null ? 'N/A' : `${value}%`;
export const formatSigned = (value: number): string => value > 0 ? `+${value}` : `${value}`;
export const stars = (rating: number): string => '★'.repeat(rating) + '☆'.repeat(5 - rating);
