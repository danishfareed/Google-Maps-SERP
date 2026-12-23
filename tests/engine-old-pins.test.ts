import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { google, jsonRequest, routeParams, until } from './fixtures/engine/fakes';

const cleanup = await vi.hoisted(async () => (await import('./fixtures/engine/db')).useTemporaryDatabase());
vi.mock('@/lib/scraper', async () => (await import('./fixtures/engine/fakes')).scraperMock());
vi.mock('@/lib/browser', async () => (await import('./fixtures/engine/fakes')).browserMock());
vi.mock('@/lib/scheduler', async original => ({ ...await original<object>(), startScheduler: vi.fn() }));

import { register } from '@/instrumentation';
import { markOldFailedPins } from '@/lib/oldFailedPins';
import { prisma } from '@/lib/prisma';
import { listRuns } from '@/lib/runHistory';
import { isScanActive } from '@/lib/scanQueue';
import { startScheduler } from '@/lib/scheduler';
import { scanTiming } from '@/lib/scanner';
import { GET as getReport } from '@/app/api/scans/[id]/route';
import { POST as rerunScan } from '@/app/api/scans/[id]/rerun/route';
import { createTables } from './fixtures/engine/db';

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5, 9);
const LISTED = '[{"name":"Zara","rank":4}]', OTHERS = '[{"name":"Other","rank":1}]';
const PLACES = [0, 1, 2].map(i => ({ lat: 40 + i / 100, lng: -80 }));

const addScan = (status = 'COMPLETED') => prisma.scan.create({
    data: {
        id: 's', keyword: 'k', centerLat: 40, centerLng: -80, radius: 5, gridSize: 3, status, businessName: 'Zara', currentRunId: 's-run0',
        customPoints: JSON.stringify(PLACES),
    },
});
/** One run as version 1.9 stored it: every run under the same id, a failed pin as an empty list. */
const addOldRun = (day: number, lists: string[]) => prisma.result.createMany({
    data: lists.map((topResults, i) => ({
        ...PLACES[i], scanId: 's', runId: 's-run0', topResults, rank: topResults === LISTED ? 4 : null,
        runAt: new Date(START + day * DAY), capturedAt: new Date(START + day * DAY + i * 20_000),
    })),
});
const errors = async () => (await prisma.result.findMany({ orderBy: [{ capturedAt: 'asc' }] })).map(r => r.error);
const restartServer = () => { (globalThis as any).gbpOldFailedPins = null; };
const resume = () => rerunScan(jsonRequest('POST', { resume: true }), routeParams('s'));
const settled = () => until(() => prisma.scan.findUniqueOrThrow({ where: { id: 's' } }), s => !['PENDING', 'RUNNING'].includes(s.status) && !isScanActive('s'));
const FAILED = expect.stringMatching(/most likely failed/);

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
    google.search = async () => [{ name: 'Zara', rank: 2 }];
    restartServer();
    await prisma.scan.deleteMany();
    await prisma.globalSetting.deleteMany();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('failed pins of older versions', () => {
    it('get a reason, and nothing else is touched', async () => {
        await addScan();
        await addOldRun(0, [LISTED, '[]', OTHERS]);
        await prisma.result.create({ data: { ...PLACES[0], scanId: 's', runId: 'new', topResults: '[]', error: 'Google asked for a captcha', capturedAt: new Date(START + DAY) } });
        expect(await markOldFailedPins()).toBe(1);
        expect(await errors()).toEqual([null, FAILED, null, 'Google asked for a captcha']);
    });

    it('are marked once per database, so a real empty list stays one', async () => {
        await addScan();
        await addOldRun(0, ['[]']);
        expect(await Promise.all([markOldFailedPins(), markOldFailedPins()])).toEqual([1, 1]);
        await addOldRun(1, ['[]']);
        for (let start = 0; start < 2; start++) {
            restartServer();
            expect(await markOldFailedPins()).toBe(0);
        }
        expect(await errors()).toEqual([FAILED, null]);
    });

    it('are marked by the next attempt when one is interrupted', async () => {
        await addScan();
        await addOldRun(0, ['[]', '[]']);
        await prisma.$executeRawUnsafe(`CREATE TRIGGER stop BEFORE UPDATE ON Result BEGIN SELECT RAISE(ABORT, 'stopped'); END`);
        await expect(markOldFailedPins()).rejects.toThrow();
        await prisma.$executeRawUnsafe('DROP TRIGGER stop');
        expect(await prisma.globalSetting.count()).toBe(0);
        expect(await errors()).toEqual([null, null]);
        expect(await markOldFailedPins()).toBe(2);
    });

    it('are marked before the server answers and the scheduler starts', async () => {
        await addScan();
        await addOldRun(0, ['[]']);
        vi.stubEnv('NEXT_RUNTIME', 'nodejs');
        let seen: unknown;
        vi.mocked(startScheduler).mockImplementationOnce(() => { seen = prisma.globalSetting.count(); });
        await register();
        expect(await seen).toBe(1);
        expect(await errors()).toEqual([FAILED]);
    });

    it('are marked before a scan stores its first pin', async () => {
        await addScan('STOPPED');
        google.search = async () => [];
        expect((await resume()).status).toBe(200);
        expect((await settled()).status).toBe('COMPLETED');
        restartServer();
        await markOldFailedPins();
        expect(await errors()).toEqual([null, null, null]);
    });
});

describe('"Scan missing pins" on an old report', () => {
    it('searches the failed pins again', async () => {
        await addScan();
        await addOldRun(0, [LISTED, '[]', '[]']);
        await markOldFailedPins();
        const report = await (await getReport(jsonRequest('GET'), routeParams('s'))).json();
        expect(report.runs).toMatchObject([{ failedPoints: 2 }]);

        const searched: number[] = [];
        google.search = async (_, lat) => { searched.push(lat); return lat === PLACES[1].lat ? [] : [{ name: 'Zara', rank: 2 }]; };
        expect((await resume()).status).toBe(200);
        expect(await settled()).toMatchObject({ status: 'COMPLETED', currentRunId: 's-run0' });
        expect(searched.sort()).toEqual([PLACES[1].lat, PLACES[2].lat]);
        expect((await listRuns('s')).map(r => r.summary)).toMatchObject([{ capturedPoints: 3, foundPoints: 2, failedPoints: 0 }]);
        // The pin without results is no failed one
        expect((await resume()).status).toBe(409);
    });

    it('continues only the last of several runs that share an id', async () => {
        await addScan();
        await addOldRun(0, [LISTED, '[]', LISTED]);
        await addOldRun(1, [LISTED, OTHERS, '[]']);
        await markOldFailedPins();
        const [earlier] = await listRuns('s');

        const searched: number[] = [];
        google.search = async (_, lat) => { searched.push(lat); return [{ name: 'Zara', rank: 2 }]; };
        expect((await resume()).status).toBe(200);
        const scan = await settled();
        expect(scan.status).toBe('COMPLETED');
        expect(searched).toEqual([PLACES[2].lat]);

        const runs = await listRuns('s');
        expect(runs).toHaveLength(2);
        expect(runs[0].summary).toEqual(earlier.summary);
        expect(runs[1]).toMatchObject({ runId: scan.currentRunId, summary: { capturedPoints: 3, foundPoints: 2, failedPoints: 0 } });
    });

    it('is refused when only an earlier run has failed pins', async () => {
        await addScan();
        await addOldRun(0, [LISTED, '[]', LISTED]);
        await addOldRun(1, [LISTED, LISTED, LISTED]);
        await markOldFailedPins();
        expect((await resume()).status).toBe(409);
    });
});
