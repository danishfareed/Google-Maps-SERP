/**
 * Runs review analyses: scrape, combine with what earlier runs collected,
 * analyze, and store the outcome in one transaction. A run is either saved
 * completely or not at all, so readers never see half of one.
 */

import { dispatchWebhook } from './webhookDispatcher';
import { prisma } from './prisma';
import { logger } from './logger';
import { analyzeReviews, analyzeRun, isReview, uniqueReviews } from './reviewAnalyzer';
import type { ReviewAnalysisResult } from './reviewAnalyzerTypes';
import { carryForward, dateFromRelative, dedupeReviews, type RatingDistribution, type ScrapedReview } from './reviewParse';
import { describeCount } from './reviewReport';
import { scrapeGoogleReviews, ReviewScrapeError, type ReviewCollection } from './reviewScraper';

export interface StoredCollection extends ReviewCollection {
    /** Reviews first seen in this run. */
    newReviews: number;
    /** Reviews kept from earlier runs because Google did not show them this time. */
    carriedOver: number;
    /** Reviews the report is based on. */
    analyzed: number;
}

/**
 * What Google's profile said at the time of a run. These figures cover every
 * review even when only a few could be read, so they are exact across runs.
 */
export interface ProfileSnapshot {
    runId: string;
    capturedAt: string;
    totalReviews: number;
    averageRating: number;
    ratingDistribution?: RatingDistribution;
    collected: number;
    analyzed: number;
    limited: boolean;
}

/** The report as stored in ReviewAnalysis.analysisData. */
export type StoredReport = ReviewAnalysisResult & { collection?: StoredCollection; snapshots?: ProfileSnapshot[] };

type Log = (msg: string) => void;

const RUNNING = ['PENDING', 'SCRAPING', 'ANALYZING'];
const INSERT_CHUNK = 40;

// ─── Job registry ────────────────────────────────────────────────────────

// Route handlers are bundled separately, so the registry lives on globalThis
const store = globalThis as unknown as { gbpReviewJobs?: Map<string, AbortController> };
const jobs = (store.gbpReviewJobs ??= new Map());

/** Claim an analysis for this process. Null when it is already being worked on. */
export function claimReviewJob(analysisId: string): AbortController | null {
    if (jobs.has(analysisId)) return null;
    const controller = new AbortController();
    jobs.set(analysisId, controller);
    return controller;
}

export function releaseReviewJob(analysisId: string): void {
    jobs.delete(analysisId);
}

export function cancelReviewJob(analysisId: string): void {
    jobs.get(analysisId)?.abort();
}

/**
 * Settle analyses whose process died mid-run. A row that says it is running
 * while no job here is working on it was left behind by a crash or restart.
 */
export async function recoverInterruptedReviews(): Promise<void> {
    const running = await prisma.reviewAnalysis.findMany({
        where: { status: { in: RUNNING } },
        select: { id: true, businessName: true },
    });
    for (const { id, businessName } of running) {
        if (jobs.has(id)) continue;
        await settleFailedRun(id, 'The app was closed before the analysis finished. Run it again to continue.');
        logger.warn(`Recovered an interrupted review analysis: ${businessName}`, 'REVIEWS');
    }
}

/** Fall back to the last saved run if there is one; otherwise mark as failed. */
async function settleFailedRun(analysisId: string, reason: string): Promise<void> {
    const analysis = await prisma.reviewAnalysis.findUnique({
        where: { id: analysisId },
        select: { currentRunId: true, analysisData: true },
    });
    if (!analysis) return;

    const runs = await listReviewRuns(analysisId);
    if (analysis.analysisData && runs.length > 0) {
        const current = runs.some(r => r.runId === analysis.currentRunId) ? analysis.currentRunId : runs[runs.length - 1].runId;
        await prisma.reviewAnalysis.updateMany({
            where: { id: analysisId },
            data: { status: 'COMPLETED', currentRunId: current, error: `Last rerun did not finish, showing the previous run. ${reason}` },
        });
    } else {
        await prisma.reviewAnalysis.updateMany({ where: { id: analysisId }, data: { status: 'FAILED', error: reason } });
    }
}

// ─── Stored runs ─────────────────────────────────────────────────────────

export interface ReviewRun {
    /** Null for reviews saved before runs were recorded. */
    runId: string | null;
    runAt: Date | null;
    /** Reviews the report of this run is based on. */
    reviewCount: number;
    /** Stored rows. Versions before 1.10 also saved duplicates and unreadable fragments. */
    rowCount: number;
}

/** Dates are epoch milliseconds or text, depending on whether Prisma or raw SQL wrote them. */
export function parseStoredDate(value: string | null): Date | null {
    if (!value) return null;
    const date = /^\d+$/.test(value)
        ? new Date(Number(value))
        : new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`);
    return Number.isNaN(date.getTime()) ? null : date;
}

/** Runs of an analysis, oldest first. */
export async function listReviewRuns(analysisId: string): Promise<ReviewRun[]> {
    const rows = await prisma.$queryRaw<{ runId: string | null; runAt: string | null; rowCount: bigint; oldRows: bigint }[]>`
        SELECT runId, CAST(MIN(runAt) AS TEXT) AS runAt, COUNT(*) AS rowCount, COUNT(*) - COUNT(analysisBlob) AS oldRows
        FROM Review WHERE analysisId = ${analysisId}
        GROUP BY runId ORDER BY runId IS NOT NULL, MIN(runAt) ASC`;
    return Promise.all(rows.map(async r => ({
        runId: r.runId,
        // Reviews without a run got their runAt from a later migration, not from the scrape
        runAt: r.runId ? parseStoredDate(r.runAt) : null,
        // Runs saved by this version hold every review once
        reviewCount: r.oldRows ? await countOldRun(analysisId, r.runId) : Number(r.rowCount),
        rowCount: Number(r.rowCount),
    })));
}

// The rows of a saved run never change
const oldRunCounts = new Map<string, number>();

/** Number of reviews in a run whose rows were saved without cleaning. */
export async function countOldRun(analysisId: string, runId: string | null): Promise<number> {
    const key = `${analysisId}|${runId}`;
    let count = oldRunCounts.get(key);
    if (count === undefined) {
        count = uniqueReviews(await loadRunReviews(analysisId, runId, new Date())).length;
        oldRunCounts.set(key, count);
    }
    return count;
}

/** Id of a run outside the database. Reviews saved before runs were recorded have none of their own. */
export const runKey = (analysisId: string, runId: string | null): string => runId ?? `${analysisId}-legacy`;

export function reviewExtras(blob: string | null | undefined): Partial<ScrapedReview> {
    if (!blob) return {};
    try {
        const value = JSON.parse(blob);
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

/** Rows of one run in the shape the analyzer takes. */
export async function loadRunReviews(analysisId: string, runId: string | null, scrapedAt: Date): Promise<ScrapedReview[]> {
    const rows = await prisma.review.findMany({
        where: { analysisId, runId },
        select: {
            reviewerName: true, reviewerUrl: true, reviewImage: true, reviewCount: true, photoCount: true, rating: true,
            text: true, publishedDate: true, responseText: true, responseDate: true, analysisBlob: true,
        },
    });
    return rows.map(({ analysisBlob, ...row }) => {
        const review = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as unknown as ScrapedReview;
        Object.assign(review, reviewExtras(analysisBlob));
        if (!review.publishedAt) {
            review.publishedAt = dateFromRelative(review.publishedDate, scrapedAt)?.toISOString();
            review.publishedAtEstimated = review.publishedAt ? true : undefined;
        }
        review.responseAt ??= dateFromRelative(review.responseDate, scrapedAt)?.toISOString();
        if (!review.carriedOver) review.readAt = scrapedAt.toISOString();
        return review;
    });
}

async function loadKnownReviews(analysisId: string, createdAt: Date, total: number): Promise<ScrapedReview[]> {
    let known: ScrapedReview[] = [];
    // Newest first, so later versions of a review win. Older runs only fill gaps.
    for (const run of (await listReviewRuns(analysisId)).reverse()) {
        const rows = (await loadRunReviews(analysisId, run.runId, run.runAt ?? createdAt)).filter(isReview);
        // Kept or read back then makes no difference to the next run
        known = dedupeReviews([...known, ...rows.map(r => ({ ...r, carriedOver: undefined }))]);
        if (total > 0 && known.length >= total) break;
    }
    return known;
}

/** Report for an earlier run; only the latest run's report is stored. */
export async function analyzeStoredRun(analysisId: string, run: ReviewRun, createdAt: Date, snapshot?: ProfileSnapshot): Promise<ReviewAnalysisResult> {
    const capturedAt = run.runAt ?? createdAt;
    return analyzeReviews(await loadRunReviews(analysisId, run.runId, capturedAt), {
        capturedAt,
        totalReviews: snapshot?.totalReviews,
        ratingDistribution: snapshot?.ratingDistribution,
        limited: snapshot?.limited,
    });
}

export function readReport(analysisData: string | null): Partial<StoredReport> {
    try {
        return JSON.parse(analysisData || '{}') ?? {};
    } catch {
        return {};
    }
}

// ─── Running ─────────────────────────────────────────────────────────────

/**
 * Scrape and analyze a claimed analysis. Settles the record and releases the
 * claim whatever happens; throws so the caller can report the failure.
 */
export async function runReviewJob(analysisId: string, controller: AbortController, log: Log) {
    try {
        return await scrapeAndStore(analysisId, controller.signal, log);
    } catch (error: any) {
        const cancelled = controller.signal.aborted;
        const message = cancelled ? 'The review analysis was cancelled.' : readableError(error);
        if (!cancelled) logger.error(`Review analysis failed: ${message}`, 'REVIEWS', { analysisId });
        await settleFailedRun(analysisId, message).catch((err) => logger.error(`Could not update the failed analysis: ${err.message}`, 'REVIEWS'));
        throw new Error(message);
    } finally {
        releaseReviewJob(analysisId);
    }
}

async function scrapeAndStore(analysisId: string, signal: AbortSignal, log: Log) {
    const analysis = await prisma.reviewAnalysis.findUniqueOrThrow({
        where: { id: analysisId },
        select: {
            businessUrl: true, businessName: true, placeId: true, createdAt: true, analysisData: true,
            totalReviews: true, averageRating: true, currentRunId: true,
        },
    });

    const { business, reviews, collection } = await scrapeGoogleReviews(analysis.businessUrl, log, { signal });
    const runAt = new Date();

    let all = reviews;
    if (!collection.complete) {
        const known = await loadKnownReviews(analysisId, analysis.createdAt, collection.total);
        all = carryForward(reviews, known, runAt);
        const kept = all.length - reviews.length;
        if (kept > 0) log(`Kept ${kept.toLocaleString('en-US')} reviews from earlier runs that Google did not show this time.`);
    }
    if (signal.aborted) throw new ReviewScrapeError('The review analysis was cancelled.', 'ABORTED');

    const businessName = business.name !== 'Unknown Business' ? business.name : analysis.businessName;
    await prisma.reviewAnalysis.update({ where: { id: analysisId }, data: { businessName, status: 'ANALYZING' } });

    log(`Analyzing ${all.length.toLocaleString('en-US')} reviews...`);
    const previousRuns = await listReviewRuns(analysisId);
    const stored: StoredCollection = {
        ...collection,
        newReviews: previousRuns.length === 0 ? reviews.length : await countNew(analysisId, analysis.createdAt, reviews),
        carriedOver: all.length - reviews.length,
        analyzed: all.length,
    };
    const { analysis: report, reviews: scored } = analyzeRun(all, {
        capturedAt: runAt,
        businessName,
        totalReviews: collection.total,
        ratingDistribution: collection.ratingDistribution,
        limited: collection.limited,
    });

    const taken = new Set(previousRuns.map(r => r.runId));
    let n = previousRuns.length;
    while (taken.has(`${analysisId}-run${n}`)) n++;
    const runId = `${analysisId}-run${n}`;

    const snapshots = readReport(analysis.analysisData).snapshots ?? [];
    // The record holds Google's figures of the previous run and is about to be overwritten
    const previous = previousRuns.find(r => r.runId === analysis.currentRunId) ?? previousRuns.at(-1);
    if (previous && !snapshots.some(s => s.runId === runKey(analysisId, previous.runId))) {
        snapshots.push({
            runId: runKey(analysisId, previous.runId),
            capturedAt: (previous.runAt ?? analysis.createdAt).toISOString(),
            totalReviews: analysis.totalReviews,
            averageRating: analysis.averageRating,
            collected: previous.reviewCount,
            analyzed: previous.reviewCount,
            limited: false,
        });
    }
    const snapshot: ProfileSnapshot = {
        runId,
        capturedAt: runAt.toISOString(),
        totalReviews: collection.total,
        averageRating: business.averageRating,
        ratingDistribution: collection.ratingDistribution,
        collected: collection.collected,
        analyzed: all.length,
        limited: collection.limited,
    };
    const saved: StoredReport = { ...report, collection: stored, snapshots: [...snapshots, snapshot] };

    const rows = scored.map((r, i) => [
        `${runId}-${i}`, analysisId, runId, runAt.toISOString(),
        r.reviewerName || 'Anonymous', r.reviewerUrl ?? null, r.reviewImage ?? null,
        r.reviewCount ?? null, r.photoCount ?? null, r.rating,
        r.text ?? null, r.publishedDate ?? null, r.responseText ?? null, r.responseDate ?? null,
        r.sentimentScore, r.sentimentLabel, r.isLikelyFake ? 1 : 0, r.fakeScore, extrasJson(r),
    ]);

    log('Saving results...');
    await prisma.$transaction([
        ...chunk(rows, INSERT_CHUNK).map(part => prisma.$executeRawUnsafe(
            `INSERT INTO Review (id, analysisId, runId, runAt, reviewerName, reviewerUrl, reviewImage, reviewCount, photoCount, rating, text, publishedDate, responseText, responseDate, sentimentScore, sentimentLabel, isLikelyFake, fakeScore, analysisBlob)
             VALUES ${part.map(row => `(${row.map(() => '?').join(', ')})`).join(', ')}`,
            ...part.flat(),
        )),
        prisma.reviewAnalysis.update({
            where: { id: analysisId },
            data: {
                totalReviews: collection.total,
                averageRating: business.averageRating,
                placeId: business.placeId ?? analysis.placeId,
                currentRunId: runId,
                analysisData: JSON.stringify(saved),
                status: 'COMPLETED',
                error: null,
            },
        }),
    ]);

    void dispatchWebhook('REVIEW_COMPLETE', {
        analysisId, runId, businessName,
        averageRating: business.averageRating,
        totalReviews: collection.total,
        collectedReviews: scored.length,
    });

    return {
        id: analysisId,
        businessName,
        totalReviews: collection.total,
        averageRating: business.averageRating,
        status: 'COMPLETED',
        collectedReviews: scored.length,
        collection: stored,
    };
}

async function countNew(analysisId: string, createdAt: Date, fresh: ScrapedReview[]): Promise<number> {
    return carryForward(await loadKnownReviews(analysisId, createdAt, 0), fresh).filter(r => r.carriedOver).length;
}

function extrasJson(r: ScrapedReview): string {
    const { reviewId, publishedAt, publishedAtEstimated, editedAt, responseAt, language, originalText, originalResponse, attachedPhotos, carriedOver, readAt } = r;
    return JSON.stringify({ reviewId, publishedAt, publishedAtEstimated, editedAt, responseAt, language, originalText, originalResponse, attachedPhotos, carriedOver, readAt });
}

function readableError(error: any): string {
    if (error instanceof ReviewScrapeError) return error.message;
    return String(error?.message || error || 'Unknown error').split('\n')[0];
}

function chunk<T>(items: T[], size: number): T[][] {
    const parts: T[][] = [];
    for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
    return parts;
}

// ─── Progress stream ─────────────────────────────────────────────────────

/**
 * Server-sent events read by the terminal widget: `{ msg, type }` lines, then
 * `{ result, type: 'complete' }`. Once the client is gone everything becomes a
 * no-op, so work in the background carries on undisturbed.
 */
export function openProgressStream() {
    const encoder = new TextEncoder();
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({
        start(c) { controller = c; },
        cancel() { controller = null; },
    });
    const send = (event: object) => {
        try {
            controller?.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
            controller = null;
        }
    };
    return {
        log(msg: string, type: 'info' | 'error' | 'success' = 'info') { send({ msg, type }); },
        complete(result: unknown) { send({ result, type: 'complete' }); },
        end() {
            try { controller?.close(); } catch { /* already closed by the client */ }
            controller = null;
        },
        respond(status = 200): Response {
            return new Response(body, {
                status,
                headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive' },
            });
        },
    };
}

/** A refusal in the same event format, so the terminal widget can show it. */
export function progressError(message: string, status: number): Response {
    const stream = openProgressStream();
    stream.log(message, 'error');
    stream.end();
    return stream.respond(status);
}

/** Run a claimed job detached from the request and stream its progress. */
export function streamReviewJob(analysisId: string, controller: AbortController, intro: string): Response {
    const stream = openProgressStream();
    stream.log(intro);
    void (async () => {
        try {
            const result = await runReviewJob(analysisId, controller, (msg) => stream.log(msg));
            const { carriedOver } = result.collection;
            const parts = carriedOver ? `: ${(result.collectedReviews - carriedOver).toLocaleString('en-US')} read now, ${carriedOver.toLocaleString('en-US')} kept from earlier runs` : '';
            stream.log(`Analysis complete. The report covers ${describeCount(result.collectedReviews, result.totalReviews, carriedOver)}${parts}.`, 'success');
            stream.complete(result);
        } catch (error: any) {
            stream.log(`Error: ${error.message}`, 'error');
        } finally {
            stream.end();
        }
    })();
    return stream.respond();
}
