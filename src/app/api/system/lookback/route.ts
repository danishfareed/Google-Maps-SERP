import { NextResponse } from 'next/server';
import { findDueScans, startScheduler, triggerScheduledScan } from '@/lib/scheduler';
import { logger } from '@/lib/logger';

export async function GET() {
    try {
        startScheduler();
        return NextResponse.json({ missedScans: await findDueScans() });
    } catch (error) {
        logger.error('Lookback check error', 'SCHEDULER', { error: String(error) });
        return NextResponse.json({ missedScans: [], error: 'Failed to check missed scans' }, { status: 500 });
    }
}

/**
 * Start overdue scheduled scans. Safe to call from several places at once: a scan
 * that is no longer due, because someone else just started it, is reported as
 * "not_due" and left alone.
 */
export async function POST(req: Request) {
    const body = await req.json().catch(() => null);
    const scanIds: unknown = body?.scanIds;
    if (!Array.isArray(scanIds) || scanIds.some(id => typeof id !== 'string')) {
        return NextResponse.json({ error: 'scanIds must be an array' }, { status: 400 });
    }

    try {
        const results = [];
        for (const id of new Set(scanIds as string[])) {
            results.push({ id, result: await triggerScheduledScan(id) });
        }
        const count = results.filter(r => r.result === 'started' || r.result === 'queued').length;

        return NextResponse.json({ success: true, count, results });
    } catch (error) {
        logger.error('Lookback execution error', 'SCHEDULER', { error: String(error) });
        return NextResponse.json({ error: 'Failed to run missed scans' }, { status: 500 });
    }
}
