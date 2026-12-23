import { connection } from 'next/server';
import { prisma } from '@/lib/prisma';
import { gridLabel, hasTarget } from '@/components/scans/reportData';
import { listRunsByScan, selectRun } from '@/lib/runHistory';
import ReportsClient, { type ReportRow } from './ReportsClient';

export default async function ReportsPage() {
    // Without this the page is rendered once at build time and never shows a report
    await connection();

    const scans = await prisma.scan.findMany({
        select: {
            id: true, keyword: true, businessName: true, placeId: true, status: true, currentRunId: true,
            gridSize: true, shape: true, radius: true, centerLat: true, centerLng: true,
        },
    });
    const runsByScan = await listRunsByScan(scans.map(s => s.id));

    const reports = scans.flatMap((scan): ReportRow[] => {
        const runs = runsByScan.get(scan.id) ?? [];
        // While a scan is running again, its last finished run is the report
        const run = selectRun(scan, runs, null, { finishedOnly: true });
        if (!run || (run.summary.capturedPoints === 0 && scan.status !== 'COMPLETED')) return [];
        const { summary } = run;
        return [{
            id: scan.id,
            runId: run.runId,
            keyword: scan.keyword,
            businessName: scan.businessName,
            targetSet: hasTarget(scan),
            runAt: run.runAt,
            runCount: runs.length,
            grid: gridLabel(scan),
            radius: scan.radius,
            centerLat: scan.centerLat,
            centerLng: scan.centerLng,
            partial: run.runId === scan.currentRunId && (scan.status === 'STOPPED' || scan.status === 'FAILED'),
            capturedPoints: summary.capturedPoints,
            totalPoints: summary.totalPoints,
            foundPoints: summary.foundPoints,
            visibility: summary.visibility,
            avgRank: summary.avgRank,
            solv: summary.solv,
        }];
    });

    return <ReportsClient reports={reports} />;
}
