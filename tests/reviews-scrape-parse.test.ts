import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    businessNameFromUrl, carryForward, dateFromRelative, dedupeReviews, isReviewResponseUrl, parseBusinessUrl,
    parseRatingRows, parseReviewsPayload, parseTopicLabels, placeIdFromUrl, toRelativeDate, type ScrapedReview,
} from '../src/lib/reviewParse';

const payload = readFileSync(path.join(import.meta.dirname, 'fixtures/reviews-scrape/qv9Egd.txt'), 'utf8');

describe('parseReviewsPayload', () => {
    it('reads every field of a batchexecute response', () => {
        const [first, second, third] = parseReviewsPayload(payload);
        expect(first).toMatchObject({
            reviewId: 'ChZDSUhNMG9nS0VJQ0Fn0Fixture0RAB',
            reviewerName: 'Alex Example',
            reviewerUrl: 'https://www.google.com/maps/contrib/100000000000000000001?hl=en',
            reviewImage: 'https://lh3.googleusercontent.com/a/fixture-0=s120',
            reviewCount: 22,
            photoCount: 54,
            rating: 5,
            text: 'Great coffee and very friendly baristas. Try the "special" latte ] it is worth it.',
            publishedDate: 'a month ago',
            responseText: 'Thank you for visiting, guest 0!',
            language: 'en',
            attachedPhotos: 2,
        });
        expect(first.publishedAt).toBe('2026-11-07T17:21:36.061Z');
        expect(first.responseAt).toMatch(/^2026-11/);
        expect(first.editedAt).toBeUndefined();

        expect(second.publishedDate).toBe('Edited 4 months ago');
        expect(second.publishedAt).toMatch(/^2025-01-27/);
        expect(second.editedAt).toMatch(/^2026-08-08/);
        expect(second.text).toBe('Lovely spot to work for an hour.\nSecond line with an emoji \u2615 and a backslash \\ in it.');

        expect(third.text).toBeUndefined();
        expect(third.responseText).toBeUndefined();
        expect(third.responseDate).toBeUndefined();
        expect(third.attachedPhotos).toBe(0);
    });

    it('prefers the English translation and keeps the original', () => {
        const node = ['ChZDSUhNMG9nS0VJQ0Fn9Fixture9RAB', ['0x0:0x2', null, 1737945922150306, 1737945922150306, [null, null, null, null, null, ['Erika']], null, 'a year ago'],
            [[5], ...Array(13).fill(null), ['de', 'en', 'German', 'English', true], [['Sehr gut.', null, [0, 9]], ['Very good.', null, [0, 10]]]],
            [null, 1738010428000000, 1738010428000000, 'a year ago', ...Array(9).fill(null), ['de', 'en'], [['Danke!', null, [0, 6]], ['Thanks!', null, [0, 7]]]]];
        const [review] = parseReviewsPayload(")]}'\n" + JSON.stringify([null, null, [[node]]]));
        expect(review).toMatchObject({ text: 'Very good.', originalText: 'Sehr gut.', responseText: 'Thanks!', originalResponse: 'Danke!', language: 'de' });
    });

    it('ignores reviews that belong to another place', () => {
        expect(parseReviewsPayload(payload, '0x89c25996a9953c3b:0x1122334455667788')).toHaveLength(3);
        expect(parseReviewsPayload(payload, '0x89c25996a9953c3b:0x9999999999999999')).toHaveLength(0);
    });

    it('returns nothing for unrelated or broken bodies', () => {
        expect(parseReviewsPayload(")]}'\n[[\"di\",120]]")).toEqual([]);
        expect(parseReviewsPayload('<html>blocked</html>')).toEqual([]);
        expect(parseReviewsPayload(payload.slice(0, 900))).toEqual([]);
    });

    it('recognizes the requests that carry reviews', () => {
        expect(isReviewResponseUrl('https://www.google.com/maps/_/MapsWizUi/data/batchexecute?rpcids=qv9Egd&hl=en')).toBe(true);
        expect(isReviewResponseUrl('https://www.google.com/maps/rpc/listugcposts?authuser=0&hl=en')).toBe(true);
        expect(isReviewResponseUrl('https://www.google.com/maps/_/MapsWizUi/data/batchexecute?rpcids=T4jwAf')).toBe(false);
        expect(isReviewResponseUrl('https://www.google.com/maps/preview/log204?pb=1')).toBe(false);
    });
});

describe('parseBusinessUrl', () => {
    it.each([
        'https://www.google.com/maps/place/Some+Cafe/@40.7,-74.0,17z/data=!4m8!3m7!1s0x89c25996a9953c3b:0x3b0059e22944d06c!9m1!1b1',
        'https://maps.google.com/?cid=4251496876127604844',
        'https://www.google.co.uk/maps/place/Some+Cafe',
        'https://www.google.com.sa/maps/place/Some+Cafe',
        'www.google.com/maps/place/Some+Cafe',
    ])('accepts %s', (url) => {
        const parsed = parseBusinessUrl(url);
        expect(parsed.needsExpansion).toBe(false);
        expect(new URL(parsed.url).searchParams.get('hl')).toBe('en');
    });

    it('keeps the data path and drops session parameters', () => {
        const { url } = parseBusinessUrl('https://www.google.com/maps/place/X/data=!4m8!3m7!1s0x1:0x2!9m1!1b1?entry=ttu&g_ep=abc&authuser=1');
        expect(url).toBe('https://www.google.com/maps/place/X/data=!4m8!3m7!1s0x1:0x2!9m1!1b1?hl=en&gl=us');
    });

    it.each(['https://maps.app.goo.gl/AbC123', 'https://goo.gl/maps/abc', 'https://g.page/some-cafe', 'https://share.google/xyz', 'https://g.co/kgs/abc'])('expands %s', (url) => {
        expect(parseBusinessUrl(url).needsExpansion).toBe(true);
    });

    it('turns search and review links into Maps links', () => {
        expect(parseBusinessUrl('https://www.google.com/search?q=Some+Cafe&kgmid=/g/1').url).toContain('/maps/search/?api=1&query=Some+Cafe');
        const review = parseBusinessUrl('https://search.google.com/local/writereview?placeid=ChIJ5b6jc0dRwokRKzPUHYFZjaA').url;
        expect(new URL(review).searchParams.get('q')).toBe('place_id:ChIJ5b6jc0dRwokRKzPUHYFZjaA');
    });

    it.each([
        '', '   ', 'Some Cafe New York', 'https://evil.com/maps/place/x', 'https://google.com.evil.io/maps/place/x', 'https://evilgoogle.com/maps/place/x',
        'http://127.0.0.1:4200/maps/place/x', 'https://www.google.com:8443/maps/place/x', 'https://user:pw@www.google.com/maps/place/x', 'file:///etc/passwd',
        'javascript:alert(1)', 'https://www.google.com/search', 'https://mail.google.com/mail', 'https://goo.gl/other', undefined, 42,
    ])('rejects %s', (url) => {
        expect(() => parseBusinessUrl(url)).toThrow();
    });

    it('reads the business name from a place link', () => {
        expect(businessNameFromUrl('https://www.google.com/maps/place/Joe%27s+Caf%C3%A9/@1,2')).toBe("Joe's Café");
        expect(businessNameFromUrl('https://www.google.com/maps/place/data=!4m2')).toBeUndefined();
        expect(businessNameFromUrl('https://maps.google.com/?cid=1')).toBeUndefined();
    });
});

describe('placeIdFromUrl', () => {
    it('always yields a clean ChIJ id', () => {
        const id = 'ChIJ5b6jc0dRwokRKzPUHYFZjaA';
        expect(placeIdFromUrl('https://www.google.com/maps/place/X/data=!3m6!1s0x89c2514773a3bee5:0xa08d59811dd4332b!8m2')).toBe(id);
        expect(placeIdFromUrl(`https://www.google.com/maps/place/X/data=!19s${id}?authuser=0`)).toBe(id);
        expect(placeIdFromUrl('https://www.google.com/maps/place/X/data=!1s0x0:0xa08d59811dd4332b')).toBeUndefined();
        expect(placeIdFromUrl('https://www.google.com/maps/search/coffee')).toBeUndefined();
    });
});

describe('page labels', () => {
    it('reads the star histogram', () => {
        expect(parseRatingRows(['5 stars, 1,208 reviews', '4 stars, 97 reviews', '3 stars, 0 reviews', '2 stars, 34 reviews', '1 stars, 1 review']))
            .toEqual({ 5: 1208, 4: 97, 3: 0, 2: 34, 1: 1 });
        expect(parseRatingRows(['5 stars, 3 reviews'])).toBeUndefined();
    });

    it('reads topics, most mentioned first', () => {
        expect(parseTopicLabels(['All reviews', 'wedding, mentioned in 5 reviews', 'nice, clean place, mentioned in 1,020 reviews', 'fit, mentioned in 1 review']))
            .toEqual([{ label: 'nice, clean place', count: 1020 }, { label: 'wedding', count: 5 }, { label: 'fit', count: 1 }]);
    });
});

const by = (n: number, extra: Partial<ScrapedReview> = {}): ScrapedReview => ({
    reviewerName: `Reviewer ${n}`, reviewerUrl: `https://www.google.com/maps/contrib/${n}/reviews`, rating: 5, ...extra,
});

describe('dedupeReviews', () => {
    it('merges the network and page copies of one review', () => {
        const merged = dedupeReviews([
            by(1, { reviewId: 'a', text: 'Good food and … More' }),
            by(1, { text: 'Good food and great service', publishedDate: 'a week ago' }),
            by(2, { reviewId: 'b' }),
        ]);
        expect(merged).toHaveLength(2);
        expect(merged[0]).toMatchObject({ reviewId: 'a', text: 'Good food and great service', publishedDate: 'a week ago' });
    });

    it('keeps different people with the same name, rating and no text', () => {
        expect(dedupeReviews([by(1, { reviewerName: 'A' }), by(2, { reviewerName: 'A' })])).toHaveLength(2);
    });

    it('falls back to name, rating and text without an account link', () => {
        const anonymous = { reviewerName: 'A', rating: 4, text: 'Fine' };
        expect(dedupeReviews([anonymous, { ...anonymous }, { ...anonymous, rating: 1 }])).toHaveLength(2);
    });
});

describe('carryForward', () => {
    const now = new Date('2026-12-22T12:00:00Z');

    it('keeps earlier reviews, prefers fresh copies, and updates relative dates', () => {
        const known = [
            by(1, { text: 'old text', publishedDate: '2 months ago', publishedAt: '2026-01-05T00:00:00Z' }),
            by(2, { text: 'kept', publishedDate: 'Edited 2 months ago', publishedAt: '2026-01-05T00:00:00Z' }),
        ];
        const all = carryForward([by(1, { text: 'new text', publishedDate: 'a day ago' })], known, now);
        expect(all.map(r => [r.text, r.publishedDate, r.carriedOver])).toEqual([
            ['new text', 'a day ago', undefined],
            ['kept', 'Edited 11 months ago', true],
        ]);
    });

    it('is stable when repeated', () => {
        const fresh = [by(1)];
        const once = carryForward(fresh, [by(1), by(2), by(3)], now);
        expect(carryForward(fresh, once, now)).toHaveLength(once.length);
    });
});

describe('relative dates', () => {
    const now = new Date('2026-12-22T12:00:00Z');

    it.each([
        ['2026-12-22T09:00:00Z', '3 hours ago'],
        ['2026-12-21T10:00:00Z', 'a day ago'],
        ['2026-12-10T12:00:00Z', 'a week ago'],
        ['2026-11-07T12:00:00Z', 'a month ago'],
        ['2025-06-16T12:00:00Z', 'a year ago'],
        ['2023-01-03T12:00:00Z', '3 years ago'],
    ])('%s is "%s"', (date, expected) => {
        expect(toRelativeDate(new Date(date), now)).toBe(expected);
    });

    it('estimates a date and gives nothing for unreadable text', () => {
        const date = dateFromRelative('Edited 3 weeks ago', now)!;
        const days = (now.getTime() - date.getTime()) / 86_400_000;
        expect(days).toBeGreaterThanOrEqual(21);
        expect(days).toBeLessThanOrEqual(28);
        expect(dateFromRelative('', now)).toBeUndefined();
        expect(dateFromRelative('whenever', now)).toBeUndefined();
    });
});
