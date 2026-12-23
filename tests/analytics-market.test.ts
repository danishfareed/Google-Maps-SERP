import { describe, expect, it } from 'vitest';
import { analyzeCompetitors } from '@/lib/analysis';
import { calculateThreatScore, generateInsights } from '@/lib/insightEngine';
import { analyzeMarket, cleanCategories, doubtfulMatches, doubtfulMatchNote, parseTopResults } from '@/lib/marketAnalysis';
import { ACME, BOLT, CHAIN_NORTH, CHAIN_SOUTH, point, serp } from './fixtures/analytics/points';

describe('ranks that may belong to another business', () => {
    const points = [
        { rank: 3, targetName: 'Cash For Junk Cars Inc' },
        { rank: 5, targetName: 'Cash For Junk Cars Inc' },
        { rank: 4, targetName: 'Cash For Junk Cars LLC' },
        { rank: null, targetName: null },
    ];

    it('lists them when the scan goes by a name no listing has', () => {
        expect(doubtfulMatches(points, { businessName: 'CASH FOR JUNK CARS NEAR ME' })).toEqual([
            { name: 'Cash For Junk Cars Inc', count: 2 },
            { name: 'Cash For Junk Cars LLC', count: 1 },
        ]);
    });

    it('also when only some of them match', () => {
        expect(doubtfulMatches(points, { businessName: 'Cash for Junk Cars Inc' })).toHaveLength(2);
    });

    it('stays silent for exact names, tracked ids and scans without a target', () => {
        const silent = [[points.slice(0, 2), { businessName: ' cash for junk cars INC ' }], [points, { businessName: 'Other', placeId: 'ChIJ123' }], [points, {}]] as const;
        for (const [found, target] of silent) {
            expect(doubtfulMatches([...found], target)).toEqual([]);
            expect(doubtfulMatchNote([...found], target, 'pin')).toBeNull();
        }
    });

    it('says whose ranks they are, and does not list dozens', () => {
        expect(doubtfulMatchNote(points, { businessName: 'Junk Cars' }, 'pin'))
            .toBe('This scan tracks "Junk Cars" by name only. The ranks belong to "Cash For Junk Cars Inc" (2 pins) and "Cash For Junk Cars LLC" (1 pin).');
        const many = Array.from({ length: 7 }, (_, i) => ({ rank: 1, targetName: `Junk Cars ${i}` }));
        expect(doubtfulMatchNote(many, { businessName: 'Junk Cars' }, 'point')).toMatch(/"Junk Cars 3" \(1 point\) and 3 others\.$/);
    });
});

describe('market analysis', () => {
    const points = [
        point(0, serp(CHAIN_NORTH, ACME, CHAIN_SOUTH), CHAIN_NORTH.cid),
        point(1, serp(CHAIN_SOUTH, BOLT), CHAIN_NORTH.cid),
        point(2, '[]', CHAIN_NORTH.cid, { error: 'blocked' }),
        point(3, serp(ACME, CHAIN_NORTH), CHAIN_NORTH.cid),
    ];
    const market = analyzeMarket(points, { businessName: 'Pipe & Co', placeId: CHAIN_NORTH.cid });
    const named = (cid: string) => market.businesses.find(b => b.cid === cid)!;

    it('keeps branches of a chain apart and the tracked one out of its competitors', () => {
        expect(market.target?.cid).toBe(CHAIN_NORTH.cid);
        expect(market.competitors.map(b => b.cid).sort()).toEqual([ACME.cid, BOLT.cid, CHAIN_SOUTH.cid].sort());
        expect(new Set(market.businesses.map(b => b.label)).size).toBe(4);
        expect(named(CHAIN_SOUTH.cid).label).toBe('Pipe & Co (9 South St)');
    });

    it('measures every business over the captured points only', () => {
        expect(market.summary).toMatchObject({ capturedPoints: 3, failedPoints: 1, foundPoints: 2, avgRank: 1.5 });
        const south = named(CHAIN_SOUTH.cid);
        expect(south).toMatchObject({ appearances: 2, avgRank: 2, bestRank: 1, worstRank: 3, top3Points: 2 });
        expect(south.atgr).toBeCloseTo((3 + 1 + 21) / 3);
        expect(south.coverage).toBeCloseTo(200 / 3);
    });

    it('shares out exactly 100% of the voice', () => {
        expect(market.businesses.reduce((sum, b) => sum + b.shareOfVoice, 0)).toBeCloseTo(100);
        // Three points, three different #1 businesses
        expect(market.hhi).toBe(3333);
    });

    it('falls back to the exact name only when no id is known', () => {
        const byName = [point(0, serp(ACME, BOLT)), point(1, serp(BOLT))].map(p => ({ ...p, rank: undefined }));
        expect(analyzeMarket(byName, { businessName: 'acme  PLUMBING' }).summary).toMatchObject({ foundPoints: 1, notFoundPoints: 1 });
        // A known id that is not in the results is not replaced by a namesake
        expect(analyzeMarket([point(0, serp(CHAIN_SOUTH), CHAIN_NORTH.cid)], { businessName: 'Pipe & Co', placeId: CHAIN_NORTH.cid }).target).toBeNull();
    });

    it('counts a listing that Google shows twice once per point', () => {
        const twice = analyzeMarket([point(0, serp(BOLT, ACME, ACME))]);
        expect(twice.businesses.find(b => b.cid === ACME.cid)).toMatchObject({ appearances: 1, avgRank: 2 });
    });

    it('survives damaged rows, ads and values older versions stored', () => {
        expect(parseTopResults('{broken')).toEqual([]);
        expect(parseTopResults([null, { name: ' ' }, { name: 'A' }])).toEqual([{ name: 'A', rank: 3 }]);
        expect(parseTopResults(serp({ ...ACME, sponsored: true }, BOLT)).map(l => l.name)).toEqual([BOLT.name]);
        expect(cleanCategories({ category: 'Closes 9 PM', allCategories: ['Open', 'Auto wrecker', 'auto wrecker', 'near Pulaski'] })).toEqual(['Auto wrecker']);

        const old = analyzeMarket([point(0, serp({ name: 'A', cid: '1', rating: 4.5, reviews: 0, address: '"Great people"' }, BOLT))]);
        expect(old.businesses.find(b => b.name === 'A')).toMatchObject({ reviews: undefined, address: undefined });
        expect(analyzeMarket([])).toMatchObject({ businesses: [], target: null, hhi: 0 });
    });

    it('leaves unknown review counts out of the averages', () => {
        const { reviewMetrics, competitors } = analyzeCompetitors([point(0, serp(ACME, { name: 'New', cid: '7' }, BOLT), ACME.cid)], ACME.name);
        expect(competitors.map(c => c.name)).toEqual(['New', BOLT.name]);
        expect(reviewMetrics).toMatchObject({ avgReviews: 40, minReviews: 40, businessesWithReviewData: 1 });
    });
});

describe('insights', () => {
    const insightsOf = (points: ReturnType<typeof point>[], target = { businessName: BOLT.name, placeId: BOLT.cid }) =>
        generateInsights([], points.length, null, points, target);

    it('gives no advice on a handful of points', () => {
        const result = insightsOf([0, 1, 2].map(i => point(i, serp(ACME, BOLT), BOLT.cid)));
        expect(result.opportunities).toEqual([]);
        expect(result.recommendations).toHaveLength(1);
        expect(result.recommendations[0].reason).toContain('Only 3 grid points');
    });

    it('only asks for a new scan when every point failed', () => {
        const result = insightsOf([0, 1].map(i => point(i, '[]', undefined, { error: 'blocked' })));
        expect(result.shareOfVoice).toEqual([]);
        expect(result.recommendations).toHaveLength(1);
        expect(JSON.stringify(result)).not.toContain('NaN');
    });

    it('takes every figure from the scan', () => {
        const result = insightsOf(Array.from({ length: 9 }, (_, i) => point(i, i < 6 ? serp(ACME, CHAIN_NORTH, CHAIN_SOUTH, BOLT) : serp(ACME, BOLT), BOLT.cid)));
        expect(result.shareOfVoice[0]).toMatchObject({ name: ACME.name, appearances: 9, avgRank: 1 });
        expect(result.topThreats.map(t => t.name)).not.toContain(BOLT.name);
        // 9x Acme, 6x each branch, 3x Bolt: the three leaders hold 21 of the 24 top-3 spots
        expect(result.marketSaturation).toBe(88);
        expect(result.hhi).toBe(10000);
        for (const opportunity of result.opportunities) {
            expect(opportunity.potentialImpact).toBeGreaterThan(0);
            expect(opportunity.potentialImpact).toBeLessThanOrEqual(100);
        }
        expect(JSON.stringify(result)).not.toMatch(/NaN|Infinity|undefined/);
    });

    it('scores a business that is #1 everywhere above one that is rarely seen', () => {
        const everywhere = calculateThreatScore({ name: 'a', rank: 1, appearances: 9, rating: 4.8, reviews: 500 }, 9);
        const onceFirst = calculateThreatScore({ name: 'b', rank: 1, appearances: 1, rating: 4.8, reviews: 500 }, 9);
        expect(everywhere).toBeGreaterThan(80);
        expect(onceFirst).toBeLessThan(everywhere - 30);
        // Unknown details neither help nor hurt
        expect(calculateThreatScore({ name: 'c', rank: 1, appearances: 9 }, 9)).toBe(100);
    });
});
