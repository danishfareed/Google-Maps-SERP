import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { google, jsonRequest, routeParams, until } from './fixtures/engine/fakes';

const cleanup = await vi.hoisted(async () => {
    process.env.TZ = 'America/Chicago';
    return (await import('./fixtures/engine/db')).useTemporaryDatabase();
});
vi.mock('@/lib/scraper', async () => (await import('./fixtures/engine/fakes')).scraperMock());
vi.mock('@/lib/browser', async () => (await import('./fixtures/engine/fakes')).browserMock());

import { prisma } from '@/lib/prisma';
import { createTables } from './fixtures/engine/db';
import { isScanActive } from '@/lib/scanQueue';
import { computeNextRun, runSchedulerTick, triggerScheduledScan } from '@/lib/scheduler';
import { scanTiming } from '@/lib/scanner';
import { GET as getMissed, POST as runMissed } from '@/app/api/system/lookback/route';
import { POST as createScan } from '@/app/api/scans/route';
import { POST as rerunScan } from '@/app/api/scans/[id]/rerun/route';
import { POST as cancelSchedule } from '@/app/api/scans/[id]/cancel-schedule/route';

const HOUR = 3_600_000;
const getScan = (id: string) => prisma.scan.findUniqueOrThrow({ where: { id } });
const settled = (id: string) => until(() => getScan(id), s => !['PENDING', 'RUNNING'].includes(s.status) && !isScanActive(id));
const runsOf = async (id: string) => (await prisma.result.groupBy({ by: ['runId'], where: { scanId: id } })).length;

async function scheduled(overrides: object = {}) {
    return prisma.scan.create({
        data: {
            keyword: 'k', centerLat: 41.88, centerLng: -87.63, radius: 5, gridSize: 1, status: 'COMPLETED', frequency: 'DAILY',
            currentRunId: 'old-run0', nextRun: new Date(Date.now() - 2 * HOUR), createdAt: new Date(Date.now() - 50 * HOUR),
            results: { create: { lat: 41.88, lng: -87.63, runId: 'old-run0', topResults: '[]' } },
            ...overrides,
        },
    });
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
    await prisma.scan.deleteMany();
});

describe('computeNextRun', () => {
    const local = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min);

    it('keeps the time of day, however late the last run finished', () => {
        expect(computeNextRun('DAILY', local(2026, 6, 1, 9), local(2026, 6, 1, 11, 40))).toEqual(local(2026, 6, 2, 9));
        expect(computeNextRun('WEEKLY', local(2026, 6, 1, 9), local(2026, 6, 1, 9))).toEqual(local(2026, 6, 8, 9));
    });
    it('skips slots missed while the app was closed', () => {
        expect(computeNextRun('DAILY', local(2026, 6, 1, 9), local(2026, 8, 20, 8))).toEqual(local(2026, 8, 20, 9));
        expect(computeNextRun('WEEKLY', local(2026, 6, 1, 9), local(2026, 8, 20, 8))).toEqual(local(2026, 8, 24, 9));
    });
    it('stays at the same hour across clock changes', () => {
        expect(computeNextRun('DAILY', local(2026, 3, 7, 9), local(2026, 3, 7, 10))).toEqual(local(2026, 3, 8, 9));
        expect(computeNextRun('DAILY', local(2026, 10, 25, 9), local(2026, 11, 1, 9, 30))).toEqual(local(2026, 11, 2, 9));
        expect(computeNextRun('WEEKLY', local(2026, 2, 1, 9), local(2026, 3, 30, 10))!.getHours()).toBe(9);
    });
    it('always lies in the future', () => {
        for (let h = 0; h < 24 * 400; h += 7) {
            const anchor = local(2026, 1, 1, 2, 30);
            const now = new Date(anchor.getTime() + h * HOUR);
            const next = computeNextRun('DAILY', anchor, now)!;
            expect(next.getTime()).toBeGreaterThan(now.getTime());
            expect(next.getTime() - now.getTime()).toBeLessThanOrEqual(25 * HOUR);
        }
    });
    it('has nothing to offer for one-time scans', () => {
        expect(computeNextRun('ONCE', new Date())).toBeNull();
    });
});

describe('a due scan', () => {
    it('gets a new run with new data and a next slot at the same time of day', async () => {
        const scan = await scheduled();
        await runSchedulerTick();
        const after = await settled(scan.id);
        expect(after.status).toBe('COMPLETED');
        expect(after.currentRunId).not.toBe('old-run0');
        expect(await runsOf(scan.id)).toBe(2);
        expect(after.nextRun!.getTime() - scan.nextRun!.getTime()).toBe(24 * HOUR);
    });

    it('starts once although the timer and two pages notice it together', async () => {
        const scan = await scheduled();
        const ask = async () => (await runMissed(jsonRequest('POST', { scanIds: [scan.id] }))).json();
        const [a, b] = await Promise.all([ask(), ask(), runSchedulerTick()]);
        await settled(scan.id);
        expect(a.count + b.count).toBeLessThanOrEqual(1);
        expect(await runsOf(scan.id)).toBe(2);

        expect((await ask()).results).toEqual([{ id: scan.id, result: 'not_due' }]);
        expect(await runsOf(scan.id)).toBe(2);
    });

    it.each(['FAILED', 'STOPPED'])('runs again after a %s run', async (status) => {
        const scan = await scheduled({ status });
        expect((await (await getMissed()).json()).missedScans.map((s: any) => s.id)).toEqual([scan.id]);
        await runSchedulerTick();
        expect((await settled(scan.id)).status).toBe('COMPLETED');
        expect(await runsOf(scan.id)).toBe(2);
    });

    it('keeps its schedule when the run fails', async () => {
        google.search = async () => { throw new Error('captcha'); };
        const scan = await scheduled();
        await runSchedulerTick();
        const after = await settled(scan.id);
        expect(after.status).toBe('FAILED');
        expect(after.nextRun!.getTime()).toBeGreaterThan(Date.now());
    });
});

describe('schedule upkeep', () => {
    it('gives a slot to recurring scans that lost theirs, and leaves others alone', async () => {
        const lost = await scheduled({ nextRun: null, status: 'FAILED' });
        const once = await scheduled({ frequency: 'ONCE', nextRun: null });
        const future = await scheduled({ nextRun: new Date(Date.now() + HOUR) });
        await runSchedulerTick();
        const next = (await getScan(lost.id)).nextRun!;
        expect(next.getTime()).toBeGreaterThan(Date.now());
        expect(next.getMinutes()).toBe(lost.createdAt.getMinutes());
        expect((await getScan(once.id)).nextRun).toBeNull();
        expect(await runsOf(future.id)).toBe(1);
    });

    it('is set as soon as a recurring scan is created', async () => {
        const res = await createScan(jsonRequest('POST', { keyword: 'k', lat: 1, lng: 1, gridSize: 1, frequency: 'WEEKLY' }));
        const scan = await res.json();
        expect(new Date(scan.nextRun).getTime() - new Date(scan.createdAt).getTime()).toBeGreaterThan(6.9 * 24 * HOUR);
        expect((await settled(scan.id)).nextRun!.toISOString()).toBe(scan.nextRun);
    });

    it('is not moved by a manual run, and cancelling during a run sticks', async () => {
        const nextRun = new Date(Date.now() + 5 * HOUR);
        const scan = await scheduled({ nextRun });
        await rerunScan(jsonRequest('POST'), routeParams(scan.id));
        expect((await settled(scan.id)).nextRun).toEqual(nextRun);

        google.search = async () => { await cancelSchedule(jsonRequest('POST'), routeParams(scan.id)); return []; };
        await rerunScan(jsonRequest('POST'), routeParams(scan.id));
        expect(await settled(scan.id)).toMatchObject({ frequency: 'ONCE', nextRun: null, status: 'COMPLETED' });
    });

    it('a manual run replaces an overdue one', async () => {
        const scan = await scheduled();
        await rerunScan(jsonRequest('POST'), routeParams(scan.id));
        await settled(scan.id);
        expect(await triggerScheduledScan(scan.id)).toBe('not_due');
        expect(await runsOf(scan.id)).toBe(2);
    });

    it('rejects malformed requests', async () => {
        expect((await runMissed(jsonRequest('POST', { scanIds: 'x' }))).status).toBe(400);
        expect((await runMissed(jsonRequest('POST', '{'))).status).toBe(400);
        expect((await (await runMissed(jsonRequest('POST', { scanIds: ['nope'] }))).json()).results).toEqual([{ id: 'nope', result: 'not_found' }]);
    });
});
