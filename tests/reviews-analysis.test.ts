import { describe, expect, it } from 'vitest';
import { analyzeReviews, analyzeRun, scoreReviews } from '../src/lib/reviewAnalyzer';
import { monthLabel, parseReviewAge, resolveReviewAge } from '../src/lib/reviewDates';
import type { ScrapedReview } from '../src/lib/reviewParse';
import { draftReplies, greetingName } from '../src/lib/reviewReplies';
import { analyzeSentiment } from '../src/lib/sentimentEngine';

const CAPTURED = new Date('2026-03-15T12:00:00Z');
let nextId = 0;

function review(rating: number, text?: string, extra: Partial<ScrapedReview> = {}): ScrapedReview {
    const id = 100_000 + nextId++;
    return {
        reviewerName: `Reviewer ${id}`, reviewerUrl: `https://www.google.com/maps/contrib/${id}/reviews`,
        rating, text, publishedDate: '2 months ago', ...extra,
    } as ScrapedReview;
}
const many = (count: number, make: (i: number) => ScrapedReview) => Array.from({ length: count }, (_, i) => make(i));

/** Every number in the report, with its path. */
function numbersIn(value: unknown, path = ''): [string, number][] {
    if (typeof value === 'number') return [[path, value]];
    if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => numbersIn(v, `${path}.${k}`));
    return [];
}

describe('analyzeSentiment', () => {
    it.each([
        ['The food was not good and the waiter was rude.', 1, 'NEGATIVE'],
        ['Not bad at all, I would come back.', 4, 'POSITIVE'],
        ['Absolutely wonderful staff, delicious food!', 5, 'POSITIVE'],
        ['Never had a better haircut.', 5, 'POSITIVE'],
        ['Great food but the service was terribly slow and the staff was rude.', 3, 'MIXED'],
    ])('%s (%i stars) is %s', (text, rating, label) => {
        expect(analyzeSentiment(text, rating).label).toBe(label);
    });

    it('matches whole words, so "tissue" contains neither "issue" nor "sue"', () => {
        expect(analyzeSentiment('There was a tissue on the table.').negativeWords).toEqual([]);
    });

    it('turns a statement around when it is negated', () => {
        expect(analyzeSentiment('The staff was helpful.').textScore).toBeGreaterThan(0);
        expect(analyzeSentiment("The staff wasn't helpful.").textScore).toBeLessThan(0);
    });

    it('reads a solved problem as praise and an unsolved one as criticism', () => {
        for (const text of ['They fixed the problem quickly.', 'My issue was resolved within an hour.', 'Zero complaints.']) expect(analyzeSentiment(text).label).toBe('POSITIVE');
        for (const text of ['They could not fix the problem.', 'The issue was never resolved.', 'They refused to fix the issue.']) expect(analyzeSentiment(text).label).toBe('NEGATIVE');
    });

    it('strengthens and weakens with the words around it', () => {
        const plain = analyzeSentiment('The room was dirty.').textScore;
        expect(analyzeSentiment('The room was extremely dirty.').textScore).toBeLessThan(plain);
        expect(analyzeSentiment('The room was slightly dirty.').textScore).toBeGreaterThan(plain);
    });

    it('falls back to the stars for missing text and text it cannot read', () => {
        expect(analyzeSentiment(undefined, 5).label).toBe('POSITIVE');
        expect(analyzeSentiment('', 1).label).toBe('NEGATIVE');
        expect(analyzeSentiment('とても美味しかったです', 5).label).toBe('POSITIVE');
        expect(analyzeSentiment('خدمة سيئة', 1).label).toBe('NEGATIVE');
    });

    it('stays within its scales', () => {
        const result = analyzeSentiment('Amazing excellent perfect wonderful fantastic great awesome! '.repeat(50), 5);
        expect(result.compound).toBeLessThanOrEqual(1);
        expect(result.compound).toBeGreaterThan(0.5);
    });
});

describe('review ages', () => {
    it('resolves relative text against the time of capture', () => {
        expect(parseReviewAge('3 days ago', CAPTURED)!.estimated.toISOString().slice(0, 7)).toBe('2026-03');
        expect(parseReviewAge('Edited 2 months ago', CAPTURED)).toMatchObject({ months: 2, precision: 'month', edited: true });
        expect(parseReviewAge('a year ago', CAPTURED)).toMatchObject({ months: 12, precision: 'year' });
        expect(parseReviewAge('vor 2 Monaten', CAPTURED)).toBeNull();
        expect(parseReviewAge(undefined, CAPTURED)).toBeNull();
    });

    it('prefers an exact timestamp, but not an estimated one', () => {
        const dated = { publishedDate: '2 months ago', publishedAt: '2026-01-02T10:00:00Z' };
        expect(resolveReviewAge(dated, CAPTURED)).toMatchObject({ precision: 'day', estimated: new Date('2026-01-02T10:00:00Z') });
        expect(resolveReviewAge({ ...dated, publishedAtEstimated: true }, CAPTURED)!.precision).toBe('month');
    });

    it('gives consecutive months for consecutive ages, across years and month ends', () => {
        const labels = [0, 1, 2, 3, 4].map(n => monthLabel(n, new Date('2026-01-31T23:00:00Z')));
        expect(labels).toEqual(['2026-01', '2025-12', '2025-11', '2025-10', '2025-09']);
    });
});

describe('analyzeRun', () => {
    it('leaves out rows that are not reviews and repeated reviews', () => {
        const kept = review(5, 'Lovely people and quick work.');
        const { analysis, reviews } = analyzeRun([
            kept, { ...kept, text: 'Lovely people' },
            { reviewerName: 'ChZDSUhNMG9nS0VJQ0FnSUN', rating: 1, text: 'x' },
            { reviewerName: 'Someone', rating: 2, text: '0x880e2c:0x1f3a' },
            { reviewerName: 'Anonymous', rating: 1 },
            review(0), review(9),
        ] as ScrapedReview[], { capturedAt: CAPTURED });
        expect(reviews).toHaveLength(1);
        expect(reviews[0].text).toBe('Lovely people and quick work.');
        expect(analysis.coverage).toMatchObject({ collected: 1, duplicatesRemoved: 1, unreadableRemoved: 5 });
        expect(analysis.overview.averageRating).toBe(5);
    });

    it('computes the star figures', () => {
        const { overview, ratings } = analyzeReviews([5, 5, 5, 4, 3, 1].map(r => review(r)), { capturedAt: CAPTURED });
        expect(overview.averageRating).toBeCloseTo(23 / 6, 2);
        expect(overview.ratingMedian).toBe(4.5);
        expect(overview.netPromoterScore).toBe(17);
        expect(ratings.distribution.map(d => d.count)).toEqual([1, 0, 1, 1, 3]);
        expect(ratings.distribution.reduce((sum, d) => sum + d.percentage, 0)).toBeCloseTo(100, 0);
    });

    it("uses Google's star counts when only some reviews were collected", () => {
        const { overview, ratings, coverage, competitive } = analyzeReviews(many(8, () => review(5, 'Great service')), {
            capturedAt: CAPTURED, totalReviews: 100, limited: true, ratingDistribution: { 1: 20, 2: 0, 3: 0, 4: 0, 5: 80 },
        });
        expect(overview.averageRating).toBe(4.2);
        expect(ratings.distribution[0]).toMatchObject({ rating: 1, count: 20, percentage: 20 });
        expect(coverage).toMatchObject({ isPartial: true, isSelection: true, percentage: 8, ratingSource: 'google' });
        expect(overview.reputationMomentum).toBe('UNKNOWN');
        expect(competitive.industryBenchmark.map(b => b.metric)).toEqual(['Average Rating', 'Net Promoter Score']);
    });

    it("takes Google's figures even when more reviews are stored than Google still shows", () => {
        const { overview, coverage } = analyzeReviews(many(60, i => review(i < 10 ? 1 : 5)), {
            capturedAt: CAPTURED, totalReviews: 55, ratingDistribution: { 1: 5, 2: 0, 3: 0, 4: 0, 5: 50 },
        });
        expect(overview.averageRating).toBe(4.64);
        expect(coverage).toMatchObject({ collected: 60, total: 55, percentage: 100, isPartial: false, ratingSource: 'google' });
    });

    it.each([0, 1, 2])('has no NaN or infinite figures with %i reviews', count => {
        for (const make of [() => review(5), () => review(1, 'Bad'), () => review(3, '...', { publishedDate: undefined })]) {
            const analysis = analyzeReviews(many(count, make), { capturedAt: CAPTURED });
            expect(numbersIn(analysis).filter(([, n]) => !Number.isFinite(n))).toEqual([]);
            expect(JSON.stringify(analysis)).not.toMatch(/NaN|Infinity|undefined/);
        }
    });

    it('sees a falling rating only when there is enough evidence', () => {
        const good = many(30, i => review(5, 'Good', { publishedDate: `${4 + i % 6} months ago` }));
        const bad = (n: number) => many(n, () => review(1, 'Bad', { publishedDate: 'a month ago' }));
        expect(analyzeReviews([...good, ...bad(15)], { capturedAt: CAPTURED }).ratings.improvingOrDeclining).toBe('DECLINING');
        expect(analyzeReviews([...good, ...bad(2)], { capturedAt: CAPTURED }).ratings.improvingOrDeclining).toBe('NOT ENOUGH DATA');
    });

    it('counts months without gaps and never invents an unknown one', () => {
        const { temporal } = analyzeReviews([
            review(5, 'a', { publishedDate: '5 months ago' }), review(5, 'b', { publishedDate: 'a month ago' }), review(5, 'c', { publishedDate: undefined }),
        ], { capturedAt: CAPTURED });
        expect(temporal.reviewsPerMonth.map(m => [m.month, m.count])).toEqual([
            ['2025-09', 1], ['2025-10', 0], ['2025-11', 0], ['2025-12', 0], ['2026-01', 1], ['2026-02', 0],
        ]);
    });

    it('sorts comments into themes by what they say, with the reviews behind them', () => {
        const { content } = analyzeReviews([
            review(1, 'Told me he would come on Friday, never showed up.'), review(1, "The driver didn't show up twice."),
            review(5, 'Quick and friendly, they arrived on time.'), review(5, 'The staff was friendly.'),
        ], { capturedAt: CAPTURED });
        expect(content.complaintThemes[0]).toMatchObject({ theme: 'Reliability', count: 2, reviewIndexes: [0, 1] });
        expect(content.praiseThemes.find(t => t.theme === 'Staff')).toMatchObject({ count: 2 });
        expect(content.praiseThemes.find(t => t.theme === 'Reliability')).toMatchObject({ count: 1 });
    });

    it('measures the reply rate and the reply time from exact timestamps', () => {
        const replied = many(4, i => review(i < 2 ? 1 : 5, 'Text', {
            publishedAt: '2026-02-01T00:00:00Z', responseAt: `2026-02-0${i + 2}T00:00:00Z`, responseText: `Reply number ${i}`,
        }));
        const { responses } = analyzeReviews([...replied, review(1, 'Awful'), review(5, 'Nice')], { capturedAt: CAPTURED });
        expect(responses.responseRate).toBeCloseTo(66.7, 1);
        expect(responses.responseRateNegative).toBeCloseTo(66.7, 1);
        expect(responses.averageResponseTime).toBe('about 3 days (median of 4 replies)');
        expect(responses.unrespondedNegatives).toHaveLength(1);
    });
});

describe('suspicious reviews', () => {
    it('does not flag missing profile data, short texts or plain star ratings', () => {
        const scores = scoreReviews([review(5), review(1, 'Bad'), review(5, 'Great place', { reviewCount: undefined })], CAPTURED);
        expect(scores.filter(s => s.isLikelyFake)).toEqual([]);
    });

    it('flags a copied text from single-review accounts and says why', () => {
        const text = 'Best plumber in town, call them now for every job you have!';
        const scores = scoreReviews([review(5, text, { reviewCount: 1, photoCount: 0 }), review(5, text, { reviewCount: 1, photoCount: 0 }), review(5, 'They fixed our boiler on a Sunday.', { reviewCount: 40 })], CAPTURED);
        expect(scores.map(s => s.isLikelyFake)).toEqual([true, true, false]);
        expect(scores[0].fakeReasons).toContain('Same text posted by another reviewer');
    });
});

describe('reply drafts', () => {
    it('greets with a first name only when there is one', () => {
        expect(['Maria Lopez', 'JOHN SMITH', 'jane doe', 'citynotes', 'X7', '', null].map(greetingName)).toEqual(['Maria', 'John', 'Jane', '', '', '', '']);
    });

    it('answers what the review is about', () => {
        const drafts = draftReplies({ reviewerName: 'Maria Lopez', rating: 1, text: 'We had to wait two hours, far too slow.' }, 'Corner Cafe');
        expect(drafts).toHaveLength(3);
        expect(drafts[0].text).toMatch(/sorry about your experience, Maria\..*wait.*Corner Cafe/);
        expect(draftReplies({ reviewerName: null, rating: 5 })[0].text).toMatch(/^Thank you so much for your wonderful review!/);
    });
});
