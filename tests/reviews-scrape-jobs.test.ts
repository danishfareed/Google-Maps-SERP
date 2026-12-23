import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const cleanup = await vi.hoisted(async () => (await import('./fixtures/engine/db')).useTemporaryDatabase());
const google = vi.hoisted(() => ({
    scrape: (async () => { throw new Error('not set'); }) as (url: string, log: (m: string) => void, o: { signal: AbortSignal }) => Promise<any>,
    preview: (async () => { throw new Error('not set'); }) as () => Promise<any>,
}));
vi.mock('@/lib/reviewScraper', async (original) => ({
    ...await original<typeof import('@/lib/reviewScraper')>(),
    scrapeGoogleReviews: (url: string, log: (m: string) => void, options: { signal: AbortSignal }) => google.scrape(url, log, options),
    previewGoogleBusiness: () => google.preview(),
}));

import { BrowserMissingError } from '@/lib/browser';
import { prisma } from '@/lib/prisma';
import { buildReviewReport, describeBasis } from '@/lib/reviewReport';
import { createTables } from './fixtures/engine/db';
import { ReviewScrapeError, type CollectionStop, type ScrapedReview } from '@/lib/reviewScraper';
import { GET as listAnalyses, POST as startAnalysis } from '@/app/api/reviews/route';
import { DELETE as deleteAnalysis, GET as getAnalysis } from '@/app/api/reviews/[id]/route';
import { POST as rerunAnalysis } from '@/app/api/reviews/[id]/rerun/route';
import { POST as preview } from '@/app/api/reviews/preview/route';

const URL_ = 'https://www.google.com/maps/place/Test+Cafe/data=!4m2!3m1!1s0x1:0x2';
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown) => startAnalysis(new Request('http://localhost/api/reviews', { method: 'POST', body: JSON.stringify(body) }));
const rerun = (id: string) => rerunAnalysis(new Request('http://localhost'), params(id));
const get = async (id: string, query = '') => (await getAnalysis(new Request(`http://localhost/api/reviews/${id}${query}`), params(id))).json();
const row = (id: string) => prisma.reviewAnalysis.findUniqueOrThrow({ where: { id } });
const until = async (done: () => Promise<boolean>) => { for (let i = 0; i < 200 && !await done(); i++) await new Promise(r => setTimeout(r, 10)); };

async function events(res: Response): Promise<any[]> {
    return (await res.text()).split('\n\n').filter(Boolean).map(e => JSON.parse(e.replace(/^data: /, '')));
}

const review = (n: number, extra: Partial<ScrapedReview> = {}): ScrapedReview => ({
    reviewId: `ChZDSUhNMG9nS0VJQ0Fn${n}`, reviewerName: `Person ${n}`, reviewerUrl: `https://www.google.com/maps/contrib/${1000 + n}?hl=en`,
    rating: 5, text: `Lovely coffee and friendly staff, visit number ${n}`, publishedDate: 'a month ago', publishedAt: '2026-11-01T10:00:00.000Z', reviewCount: 12, photoCount: 3, ...extra,
});
const many = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => review(from + i));

function served(reviews: ScrapedReview[], total: number, reason: CollectionStop) {
    return {
        business: { name: 'Test Cafe', averageRating: 4.5, totalReviews: total, placeId: 'ChIJ5b6jc0dRwokRKzPUHYFZjaA' },
        reviews,
        collection: {
            collected: reviews.length, total, complete: reason === 'COMPLETE', limited: reason === 'SIGN_IN_REQUIRED', reason,
            message: `Collected ${reviews.length} of ${total}`, capturedAt: new Date().toISOString(), ratingDistribution: undefined,
        },
    };
}

/** An analysis as versions before run tracking stored it. */
async function legacyAnalysis(count: number) {
    const { id } = await prisma.reviewAnalysis.create({
        data: { businessName: 'Test Cafe', businessUrl: URL_, status: 'COMPLETED', totalReviews: count, analysisData: '{"overview":{}}', createdAt: new Date('2026-02-12T00:00:00Z') },
    });
    await prisma.review.createMany({
        data: many(0, count).map((r, i) => ({ id: `${id}-${i}`, analysisId: id, reviewerName: r.reviewerName, reviewerUrl: `https://www.google.com/maps/contrib/${1000 + i}/reviews?hl=en`, rating: 4, text: r.text, publishedDate: '2 weeks ago' })),
    });
    return id;
}

beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => { });
    await createTables(prisma);
});
afterAll(async () => {
    await prisma.$disconnect();
    cleanup();
});
beforeEach(async () => { await prisma.reviewAnalysis.deleteMany(); });

describe('starting an analysis', () => {
    it('stores the reviews and tells how many of how many it has', async () => {
        google.scrape = async (_url, log) => { log('Working...'); return served(many(0, 5), 613, 'SIGN_IN_REQUIRED'); };
        const res = await post({ url: URL_ });
        expect(res.headers.get('content-type')).toBe('text/event-stream');
        const seen = await events(res);
        expect(seen[0]).toEqual({ msg: 'Starting review analysis for "Test Cafe"...', type: 'info' });
        expect(seen).toContainEqual({ msg: 'Working...', type: 'info' });
        expect(seen.at(-2)).toEqual({ msg: 'Analysis complete. The report covers 5 of 613 reviews.', type: 'success' });
        expect(seen.at(-1)).toMatchObject({ type: 'complete', result: { businessName: 'Test Cafe', collectedReviews: 5, totalReviews: 613 } });

        const [listed] = await (await listAnalyses()).json();
        expect(listed).toMatchObject({ status: 'COMPLETED', error: null, totalReviews: 613, collectedReviews: 5, runCount: 1, collection: { limited: true, newReviews: 5, carriedOver: 0, analyzed: 5 } });

        const detail = await get(listed.id);
        expect(detail).toMatchObject({ placeId: 'ChIJ5b6jc0dRwokRKzPUHYFZjaA', activeRunId: detail.currentRunId, collectedReviews: 5 });
        expect(detail.reviews).toHaveLength(5);
        expect(detail.reviews[0]).toMatchObject({ rating: 5, publishedAt: '2026-11-01T10:00:00.000Z', isLikelyFake: false });
        expect(detail.reviews[0].sentimentLabel).toBeTruthy();
        expect(JSON.parse(detail.analysisData).overview.totalReviews).toBe(5);
    });

    it('refuses anything that is not a Google Maps link, without creating a record', async () => {
        for (const body of [{}, { url: 'https://evil.com/maps/place/x' }, { url: 5 }]) {
            const res = await post(body);
            expect(res.status).toBe(400);
            expect((await events(res))[0].type).toBe('error');
        }
        expect(await prisma.reviewAnalysis.count()).toBe(0);
    });

    it('marks a first run that fails as failed, with the reason', async () => {
        google.scrape = async () => { throw new ReviewScrapeError('No reviews yet', 'NO_REVIEWS'); };
        const seen = await events(await post({ url: URL_ }));
        expect(seen.at(-1)).toEqual({ msg: 'Error: No reviews yet', type: 'error' });
        expect(await prisma.reviewAnalysis.findFirst()).toMatchObject({ status: 'FAILED', error: 'No reviews yet' });
    });

    it('finishes in the background when the client disconnects', async () => {
        let gone = () => { };
        const disconnected = new Promise<void>(r => { gone = r; });
        google.scrape = async (_url, log) => {
            await disconnected;
            for (let i = 0; i < 50; i++) log(`step ${i}`);
            return served(many(0, 3), 3, 'COMPLETE');
        };
        const res = await post({ url: URL_ });
        const reader = res.body!.getReader();
        await reader.read();
        await reader.cancel();
        gone();
        const { id } = await prisma.reviewAnalysis.findFirstOrThrow();
        await until(async () => (await row(id)).status === 'COMPLETED');
        expect(await row(id)).toMatchObject({ status: 'COMPLETED', totalReviews: 3 });
        expect(await prisma.review.count({ where: { analysisId: id } })).toBe(3);
    });
});

describe('running again', () => {
    it('builds on earlier runs when Google shows only a few reviews', async () => {
        const id = await legacyAnalysis(40);
        google.scrape = async () => served([review(3, { text: 'Changed my mind, still great coffee here' }), review(99)], 45, 'SIGN_IN_REQUIRED');
        await events(await rerun(id));

        const detail = await get(id);
        expect(detail).toMatchObject({ status: 'COMPLETED', collectedReviews: 41, collection: { newReviews: 1, carriedOver: 39, analyzed: 41 } });
        expect(detail.runs.map((r: any) => r.reviewCount)).toEqual([40, 41]);
        expect(detail.reviews.filter((r: any) => r.reviewerName === 'Person 3')).toHaveLength(1);
        expect(detail.reviews.find((r: any) => r.reviewerName === 'Person 3')).toMatchObject({ text: 'Changed my mind, still great coffee here', rating: 5 });
        const kept = detail.reviews.find((r: any) => r.reviewerName === 'Person 7');
        expect(kept.carriedOver).toBe(true);
        expect(kept.publishedDate).toMatch(/month|year/);

        const earlier = await get(id, `?runId=${id}-legacy`);
        expect(earlier).toMatchObject({ activeRunId: `${id}-legacy`, collectedReviews: 40, collection: null });
        expect(JSON.parse(earlier.analysisData).overview).toMatchObject({ totalReviews: 40, averageRating: 4 });
        expect(JSON.parse(detail.analysisData).overview.totalReviews).toBe(41);
    });

    it('records the exact profile figures of every run', async () => {
        const id = await legacyAnalysis(3);
        const dist = (five: number) => ({ 1: 2, 2: 0, 3: 0, 4: 3, 5: five });
        for (const five of [40, 44]) {
            const result = served(many(0, 5), 5 + five, 'SIGN_IN_REQUIRED');
            google.scrape = async () => ({ ...result, collection: { ...result.collection, ratingDistribution: dist(five) } });
            await events(await rerun(id));
        }
        const detail = await get(id);
        expect(detail.snapshots.map((s: any) => [s.runId, s.totalReviews, s.ratingDistribution?.[5]])).toEqual([[`${id}-legacy`, 3, undefined], [`${id}-run1`, 45, 40], [`${id}-run2`, 49, 44]]);

        const report = JSON.parse(detail.analysisData);
        expect(report.coverage).toMatchObject({ collected: 5, total: 49, isPartial: true });
        expect(report.ratings.distribution.find((d: any) => d.rating === 1).count).toBe(2);
        const earlier = JSON.parse((await get(id, `?runId=${id}-run1`)).analysisData);
        expect(earlier.coverage.total).toBe(45);
        expect(earlier.ratings.distribution.find((d: any) => d.rating === 5).count).toBe(40);
    });

    it("keeps Google's figures of an analysis from an older version when it is run again", async () => {
        const id = await legacyAnalysis(4);
        await prisma.reviewAnalysis.update({ where: { id }, data: { totalReviews: 286, averageRating: 4.7 } });
        google.scrape = async () => served([review(99)], 306, 'SIGN_IN_REQUIRED');
        await events(await rerun(id));

        const before = buildReviewReport(await get(id, `?runId=${id}-legacy`));
        expect(before).toMatchObject({ googleRating: 4.7, googleTotal: 286, capturedAt: '2026-02-12T00:00:00.000Z' });
        expect(JSON.parse((await get(id, `?runId=${id}-legacy`)).analysisData).coverage.total).toBe(286);
        const now = buildReviewReport(await get(id));
        expect(now).toMatchObject({ googleRating: 4.5, googleTotal: 306, change: { reviews: 20, averageBefore: 4.7, averageNow: 4.5 } });
    });

    it("never shows today's Google figures for an older run without its own", async () => {
        const id = await legacyAnalysis(4);
        google.scrape = async () => served([review(99)], 306, 'SIGN_IN_REQUIRED');
        await events(await rerun(id));
        const stored = JSON.parse((await row(id)).analysisData!);
        await prisma.reviewAnalysis.update({ where: { id }, data: { analysisData: JSON.stringify({ ...stored, snapshots: stored.snapshots.slice(-1) }) } });

        const older = buildReviewReport(await get(id, `?runId=${id}-legacy`));
        expect(older).toMatchObject({ googleRating: null, googleTotal: null, change: null });
        expect(describeBasis(older)).toBe("4 reviews (Google's total was not recorded)");
        expect(buildReviewReport(await get(id))).toMatchObject({ googleRating: 4.5, googleTotal: 306 });
    });

    it('remembers when every kept review was last read, however often it runs', async () => {
        const id = await legacyAnalysis(6);
        google.scrape = async () => served([review(0), review(50)], 20, 'SIGN_IN_REQUIRED');
        const seen = await events(await rerun(id));
        expect(seen.at(-2).msg).toBe('Analysis complete. The report covers 7 of 20 reviews: 2 read now, 5 kept from earlier runs.');
        google.scrape = async () => served([review(1)], 20, 'SIGN_IN_REQUIRED');
        await events(await rerun(id));

        const detail = await get(id);
        const firstRerun = detail.runs[1].runAt;
        const readAt = Object.fromEntries(detail.reviews.map((r: any) => [r.reviewerName, r.carriedOver ? r.readAt : 'now']));
        expect(readAt).toEqual({
            'Person 1': 'now', 'Person 0': firstRerun, 'Person 50': firstRerun,
            ...Object.fromEntries([2, 3, 4, 5].map(n => [`Person ${n}`, '2026-02-12T00:00:00.000Z'])),
        });
        expect(buildReviewReport(detail).analysis.coverage).toMatchObject({ collected: 7, kept: 6, keptReadAt: { oldest: '2026-02-12T00:00:00.000Z', newest: firstRerun } });
    });

    it('counts a review as new only the first time it is seen', async () => {
        const id = await legacyAnalysis(10);
        google.scrape = async () => served([review(0), review(50)], 30, 'SIGN_IN_REQUIRED');
        const newReviews = [];
        for (let i = 0; i < 3; i++) {
            await events(await rerun(id));
            newReviews.push((await get(id)).collection.newReviews);
        }
        expect(newReviews).toEqual([1, 0, 0]);
    });

    it('says so when Google shows fewer reviews than are stored', async () => {
        const id = await legacyAnalysis(60);
        const result = served(many(0, 5), 55, 'SIGN_IN_REQUIRED');
        google.scrape = async () => ({ ...result, collection: { ...result.collection, ratingDistribution: { 1: 5, 2: 0, 3: 0, 4: 0, 5: 50 } } });
        const seen = await events(await rerun(id));
        expect(seen.at(-2).msg).toBe('Analysis complete. The report covers 60 reviews (Google now shows 55, so some have been removed): 5 read now, 55 kept from earlier runs.');
        const report = buildReviewReport(await get(id));
        expect(report.googleTotal).toBe(55);
        expect(report.analysis.overview.averageRating).toBe(4.64);
        expect(report.analysis.ratings.distribution[0]).toMatchObject({ rating: 1, count: 5 });
    });

    it('does not grow when repeated', async () => {
        const id = await legacyAnalysis(10);
        google.scrape = async () => served(many(0, 5), 20, 'SIGN_IN_REQUIRED');
        await events(await rerun(id));
        await events(await rerun(id));
        const { runs } = await get(id);
        expect(runs.map((r: any) => r.reviewCount)).toEqual([10, 10, 10]);
        expect(new Set(runs.map((r: any) => r.runId)).size).toBe(3);
    });

    it('takes a complete list as it is', async () => {
        const id = await legacyAnalysis(10);
        google.scrape = async () => served(many(0, 8), 8, 'COMPLETE');
        await events(await rerun(id));
        expect(await get(id)).toMatchObject({ collectedReviews: 8, collection: { carriedOver: 0 } });
    });

    it('keeps the previous report when it fails', async () => {
        const id = await legacyAnalysis(10);
        google.scrape = async () => { throw new Error('Google Maps did not load\nstack'); };
        const seen = await events(await rerun(id));
        expect(seen.at(-1)).toEqual({ msg: 'Error: Google Maps did not load', type: 'error' });
        const detail = await get(id);
        expect(detail).toMatchObject({ status: 'COMPLETED', collectedReviews: 10, analysisData: '{"overview":{}}' });
        expect(detail.error).toContain('Google Maps did not load');
    });

    it('refuses a second run while one is active', async () => {
        const id = await legacyAnalysis(2);
        let finish = () => { };
        google.scrape = async () => { await new Promise<void>(r => { finish = r; }); return served(many(0, 2), 2, 'COMPLETE'); };
        const first = await rerun(id);
        const second = await rerun(id);
        expect(second.status).toBe(409);
        expect((await get(id)).status).toBe('SCRAPING');
        await until(async () => { finish(); return (await row(id)).status === 'COMPLETED'; });
        await first.text();
        expect((await rerun('missing')).status).toBe(404);
    });
});

describe('interrupted work', () => {
    it('recovers records left behind by a crash', async () => {
        const saved = await legacyAnalysis(4);
        await prisma.reviewAnalysis.update({ where: { id: saved }, data: { status: 'SCRAPING', currentRunId: `${saved}-run1` } });
        const fresh = (await prisma.reviewAnalysis.create({ data: { businessName: 'New', businessUrl: URL_, status: 'ANALYZING' } })).id;

        const listed = await (await listAnalyses()).json();
        expect(listed.find((a: any) => a.id === saved)).toMatchObject({ status: 'COMPLETED', collectedReviews: 4 });
        expect(listed.find((a: any) => a.id === fresh)).toMatchObject({ status: 'FAILED' });
        expect((await row(fresh)).error).toContain('closed before the analysis finished');
        expect((await get(saved)).reviews).toHaveLength(4);
    });

    it('stops the scrape when the analysis is deleted', async () => {
        let aborted = false;
        let started = false;
        google.scrape = (_url, _log, { signal }) => new Promise((_, reject) => {
            started = true;
            signal.addEventListener('abort', () => { aborted = true; reject(new Error('closed')); });
        });
        const res = await post({ url: URL_ });
        await until(async () => started);
        const { id } = await prisma.reviewAnalysis.findFirstOrThrow();
        expect((await deleteAnalysis(new Request('http://localhost'), params(id))).status).toBe(200);
        expect((await events(res)).at(-1)).toEqual({ msg: 'Error: The review analysis was cancelled.', type: 'error' });
        expect(aborted).toBe(true);
        expect(await prisma.reviewAnalysis.count()).toBe(0);
        expect((await deleteAnalysis(new Request('http://localhost'), params(id))).status).toBe(404);
    });
});

describe('analyses with unclean rows from an older version', () => {
    /** Four reviews, two of them stored twice, and three fragments that are no reviews. */
    async function uncleanAnalysis() {
        const id = await legacyAnalysis(4);
        const copies = many(0, 2).map((r, i) => ({ id: `${id}-copy${i}`, analysisId: id, reviewerName: r.reviewerName, reviewerUrl: r.reviewerUrl, rating: 4, text: r.text, publishedDate: '2 weeks ago' }));
        const fragments = [0, 1, 2].map(i => ({ id: `${id}-junk${i}`, analysisId: id, reviewerName: 'ChZDSUhNMG9nS0VJQ0FnSUN', rating: 1, text: '0x880e2c:0x1f3a' }));
        await prisma.review.createMany({ data: [...copies, ...fragments] });
        await prisma.reviewAnalysis.update({ where: { id }, data: { totalReviews: 9 } });
        return id;
    }

    it('lists the number of reviews that the report is based on', async () => {
        await uncleanAnalysis();
        expect((await (await listAnalyses()).json())[0]).toMatchObject({ collectedReviews: 4, totalReviews: 9 });
    });

    it('shows the same count in the timeline before and after a rerun', async () => {
        const id = await uncleanAnalysis();
        const detail = await get(id);
        expect(detail).toMatchObject({ collectedReviews: 4, runs: [{ reviewCount: 4 }] });
        expect(buildReviewReport(detail).reviews).toHaveLength(4);
        expect((await get(id, '?limit=5&page=2')).pagination).toMatchObject({ total: 9, totalPages: 2, hasMore: false });

        google.scrape = async () => served([review(99)], 12, 'SIGN_IN_REQUIRED');
        await events(await rerun(id));
        expect((await get(id)).runs.map((r: any) => r.reviewCount)).toEqual([4, 5]);
        expect((await (await listAnalyses()).json())[0]).toMatchObject({ collectedReviews: 5 });
    });
});

describe('looking up a business', () => {
    const lookUp = () => preview(new Request('http://localhost/api/reviews/preview', { method: 'POST', body: JSON.stringify({ url: URL_ }) }));

    it('gives the real reason when the browser is missing', async () => {
        const missing = new BrowserMissingError();
        google.preview = async () => { throw missing; };
        const res = await lookUp();
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: missing.message, code: 'BROWSER_MISSING' });
    });

    it('does not mistake other failures for it', async () => {
        google.preview = async () => { throw new Error('Something else'); };
        const res = await lookUp();
        expect(res.status).toBe(500);
        expect((await res.json()).code).toBeUndefined();
    });
});

describe('reading an analysis', () => {
    it('returns all reviews unless a page is asked for', async () => {
        const id = await legacyAnalysis(230);
        expect((await get(id)).reviews).toHaveLength(230);
        const page = await get(id, '?limit=100&page=3');
        expect(page.reviews).toHaveLength(30);
        expect(page.pagination).toEqual({ page: 3, limit: 100, total: 230, totalPages: 3, hasMore: false });
    });
});
