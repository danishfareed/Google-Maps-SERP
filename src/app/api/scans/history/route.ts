import { NextResponse } from 'next/server';
import { round } from '@/lib/rankMetrics';
import { comparableRuns, listRunsByScan } from '@/lib/runHistory';
import { findScansOf, reportErrorResponse } from '@/lib/scanReport';

/**
 * Ranking history of a keyword for one business: one entry per finished run, oldest first. Several
 * scans may cover different areas; `scanId` limits the history to one of them.
 */
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const keyword = searchParams.get('keyword');
    const businessName = searchParams.get('businessName');
    const scanId = searchParams.get('scanId');

    if (!keyword || !businessName) {
        return NextResponse.json({ error: 'keyword and businessName are required' }, { status: 400 });
    }

    try {
        const scans = (await findScansOf(businessName, keyword)).filter(scan => !scanId || scan.id === scanId);
        const runs = await listRunsByScan(scans.map(scan => scan.id));

        const history = scans
            .flatMap(scan => comparableRuns(scan, runs.get(scan.id)!).map(run => ({
                date: run.runAt,
                // Null when the business was not found at any point; atgr then is 21
                avgRank: round(run.summary.avgRank),
                atgr: round(run.summary.atgr),
                top3Count: run.summary.top3Points,
                coverage: round(run.summary.coverage),
                solv: round(run.summary.solv),
                capturedPoints: run.summary.capturedPoints,
                scanId: scan.id,
                runId: run.runId,
            })))
            .sort((a, b) => a.date.localeCompare(b.date));

        return NextResponse.json({ history });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to fetch history', 'SCANNER');
    }
}
