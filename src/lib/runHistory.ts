/**
 * Reads the runs of a scan and their figures from the database. Server only.
 *
 * `Result.runId` alone does not identify a run in older databases:
 *   - scheduled executions used to append to the same runId, so one id can hold weeks of history
 *   - rows from before the runId column have NULL, or an id and a run time filled in by a migration
 * On the other hand a run that was resumed after a restart has one runId and several run times.
 *
 * So rows with the same runId and different run times belong together as long as they cover
 * different grid points; a point that is captured again starts the next run. The latest run keeps
 * the stored runId, earlier ones get "~1", "~2", ... appended. All report endpoints accept these ids.
 *
 * Within a run every location counts once, with its latest successful capture.
 */

import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { coordKey, isRank, summarizeRankCounts, summarizeRanks, type RankSummary } from './rankMetrics';

export interface ScanRun {
    runId: string;
    /** ISO time at which the run started. */
    runAt: string;
    /** Grid points stored for the run, failed ones included. */
    resultCount: number;
    summary: RankSummary;
    storedRunId: string | null;
    /** Stored run times of the rows; null when the run holds all rows of its runId. */
    storedRunTimes: number[] | null;
}

export interface RunRow {
    id: string;
    scanId: string;
    runId: string | null;
    runAt: string;
    lat: number;
    lng: number;
    rank: number | null;
    targetName: string | null;
    placeId: string | null;
    cid: string | null;
    topResults: string;
    error: string | null;
    capturedAt: string;
}

type Int = bigint | number;

// Dates are stored as epoch milliseconds, or as "YYYY-MM-DD hh:mm:ss" (UTC) when a column default
// filled them in. Compared directly, every number sorts before every string.
const RUN_TIME = Prisma.sql`CASE WHEN typeof(runAt) = 'text' THEN CAST(strftime('%s', runAt) AS INTEGER) * 1000 ELSE runAt END`;
const CAPTURE_TIME = Prisma.sql`CASE WHEN typeof(capturedAt) = 'text' THEN CAST(strftime('%s', capturedAt) AS INTEGER) * 1000 ELSE capturedAt END`;

// Same rule as pointStatus() in rankMetrics.ts
const CAPTURED = Prisma.sql`error IS NULL`;

// A location as one number, precise to 4 decimals like coordKey(). Much cheaper than joined text.
const LOCATION = Prisma.sql`CAST(ROUND((lat + 90) * 10000) AS INTEGER) * 10000000 + CAST(ROUND((lng + 180) * 10000) AS INTEGER)`;

/** All runs with at least one result, oldest first, for several scans at once. */
export async function listRunsByScan(scanIds: string[]): Promise<Map<string, ScanRun[]>> {
    const runs = new Map<string, ScanRun[]>(scanIds.map(id => [id, []]));
    for (let i = 0; i < scanIds.length; i += 500) {
        await collectRuns(scanIds.slice(i, i + 500), runs);
    }
    for (const list of runs.values()) list.sort((a, b) => a.runAt.localeCompare(b.runAt));
    return runs;
}

export async function listRuns(scanId: string): Promise<ScanRun[]> {
    return (await listRunsByScan([scanId])).get(scanId)!;
}

async function collectRuns(scanIds: string[], runs: Map<string, ScanRun[]>) {
    const ofScans = Prisma.sql`WHERE scanId IN (${Prisma.join(scanIds)})`;

    const stored = await prisma.$queryRaw<Array<{
        scanId: string; runId: string | null; runTime: Int; backfilled: Int; runTimes: Int; rows: Int; locations: Int;
    }>>(Prisma.sql`
        SELECT scanId, runId, MIN(${RUN_TIME}) AS runTime, MAX(typeof(runAt) = 'text') AS backfilled,
               COUNT(DISTINCT runAt) AS runTimes, COUNT(*) AS rows,
               COUNT(DISTINCT ${LOCATION}) AS locations
        FROM Result ${ofScans} GROUP BY scanId, runId`);

    // Grouping the table directly would copy every topResults text into the sorter
    const counts = await prisma.$queryRaw<Array<{
        scanId: string; runId: string | null; rank: Int | null; captured: Int; n: Int;
    }>>(Prisma.sql`
        WITH points AS MATERIALIZED (SELECT scanId, runId, rank, ${CAPTURED} AS captured FROM Result ${ofScans})
        SELECT scanId, runId, rank, captured, COUNT(*) AS n FROM points GROUP BY scanId, runId, rank, captured`);

    const countsOf = new Map<string, { ranked: Array<[number, number]>; notFound: number; failed: number }>();
    for (const row of counts) {
        const key = `${row.scanId}|${row.runId}`;
        const entry = countsOf.get(key) ?? { ranked: [], notFound: 0, failed: 0 };
        countsOf.set(key, entry);
        const rank = row.rank === null ? null : Number(row.rank);
        if (!Number(row.captured)) entry.failed += Number(row.n);
        else if (isRank(rank)) entry.ranked.push([rank, Number(row.n)]);
        else entry.notFound += Number(row.n);
    }

    for (const run of stored) {
        const publicId = run.runId ?? `${run.scanId}-legacy`;
        const regular = Number(run.runTimes) === 1 && Number(run.locations) === Number(run.rows) && !Number(run.backfilled);
        runs.get(run.scanId)!.push(...regular
            ? [{
                runId: publicId,
                runAt: new Date(Number(run.runTime)).toISOString(),
                resultCount: Number(run.rows),
                summary: summarizeRankCounts(countsOf.get(`${run.scanId}|${run.runId}`)!),
                storedRunId: run.runId,
                storedRunTimes: null,
            }]
            : await splitStoredRun(run.scanId, run.runId, publicId));
    }
}

interface LightRow {
    lat: number;
    lng: number;
    rank: number | null;
    captured: boolean;
}

/** Separates the executions that share one stored runId. */
async function splitStoredRun(scanId: string, storedRunId: string | null, publicId: string): Promise<ScanRun[]> {
    const rows = await prisma.$queryRaw<Array<{
        runTime: Int; backfilled: Int; captureTime: Int; lat: number; lng: number; rank: Int | null; captured: Int;
    }>>(Prisma.sql`
        SELECT ${RUN_TIME} AS runTime, typeof(runAt) = 'text' AS backfilled, ${CAPTURE_TIME} AS captureTime,
               lat, lng, rank, ${CAPTURED} AS captured
        FROM Result WHERE scanId = ${scanId} AND runId IS ${storedRunId}
        ORDER BY captureTime ASC, rowid ASC`);

    const segments = new Map<number, { startedAt: number; rows: LightRow[] }>();
    for (const row of rows) {
        const runTime = Number(row.runTime);
        // A run time filled in by the migration says nothing; the first capture is the real start.
        const startedAt = Number(row.backfilled) ? Number(row.captureTime) : runTime;
        const segment = segments.get(runTime) ?? { startedAt, rows: [] };
        segments.set(runTime, segment);
        segment.startedAt = Math.min(segment.startedAt, startedAt);
        segment.rows.push({
            lat: row.lat, lng: row.lng, rank: row.rank === null ? null : Number(row.rank), captured: Boolean(Number(row.captured)),
        });
    }

    const executions: Array<{ startedAt: number; times: number[]; rows: LightRow[]; done: Set<string> }> = [];
    for (const [runTime, segment] of [...segments].sort((a, b) => a[1].startedAt - b[1].startedAt)) {
        const last = executions[executions.length - 1];
        // A point that failed may be captured again when a run resumes, so only successes count.
        const continues = last && !segment.rows.some(r => last.done.has(coordKey(r.lat, r.lng)));
        const execution = continues ? last : { startedAt: segment.startedAt, times: [], rows: [], done: new Set<string>() };
        if (!continues) executions.push(execution);

        execution.times.push(runTime);
        execution.rows.push(...segment.rows);
        for (const row of segment.rows) {
            if (row.captured) execution.done.add(coordKey(row.lat, row.lng));
        }
    }

    return executions.map((execution, i) => {
        const points = onePerLocation(execution.rows);
        return {
            runId: i === executions.length - 1 ? publicId : `${publicId}~${i + 1}`,
            runAt: new Date(execution.startedAt).toISOString(),
            resultCount: points.length,
            summary: summarizeRanks(points),
            storedRunId,
            storedRunTimes: executions.length === 1 ? null : execution.times,
        };
    });
}

/** Keeps the latest successful capture of every location, or the latest failure if none succeeded. */
function onePerLocation<T extends { lat: number; lng: number; captured: boolean }>(rowsByTime: T[]): T[] {
    const kept = new Map<string, T>();
    for (const row of rowsByTime) {
        const key = coordKey(row.lat, row.lng);
        const known = kept.get(key);
        if (!known || row.captured || !known.captured) kept.set(key, row);
    }
    return [...kept.values()];
}

interface ScanState {
    id: string;
    status: string;
    currentRunId?: string | null;
}

export function isScanInProgress(scan: ScanState): boolean {
    return scan.status === 'RUNNING' || scan.status === 'PENDING';
}

/**
 * The run a report should be based on: the requested one, or the current one. When the current run
 * has nothing to show the last run with results is used. `finishedOnly` also skips a run that is
 * still being captured. Null when there is no such run.
 */
export function selectRun(
    scan: ScanState, runs: ScanRun[], requestedRunId?: string | null, options: { finishedOnly?: boolean } = {},
): ScanRun | null {
    if (requestedRunId) return runs.find(r => r.runId === requestedRunId) ?? null;
    const candidates = options.finishedOnly ? finishedRuns(scan, runs) : runs;
    return candidates.find(r => r.runId === scan.currentRunId) ?? candidates[candidates.length - 1] ?? null;
}

function finishedRuns(scan: ScanState, runs: ScanRun[]): ScanRun[] {
    return isScanInProgress(scan) ? runs.filter(r => r.runId !== scan.currentRunId) : runs;
}

/** Runs whose figures can be compared over time: finished, and with at least one captured point. */
export function comparableRuns(scan: ScanState, runs: ScanRun[]): ScanRun[] {
    return finishedRuns(scan, runs).filter(run => run.summary.capturedPoints > 0);
}

/** The rows of one run, also when it shares its stored runId with others. */
function rowsOf(scanId: string, run: ScanRun): Prisma.Sql {
    return Prisma.sql`scanId = ${scanId} AND runId IS ${run.storedRunId} ${run.storedRunTimes
        ? Prisma.sql`AND ${RUN_TIME} IN (${Prisma.join(run.storedRunTimes)})`
        : Prisma.empty}`;
}

/**
 * Gives a run that shares its stored runId an id of its own, so that it can be continued without
 * touching the others. Does nothing unless the scan has already been given the new id: run both
 * in one transaction.
 */
export function separateRun(scanId: string, run: ScanRun, newRunId: string): Prisma.PrismaPromise<number> {
    return prisma.$executeRaw(Prisma.sql`
        UPDATE Result SET runId = ${newRunId}
        WHERE ${rowsOf(scanId, run)} AND EXISTS (SELECT 1 FROM Scan WHERE id = ${scanId} AND currentRunId = ${newRunId})`);
}

/** The grid points of one run, in the order they were captured. */
export async function loadRunRows(scanId: string, run: ScanRun): Promise<RunRow[]> {
    const rows = await prisma.$queryRaw<Array<Omit<RunRow, 'runId' | 'runAt' | 'capturedAt' | 'rank'> & {
        runTime: Int; captureTime: Int; rank: Int | null; captured: Int;
    }>>(Prisma.sql`
        SELECT id, scanId, lat, lng, rank, targetName, placeId, cid, topResults, error,
               ${RUN_TIME} AS runTime, ${CAPTURE_TIME} AS captureTime, ${CAPTURED} AS captured
        FROM Result
        WHERE ${rowsOf(scanId, run)}
        ORDER BY captureTime ASC, rowid ASC`);

    return onePerLocation(rows.map(row => ({ ...row, captured: Boolean(Number(row.captured)) })))
        .map(({ runTime, captureTime, captured, rank, ...row }) => ({
            ...row,
            runId: run.runId,
            runAt: new Date(Number(runTime)).toISOString(),
            capturedAt: new Date(Number(captureTime)).toISOString(),
            rank: rank === null ? null : Number(rank),
        }));
}

/** Rank and status of the grid points of several runs of one scan, without the captured results. */
export async function loadRankHistory(scanId: string, runs: ScanRun[]): Promise<Array<{
    runId: string; points: Array<{ lat: number; lng: number; rank: number | null; captured: boolean }>;
}>> {
    const rows = await prisma.$queryRaw<Array<{
        runId: string | null; runTime: Int; lat: number; lng: number; rank: Int | null; captured: Int;
    }>>(Prisma.sql`
        SELECT runId, ${RUN_TIME} AS runTime, lat, lng, rank, ${CAPTURED} AS captured
        FROM Result WHERE scanId = ${scanId} ORDER BY ${CAPTURE_TIME} ASC, rowid ASC`);

    return runs.map(run => ({
        runId: run.runId,
        points: onePerLocation(rows
            .filter(r => r.runId === run.storedRunId && (!run.storedRunTimes || run.storedRunTimes.includes(Number(r.runTime))))
            .map(r => ({ lat: r.lat, lng: r.lng, rank: r.rank === null ? null : Number(r.rank), captured: Boolean(Number(r.captured)) }))),
    }));
}
