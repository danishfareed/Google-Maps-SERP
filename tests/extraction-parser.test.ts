import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    alignWithScreen, featureIdToPlaceId, normalizeCid, normalizePlaceId, parseListCard, parseMapsPayload, type ListCard,
} from '@/lib/apiParser';

const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, 'fixtures/extraction', name), 'utf8');
const cards: Record<string, ListCard[]> = JSON.parse(fixture('cards.json'));

const PLACE_ID = 'ChIJTVhsxFNYwokRXgPwYnY0vgI';
const FEATURE_ID = '0x89c25853c46c584d:0x2be347662f0035e';
const CID = '197653116721562462';

describe('identifiers', () => {
    it('strips what was stored after a Place ID', () => {
        expect(normalizePlaceId(`${PLACE_ID}?authuser=0&hl=en&g_ep=EgoyMDI2&rclk=1`)).toBe(PLACE_ID);
        expect(normalizePlaceId('ChIJabc?authuser=0')).toBe('ChIJabc');
        expect(normalizePlaceId(`https://www.google.com/maps/place/X/data=!19s${PLACE_ID}?hl=en`)).toBe(PLACE_ID);
    });

    it('converts between the three forms of an id', () => {
        expect(featureIdToPlaceId(FEATURE_ID)).toBe(PLACE_ID);
        expect(normalizePlaceId(FEATURE_ID)).toBe(PLACE_ID);
        for (const form of [CID, FEATURE_ID, PLACE_ID, `${PLACE_ID}?authuser=0`, `0x0:0x2be347662f0035e`]) {
            expect(normalizeCid(form)).toBe(CID);
        }
    });

    it('gives nothing for values that hold no id', () => {
        for (const value of [undefined, null, '', 'Joe\'s Pizza', {}, []]) {
            expect(normalizePlaceId(value)).toBe('');
            expect(normalizeCid(value)).toBe('');
        }
        expect(normalizePlaceId(CID)).toBe('');
        expect(normalizePlaceId('0x0:0x2be347662f0035e')).toBe('');
        expect(normalizeCid('ChIJabc')).toBe('');
    });
});

describe('parseMapsPayload', () => {
    it('reads a full page of results in order', () => {
        const payload = parseMapsPayload(fixture('search-london.txt'))!;
        expect(payload.kind).toBe('list');
        expect(payload.results.map(r => r.rank)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
        expect(payload.results[0]).toMatchObject({
            name: 'Berkeley Square Solicitors',
            address: 'F2, Berkeley Square House, 283 Berkeley Square, London W1J 6BD, United Kingdom',
            phone: '+44 20 3858 0851',
            rating: 4.9,
            reviews: 136,
            openNow: true,
            isSAB: false,
        });
        for (const result of payload.results) {
            expect(result.placeId).toMatch(/^ChIJ[\w-]{23}$/);
            expect(result.cid).toBe(normalizeCid(result.placeId));
            expect(result.address).toBeTruthy();
            expect(result.lat).toBeCloseTo(51.5, 0);
        }
    });

    it('recognises service area businesses, which have no address', () => {
        const { results } = parseMapsPayload(fixture('search-service-areas.txt'))!;
        expect(results).toHaveLength(20);
        expect(results.filter(r => r.isSAB)).toHaveLength(7);
        expect(results.every(r => r.isSAB === !r.address)).toBe(true);
        expect(results.every(r => r.phone)).toBe(true);
    });

    it('keeps ads out of the results', () => {
        const payload = parseMapsPayload(fixture('search-with-ads.txt'))!;
        expect(payload.adCids).toEqual(['2023227648187396032']);
        expect(payload.results.map(r => r.cid)).not.toContain('2023227648187396032');
        expect(payload.results[0]).toMatchObject({ rank: 1, name: 'Blue Bottle Coffee' });
    });

    it('drops an ad placed among the results, and repeats', () => {
        const data = JSON.parse(fixture('search-london.txt').slice(5));
        const [first, second, third] = data[64];
        data[64] = [[null, first[1], 'https://www.google.com/aclk?sa=L'], second, third, second];
        const payload = parseMapsPayload(JSON.stringify(data))!;
        expect(payload.results.map(r => [r.rank, r.name])).toEqual([[1, second[1][11]], [2, third[1][11]]]);
        expect(payload.listed).toBe(3);
    });

    it('reads a search that went straight to one business, and a business page', () => {
        for (const name of ['search-one-place.txt', 'place.txt']) {
            const payload = parseMapsPayload(fixture(name))!;
            expect(payload.kind).toBe('place');
            expect(payload.results).toHaveLength(1);
            expect(payload.results[0]).toMatchObject({ rank: 1, placeId: PLACE_ID, cid: CID, lat: 40.7602998, lng: -73.9907758 });
        }
    });

    it('tells no results apart from an unreadable response', () => {
        expect(parseMapsPayload(fixture('search-empty.txt'))).toMatchObject({ kind: 'empty', results: [] });
        for (const raw of ['', '<html>', '\u0001\u0002binary', '{}', '[]', 'null', ")]}'\n[[\"q\"]]"]) {
            expect(parseMapsPayload(raw)).toBeNull();
        }
        // Results are present but in a shape we do not know.
        const data = JSON.parse(fixture('search-empty.txt').slice(5));
        data[64] = [[null, ['changed']]];
        expect(parseMapsPayload(JSON.stringify(data))).toBeNull();
    });

    it('still finds the results when Google moves them', () => {
        const data = JSON.parse(fixture('search-london.txt').slice(5));
        data[80] = data[64];
        data[64] = null;
        expect(parseMapsPayload(JSON.stringify(data))!.results).toHaveLength(20);
    });

    it('opens the envelope used for later pages', () => {
        const wrapped = JSON.stringify({ c: 0, d: fixture('search-london.txt') }) + '/*""*/';
        expect(parseMapsPayload(wrapped)!.results).toHaveLength(20);
    });
});

describe('result cards', () => {
    it('agree with the payload', () => {
        for (const [page, name] of [['plumber', 'search-service-areas.txt'], ['london', 'search-london.txt']]) {
            const { results } = parseMapsPayload(fixture(name))!;
            cards[page].forEach((card, i) => {
                const fromCard = parseListCard(card);
                const { cid, placeId, rating, reviews, phone, isSAB, openNow } = results[i];
                expect(fromCard).toMatchObject({ name: results[i].name, cid, placeId, rating, reviews, phone, isSAB, openNow });
                expect(results[i].address!.startsWith(fromCard.address!)).toBe(true);
                expect(results[i].allCategories).toContain(fromCard.category);
                expect(fromCard.lat).toBeCloseTo(results[i].lat!, 5);
            });
        }
    });

    it('do not mistake a hotel for a service area business', () => {
        expect(cards.hotels.map(card => parseListCard(card).isSAB)).toEqual(cards.hotels.map(() => false));
    });
});

describe('alignWithScreen', () => {
    const { results } = parseMapsPayload(fixture('search-london.txt'))!;
    const shown = cards.london;

    it('changes nothing when both agree', () => {
        expect(alignWithScreen(results, shown)).toEqual(results);
        expect(alignWithScreen(results, [])).toEqual(results);
    });

    it('follows the screen when the order differs', () => {
        const swapped = [shown[1], shown[0], ...shown.slice(2)];
        const aligned = alignWithScreen(results, swapped);
        expect(aligned.slice(0, 3).map(r => r.name)).toEqual([results[1].name, results[0].name, results[2].name]);
        expect(aligned.map(r => r.rank)).toEqual(results.map(r => r.rank));
        expect(aligned[0].address).toBe(results[1].address);
    });

    it('gives no position to an ad, labelled or known from the payload', () => {
        const ad = { ...cards.plumber[0], sponsored: true };
        expect(alignWithScreen(results, [ad, ...shown])).toEqual(results);
        const unlabelled = { ...ad, sponsored: false };
        expect(alignWithScreen(results, [unlabelled, ...shown], [normalizeCid(ad.href)])).toEqual(results);
    });

    it('adds a result the payload did not describe', () => {
        const aligned = alignWithScreen(results.slice(1), shown);
        expect(aligned.slice(0, 2).map(r => r.name)).toEqual([results[0].name, results[1].name]);
    });
});
