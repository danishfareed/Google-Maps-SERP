import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { findMissingBrowser } from '@/lib/browser';
import { listRuns } from '@/lib/runHistory';
import { startRun } from '@/lib/scanRuns';
import { computeNextRun } from '@/lib/scheduler';
import { logger } from '@/lib/logger';

/**
 * Start a new run; earlier runs stay available in the timeline.
 *
 * With { "resume": true } in the body the current run is continued instead: only
 * points that are missing (after a stop) or could not be read are searched again.
 */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    try {
        const body = await request.json().catch(() => null); // no body is fine
        const resume = body?.resume === true;

        const scan = await prisma.scan.findUnique({ where: { id } });
        if (!scan) {
            return NextResponse.json({ error: 'Scan not found' }, { status: 404 });
        }

        if (resume && scan.status === 'COMPLETED') {
            const current = (await listRuns(id)).find(run => run.runId === scan.currentRunId);
            if (!current?.summary.failedPoints) {
                return NextResponse.json({ error: 'Every point of this run has been captured. Start a new run instead.' }, { status: 409 });
            }
        }

        // A manual run leaves the schedule alone, unless it makes an overdue one redundant. Without
        // a browser it fails at once and replaces nothing.
        const now = new Date();
        const overdue = scan.nextRun && scan.nextRun <= now && !(await findMissingBrowser());
        const started = await startRun(scan, {
            resume,
            nextRun: overdue ? computeNextRun(scan.frequency, scan.nextRun, now) : undefined,
        });
        if (started.ok === false) {
            await logger.warn(`Rerun of "${scan.keyword}" refused: a run is already in progress`, 'API', { scanId: id });
            return NextResponse.json(
                { error: 'Scan is already running. Stop it first or wait for it to complete.' },
                { status: 409 }
            );
        }

        const updatedScan = await prisma.scan.findUnique({
            where: { id },
            include: { results: { where: { runId: started.runId } } },
        });
        await logger.info(`${resume ? 'Resuming' : 'New run of'} "${scan.keyword}" (${started.queue})`, 'API', { scanId: id, runId: started.runId });

        return NextResponse.json({ success: true, scan: updatedScan });
    } catch (error: any) {
        await logger.error(`Scan Rerun handler crashed for ${id}: ${error.message}`, 'API', { stack: error.stack });
        return NextResponse.json({ error: 'Failed to rerun scan', details: error.message }, { status: 500 });
    }
}
