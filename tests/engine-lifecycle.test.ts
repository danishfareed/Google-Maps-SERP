import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserStats, google, jsonRequest, routeParams, until } from './fixtures/engine/fakes';

const cleanup = await vi.hoisted(async () => (await import('./fixtures/engine/db')).useTemporaryDatabase());
vi.mock('@/lib/scraper', async () => (await import('./fixtures/engine/fakes')).scraperMock());
vi.mock('@/lib/browser', async () => (await import('./fixtures/engine/fakes')).browserMock());

import { prisma } from '@/lib/prisma';
import { createTables } from './fixtures/engine/db';
import { cancelScan, enqueueScan, getQueueStatus, isScanActive, recoverQueue } from '@/lib/scanQueue';
import { listRuns } from '@/lib/runHistory';
import { scanTiming } from '@/lib/scanner';
import { POST as createScan } from '@/app/api/scans/route';
import { POST as stopScan } from '@/app/api/scans/[id]/stop/route';
import { POST as rerunScan } from '@/app/api/scans/[id]/rerun/route';
import { POST as cloneScan } from '@/app/api/scans/[id]/clone/route';

const TARGET = { name: 'Zara', cid: '11111' };
const listed = (rank: number, extra: object = {}) => [{ ...TARGET, rank, ...extra }];
const getScan = (id: string) => prisma.scan.findUniqueOrThrow({ where: { id } });
const settled = (id: string) => until(() => getScan(id), s => !['PENDING', 'RUNNING'].includes(s.status) && !isScanActive(id));
const alertsOf = (scanId: string) => prisma.alert.findMany({ where: { scanId }, orderBy: { createdAt: 'asc' } });
const pointsOf = (scanId: string, runId?: string | null) => prisma.result.findMany({ where: { scanId, runId: runId ?? undefined }, orderBy: { capturedAt: 'asc' } });

async function create(overrides: object = {}) {
    const res = await createScan(jsonRequest('POST', { keyword: 'clothes', lat: 41.88, lng: -87.63, gridSize: 2, businessName: 'Zara', ...overrides }));
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    return body as { id: string; currentRunId: string; nextRun: string | null; placeId: string | null };
}
const rerun = (id: string, body?: object) => rerunScan(jsonRequest('POST', body), routeParams(id));

beforeAll(async () => {
    await createTables(prisma);
    vi.spyOn(console, 'log').mockImplementation(() => { });
    Object.assign(scanTiming, { pointDelayMs: [0, 0], retryDelayMs: 1, cooldownMs: 5 });
});
afterAll(async () => {
    await prisma.$disconnect();
    cleanup();
});
beforeEach(async () => {
    google.search = async () => listed(3);
    for (const id of [...getQueueStatus().queuedScanIds, ...getQueueStatus().activeScanIds]) cancelScan(id);
    await until(getQueueStatus, q => q.activeCount === 0);
    await prisma.scan.deleteMany();
    await prisma.alert.deleteMany();
    Object.assign(browserStats, { launched: 0, open: 0, proxies: [] });
});

describe('a scan', () => {
    it('captures every point and completes', async () => {
        const { id } = await create();
        expect((await settled(id)).status).toBe('COMPLETED');
        const points = await pointsOf(id);
        expect(points).toHaveLength(4);
        expect(points.every(p => p.rank === 3 && p.error === null && p.cid === TARGET.cid)).toBe(true);
        expect(browserStats).toMatchObject({ launched: 1, open: 0 });
    });

    it('records why a point could not be read and leaves it out', async () => {
        let first: number | undefined;
        google.search = async (_, lat) => {
            first ??= lat;
            if (lat === first) throw new Error('page.goto: Timeout 30000ms exceeded.\nCall log:');
            return listed(3);
        };
        const { id } = await create();
        expect((await settled(id)).status).toBe('COMPLETED');
        const points = await pointsOf(id);
        expect(points.filter(p => p.error).map(p => p.error)).toEqual(Array(2).fill('Google Maps did not respond in time'));
        expect(points.filter(p => p.error).every(p => p.rank === null)).toBe(true);
        expect((await alertsOf(id)).map(a => a.message).join()).toMatch(/2 of 4 points could not be read/);
    });

    it('fails when no point could be read, and says why', async () => {
        google.search = async () => { throw new Error('Google shows a captcha'); };
        const { id } = await create();
        expect((await settled(id)).status).toBe('FAILED');
        const alerts = await alertsOf(id);
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toMatchObject({ type: 'SCAN_ERROR' });
        expect(alerts[0].message).toMatch(/None of the 4 grid points could be read.*captcha/);
    });

    it('gives up on a large grid when Google keeps refusing', async () => {
        let requests = 0;
        google.search = async () => { requests++; throw new Error('Google shows a captcha'); };
        const { id } = await create({ gridSize: 10 });
        expect((await settled(id)).status).toBe('FAILED');
        expect(requests).toBe(15);
        const points = await pointsOf(id);
        expect(points).toHaveLength(100);
        expect(points.every(p => p.error)).toBe(true);
    });

    it('treats an empty result list as "not listed"', async () => {
        google.search = async () => [];
        const { id } = await create();
        expect((await settled(id)).status).toBe('COMPLETED');
        expect((await pointsOf(id)).every(p => p.rank === null && p.error === null)).toBe(true);
        expect((await listRuns(id))[0].summary).toMatchObject({ capturedPoints: 4, notFoundPoints: 4, failedPoints: 0 });
        expect((await rerun(id, { resume: true })).status).toBe(409);
    });

    it('starts a new browser when Chromium crashes', async () => {
        let crash = true;
        google.search = async (_k, _a, _b, page) => {
            if (crash) { crash = false; await page.crash?.(); throw new Error('Target page, context or browser has been closed'); }
            return listed(1);
        };
        const { id } = await create();
        expect((await settled(id)).status).toBe('COMPLETED');
        expect((await pointsOf(id)).every(p => p.rank === 1)).toBe(true);
    });

    it('fails with the launch error when the browser is not installed', async () => {
        const { launchChromium } = await import('@/lib/browser');
        vi.mocked(launchChromium).mockRejectedValueOnce(new Error('The browser engine is still being downloaded'));
        const { id } = await create();
        expect((await settled(id)).status).toBe('FAILED');
        expect((await alertsOf(id))[0].message).toMatch(/still being downloaded/);
    });
});

describe('stopping', () => {
    it('takes effect at once and is not overwritten by completion', async () => {
        google.search = async () => { await new Promise(r => setTimeout(r, 60_000)); return listed(1); };
        const { id } = await create();
        await until(() => browserStats.proxies.length, n => n > 0);

        const before = Date.now();
        const res = await stopScan(jsonRequest('POST'), routeParams(id));
        expect(res.status).toBe(200);
        expect((await res.json()).scan).toMatchObject({ status: 'STOPPED', results: [] });
        await until(() => isScanActive(id), active => !active);
        expect(Date.now() - before).toBeLessThan(1000);

        expect((await getScan(id)).status).toBe('STOPPED');
        expect(await pointsOf(id)).toHaveLength(0);
        expect(await alertsOf(id)).toHaveLength(0);
        expect(browserStats.open).toBe(0);
    });

    it('also works while the scan waits in the queue', async () => {
        google.search = () => new Promise(() => { });
        const [a, b, waiting] = [await create(), await create(), await create()];
        expect(getQueueStatus()).toMatchObject({ activeCount: 2, queuedScanIds: [waiting.id] });
        await stopScan(jsonRequest('POST'), routeParams(waiting.id));
        expect(getQueueStatus().queuedCount).toBe(0);
        for (const s of [a, b]) await stopScan(jsonRequest('POST'), routeParams(s.id));
        await until(getQueueStatus, q => q.activeCount === 0);
        expect((await getScan(waiting.id)).status).toBe('STOPPED');
    });

    it('refuses to stop a finished scan', async () => {
        const { id } = await create();
        await settled(id);
        expect((await stopScan(jsonRequest('POST'), routeParams(id))).status).toBe(409);
        expect((await getScan(id)).status).toBe('COMPLETED');
        expect((await stopScan(jsonRequest('POST'), routeParams('nope'))).status).toBe(404);
    });

    it('survives deletion of the scan while it runs', async () => {
        google.search = async () => { await prisma.scan.deleteMany(); return listed(1); };
        const { id } = await create();
        await until(() => isScanActive(id), active => !active);
        expect(await alertsOf(id)).toHaveLength(0);
        expect(await prisma.result.count()).toBe(0);
    });
});

describe('running again', () => {
    it('keeps the earlier run and starts a separate one', async () => {
        const { id, currentRunId } = await create();
        await settled(id);
        expect((await rerun(id)).status).toBe(200);
        const scan = await settled(id);
        expect(scan.currentRunId).not.toBe(currentRunId);
        expect(await pointsOf(id, currentRunId)).toHaveLength(4);
        expect(await pointsOf(id, scan.currentRunId)).toHaveLength(4);
    });

    it('works straight after a stop, and the old run cannot finish the new one', async () => {
        let hang = true;
        google.search = async () => { if (hang) await new Promise(() => { }); return listed(2); };
        const { id, currentRunId } = await create();
        await until(() => browserStats.proxies.length, n => n > 0);
        await stopScan(jsonRequest('POST'), routeParams(id));
        hang = false;
        expect((await rerun(id)).status).toBe(200);
        const scan = await settled(id);
        expect(scan.status).toBe('COMPLETED');
        expect(await pointsOf(id, currentRunId)).toHaveLength(0);
        expect(await pointsOf(id, scan.currentRunId)).toHaveLength(4);
    });

    it('a run that was superseded in the database neither completes nor alerts', async () => {
        const newRun = 'run-9999999999999-other';
        google.search = async () => {
            await prisma.scan.updateMany({ data: { status: 'PENDING', currentRunId: newRun } });
            return listed(2);
        };
        const { id } = await create();
        await until(() => isScanActive(id), active => !active);
        expect(await getScan(id)).toMatchObject({ status: 'PENDING', currentRunId: newRun });
    });

    it('starts only one run for simultaneous requests', async () => {
        const { id } = await create();
        await settled(id);
        const responses = await Promise.all([rerun(id), rerun(id), rerun(id)]);
        expect(responses.map(r => r.status).sort()).toEqual([200, 409, 409]);
        await settled(id);
        expect(await prisma.result.count({ where: { scanId: id } })).toBe(8);
    });

    it('resume searches only failed and missing points again', async () => {
        let requests = 0;
        google.search = async (_, lat) => {
            requests++;
            if (lat < 41.88 && requests <= 6) throw new Error('page.goto: Timeout 30000ms exceeded.');
            return listed(5);
        };
        const { id, currentRunId } = await create();
        await settled(id);
        expect((await pointsOf(id)).filter(p => p.error)).toHaveLength(2);

        requests = 100;
        expect((await rerun(id, { resume: true })).status).toBe(200);
        const scan = await settled(id);
        expect(scan).toMatchObject({ status: 'COMPLETED', currentRunId });
        expect(requests).toBe(102);
        const points = await pointsOf(id);
        expect(points).toHaveLength(4);
        expect(points.every(p => p.rank === 5 && !p.error)).toBe(true);
        expect(await alertsOf(id)).toHaveLength(0);
        expect((await rerun(id, { resume: true })).status).toBe(409);
    });

    it('replaces the alerts of a run that is resumed', async () => {
        const { id } = await create();
        await settled(id);
        let n = 0;
        google.search = async () => { if (++n > 3) throw new Error('unreadable'); return listed(9); };
        await rerun(id);
        await settled(id);
        expect((await alertsOf(id)).map(a => a.type).sort()).toEqual(['RANK_DOWN', 'SCAN_ERROR']);
        google.search = async () => listed(9);
        await rerun(id, { resume: true });
        await settled(id);
        expect((await alertsOf(id)).map(a => a.type)).toEqual(['RANK_DOWN']);
    });

    it('a clone runs by itself', async () => {
        const { id } = await create();
        await settled(id);
        const { scan } = await (await cloneScan(jsonRequest('POST', { keyword: 'shoes' }), routeParams(id))).json();
        expect(await settled(scan.id)).toMatchObject({ status: 'COMPLETED', keyword: 'shoes' });
        expect((await cloneScan(jsonRequest('POST', { radius: 'x' }), routeParams(id))).status).toBe(400);
    });
});

describe('after a restart', () => {
    const interrupted = (startedAt: number, status = 'RUNNING') => prisma.scan.create({
        data: { keyword: 'k', centerLat: 41.88, centerLng: -87.63, radius: 5, gridSize: 2, status, businessName: 'Zara', currentRunId: `run-${startedAt}-abcdef`, createdAt: new Date(startedAt) },
    });

    it('continues recent scans and reports old ones', async () => {
        const recent = await interrupted(Date.now() - 60_000);
        const point = { lat: 41.88 - 5 / 111.111, lng: -87.63 - 5 / (111.111 * Math.cos(41.88 * Math.PI / 180)) };
        await prisma.result.create({ data: { ...point, scanId: recent.id, runId: recent.currentRunId, rank: 9, topResults: JSON.stringify(listed(9)) } });
        const waiting = await interrupted(Date.now() - 60_000, 'PENDING');
        const old = await interrupted(Date.now() - 5 * 86_400_000);

        await Promise.all([recoverQueue(), recoverQueue()]);

        expect((await settled(recent.id)).status).toBe('COMPLETED');
        const points = await pointsOf(recent.id);
        expect(points).toHaveLength(4);
        expect(points.filter(p => p.rank === 9)).toHaveLength(1);
        expect((await settled(waiting.id)).status).toBe('COMPLETED');
        expect((await getScan(old.id)).status).toBe('FAILED');
        expect((await alertsOf(old.id))[0].message).toMatch(/interrupted when the app closed/);
    });

    it('a scan stuck in RUNNING can be started again by hand', async () => {
        const stuck = await interrupted(Date.now() - 60_000);
        expect((await rerun(stuck.id)).status).toBe(200);
        expect((await settled(stuck.id)).status).toBe('COMPLETED');
    });
});

describe('the queue', () => {
    it('never runs more than two scans and works through the rest', async () => {
        let running = 0, peak = 0;
        google.search = async () => {
            peak = Math.max(peak, ++running);
            await new Promise(r => setTimeout(r, 5));
            running--;
            return listed(1);
        };
        const scans = [];
        for (let i = 0; i < 5; i++) scans.push(await create());
        for (const s of scans) expect((await settled(s.id)).status).toBe('COMPLETED');
        expect(peak).toBe(2);
    });

    it('ignores needless enqueues', async () => {
        const { id } = await create();
        expect(enqueueScan(id)).toBe('duplicate');
        await settled(id);
        enqueueScan(id);
        await until(() => isScanActive(id), a => !a);
        expect(await pointsOf(id)).toHaveLength(4);
    });
});

describe('alerts', () => {
    const ranks = (...values: (number | null)[]) => {
        let i = 0;
        google.search = async () => { const r = values[i++]; return r === null ? [{ name: 'Other', rank: 1, cid: '999' }] : listed(r); };
    };

    it('compares with the previous run only, once', async () => {
        ranks(10, 10, 10, 10);
        const { id } = await create();
        await settled(id);
        expect(await alertsOf(id)).toHaveLength(0);

        ranks(2, 2, 2, 2);
        await rerun(id);
        await settled(id);
        ranks(4, 4, 4, 4);
        await rerun(id);
        await settled(id);

        const alerts = await alertsOf(id);
        expect(alerts.map(a => a.type)).toEqual(['RANK_UP', 'RANK_DOWN']);
        expect(alerts[0].message).toMatch(/improved by 8\.0/);
        expect(alerts[1].message).toMatch(/dropped by 2\.0/);
    });

    it('reports a drop when the business disappears from most points', async () => {
        ranks(2, 18, 18, 18);
        const { id } = await create();
        await settled(id);
        ranks(2, null, null, null);
        await rerun(id);
        await settled(id);
        expect((await alertsOf(id)).map(a => a.type)).toEqual(['RANK_DOWN']);
        ranks(null, null, null, null);
        await rerun(id);
        await settled(id);
        expect((await alertsOf(id)).at(-1)!.message).toMatch(/no longer appears/);
    });

    it('compares with a run in which Google had no results', async () => {
        google.search = async () => [];
        const { id } = await create();
        await settled(id);
        ranks(2, 2, 2, 2);
        await rerun(id);
        await settled(id);
        expect((await alertsOf(id)).map(a => a.type)).toEqual(['RANK_UP']);
    });

    it('keeps one error alert for a scan that fails every time', async () => {
        google.search = async () => { throw new Error('Google shows a captcha'); };
        const { id } = await create({ gridSize: 1 });
        await settled(id);
        await rerun(id);
        await settled(id);
        expect(await alertsOf(id)).toHaveLength(1);
    });
});

describe('tracking by name', () => {
    it('remembers the listing once the whole grid agrees on it', async () => {
        const { id } = await create();
        expect((await settled(id)).placeId).toBe(TARGET.cid);
    });

    it('does not lock onto one of several branches', async () => {
        let n = 0;
        google.search = async () => listed(3, { cid: ++n % 2 ? '11111' : '22222' });
        const { id } = await create();
        expect((await settled(id)).placeId).toBeNull();
        expect((await pointsOf(id)).map(p => p.cid)).toEqual(['11111', '22222', '11111', '22222']);
    });

    it('corrects points where only a similar name was listed', async () => {
        let n = 0;
        const similar = { name: 'Cash For Junk Cars Chicago', cid: '999999', rank: 1 };
        google.search = async () => (++n === 3 ? [similar, { name: 'Cash For Junk Cars LLC', cid: '55555', rank: 6 }] : [similar]);
        const { id } = await create({ businessName: 'Cash For Junk Cars' });
        expect((await settled(id)).placeId).toBe('55555');
        expect((await pointsOf(id)).map(p => p.rank)).toEqual([null, null, 6, null]);
    });

    it('does not claim the ranks of several businesses with similar names', async () => {
        let n = 0;
        google.search = async () => [{ name: ++n % 2 ? 'Max Cash For Junk Cars' : 'Cash For Junk Cars Chicago', cid: String(1000 + n % 2), rank: 1 }];
        const { id } = await create({ businessName: 'Cash For Junk Cars' });
        expect((await settled(id)).placeId).toBeNull();
        expect((await pointsOf(id)).map(p => [p.rank, p.targetName])).toEqual(Array(4).fill([null, null]));
    });

    it('takes the display name from the first match by id', async () => {
        const { id } = await create({ businessName: undefined, placeId: TARGET.cid });
        expect((await settled(id)).businessName).toBe('Zara');
    });
});

describe('creating a scan', () => {
    it.each([
        ['no location', { lat: undefined, lng: undefined }],
        ['a location outside the world', { lat: 141, lng: 0 }],
        ['text as location', { lat: 'north' }],
        ['an unknown shape', { shape: 'HEXAGON' }],
        ['an unknown frequency', { frequency: 'HOURLY' }],
        ['broken points', { customPoints: [{ lat: 1 }] }],
        ['points of the wrong type', { customPoints: 'x' }],
        ['too many points', { customPoints: Array.from({ length: 501 }, (_, i) => ({ lat: i / 100, lng: 1 })) }],
        ['no keyword', { keyword: '  ' }],
        ['an id that is none, without a name', { businessName: '', placeId: 'garbage' }],
    ])('rejects %s', async (_, overrides) => {
        const res = await createScan(jsonRequest('POST', { keyword: 'k', lat: 1, lng: 1, ...overrides }));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toBeTruthy();
        expect(await prisma.scan.count()).toBe(0);
    });

    it('answers 400 to a body that is not JSON', async () => {
        expect((await createScan(jsonRequest('POST', '{'))).status).toBe(400);
    });

    it('accepts numeric text and cleans the business id', async () => {
        const scan = await create({ lat: '41.88', lng: '-87.63', placeId: 'ChIJN1t_tDeuEmsRUsoyG83frY4?authuser=0&hl=en' });
        expect(scan).toMatchObject({ centerLat: 41.88, placeId: 'ChIJN1t_tDeuEmsRUsoyG83frY4', nextRun: null });
        await settled(scan.id);
    });

    it('scans exactly the points it was given', async () => {
        const customPoints = [{ lat: 10, lng: 10, id: 'a', name: 'North' }, { lat: 11, lng: 11, id: 'b' }];
        const scan = await create({ lat: undefined, lng: undefined, customPoints });
        await settled(scan.id);
        expect((await pointsOf(scan.id)).map(p => [p.lat, p.lng])).toEqual([[10, 10], [11, 11]]);
        expect(await getScan(scan.id)).toMatchObject({ centerLat: 10.5, centerLng: 10.5 });
    });
});
