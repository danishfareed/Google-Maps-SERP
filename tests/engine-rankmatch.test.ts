import { describe, expect, it } from 'vitest';
import {
    businessNamesMatch, cidFromPlaceId, cleanBusinessId, compareBusinessNames, identifyByName,
    matchTarget, normalizeBusinessName, parseBusinessIds,
} from '@/lib/rankMatch';

// Google's documented example place in Sydney
const SYDNEY = { placeId: 'ChIJN1t_tDeuEmsRUsoyG83frY4', cid: '10281119596374313554' };
// Two branches of one brand, as stored by an earlier version of the app
const ANTELOPE = { placeId: 'ChIJ4QJqp04hm4ARkbomv2sWchM', cid: '1401207086089943697', hex: '0x809b214ea76a02e1:0x1372166bbf26ba91' };
const SACRAMENTO = { placeId: 'ChIJARSZp_fEmoARP2CzN7ZC7pY', hex: '0x809ac4f7a7991401:0x96ee42b637b3603f' };

describe('ids', () => {
    it('decodes the CID contained in a Place ID', () => {
        expect(cidFromPlaceId(SYDNEY.placeId)).toBe(SYDNEY.cid);
        expect(cidFromPlaceId(ANTELOPE.placeId)).toBe(ANTELOPE.cid);
        expect(cidFromPlaceId('ChIJnotarealid1234')).toBeNull();
    });

    it.each([
        [SYDNEY.placeId, SYDNEY],
        [`${SYDNEY.placeId}?authuser=0&hl=en&g_ep=Eg1tbF8yMDI2`, SYDNEY],
        [` ${SYDNEY.cid} `, { cid: SYDNEY.cid }],
        [ANTELOPE.hex, { cid: ANTELOPE.cid }],
        [`https://maps.google.com/?cid=${SYDNEY.cid}`, { cid: SYDNEY.cid }],
        [`https://www.google.com/maps/place/X/data=!4m7!3m6!1s${ANTELOPE.hex}!8m2!19s${ANTELOPE.placeId}?authuser=0`, { cid: ANTELOPE.cid, placeId: ANTELOPE.placeId }],
        ['', {}], [null, {}], ['undefined', {}], ['/g/11nl9_r_0y', {}],
    ])('reads %s', (raw, expected) => {
        expect(parseBusinessIds(raw as string)).toEqual(expected);
    });

    it('stores ids clean', () => {
        expect(cleanBusinessId(`${SYDNEY.placeId}?authuser=0`)).toBe(SYDNEY.placeId);
        expect(cleanBusinessId(ANTELOPE.hex)).toBe(ANTELOPE.cid);
        expect(cleanBusinessId('garbage')).toBeNull();
    });
});

describe('names', () => {
    it.each([
        ["Joe's Pizza", 'Joe’s Pizza'],
        ['Smith & Sons', 'Smith and Sons'],
        ['Müller & Söhne GmbH', 'MULLER UND SOHNE GMBH'],
        ['Café Zoë', 'CAFE ZOE'],
        ['Smørrebrød Łódź', 'Smorrebrod Lodz'],
        ['J.B. Auto Repair', 'JB Auto Repair'],
        ['Car Max', 'CarMax'],
        ['The Company', 'The Company'],
        ['KFC', 'KFC'],
        ['مطعم الأصالة', 'مطعم الاصالة'],
        ['Пятёрочка', 'Пятерочка'],
        ['星巴克', '星巴克'],
        ['스타벅스', '스타벅스'],
        ['スターバックス', 'ｽﾀｰﾊﾞｯｸｽ'],
        ['होटल ताज', 'होटल ताज'],
        ['Επτά', 'ΕΠΤΑ'],
    ])('%s is the same as %s', (a, b) => {
        expect(compareBusinessNames(a, b)).toBe(4);
    });

    it.each([
        ["Joe's Pizza", 'Joes Pizza, LLC'],
        ['Acme Roofing Inc.', 'Acme Roofing'],
    ])('%s is probably %s', (a, b) => {
        expect(compareBusinessNames(a, b)).toBe(3);
    });

    it.each([
        ['Zara', 'Zara - Oxford Street'],
        ['KFC', 'KFC | Downtown'],
        ['星巴克', '星巴克（南京路店）'],
        ['Cash For Cars', 'Cash For Cars - Antelope'],
    ])('%s has the branch %s', (a, b) => {
        expect(compareBusinessNames(a, b)).toBe(2);
    });

    it.each([
        ['Cash', 'Cash For Cars'],
        ['Zara', 'Zara Tanning Salon'],
        ['مطعم الأصالة', 'مطعم البيت'],
        ['Аптека', 'Пятёрочка'],
        ['होटल ताज', 'होटल तेज'],
        ['Hotel', 'Motel'],
        ['Cash For Junk Cars LLC', 'Cash For Junk Cars Inc'],
        ['Cash For Junk Cars LLC', 'Cash For Junk Cars Inc - Chicago'],
        ['', 'Anything'],
        ['!!!', '???'],
    ])('%s is not %s', (a, b) => {
        expect(businessNamesMatch(a, b)).toBe(false);
    });

    it('keeps letters of every script', () => {
        for (const name of ['مطعم', 'Аптека', '星巴克', '스타벅스', 'โรงแรม', 'होटल']) {
            expect(normalizeBusinessName(name)).not.toBe('');
        }
    });
});

describe('matchTarget', () => {
    const listing = (rank: number, name: string, extra = {}) => ({ rank, name, ...extra });

    it('finds a Place ID target in results that only carry a CID, and the reverse', () => {
        expect(matchTarget({ placeId: SYDNEY.placeId }, [listing(4, 'Renamed Ltd', { cid: SYDNEY.cid })])).toMatchObject({ listing: { rank: 4 }, method: 'PLACE_ID' });
        expect(matchTarget({ placeId: ANTELOPE.cid }, [listing(2, 'X', { placeId: `${ANTELOPE.placeId}?authuser=0&hl=en` })])).toMatchObject({ listing: { rank: 2 }, method: 'CID' });
        expect(matchTarget({ placeId: ANTELOPE.cid }, [listing(3, 'X', { cid: ANTELOPE.hex })])).toMatchObject({ listing: { rank: 3 } });
    });

    it('does not take another branch for the target when the id is known', () => {
        const results = [listing(1, 'Cash For Cars - Sacramento', { placeId: SACRAMENTO.placeId, cid: SACRAMENTO.hex })];
        expect(matchTarget({ businessName: 'Cash For Cars', placeId: ANTELOPE.cid }, results)).toBeNull();
    });

    it('falls back to the exact name only for listings without a usable id', () => {
        const results = [listing(1, 'Cash For Cars - Sacramento'), listing(5, 'Cash For Cars Antelope')];
        expect(matchTarget({ businessName: 'Cash For Cars - Antelope', placeId: ANTELOPE.cid }, results)).toMatchObject({ listing: { rank: 5 }, method: 'NAME' });
        expect(matchTarget({ businessName: 'Cash For Cars', placeId: ANTELOPE.cid }, [results[0]])).toBeNull();
    });

    it('prefers the exact name over a similar one that ranks higher', () => {
        const results = [listing(1, 'Cash For Junk Cars Chicago'), listing(7, 'Cash For Junk Cars LLC')];
        expect(matchTarget({ businessName: 'Cash For Junk Cars' }, results)).toMatchObject({ listing: { rank: 7 }, nameStrength: 3 });
        results.push(listing(9, 'Cash for junk cars'));
        expect(matchTarget({ businessName: 'Cash For Junk Cars' }, results)).toMatchObject({ listing: { rank: 9 }, nameStrength: 4 });
    });

    it('takes the best ranked branch and says how many there were', () => {
        const results = [listing(6, 'Zara', { cid: '2222' }), listing(3, 'Zara', { cid: '1111' })];
        expect(matchTarget({ businessName: 'Zara' }, results)).toMatchObject({ listing: { rank: 3 }, candidates: 2 });
    });

    it('takes the nearest branch when the location of the business is known', () => {
        const results = [listing(1, 'Zara', { cid: '1111', lat: 41.9, lng: -87.6 }), listing(9, 'Zara', { cid: '2222', lat: 41.5, lng: -87.6 })];
        expect(matchTarget({ businessName: 'Zara', lat: 41.51, lng: -87.61 }, results)?.listing.rank).toBe(9);
    });

    it('accepts a similar name only when a single listing has one', () => {
        const [one, two] = [listing(2, 'Cash For Junk Cars Chicago', { cid: '1111' }), listing(5, 'Max Cash For Junk Cars', { cid: '2222' })];
        expect(matchTarget({ businessName: 'Cash For Junk Cars' }, [one])).toMatchObject({ listing: { rank: 2 }, nameStrength: 1 });
        expect(matchTarget({ businessName: 'Cash For Junk Cars' }, [one, two])).toBeNull();
    });

    it('ignores ads', () => {
        const results = [listing(1, 'Zara', { sponsored: true }), listing(8, 'Zara')];
        expect(matchTarget({ businessName: 'Zara' }, results)?.listing.rank).toBe(8);
    });

    it('finds nothing without a target', () => {
        expect(matchTarget({}, [listing(1, 'Zara')])).toBeNull();
        expect(matchTarget({ businessName: 'Zara' }, [])).toBeNull();
    });
});

describe('identifyByName', () => {
    const at = (...names: [string, string][]) => names.map(([name, cid], i) => ({ rank: i + 1, name, cid }));

    it('identifies a name that belongs to one listing across the grid', () => {
        expect(identifyByName('Zara', [at(['Zara', '1111']), at(['Other', '9999'], ['Zara', '1111'])])).toEqual({ id: '1111', listings: 1, similar: 0 });
    });
    it('separates companies that differ only in their legal form', () => {
        const point = at(['Cash For Junk Cars Inc', '1111'], ['Cash For Junk Cars LLC', '2222']);
        expect(identifyByName('Cash For Junk Cars LLC', [point])).toEqual({ id: '2222', listings: 1, similar: 0 });
        expect(identifyByName('Cash For Junk Cars', [point])).toEqual({ id: null, listings: 2, similar: 0 });
    });
    it('does not choose between branches seen at different points', () => {
        expect(identifyByName('Zara', [at(['Zara', '1111']), at(['Zara', '2222'])])).toEqual({ id: null, listings: 2, similar: 0 });
    });
    it('never locks onto a merely similar name', () => {
        expect(identifyByName('Cash For Junk Cars', [at(['Cash For Junk Cars Chicago', '1111'])])).toEqual({ id: null, listings: 0, similar: 1 });
    });
});
