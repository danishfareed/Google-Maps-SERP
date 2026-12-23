import { NextResponse } from 'next/server';
import { coordKey, NOT_FOUND_RANK, pointStatus, round, summarizeRanks, type RankPoint, type RankSummary } from '@/lib/rankMetrics';
import { comparableRuns, listRuns, loadRankHistory, type ScanRun } from '@/lib/runHistory';
import { findScan, ReportError, reportErrorResponse } from '@/lib/scanReport';

type Direction = 'improved' | 'declined' | 'unchanged' | 'new' | 'lost' | 'unknown';

function describeRun(run: ScanRun) {
    const { summary } = run;
    return {
        runId: run.runId,
        runAt: run.runAt,
        avgRank: round(summary.avgRank, 2),
        atgr: round(summary.atgr, 2),
        coverage: round(summary.coverage, 2),
        solv: round(summary.solv, 2),
        visibilityScore: round(summary.visibility, 2),
        pointCount: run.resultCount,
        capturedPoints: summary.capturedPoints,
    };
}

/** Compares two runs of a scan point by point. Without runA and runB it takes the last two. */
export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    try {
        const query = new URL(request.url).searchParams;
        const requestedA = query.get('runA');
        const requestedB = query.get('runB');
        if (Boolean(requestedA) !== Boolean(requestedB)) {
            throw new ReportError(400, 'Both runA and runB query parameters are required');
        }

        const scan = await findScan(id);
        const runs = await listRuns(id);
        const [runA, runB] = requestedA
            ? [requestedA, requestedB].map(runId => runs.find(r => r.runId === runId))
            : comparableRuns(scan, runs).slice(-2);
        if (!requestedA && !runB) {
            throw new ReportError(400, 'At least 2 finished runs are required for a comparison', { runsAvailable: runs.length });
        }
        if (!runA || !runB) throw new ReportError(404, 'Run not found');

        const [a, b] = await loadRankHistory(id, [runA, runB]);
        const pointsA = new Map(a.points.map(p => [coordKey(p.lat, p.lng), p]));
        const pointsB = new Map(b.points.map(p => [coordKey(p.lat, p.lng), p]));

        const counts: Record<Direction, number> = { improved: 0, declined: 0, unchanged: 0, new: 0, lost: 0, unknown: 0 };
        const comparedA: RankPoint[] = [];
        const comparedB: RankPoint[] = [];

        const points = [...new Set([...pointsA.keys(), ...pointsB.keys()])].map(key => {
            const inA = pointsA.get(key);
            const inB = pointsB.get(key);
            let direction: Direction;
            let change: number | null = null;

            if (!inA) direction = 'new';
            else if (!inB) direction = 'lost';
            else if (pointStatus(inA) === 'not_captured' || pointStatus(inB) === 'not_captured') direction = 'unknown';
            else {
                comparedA.push(inA);
                comparedB.push(inB);
                // Entering or leaving the results is measured from 21, the place after the last one
                change = inA.rank === null && inB.rank === null
                    ? null
                    : Math.min(inA.rank ?? NOT_FOUND_RANK, NOT_FOUND_RANK) - Math.min(inB.rank ?? NOT_FOUND_RANK, NOT_FOUND_RANK);
                direction = !change ? 'unchanged' : change > 0 ? 'improved' : 'declined';
            }
            counts[direction]++;

            const { lat, lng } = (inA ?? inB)!;
            return { lat, lng, rankA: inA?.rank ?? null, rankB: inB?.rank ?? null, change, direction };
        });

        // Changes are measured on the points captured in both runs, so a failed point moves nothing
        const before = summarizeRanks(comparedA);
        const after = summarizeRanks(comparedB);
        const gain = (key: keyof RankSummary, sign: 1 | -1) =>
            before[key] === null || after[key] === null ? null : round((after[key]! - before[key]!) * sign, 2);

        return NextResponse.json({
            scan: { id: scan.id, keyword: scan.keyword, businessName: scan.businessName },
            runA: describeRun(runA),
            runB: describeRun(runB),
            // Positive = better, for every *Change
            delta: {
                avgRankChange: gain('avgRank', -1),
                atgrChange: gain('atgr', -1),
                visibilityChange: gain('visibility', 1),
                coverageChange: gain('coverage', 1),
                solvChange: gain('solv', 1),
                comparedPoints: comparedA.length,
                improvedPoints: counts.improved,
                declinedPoints: counts.declined,
                unchangedPoints: counts.unchanged,
                newPoints: counts.new,
                lostPoints: counts.lost,
                unknownPoints: counts.unknown,
            },
            points,
        });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to compare scan runs', 'SCANNER', { scanId: id });
    }
}
