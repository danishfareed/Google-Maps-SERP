import { describe, expect, it } from 'vitest';
import { generateGrid, parseCustomPoints, pointsForScan, type GridShape } from '@/lib/grid';
import { compareRuns, summarizeRun } from '@/lib/runStats';
import { classifyScrapeError, describeError, explainScrapeError } from '@/lib/scrapeErrors';

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
    const rad = Math.PI / 180;
    const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
        Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
}

describe('generateGrid', () => {
    const shapes: GridShape[] = ['SQUARE', 'CIRCLE', 'ZIP', 'SMART'];

    it.each([
        ['SQUARE', 1, 1], ['SQUARE', 3, 9], ['SQUARE', 15, 225],
        ['CIRCLE', 1, 1], ['CIRCLE', 3, 7], ['CIRCLE', 5, 19], ['CIRCLE', 7, 37],
        ['ZIP', 1, 1], ['ZIP', 3, 9], ['ZIP', 5, 25],
    ] as [GridShape, number, number][])('%s %i gives %i points', (shape, size, count) => {
        expect(generateGrid(41.88, -87.63, 5, size, shape)).toHaveLength(count);
    });

    it('puts a single point in the centre', () => {
        for (const shape of ['SQUARE', 'CIRCLE', 'ZIP'] as GridShape[]) {
            expect(generateGrid(41.88, -87.63, 5, 1, shape)[0]).toMatchObject({ lat: 41.88, lng: -87.63 });
        }
    });

    it.each([0, 41.88, -33.87, 64.15, 69.65])('reads the radius in km at latitude %f', (lat) => {
        const center = { lat, lng: 25 };
        for (const shape of ['CIRCLE', 'ZIP', 'SMART'] as GridShape[]) {
            const reach = Math.max(...generateGrid(lat, 25, 5, 5, shape).map(p => haversineKm(center, p)));
            expect(reach).toBeGreaterThan(4.9);
            expect(reach).toBeLessThan(5.1);
        }
        const square = generateGrid(lat, 25, 5, 3, 'SQUARE');
        expect(haversineKm(square[3], square[4])).toBeCloseTo(5, 1); // west - centre
        expect(haversineKm(square[1], square[4])).toBeCloseTo(5, 1); // south - centre
    });

    it('is the same every time and has no duplicates', () => {
        for (const shape of shapes) {
            const grid = generateGrid(41.88, -87.63, 5, 5, shape);
            expect(generateGrid(41.88, -87.63, 5, 5, shape)).toEqual(grid);
            expect(new Set(grid.map(p => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`)).size).toBe(grid.length);
            expect(new Set(grid.map(p => p.id)).size).toBe(grid.length);
        }
    });

    it('stays inside valid coordinates near the date line and the pole', () => {
        for (const [lat, lng] of [[-17.8, 179.99], [-17.8, -179.99], [84.9, 10], [90, 0]]) {
            for (const shape of shapes) {
                for (const p of generateGrid(lat, lng, 50, 5, shape)) {
                    expect(Math.abs(p.lat)).toBeLessThanOrEqual(90);
                    expect(Math.abs(p.lng)).toBeLessThanOrEqual(180);
                }
            }
        }
    });
});

describe('parseCustomPoints', () => {
    it('keeps what the app uses and merges repeated coordinates', () => {
        expect(parseCustomPoints([
            { lat: 41.5, lng: '-87.5', id: 'zip-1', name: '60411', junk: { a: 1 } },
            { lat: 41.5000000001, lng: -87.5 },
        ])).toEqual({ points: [{ lat: 41.5, lng: -87.5, id: 'zip-1', name: '60411' }] });
    });
    it.each([
        ['text', 'x'], ['object', {}], ['missing lng', [{ lat: 1 }]], ['null entry', [null]], ['empty text', [{ lat: '', lng: '' }]],
        ['latitude 91', [{ lat: 91, lng: 0 }]], ['NaN', [{ lat: NaN, lng: 0 }]],
        ['too many', Array.from({ length: 501 }, (_, i) => ({ lat: i / 100, lng: 0 }))],
    ])('rejects %s', (_, input) => {
        expect(parseCustomPoints(input)).toHaveProperty('error');
    });
    it('explains damaged stored points', () => {
        const scan = { centerLat: 1, centerLng: 1, radius: 1, gridSize: 3, shape: 'SQUARE' };
        expect(() => pointsForScan({ ...scan, customPoints: '{oops' })).toThrow(/damaged/);
        expect(pointsForScan({ ...scan, customPoints: '[]' })).toHaveLength(9);
    });
});

describe('run statistics', () => {
    const run = (...ranks: (number | null | 'error')[]) => ranks.map((r, i) => ({ lat: i, lng: 0, rank: r === 'error' ? null : r, error: r === 'error' ? 'x' : null }));

    it('leaves unreadable points out', () => {
        expect(summarizeRun(run(1, 3, null, 'error'))).toEqual({ total: 4, captured: 3, failed: 1, ranked: 2, avgRank: 2, visibility: 67, top3: 2 });
        expect(summarizeRun(run('error'))).toMatchObject({ captured: 0, avgRank: null, visibility: null });
    });
    it('sees dropping off the map as a loss', () => {
        // The average over ranked points alone would go from 10 to 2
        const c = compareRuns(run(2, 18, 10), run(2, null, null))!;
        expect(c.change).toBeLessThan(-4);
        expect(c).toMatchObject({ previousRanked: 3, currentRanked: 1 });
    });
    it('compares only points read in both runs', () => {
        expect(compareRuns(run(5, 'error', 5), run(5, 1, 'error'))).toMatchObject({ points: 1, change: 0 });
        expect(compareRuns(run('error'), run(1))).toBeNull();
    });
    it('uses the newest row when a point was stored twice', () => {
        const rows = [{ lat: 1, lng: 1, rank: 9, capturedAt: new Date(1) }, { lat: 1, lng: 1, rank: 2, capturedAt: new Date(2) }];
        expect(summarizeRun(rows)).toMatchObject({ total: 1, avgRank: 2 });
    });
});

describe('scrape errors', () => {
    it.each([
        ['page.goto: Timeout 30000ms exceeded.\nCall log:\n  - navigating to "https://www.google.com/maps/search/x/@41.4291,-87.4181,15z"', 'timeout'],
        ['page.goto: net::ERR_PROXY_CONNECTION_FAILED at https://www.google.com/maps/search/x/@41.429,-87,15z', 'proxy'],
        ['page.goto: net::ERR_TUNNEL_CONNECTION_FAILED at https://x', 'proxy'],
        ['page.goto: net::ERR_INTERNET_DISCONNECTED at https://www.google.com/maps/search/x/@41.429,-87.418,15z', 'offline'],
        ['Google is rate limiting this connection (HTTP 429)', 'blocked'],
        ['Google shows a captcha', 'blocked'],
        ['Target page, context or browser has been closed', 'browser'],
        ['Google Maps results could not be read at 41.429,-87.418', 'other'],
    ])('%s is %s', (message, kind) => {
        expect(classifyScrapeError(new Error(message))).toBe(kind);
    });
    it('blames a proxy for dropped connections only when there is one', () => {
        const error = new Error('page.goto: net::ERR_CONNECTION_RESET at https://x');
        expect(classifyScrapeError(error, true)).toBe('proxy');
        expect(classifyScrapeError(error, false)).not.toBe('proxy');
    });
    it('gives a short readable reason', () => {
        expect(explainScrapeError(new Error('page.goto: Timeout 30000ms exceeded.\nCall log:\n - x'))).toBe('Google Maps did not respond in time');
        expect(describeError(new Error('\nInvalid `prisma.proxy.findMany()` invocation in\n/a/b.js:1\n\n  1 {\n\nUnknown argument `status`.'))).toBe('Unknown argument `status`.');
        expect(describeError(new Error('\u001b[31mBoom\u001b[0m\n    at x'))).toBe('Boom');
    });
});
