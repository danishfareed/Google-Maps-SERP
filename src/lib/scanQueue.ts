import type { Scan } from '@prisma/client';
import { runScan } from './scanner';
import { prisma } from './prisma';
import { logger } from './logger';
import { runStartedAt } from './runId';

/**
 * In-process scan queue with concurrency control and DB-backed recovery.
 * Prevents the system from launching unlimited browser instances.
 *
 * MAX_CONCURRENT = 2 means at most 2 Chromium browsers run at once.
 * Additional scans are queued and started as slots become available.
 */

const MAX_CONCURRENT = 2;

/** An interrupted run older than this is reported instead of silently continued. */
const MAX_RESUME_AGE_MS = 24 * 60 * 60 * 1000;

export type EnqueueResult = 'started' | 'queued' | 'duplicate';

interface ActiveScan {
    controller: AbortController;
    done: Promise<void>;
    /** Enqueued again while still running: give it another turn afterwards. */
    again: boolean;
}

interface QueueState {
    active: Map<string, ActiveScan>;
    queue: string[];
    recovery: Promise<{ recovered: number }> | null;
}

// Shared by every bundle in the process (route handlers, background scheduler)
// and kept across hot reloads, so the limit of two browsers is a real limit.
const globalForQueue = globalThis as unknown as { gbpScanQueue?: QueueState };
const state: QueueState = (globalForQueue.gbpScanQueue ??= { active: new Map(), queue: [], recovery: null });

function processQueue() {
    while (state.active.size < MAX_CONCURRENT && state.queue.length > 0) {
        startScan(state.queue.shift()!);
    }
}

function startScan(scanId: string) {
    const controller = new AbortController();
    const entry: ActiveScan = { controller, again: false, done: Promise.resolve() };
    state.active.set(scanId, entry);
    logger.debug(`[Queue] Starting scan ${scanId}. Active: ${state.active.size}/${MAX_CONCURRENT}, Queued: ${state.queue.length}`, 'QUEUE');

    entry.done = runScan(scanId, controller.signal)
        .then(() => { }, err => {
            logger.error(`[Queue] Scan ${scanId} crashed: ${err?.message ?? err}`, 'QUEUE', { scanId, stack: err?.stack });
        })
        .finally(() => {
            state.active.delete(scanId);
            if (entry.again && !state.queue.includes(scanId)) state.queue.push(scanId);
            logger.debug(`[Queue] Scan ${scanId} finished. Active: ${state.active.size}/${MAX_CONCURRENT}, Queued: ${state.queue.length}`, 'QUEUE');
            processQueue(); // Start next queued scan
        });
}

/**
 * Enqueue a scan. Starts immediately if under the concurrency limit,
 * otherwise waits in FIFO order. The scanner only runs scans that are PENDING,
 * so a needless enqueue does no harm.
 */
export function enqueueScan(scanId: string): EnqueueResult {
    const running = state.active.get(scanId);
    if (running) {
        running.again = true;
        return 'duplicate';
    }
    if (state.queue.includes(scanId)) return 'duplicate';

    if (state.active.size < MAX_CONCURRENT) {
        startScan(scanId);
        return 'started';
    }
    state.queue.push(scanId);
    logger.info(`[Queue] Scan ${scanId} queued. Position: ${state.queue.length}. Active: ${state.active.size}/${MAX_CONCURRENT}`, 'QUEUE');
    return 'queued';
}

/**
 * Take a scan out of the queue, or interrupt it if it is running. The caller
 * must have changed (or deleted) the database row first: the scanner looks there
 * to learn why it was interrupted. Returns whether there was anything to cancel.
 */
export function cancelScan(scanId: string): boolean {
    const position = state.queue.indexOf(scanId);
    if (position >= 0) state.queue.splice(position, 1);

    const running = state.active.get(scanId);
    if (running) {
        running.again = false;
        running.controller.abort();
    }
    return position >= 0 || !!running;
}

/** Check if a specific scan is currently active (running). */
export function isScanActive(scanId: string): boolean {
    return state.active.has(scanId);
}

/** Check if a specific scan is waiting for a free slot. */
export function isScanQueued(scanId: string): boolean {
    return state.queue.includes(scanId);
}

/** Wait for a scan that is winding down. Resolves to false if it is still busy after the timeout. */
export async function waitUntilIdle(scanId: string, timeoutMs = 10_000): Promise<boolean> {
    const running = state.active.get(scanId);
    if (!running) return true;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); });
    await Promise.race([running.done, timeout]);
    clearTimeout(timer);
    return !state.active.has(scanId);
}

/** Get the current queue status. */
export function getQueueStatus() {
    return {
        maxConcurrent: MAX_CONCURRENT,
        activeCount: state.active.size,
        activeScanIds: [...state.active.keys()],
        queuedCount: state.queue.length,
        queuedScanIds: [...state.queue],
    };
}

/**
 * Pick up scans that a crash or quit left RUNNING or PENDING. They continue where
 * they stopped: points already captured are kept.
 *
 * Runs once per process and never touches scans this process is working on.
 */
export function recoverQueue(): Promise<{ recovered: number }> {
    state.recovery ??= continueInterruptedScans().catch(error => {
        state.recovery = null; // allow another attempt, e.g. once the database is ready
        throw error;
    });
    return state.recovery;
}

/** Interrupted scans that recoverQueue() has still to start. */
export async function findInterruptedScans(): Promise<Scan[]> {
    return state.recovery ? [] : settleInterruptedScans();
}

async function continueInterruptedScans(): Promise<{ recovered: number }> {
    let recovered = 0;
    for (const scan of await settleInterruptedScans()) {
        const result = enqueueScan(scan.id);
        if (result !== 'duplicate') recovered++;
        await logger.info(`[Queue] Continuing interrupted scan ${scan.id} ("${scan.keyword}"): ${result}`, 'QUEUE', { scanId: scan.id });
    }
    return { recovered };
}

/**
 * Give interrupted scans the status they really have: PENDING, or FAILED with an
 * explanation when the interruption was more than a day ago, because mixing old
 * and new positions in one run would be misleading. Returns the PENDING ones.
 */
async function settleInterruptedScans(): Promise<Scan[]> {
    const unfinished = (await prisma.scan.findMany({
        where: { status: { in: ['RUNNING', 'PENDING'] } },
        orderBy: { createdAt: 'asc' },
    })).filter(scan => !isScanActive(scan.id) && !isScanQueued(scan.id));

    const waiting: Scan[] = [];
    for (const scan of unfinished) {
        const lastPoint = scan.currentRunId
            ? await prisma.result.findFirst({
                where: { scanId: scan.id, runId: scan.currentRunId },
                orderBy: { capturedAt: 'desc' },
                select: { capturedAt: true },
            })
            : null;
        const lastActive = (lastPoint?.capturedAt ?? runStartedAt(scan.currentRunId) ?? scan.createdAt).getTime();
        const where = { id: scan.id, status: scan.status, currentRunId: scan.currentRunId };

        if (Date.now() - lastActive <= MAX_RESUME_AGE_MS) {
            const reset = await prisma.scan.updateMany({ where, data: { status: 'PENDING' } });
            if (reset.count > 0) waiting.push(scan);
            continue;
        }

        const failed = await prisma.scan.updateMany({ where, data: { status: 'FAILED' } });
        if (failed.count === 0) continue;
        await prisma.alert.create({
            data: {
                type: 'SCAN_ERROR',
                message: `The scan for "${scan.keyword}" was interrupted when the app closed and never finished. Run it again to get current rankings.`,
                scanId: scan.id,
            },
        });
        await logger.warn(`[Queue] Scan ${scan.id} was interrupted on ${new Date(lastActive).toISOString()}; marked FAILED.`, 'QUEUE', { scanId: scan.id });
    }
    return waiting;
}
