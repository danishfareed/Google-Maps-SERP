import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { cancelScan } from '@/lib/scanQueue';
import { logger } from '@/lib/logger';

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    try {
        // Only a scan that is waiting or running can be stopped, so a scan that
        // completes at the same moment keeps its result
        const stopped = await prisma.scan.updateMany({
            where: { id, status: { in: ['RUNNING', 'PENDING'] } },
            data: { status: 'STOPPED' },
        });
        if (stopped.count > 0) cancelScan(id);

        const scan = await prisma.scan.findUnique({ where: { id } });
        if (!scan) {
            return NextResponse.json({ error: 'Scan not found' }, { status: 404 });
        }
        if (stopped.count === 0) {
            const error = scan.status === 'STOPPED' ? 'Scan is already stopped' : 'Scan is not running';
            return NextResponse.json({ error }, { status: 409 });
        }

        const results = await prisma.result.findMany({ where: { scanId: id, runId: scan.currentRunId } });
        await logger.info(`Scan "${scan.keyword}" stopped by user after ${results.length} points`, 'API', { scanId: id });

        return NextResponse.json({ success: true, scan: { ...scan, results } });
    } catch (error: any) {
        await logger.error(`Scan Stop handler crashed for ${id}: ${error.message}`, 'API');
        return NextResponse.json({ error: 'Failed to stop scan', details: error.message }, { status: 500 });
    }
}
