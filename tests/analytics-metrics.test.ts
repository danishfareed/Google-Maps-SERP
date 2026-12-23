import { describe, expect, it } from 'vitest';
import {
    concentrationLabel, coordKey, ctrForRank, herfindahlIndex, median, pointStatus, quadrantSplitter, round,
    standardDeviation, summarizeRankCounts, summarizeRanks, visibilityForRank,
} from '@/lib/rankMetrics';
import { businessKey, cidFromPlaceId, cleanPlaceId, normalizeName, placeIdFromFeatureId, resolveCid } from '@/lib/businessIdentity';
import { extractCidFromUrl, extractPlaceIdFromUrl } from '@/lib/analysis';

const results = '[{"name":"x","rank":1}]';

describe('point status', () => {
    it('separates "not in the results" from "nothing is known"', () => {
        expect(pointStatus({ rank: 4, topResults: results })).toBe('ranked');
        expect(pointStatus({ rank: null, topResults: results })).toBe('not_found');
        expect(pointStatus({ rank: null, topResults: '[]', error: 'blocked' })).toBe('not_captured');
        // How older versions stored a failed point
        for (const empty of ['[]', ' [ ] ', '', 'null', null, undefined, []]) {
            expect(pointStatus({ rank: null, topResults: empty })).toBe('not_captured');
        }
    });
});

describe('summary of a run', () => {
    // 4 points captured (#1, #5, not found, not found) and one failed
    const points = [{ rank: 1 }, { rank: 5 }, { rank: null, topResults: results }, { rank: null, topResults: results }, { rank: null, error: 'x' }];

    it('leaves failed points out and says how many there are', () => {
        const s = summarizeRanks(points);
        expect(s).toMatchObject({ totalPoints: 5, capturedPoints: 4, failedPoints: 1, foundPoints: 2, notFoundPoints: 2 });
        expect(s.avgRank).toBe(3);                          // (1 + 5) / 2
        expect(s.atgr).toBe((1 + 5 + 21 + 21) / 4);
        expect(s.coverage).toBe(50);
        expect(s.solv).toBe(25);
        expect(s.visibility).toBeCloseTo((0.325 + 0.05) / (4 * 0.325) * 100);
    });

    it('never yields NaN or a made-up rank', () => {
        expect(summarizeRanks([])).toMatchObject({ avgRank: null, atgr: null, coverage: 0, solv: 0, visibility: 0 });
        expect(summarizeRanks([{ rank: null, error: 'x' }])).toMatchObject({ avgRank: null, atgr: null, coverage: 0, failedPoints: 1 });
        expect(summarizeRanks([{ rank: null, topResults: results }])).toMatchObject({ avgRank: null, atgr: 21, visibility: 0 });
    });

    it('gives the same figures from counts as from points', () => {
        expect(summarizeRankCounts({ ranked: [[1, 1], [5, 1]], notFound: 2, failed: 1 })).toEqual(summarizeRanks(points));
    });

    it('is 100 when the business is #1 everywhere, and falls with every position', () => {
        expect(summarizeRanks([{ rank: 1 }, { rank: 1 }])).toMatchObject({ avgRank: 1, atgr: 1, coverage: 100, solv: 100, visibility: 100 });
        for (let rank = 1; rank < 11; rank++) expect(ctrForRank(rank)).toBeGreaterThan(ctrForRank(rank + 1));
        expect(visibilityForRank(null)).toBe(0);
        expect(visibilityForRank(21)).toBe(0);
    });
});

describe('statistics', () => {
    it('computes concentration, and only names it with enough points', () => {
        expect(herfindahlIndex([5])).toBe(10000);
        expect(herfindahlIndex([5, 5])).toBe(5000);
        expect(herfindahlIndex([])).toBe(0);
        expect(concentrationLabel(10000, 3)).toBe('Too Few Points');
        expect(concentrationLabel(3000, 9)).toBe('Highly Concentrated');
        expect(concentrationLabel(0, 0)).toBe('No Data');
    });

    it('handles empty and single values', () => {
        expect(median([])).toBeNull();
        expect(median([3, 1, 2, 10])).toBe(2.5);
        expect(standardDeviation([7])).toBe(0);
        expect(standardDeviation([1, 21])).toBe(10);
        expect(round(null)).toBeNull();
        expect(round(Infinity)).toBeNull();
        expect(round(1.005, 2)).toBe(1.01);
    });

    it('treats coordinates with float noise as the same location', () => {
        expect(coordKey(41.75360589265301, -87.81875684296534)).toBe(coordKey(41.753605892653, -87.818756842965));
        expect(coordKey(-0.00001, 0)).toBe(coordKey(0, -0.00001));
        expect(coordKey(41.7536, -87.8187)).not.toBe(coordKey(41.7546, -87.8187));
    });

    it('splits the grid into quadrants that one far-away point cannot shift', () => {
        const grid = [[0, 0], [0, 1], [1, 0], [1, 1], [90, 170]].map(([lat, lng]) => ({ lat, lng }));
        const quadrantOf = quadrantSplitter(grid);
        expect(quadrantOf(grid[0])).toBe('SW');
        expect(quadrantOf(grid[3])).toBe('NE');
    });
});

describe('business identity', () => {
    const placeId = 'ChIJv2Fj7Bf6_2MRfPNxfcrycvQ';
    const cid = '17614408044101366652';

    it('reads the CID out of every form Google uses', () => {
        expect(cidFromPlaceId(placeId)).toBe(cid);
        expect(resolveCid({ placeId: `${placeId}?authuser=0&hl=en&rclk=1` })).toBe(cid);
        expect(resolveCid({ cid })).toBe(cid);
        expect(resolveCid({ url: 'https://www.google.com/maps/place/X/data=!4m7!1s0x0:0x' + BigInt(cid).toString(16) })).toBe(cid);
        expect(placeIdFromFeatureId('0x809b214ea76a02e1:0x1372166bbf26ba91')).toBe('ChIJ4QJqp04hm4ARkbomv2sWchM');
        expect(resolveCid({ name: 'x' })).toBeNull();
        expect(cidFromPlaceId('ChIJnotarealplaceid')).toBeNull();
    });

    it('cleans polluted place ids and rejects other ids', () => {
        expect(cleanPlaceId(`${placeId}?authuser=0&hl=en`)).toBe(placeId);
        expect(cleanPlaceId('0x809b:0x1372')).toBeNull();
        expect(cleanPlaceId(null)).toBeNull();
    });

    it('uses ids before names, and names without regard to case or spacing', () => {
        expect(businessKey({ name: 'A', cid: '12' })).toBe(businessKey({ name: 'B', cid: '12' }));
        expect(businessKey({ name: 'Zara', cid: '12' })).not.toBe(businessKey({ name: 'Zara', cid: '13' }));
        expect(businessKey({ name: ' Zara  Home ' })).toBe(businessKey({ name: 'zara home' }));
        expect(normalizeName(undefined)).toBe('');
    });

    it('finds ids in pasted links', () => {
        expect(extractCidFromUrl('https://maps.google.com/?cid=17614408044101366652')).toBe(cid);
        expect(extractCidFromUrl('https://www.google.com/search?q=x&ludocid=17614408044101366652#lrd')).toBe(cid);
        expect(extractPlaceIdFromUrl(`https://search.google.com/local/writereview?placeid=${placeId}`)).toBe(placeId);
        expect(extractPlaceIdFromUrl('https://www.google.com/maps/place/X/data=!4m2!3m1!1s0x809b214ea76a02e1:0x1372166bbf26ba91')).toBe('ChIJ4QJqp04hm4ARkbomv2sWchM');
        expect(extractCidFromUrl('https://example.com')).toBeNull();
        expect(extractPlaceIdFromUrl('not a link')).toBeNull();
    });
});
