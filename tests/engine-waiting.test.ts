import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserStats, google, jsonRequest, routeParams, until } from './fixtures/engine/fakes';

const cleanup = await vi.hoisted(async () => (await import('./fixtures/engine/db')).useTemporaryDatabase());
vi.mock('@/lib/scraper', async () => (await import('./fixtures/engine/fakes')).scraperMock());
vi.mock('@/lib/browser', async () => (await import('./fixtures/engine/fakes')).browserMock());

import { prisma } from '@/lib/prisma';
import { createTables } from './fixtures/engine/db';
import { getQueueStatus, isScanActive } from '@/lib/scanQueue';
import { runSchedulerTick } from '@/lib/scheduler';
import { scanTiming } from '@/lib/scanner';
import { POST as runMissed } from '@/app/api/system/lookback/route';
import { POST as rerunScan } from '@/app/api/scans/[id]/rerun/route';

const HOUR = 3_600_000;
const getScan = (id: string) => prisma.scan.findUniqueOrThrow({ where: { id } });
const settled = (id: string) => until(() => getScan(id), s => !['PENDING', 'RUNNING'].includes(s.status) && !isScanActive(id));
const alertsOf = (scanId: string) => prisma.alert.findMany({ where: { scanId } });

const addScan = (data: object = {}) => prisma.scan.create({
    data: {
        keyword: 'k', centerLat: 41.88, centerLng: -87.63, radius: 5, gridSize: 1, status: 'COMPLETED', frequency: 'WEEKLY',
        currentRunId: 'run-1700000000000-before', nextRun: new Date(Date.now() - HOUR), createdAt: new Date(Date.now() - 400 * HOUR), ...data,
    },
});
/** A scan that was running when the app closed: 2 of its 4 points are captured. */
async function addInterrupted(minutesAgo = 1) {
    const startedAt = Date.now() - minutesAgo * 60_000;
    const points = [1, 2, 3, 4].map(n => ({ lat: 40 + n / 100, lng: -80 }));
    const scan = await addScan({ businessName: 'Zara', status: 'RUNNING', frequency: 'ONCE', nextRun: null, currentRunId: `run-${startedAt}-abcdef`, customPoints: JSON.stringify(points) });
    await prisma.result.createMany({
        data: points.slice(0, 2).map(p => ({ ...p, scanId: scan.id, runId: scan.currentRunId, rank: 9, topResults: '[{"name":"Zara","rank":9}]', capturedAt: new Date(startedAt) })),
    });
    return scan;
}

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
    google.search = async () => [{ name: 'Zara', rank: 1 }];
    browserStats.missing = true;
    // Every test is the first start of a server
    (globalThis as any).gbpScanQueue.recovery = null;
    await prisma.scan.deleteMany();
    await prisma.alert.deleteMany();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('while the browser is missing', () => {
    it('an overdue scan keeps its slot and starts once the browser is there', async () => {
        const scan = await addScan();
        await runSchedulerTick();
        await runSchedulerTick();
        expect(await getScan(scan.id)).toEqual(scan);

        browserStats.missing = false;
        await runSchedulerTick();
        const after = await settled(scan.id);
        expect(after.status).toBe('COMPLETED');
        expect(after.nextRun!.getTime() - scan.nextRun!.getTime()).toBe(7 * 24 * HOUR);
        expect(await alertsOf(scan.id)).toHaveLength(0);
    });

    it('an interrupted scan waits and then continues where it stopped', async () => {
        const scan = await addInterrupted();
        await runSchedulerTick();
        expect(getQueueStatus()).toMatchObject({ activeCount: 0, queuedCount: 0 });
        expect(await getScan(scan.id)).toMatchObject({ status: 'PENDING', currentRunId: scan.currentRunId });

        browserStats.missing = false;
        await runSchedulerTick();
        expect(await settled(scan.id)).toMatchObject({ status: 'COMPLETED', currentRunId: scan.currentRunId });
        const points = await prisma.result.findMany({ where: { scanId: scan.id }, orderBy: { lat: 'asc' } });
        expect(points.map(p => p.rank)).toEqual([9, 9, 1, 1]);
    });

    it('a run interrupted days ago is reported at once', async () => {
        const scan = await addInterrupted(3 * 24 * 60);
        await runSchedulerTick();
        expect((await getScan(scan.id)).status).toBe('FAILED');
        expect((await alertsOf(scan.id)).map(a => a.message).join()).toMatch(/interrupted when the app closed/);
    });

    it('is reported once where no notice shows the download', async () => {
        const scan = await addScan();
        await runSchedulerTick();
        await runSchedulerTick();
        const alerts = await alertsOf(scan.id);
        expect(alerts.map(a => a.message)).toEqual(['The scan for "k" could not start yet. The browser is not installed.']);

        await prisma.alert.deleteMany();
        await runSchedulerTick();
        expect(await alertsOf(scan.id)).toHaveLength(0);
    });

    it('raises no alert in the desktop app, which shows the download itself', async () => {
        vi.stubEnv('GEORANKER_IS_ELECTRON', '1');
        const scan = await addScan();
        await runSchedulerTick();
        expect(await alertsOf(scan.id)).toHaveLength(0);
        expect((await getScan(scan.id)).status).toBe('COMPLETED');
    });

    it('a page that asks for missed scans cannot use up the slot either', async () => {
        const scan = await addScan();
        const body = await (await runMissed(jsonRequest('POST', { scanIds: [scan.id] }))).json();
        expect(body).toMatchObject({ count: 0, results: [{ id: scan.id, result: 'waiting' }] });
        expect(await getScan(scan.id)).toEqual(scan);
    });

    it('a start by hand fails at once with the reason and leaves the slot alone', async () => {
        const scan = await addScan();
        expect((await rerunScan(jsonRequest('POST'), routeParams(scan.id))).status).toBe(200);
        expect(await settled(scan.id)).toMatchObject({ status: 'FAILED', nextRun: scan.nextRun });
        expect((await alertsOf(scan.id)).map(a => a.message)).toEqual(['Scan failed for "k": The browser is not installed.']);

        browserStats.missing = false;
        await runSchedulerTick();
        expect((await settled(scan.id)).status).toBe('COMPLETED');
    });
});

it('a browser that is there but does not start fails the run and says why', async () => {
    browserStats.missing = false;
    const { launchChromium } = await import('@/lib/browser');
    vi.mocked(launchChromium).mockRejectedValueOnce(new Error('spawn chrome EACCES'));
    const scan = await addScan();
    await runSchedulerTick();
    const after = await settled(scan.id);
    expect(after.status).toBe('FAILED');
    expect(after.nextRun!.getTime()).toBeGreaterThan(Date.now());
    expect((await alertsOf(scan.id)).map(a => a.message)).toEqual(['Scan failed for "k": spawn chrome EACCES']);
});
