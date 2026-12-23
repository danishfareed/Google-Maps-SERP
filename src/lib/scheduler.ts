import type { Scan } from '@prisma/client';
import { findMissingBrowser } from './browser';
import { prisma } from './prisma';
import { logger, pruneLogs } from './logger';
import { markOldFailedPins } from './oldFailedPins';
import { findInterruptedScans, recoverQueue, type EnqueueResult } from './scanQueue';
import { IDLE_STATUSES, startRun } from './scanRuns';

const TICK_MS = 30_000;
const RECURRING = ['DAILY', 'WEEKLY'];

/**
 * The next slot after `now`, counted from `anchor` in whole days or weeks.
 *
 * Counting from the previous slot, not from when the scan finished, keeps the
 * time of day fixed. Calendar days are used so it also survives clock changes.
 * Slots missed while the app was closed are skipped: they need one catch-up run,
 * not one each.
 */
export function computeNextRun(frequency: string, anchor: Date, now: Date = new Date()): Date | null {
    const stepDays = frequency === 'DAILY' ? 1 : frequency === 'WEEKLY' ? 7 : 0;
    if (stepDays === 0) return null;

    const slot = (n: number) => {
        const date = new Date(anchor);
        date.setDate(date.getDate() + n * stepDays);
        return date;
    };
    let n = Math.max(1, Math.floor((now.getTime() - anchor.getTime()) / (stepDays * 86_400_000)));
    while (slot(n) <= now) n++;
    return slot(n);
}

/** Recurring scans whose time has come and that are not already busy. */
export function findDueScans(now: Date = new Date()) {
    return prisma.scan.findMany({
        where: {
            frequency: { in: RECURRING },
            nextRun: { lte: now },
            status: { in: IDLE_STATUSES },
        },
        orderBy: { nextRun: 'asc' },
    });
}

const isDue = (scan: Scan, now: Date) =>
    RECURRING.includes(scan.frequency) && scan.nextRun !== null && scan.nextRun <= now && IDLE_STATUSES.includes(scan.status);

/**
 * Start the scheduled run of a scan if it is due. Without a browser it stays due
 * ('waiting') and the background timer starts it once there is one.
 */
export async function triggerScheduledScan(scanId: string, now: Date = new Date()): Promise<EnqueueResult | 'waiting' | 'not_due' | 'not_found'> {
    const scan = await prisma.scan.findUnique({ where: { id: scanId } });
    if (!scan) return 'not_found';
    if (!isDue(scan, now)) return 'not_due';
    if (await isBrowserMissingFor([scan])) return 'waiting';
    return startDueScan(scanId, now);
}

/**
 * The next slot is stored in the same step that claims the run, so the background
 * timer and any open page can all ask at once and exactly one run starts.
 */
async function startDueScan(scanId: string, now: Date): Promise<EnqueueResult | 'not_due'> {
    const scan = await prisma.scan.findUnique({ where: { id: scanId } });
    if (!scan || !isDue(scan, now)) return 'not_due';

    const started = await startRun(scan, { nextRun: computeNextRun(scan.frequency, scan.nextRun, now) });
    if (!started.ok) return 'duplicate';

    await logger.info(`[Scheduler] ${scan.frequency} run started for "${scan.keyword}" (${started.queue})`, 'SCHEDULER', {
        scanId, runId: started.runId, due: scan.nextRun.toISOString(),
    });
    return started.queue;
}

/** Give recurring scans without a next slot one, e.g. after the frequency was edited. */
async function assignMissingSlots(now: Date): Promise<void> {
    const unscheduled = await prisma.scan.findMany({
        where: { frequency: { in: RECURRING }, nextRun: null },
        select: { id: true, frequency: true, createdAt: true },
    });
    for (const scan of unscheduled) {
        await prisma.scan.updateMany({
            where: { id: scan.id, frequency: scan.frequency, nextRun: null },
            data: { nextRun: computeNextRun(scan.frequency, scan.createdAt, now) },
        });
    }
}

const reportedWaiting = new Set<string>();

/**
 * Whether scans that start on their own have to wait. Without a browser a run
 * fails at once and has used up its slot. The desktop app downloads the browser
 * after its first start and after updates, and shows that itself; anyone else
 * has to install it and is told so.
 */
async function isBrowserMissingFor(scans: Scan[]): Promise<boolean> {
    if (scans.length === 0) return false;
    const missing = await findMissingBrowser();
    if (!missing) {
        reportedWaiting.clear();
        return false;
    }

    for (const scan of scans) {
        if (reportedWaiting.has(scan.id)) continue;
        reportedWaiting.add(scan.id);
        const message = `The scan for "${scan.keyword}" could not start yet. ${missing.message}`;
        await logger.warn(`[Scheduler] ${message}`, 'SCHEDULER', { scanId: scan.id });
        if (process.env.GEORANKER_IS_ELECTRON === '1' || await prisma.alert.findFirst({ where: { scanId: scan.id, message } })) continue;
        await prisma.alert.create({ data: { type: 'SCAN_ERROR', message, scanId: scan.id } });
    }
    return true;
}

/** One round of the scheduler. */
export async function runSchedulerTick(now: Date = new Date()): Promise<void> {
    await markOldFailedPins();
    await assignMissingSlots(now);

    const interrupted = await findInterruptedScans();
    const due = await findDueScans(now);
    if (await isBrowserMissingFor([...interrupted, ...due])) return;

    await recoverQueue();
    for (const scan of due) await startDueScan(scan.id, now);
}

const globalForScheduler = globalThis as unknown as { gbpScheduler?: ReturnType<typeof setInterval> };

/**
 * Start the background timer. Called when the server boots and again, as a
 * safety net, by the routes that deal with schedules; only the first call counts.
 */
export function startScheduler(): void {
    if (globalForScheduler.gbpScheduler || process.env.GBP_DISABLE_SCHEDULER === '1') return;

    let busy = false;
    const tick = async () => {
        if (busy) return;
        busy = true;
        try {
            await runSchedulerTick();
        } catch (error) {
            console.error('[Scheduler] Check failed, will retry:', error instanceof Error ? error.message : error);
        } finally {
            busy = false;
        }
    };

    globalForScheduler.gbpScheduler = setInterval(tick, TICK_MS);
    globalForScheduler.gbpScheduler.unref?.();
    void tick();
    void pruneLogs().catch(() => { /* retried while logging */ });
}
