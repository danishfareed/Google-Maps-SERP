import type { Scan } from '@prisma/client';
import { prisma } from './prisma';
import { createRunId } from './runId';
import { listRuns, separateRun } from './runHistory';
import { enqueueScan, isScanActive, isScanQueued, waitUntilIdle, type EnqueueResult } from './scanQueue';

/** Statuses in which a scan is not doing anything and a run may be started. */
export const IDLE_STATUSES = ['COMPLETED', 'FAILED', 'STOPPED'];

export type StartRunResult =
    | { ok: true; runId: string; queue: EnqueueResult }
    | { ok: false; reason: 'busy' | 'changed' };

interface StartRunOptions {
    /** Continue the current run: only points that are missing or failed are searched. */
    resume?: boolean;
    /** Value to store as the next scheduled run. Left alone when omitted. */
    nextRun?: Date | null;
}

/**
 * Put a scan in line for a run. This is the only way a scan that already ran is
 * started again: it hands out the run id, and because the update is conditional
 * on the row being exactly as the caller read it, two simultaneous requests can
 * never both start one.
 */
export async function startRun(scan: Scan, options: StartRunOptions = {}): Promise<StartRunResult> {
    if (isScanQueued(scan.id)) return { ok: false, reason: 'busy' };
    if (isScanActive(scan.id)) {
        // A stopped run needs a moment to close its browser
        if (!IDLE_STATUSES.includes(scan.status) || !(await waitUntilIdle(scan.id))) return { ok: false, reason: 'busy' };
    }

    const current = options.resume && scan.currentRunId
        ? (await listRuns(scan.id)).find(run => run.runId === scan.currentRunId)
        : undefined;
    // Older versions stored several runs under one id. The points captured in earlier ones must not
    // pass for points of the run that continues.
    const shared = current?.storedRunTimes ? current : null;
    const runId = options.resume && scan.currentRunId && !shared ? scan.currentRunId : createRunId();
    const claim = prisma.scan.updateMany({
        where: { id: scan.id, status: scan.status, currentRunId: scan.currentRunId, nextRun: scan.nextRun },
        data: {
            status: 'PENDING',
            currentRunId: runId,
            ...(options.nextRun !== undefined ? { nextRun: options.nextRun } : {}),
        },
    });
    const [claimed] = shared ? await prisma.$transaction([claim, separateRun(scan.id, shared, runId)]) : [await claim];
    if (claimed.count === 0) return { ok: false, reason: 'changed' };

    // Whatever went wrong last time no longer applies; rank history alerts stay
    await prisma.alert.deleteMany({ where: { scanId: scan.id, type: 'SCAN_ERROR' } });

    return { ok: true, runId, queue: enqueueScan(scan.id) };
}
