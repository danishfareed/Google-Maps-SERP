import type { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { normalizeName } from '@/lib/businessIdentity';
import { GRID_SHAPES, toNumber } from '@/lib/grid';
import { logger } from '@/lib/logger';
import { parseTopResults } from '@/lib/marketAnalysis';
import { prisma } from '@/lib/prisma';
import { cleanBusinessId, listingIds, matchTarget } from '@/lib/rankMatch';
import { roundSummary, type RankSummary } from '@/lib/rankMetrics';
import { isScanInProgress, listRuns, loadRunRows, selectRun } from '@/lib/runHistory';
import { ReportError, findScan, hasTarget, reportErrorResponse } from '@/lib/scanReport';
import { cancelScan, isScanActive } from '@/lib/scanQueue';
import { computeNextRun } from '@/lib/scheduler';

type Context = { params: Promise<{ id: string }> };

const FREQUENCIES = ['ONCE', 'DAILY', 'WEEKLY'];

/**
 * A scan with the results of one run (?runId=..., by default the current one) and the list of its
 * runs. A new run that has not stored anything yet is reported as empty; when a finished run has
 * nothing to show, the last run with results takes its place.
 */
export async function GET(request: Request, { params }: Context) {
    const { id } = await params;
    const requestedRunId = new URL(request.url).searchParams.get('runId');

    try {
        const scan = await findScan(id);
        const runs = await listRuns(id);
        const starting = isScanInProgress(scan) && scan.currentRunId
            && !runs.some(run => run.runId === scan.currentRunId)
            && (!requestedRunId || requestedRunId === scan.currentRunId);

        const run = starting ? null : selectRun(scan, runs, requestedRunId);
        if (!run && requestedRunId && requestedRunId !== scan.currentRunId) throw new ReportError(404, 'Run not found');

        // Without a business to look for, "not found" says nothing
        const metrics = (summary: RankSummary) => (hasTarget(scan) ? roundSummary(summary) : null);

        return NextResponse.json({
            scan: { ...scan, results: run ? await loadRunRows(id, run) : [] },
            runs: runs.map(({ runId, runAt, resultCount, summary }) => ({
                runId, runAt, resultCount,
                capturedPoints: summary.capturedPoints,
                failedPoints: summary.failedPoints,
                metrics: metrics(summary),
            })),
            activeRunId: run?.runId ?? scan.currentRunId,
            metrics: run && metrics(run.summary),
        });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to fetch scan', 'SCANNER', { scanId: id });
    }
}

export async function DELETE(_request: Request, { params }: Context) {
    const { id } = await params;
    try {
        const [, , deleted] = await prisma.$transaction([
            prisma.alert.deleteMany({ where: { scanId: id } }),
            prisma.result.deleteMany({ where: { scanId: id } }),
            prisma.scan.deleteMany({ where: { id } }),
        ]);
        cancelScan(id);
        if (deleted.count === 0) throw new ReportError(404, 'Scan not found');
        return NextResponse.json({ success: true });
    } catch (error) {
        return reportErrorResponse(error, 'Failed to delete scan', 'SCANNER', { scanId: id });
    }
}

export async function PATCH(request: Request, { params }: Context) {
    const { id } = await params;
    try {
        const body = await request.json().catch(() => null);
        const changes = parseChanges(body);
        if (Object.keys(changes).length === 0) throw new ReportError(400, 'No valid fields to update');

        const scan = await findScan(id);
        const busy = isScanInProgress(scan) || isScanActive(id);
        const onlySchedule = Object.keys(changes).every(key => key === 'frequency');
        if (busy && !onlySchedule) {
            throw new ReportError(409, 'Stop the scan before changing anything but its schedule', { status: scan.status });
        }

        const data: Prisma.ScanUpdateInput = { ...changes };

        if (changes.keyword && normalizeName(changes.keyword) !== normalizeName(scan.keyword)
            && await prisma.result.findFirst({ where: { scanId: id }, select: { id: true } })) {
            throw new ReportError(409, `This scan holds rankings for "${scan.keyword}". Create a new scan to track another keyword.`);
        }

        // Stored points describe the old area and would be used instead of the new settings
        if (['radius', 'gridSize', 'shape'].some(key => changes[key] !== undefined && changes[key] !== scan[key])) {
            data.customPoints = null;
        }

        if (changes.frequency && changes.frequency !== scan.frequency) {
            data.nextRun = computeNextRun(changes.frequency, new Date());
        }

        const target = {
            businessName: changes.businessName !== undefined ? changes.businessName : scan.businessName,
            // The id belongs to the business tracked so far
            placeId: changes.placeId !== undefined ? changes.placeId
                : changes.businessName !== undefined && normalizeName(changes.businessName) !== normalizeName(scan.businessName) ? null
                    : scan.placeId,
        };
        const retarget = target.businessName !== scan.businessName || target.placeId !== scan.placeId;
        if (retarget) Object.assign(data, target);

        const updates = retarget ? await rankStoredResults(id, target) : [];
        const [updated] = await prisma.$transaction([prisma.scan.update({ where: { id }, data }), ...updates]);
        if (updates.length > 0) {
            logger.info(`Tracked business of "${updated.keyword}" changed; ${updates.length} stored points re-ranked`, 'API', { scanId: id });
        }
        return NextResponse.json(updated);
    } catch (error) {
        return reportErrorResponse(error, 'Failed to update scan', 'SCANNER', { scanId: id });
    }
}

interface Changes {
    keyword?: string;
    businessName?: string | null;
    placeId?: string | null;
    radius?: number;
    gridSize?: number;
    shape?: string;
    frequency?: string;
}

/** Reads the fields that may be changed; anything else in the body is ignored. */
function parseChanges(body: any): Changes {
    if (!body || typeof body !== 'object') throw new ReportError(400, 'Request body must be a JSON object');
    const invalid = (message: string) => new ReportError(400, message);
    const changes: Changes = {};

    if (body.keyword !== undefined) {
        changes.keyword = typeof body.keyword === 'string' ? body.keyword.trim() : '';
        if (!changes.keyword || changes.keyword.length > 200) throw invalid('Keyword must be 1 to 200 characters');
    }
    if (body.businessName !== undefined) {
        if (body.businessName !== null && (typeof body.businessName !== 'string' || body.businessName.length > 300)) {
            throw invalid('Business name must be text of 300 characters or less');
        }
        changes.businessName = body.businessName?.trim() || null;
    }
    if (body.placeId !== undefined) {
        changes.placeId = body.placeId ? cleanBusinessId(String(body.placeId)) : null;
        if (body.placeId && !changes.placeId) throw invalid('placeId is not a Google Place ID (ChIJ...) or CID');
    }
    if (body.radius !== undefined) {
        changes.radius = toNumber(body.radius);
        if (!(changes.radius >= 0.5 && changes.radius <= 100)) throw invalid('radius must be between 0.5 and 100 km');
    }
    if (body.gridSize !== undefined) {
        changes.gridSize = toNumber(body.gridSize);
        if (!(Number.isInteger(changes.gridSize) && changes.gridSize >= 1 && changes.gridSize <= 15)) {
            throw invalid('gridSize must be a whole number between 1 and 15');
        }
    }
    if (body.shape !== undefined) {
        if (!GRID_SHAPES.includes(body.shape)) throw invalid(`shape must be one of ${GRID_SHAPES.join(', ')}`);
        changes.shape = body.shape;
    }
    if (body.frequency !== undefined) {
        if (!FREQUENCIES.includes(body.frequency)) throw invalid(`frequency must be one of ${FREQUENCIES.join(', ')}`);
        changes.frequency = body.frequency;
    }
    return changes;
}

/**
 * Every point stores the full result list, so a scan can be pointed at another business without
 * searching again. Returns the updates for the points where that changes the rank.
 */
async function rankStoredResults(scanId: string, target: { businessName: string | null; placeId: string | null }) {
    const updates: Prisma.PrismaPromise<unknown>[] = [];
    const rows = await prisma.result.findMany({
        where: { scanId, error: null },
        select: { id: true, rank: true, targetName: true, cid: true, placeId: true, topResults: true },
    });
    for (const { id, topResults, ...stored } of rows) {
        const listing = matchTarget(target, parseTopResults(topResults))?.listing;
        const ids = listing ? listingIds(listing) : {};
        const ranked = {
            rank: listing?.rank ?? null, targetName: listing?.name ?? null,
            placeId: ids.placeId ?? null, cid: ids.cid ?? null,
        };
        if (Object.entries(ranked).some(([key, value]) => stored[key as keyof typeof stored] !== value)) {
            updates.push(prisma.result.update({ where: { id }, data: ranked }));
        }
    }
    return updates;
}
