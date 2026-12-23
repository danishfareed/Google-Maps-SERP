import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { roundSummary } from '@/lib/rankMetrics';
import { listRunsByScan, selectRun } from '@/lib/runHistory';
import { hasTarget } from '@/lib/scanReport';

export async function GET() {
    try {
        const [byStatus, scans] = await Promise.all([
            prisma.scan.groupBy({ by: ['status'], _count: { _all: true } }),
            prisma.scan.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }),
        ]);
        const count = (...statuses: string[]) => byStatus
            .filter(s => statuses.length === 0 || statuses.includes(s.status))
            .reduce((sum, s) => sum + s._count._all, 0);

        const runs = await listRunsByScan(scans.map(scan => scan.id));
        const recentScans = scans.map(scan => {
            const ofScan = runs.get(scan.id)!;
            const run = selectRun(scan, ofScan);
            return {
                ...scan,
                runCount: ofScan.length,
                lastRunAt: run?.runAt ?? null,
                capturedPoints: run?.summary.capturedPoints ?? 0,
                failedPoints: run?.summary.failedPoints ?? 0,
                // Null for scans that do not track a business
                metrics: run && hasTarget(scan) ? roundSummary(run.summary) : null,
            };
        });

        return NextResponse.json({
            scansCount: count(),
            completedScans: count('COMPLETED'),
            activeScans: count('RUNNING', 'PENDING'),
            failedScans: count('FAILED'),
            recentScans,
        });
    } catch (error) {
        logger.error('Dashboard API error', 'DASHBOARD', { error: String(error) });
        return NextResponse.json({ scansCount: 0, completedScans: 0, activeScans: 0, recentScans: [], error: 'Failed to fetch dashboard data' }, { status: 500 });
    }
}
