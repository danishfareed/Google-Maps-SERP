import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const cleanup = await vi.hoisted(async () => (await import('./fixtures/engine/db')).useTemporaryDatabase());

import { prisma } from '@/lib/prisma';
import { DELETE, GET as getScan, PATCH } from '@/app/api/scans/[id]/route';
import { GET as getSummary } from '@/app/api/scans/[id]/summary/route';
import { GET as getAudit } from '@/app/api/scans/[id]/audit/route';
import { GET as getCompetitors } from '@/app/api/scans/[id]/competitors/route';
import { GET as getHeatmap } from '@/app/api/scans/[id]/heatmap/route';
import { GET as getShare } from '@/app/api/scans/[id]/share-of-voice/route';
import { GET as getCompare } from '@/app/api/scans/[id]/compare/route';
import { GET as getVolatility } from '@/app/api/scans/[id]/volatility/route';
import { GET as getHistory } from '@/app/api/scans/history/route';
import { GET as getOverview } from '@/app/api/scans/overview/route';
import { GET as getCannibalization } from '@/app/api/scans/cannibalization/route';
import { GET as getDashboard } from '@/app/api/dashboard/route';
import { createTables } from './fixtures/engine/db';
import { ACME, BOLT, CHAIN_NORTH, CHAIN_SOUTH, point, serp } from './fixtures/analytics/points';

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5, 9);

const call = async (handler: Handler, id: string, query = '', init?: RequestInit) => {
    const response = await handler(new Request(`http://localhost/api${query}`, init), { params: Promise.resolve({ id }) });
    return { status: response.status, body: await response.json() };
};
const search = async (handler: (request: Request) => Promise<Response>, params: Record<string, string>) => {
    const response = await handler(new Request(`http://localhost/api?${new URLSearchParams(params)}`));
    return { status: response.status, body: await response.json() };
};
const patch = (id: string, body: unknown) => call(PATCH, id, '', { method: 'PATCH', body: typeof body === 'string' ? body : JSON.stringify(body) });

/** Stores a run: one entry per point with the listings found there, or an error text. */
async function addRun(scanId: string, runId: string | null, at: number, points: string[], target = ACME.cid) {
    await prisma.result.createMany({
        data: points.map((stored, i) => {
            const failed = !stored.startsWith('[');
            return {
                ...point(i, failed ? '[]' : stored, target), error: failed ? stored : null,
                scanId, runId, runAt: new Date(at), capturedAt: new Date(at + i * 20_000),
            };
        }),
    });
}
const addScan = (id: string, data: object = {}) => prisma.scan.create({
    data: {
        id, keyword: 'plumber', status: 'COMPLETED', centerLat: 40, centerLng: -80, radius: 5, gridSize: 3,
        businessName: ACME.name, placeId: ACME.cid, currentRunId: 'r2', ...data,
    },
});

const FIRST = serp(ACME, BOLT), THIRD = serp(BOLT, CHAIN_NORTH, ACME), ABSENT = serp(BOLT, CHAIN_SOUTH);

beforeAll(async () => {
    await createTables(prisma);
    vi.spyOn(console, 'log').mockImplementation(() => { });
    vi.spyOn(console, 'error').mockImplementation(() => { });
});
afterAll(async () => {
    await prisma.$disconnect();
    cleanup();
});
beforeEach(async () => {
    await prisma.scan.deleteMany();
    await prisma.alert.deleteMany();
});

describe('a scan with two runs', () => {
    beforeEach(async () => {
        await addScan('s');
        await addRun('s', 'r1', START, [THIRD, ABSENT, ABSENT, THIRD]);
        await addRun('s', 'r2', START + DAY, [FIRST, THIRD, ABSENT, 'blocked']);
    });

    it('shows the current run and offers the earlier one', async () => {
        const { body } = await call(getScan, 's');
        expect(body.activeRunId).toBe('r2');
        expect(body.scan.results).toHaveLength(4);
        expect(body.runs).toMatchObject([
            { runId: 'r1', runAt: new Date(START).toISOString(), resultCount: 4, failedPoints: 0 },
            { runId: 'r2', resultCount: 4, capturedPoints: 3, failedPoints: 1 },
        ]);
        expect(body.metrics).toMatchObject({ avgRank: 2, atgr: 8.3, coverage: 66.7, solv: 66.7 });

        const earlier = await call(getScan, 's', '?runId=r1');
        expect(earlier.body).toMatchObject({ activeRunId: 'r1', metrics: { avgRank: 3, atgr: 12, coverage: 50 } });
        expect((await call(getScan, 's', '?runId=nope')).status).toBe(404);
    });

    it('bases every report on that one run', async () => {
        const { body: summary } = await call(getSummary, 's');
        expect(summary.metrics).toMatchObject({ avgRank: 2, atgr: 8.3, totalPoints: 4, capturedPoints: 3, failedPoints: 1, top3Pct: 66.7 });
        expect(summary.summary).toContain('2 of 3 grid points');

        const { body: rivals } = await call(getCompetitors, 's');
        expect(rivals.competitors.map((c: { name: string }) => c.name)).not.toContain(ACME.name);
        expect(rivals).toMatchObject({ totalGridPoints: 3, failedGridPoints: 1, uniqueCompetitors: 3, target: { name: ACME.name, appearances: 2 } });

        const { body: share } = await call(getShare, 's');
        expect(share.leaderboard.reduce((sum: number, e: { sov: number }) => sum + e.sov, 0)).toBeCloseTo(100, 0);
        expect(share.distribution).toEqual({ top3: 2, top5: 0, top10: 0, top20: 0, notFound: 1, notCaptured: 1 });

        const { body: heat } = await call(getHeatmap, 's');
        expect(heat.points.map((p: { rank: number | null }) => p.rank)).toEqual([1, 3, 21, null]);

        const { body: audit } = await call(getAudit, 's');
        expect(audit.business).toMatchObject({ avgRank: 2, appearances: 2, totalPoints: 3, failedPoints: 1 });
        for (const category of audit.audit.categories) {
            expect(category.score === null || (category.score >= 0 && category.score <= 100)).toBe(true);
        }
    });

    it('compares the runs where both have data', async () => {
        const { body } = await call(getCompare, 's');
        expect(body).toMatchObject({ runA: { runId: 'r1' }, runB: { runId: 'r2' } });
        expect(body.points.map((p: { change: number | null; direction: string }) => [p.change, p.direction])).toEqual([
            [2, 'improved'], [18, 'improved'], [null, 'unchanged'], [null, 'unknown'],
        ]);
        // Whole grid of the three shared points: (3 + 21 + 21) / 3 before, (1 + 3 + 21) / 3 after
        expect(body.delta).toMatchObject({ atgrChange: 6.67, comparedPoints: 3, improvedPoints: 2, unknownPoints: 1 });
        expect((await call(getCompare, 's', '?runA=r1')).status).toBe(400);
        expect((await call(getCompare, 's', '?runA=r1&runB=x')).status).toBe(404);
    });

    it('measures volatility including points that dropped out', async () => {
        const { body } = await call(getVolatility, 's');
        // Point 1 moved 3 -> 1, point 2 from nowhere to 3, point 4 has only one capture
        expect(body).toMatchObject({ runsAnalyzed: 2, totalPoints: 2, improvingPoints: 2, overallVolatility: 5 });
    });

    it('lists the runs as history, whatever the capitals in the search', async () => {
        const { body } = await search(getHistory, { keyword: 'PLUMBER', businessName: 'acme plumbing' });
        expect(body.history).toMatchObject([{ runId: 'r1', avgRank: 3, atgr: 12 }, { runId: 'r2', avgRank: 2, atgr: 8.3 }]);
        expect((await search(getHistory, { keyword: 'plumber' })).status).toBe(400);
        await addScan('elsewhere', { centerLat: 45, currentRunId: 'e' });
        await addRun('elsewhere', 'e', START, [ABSENT]);
        expect((await search(getHistory, { keyword: 'plumber', businessName: ACME.name })).body.history).toHaveLength(3);
        expect((await search(getHistory, { keyword: 'plumber', businessName: ACME.name, scanId: 's' })).body.history).toHaveLength(2);
        expect((await search(getHistory, { keyword: "x' OR 1=1 --", businessName: ACME.name })).body.history).toEqual([]);
    });

    it('sums up the business and the dashboard', async () => {
        const { body } = await search(getOverview, { businessName: ACME.name });
        expect(body.locations).toMatchObject([{ keyword: 'plumber', avgRank: 2, atgr: 8.33, trend: 'improving', runCount: 2 }]);
        expect(body.aggregate).toMatchObject({ totalScans: 1, bestKeyword: { keyword: 'plumber' } });
        expect((await search(getOverview, { businessName: 'Nobody' })).status).toBe(404);

        const dashboard = await (await getDashboard()).json();
        expect(dashboard).toMatchObject({ scansCount: 1, completedScans: 1, activeScans: 0, failedScans: 0 });
        expect(dashboard.recentScans[0]).toMatchObject({ id: 's', runCount: 2, failedPoints: 1, metrics: { avgRank: 2 } });
    });

    it('starts empty when a new run has begun, and keeps the last results when it brought none', async () => {
        await prisma.scan.update({ where: { id: 's' }, data: { status: 'RUNNING', currentRunId: 'r3' } });
        const running = await call(getScan, 's');
        expect(running.body).toMatchObject({ activeRunId: 'r3', metrics: null, scan: { results: [] } });
        // Reports still describe the last finished run
        expect((await call(getSummary, 's')).body.scan.runId).toBe('r2');

        await prisma.scan.update({ where: { id: 's' }, data: { status: 'FAILED' } });
        expect((await call(getScan, 's')).body.activeRunId).toBe('r2');
    });

    it('deletes a scan with its results and alerts', async () => {
        await prisma.alert.create({ data: { type: 'RANK_UP', message: 'x', scanId: 's' } });
        expect(await call(DELETE, 's')).toMatchObject({ status: 200, body: { success: true } });
        expect(await prisma.result.count()).toBe(0);
        expect(await prisma.alert.count()).toBe(0);
        expect((await call(DELETE, 's')).status).toBe(404);
        expect((await call(getScan, 's')).status).toBe(404);
    });
});

describe('older databases', () => {
    it('separates scheduled executions that were stored under one run id', async () => {
        await addScan('s', { currentRunId: 's-run0' });
        for (let day = 0; day < 3; day++) await addRun('s', 's-run0', START + day * DAY, [day === 2 ? FIRST : THIRD, ABSENT]);

        const { body } = await call(getScan, 's');
        expect(body.runs.map((r: { runId: string }) => r.runId)).toEqual(['s-run0~1', 's-run0~2', 's-run0']);
        expect(body.scan.results).toHaveLength(2);
        expect(body.metrics.avgRank).toBe(1);
        expect((await call(getScan, 's', '?runId=s-run0~1')).body.metrics.avgRank).toBe(3);
        expect((await call(getVolatility, 's')).body.runsAnalyzed).toBe(3);
    });

    it('treats a run that was resumed as one run and keeps the successful capture', async () => {
        await addScan('s', { currentRunId: 'r' });
        await addRun('s', 'r', START, [FIRST, 'blocked']);
        await prisma.result.create({
            data: { ...point(1, THIRD, ACME.cid), scanId: 's', runId: 'r', runAt: new Date(START + 3_600_000), capturedAt: new Date(START + 3_600_000) },
        });
        const { body } = await call(getScan, 's');
        expect(body.runs).toHaveLength(1);
        expect(body.runs[0]).toMatchObject({ resultCount: 2, failedPoints: 0, metrics: { avgRank: 2, coverage: 100 } });
    });

    it('reads rows without a run id', async () => {
        await addScan('s', { currentRunId: null });
        await addRun('s', null, START, [FIRST, ABSENT]);
        const { body } = await call(getScan, 's');
        expect(body).toMatchObject({ activeRunId: 's-legacy', runs: [{ runId: 's-legacy', resultCount: 2 }] });
        expect(body.scan.results).toHaveLength(2);
    });
});

describe('points where Google has no results', () => {
    it('count as captured and not found in every report', async () => {
        await addScan('s', { currentRunId: 'r' });
        await addRun('s', 'r', START, [FIRST, THIRD, '[]', '[]']);

        const { body } = await call(getScan, 's');
        expect(body.runs).toMatchObject([{ resultCount: 4, capturedPoints: 4, failedPoints: 0 }]);
        expect(body.metrics).toMatchObject({ avgRank: 2, atgr: 11.5, coverage: 50 });

        const { body: summary } = await call(getSummary, 's');
        expect(summary.metrics).toMatchObject({ atgr: 11.5, capturedPoints: 4, failedPoints: 0 });
        expect(summary.summary).toContain('2 of 4 grid points');
        expect((await call(getShare, 's')).body.distribution).toMatchObject({ top3: 2, notFound: 2, notCaptured: 0 });
        expect((await call(getHeatmap, 's')).body.points.map((p: { rank: number | null }) => p.rank)).toEqual([1, 3, 21, 21]);
        expect((await call(getCompetitors, 's')).body).toMatchObject({ totalGridPoints: 4, failedGridPoints: 0 });
    });

    it('may be all there is', async () => {
        await addScan('s', { currentRunId: 'r' });
        await addRun('s', 'r', START, Array(9).fill('[]'));
        const { body } = await call(getSummary, 's');
        expect(body.metrics).toMatchObject({ avgRank: null, atgr: 21, capturedPoints: 9, failedPoints: 0 });
        expect((await call(getCompetitors, 's')).body).toMatchObject({ competitors: [], marketConcentrationLabel: 'No Data' });
        for (const report of [getScan, getAudit, getShare, getHeatmap]) {
            expect((await call(report, 's')).status).toBe(200);
        }
    });
});

describe('scans without usable data', () => {
    it('reports a run whose points all failed without inventing ranks', async () => {
        await addScan('s', { currentRunId: 'r' });
        await addRun('s', 'r', START, ['blocked', 'blocked']);
        const { body } = await call(getSummary, 's');
        expect(body.metrics).toMatchObject({ avgRank: null, atgr: null, capturedPoints: 0, failedPoints: 2 });
        expect(body.summary).toContain('could be captured');
        expect((await call(getAudit, 's')).status).toBe(404);
        expect((await call(getCompetitors, 's')).body).toMatchObject({ competitors: [], uniqueCompetitors: 0, marketConcentrationLabel: 'No Data' });
        expect((await search(getHistory, { keyword: 'plumber', businessName: ACME.name })).body.history).toEqual([]);
    });

    it('answers for scans without results or without a business', async () => {
        await addScan('empty', { status: 'FAILED', currentRunId: 'r' });
        await addScan('none', { businessName: null, placeId: null, currentRunId: 'r' });
        await addRun('none', 'r', START, [FIRST, ABSENT], 'nobody');

        expect((await call(getSummary, 'empty')).status).toBe(404);
        expect((await call(getScan, 'empty')).body).toMatchObject({ runs: [], metrics: null, scan: { results: [] } });
        expect((await call(getHeatmap, 'empty')).body).toMatchObject({ points: [], avgVisibility: 0 });

        expect((await call(getAudit, 'none')).status).toBe(400);
        expect((await call(getScan, 'none')).body.metrics).toBeNull();
        expect((await call(getSummary, 'none')).body.metrics.atgr).toBeNull();
        expect((await call(getShare, 'none')).body.targetEntry).toBeNull();
    });
});

describe('changing a scan', () => {
    beforeEach(async () => {
        await addScan('s', { currentRunId: 'r', customPoints: '[{"lat":40,"lng":-80}]' });
        await addRun('s', 'r', START, [FIRST, THIRD, ABSENT, 'blocked']);
    });

    it.each([
        [{ keyword: ' ' }], [{ radius: 'far' }], [{ gridSize: 2.5 }], [{ gridSize: 99 }], [{ shape: 'HEX' }],
        [{ frequency: 'HOURLY' }], [{ businessName: 5 }], [{ placeId: 'garbage' }], [{ status: 'COMPLETED' }], ['{broken'],
    ])('rejects %j', async body => {
        expect((await patch('s', body)).status).toBe(400);
        expect(await prisma.scan.findUnique({ where: { id: 's' } })).toMatchObject({ keyword: 'plumber', radius: 5, gridSize: 3 });
    });

    it('re-ranks the stored results for another business and forgets the old id', async () => {
        const { status, body } = await patch('s', { businessName: BOLT.name });
        expect(status).toBe(200);
        expect(body).toMatchObject({ businessName: BOLT.name, placeId: null });
        const { body: report } = await call(getScan, 's');
        expect(report.scan.results.map((r: { rank: number | null }) => r.rank)).toEqual([2, 1, 1, null]);
        expect(report.metrics).toMatchObject({ foundPoints: 3, failedPoints: 1 });
    });

    it('applies a new grid and schedule', async () => {
        expect((await patch('s', { radius: 8 })).body).toMatchObject({ radius: 8, customPoints: null });
        const weekly = (await patch('s', { frequency: 'WEEKLY' })).body;
        expect(Date.parse(weekly.nextRun)).toBeGreaterThan(Date.now() + 6 * DAY);
        expect((await patch('s', { frequency: 'ONCE' })).body.nextRun).toBeNull();
    });

    it('does not mix two keywords in one history, or change a scan that is running', async () => {
        expect((await patch('s', { keyword: 'electrician' })).status).toBe(409);
        expect((await patch('s', { keyword: 'Plumber' })).status).toBe(200);
        await prisma.scan.update({ where: { id: 's' }, data: { status: 'RUNNING' } });
        expect((await patch('s', { radius: 9 })).status).toBe(409);
        expect((await patch('s', { frequency: 'DAILY' })).status).toBe(200);
        expect((await patch('gone', { radius: 9 })).status).toBe(404);
    });
});

describe('cannibalization', () => {
    it('needs a similar keyword and the same area', async () => {
        const scans: Array<[string, object]> = [
            ['a', { keyword: 'emergency plumber' }],
            ['b', { keyword: 'Emergency  Plumber' }],
            ['far', { keyword: 'emergency plumber', centerLat: 45 }],
            ['other', { keyword: 'boiler repair' }],
        ];
        for (const [id, data] of scans) {
            await addScan(id, { ...data, currentRunId: id });
            await addRun(id, id, START, [FIRST, ABSENT]);
        }
        const { body } = await search(getCannibalization, { businessName: ACME.name });
        expect(body.totalScans).toBe(4);
        expect(body.cannibalization).toHaveLength(1);
        expect(body.cannibalization[0]).toMatchObject({ severity: 'high', overlapRatio: 100, keywordSimilarity: 100, overlappingPoints: 2, scanA: { avgRank: 1, coverage: 50 } });
        expect([body.cannibalization[0].scanA.id, body.cannibalization[0].scanB.id].sort()).toEqual(['a', 'b']);
    });
});
