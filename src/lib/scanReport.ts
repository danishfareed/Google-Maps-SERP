/** Shared entry point of the report endpoints: one scan, one run, one analysis. Server only. */

import { NextResponse } from 'next/server';
import type { Scan } from '@prisma/client';
import { normalizeName } from './businessIdentity';
import { logger } from './logger';
import { analyzeMarket, type Market } from './marketAnalysis';
import { prisma } from './prisma';
import { isScanInProgress, listRuns, loadRunRows, selectRun, type RunRow, type ScanRun } from './runHistory';

export interface ScanReport {
    scan: Scan;
    runs: ScanRun[];
    /** Null when the scan has no results yet. */
    run: ScanRun | null;
    rows: RunRow[];
    market: Market;
}

export class ReportError extends Error {
    constructor(public status: number, message: string, public details: Record<string, unknown> = {}) {
        super(message);
    }
}

export async function findScan(id: string): Promise<Scan> {
    const scan = await prisma.scan.findUnique({ where: { id } });
    if (!scan) throw new ReportError(404, 'Scan not found');
    return scan;
}

export function hasTarget(scan: Pick<Scan, 'businessName' | 'placeId'>): boolean {
    return Boolean(scan.businessName?.trim() || scan.placeId?.trim());
}

/**
 * Loads a run with its results. `finishedOnly` ignores a run that is still being captured and
 * fails when there is nothing else to report on.
 */
export async function loadScanReport(
    id: string, requestedRunId?: string | null, options: { finishedOnly?: boolean } = {},
): Promise<ScanReport> {
    const scan = await findScan(id);
    const runs = await listRuns(id);
    const run = selectRun(scan, runs, requestedRunId, options);

    if (!run && requestedRunId && requestedRunId !== scan.currentRunId) throw new ReportError(404, 'Run not found');
    if (!run && options.finishedOnly) {
        if (isScanInProgress(scan)) throw new ReportError(400, 'Scan has not completed yet', { status: scan.status });
        throw new ReportError(404, 'No results found for this scan', { status: scan.status });
    }

    const rows = run ? await loadRunRows(id, run) : [];
    return { scan, runs, run, rows, market: analyzeMarket(rows, scan) };
}

/** Turns an exception into the JSON answer of an endpoint and logs what was not expected. */
export function reportErrorResponse(error: unknown, message: string, source: string, context: Record<string, unknown> = {}) {
    if (error instanceof ReportError) {
        return NextResponse.json({ error: error.message, ...error.details }, { status: error.status });
    }
    const { message: details, stack } = error instanceof Error ? error : new Error(String(error));
    logger.error(message, source, { ...context, message: details, stack });
    return NextResponse.json({ error: message, details }, { status: 500 });
}

/**
 * Scans that track a business by name, optionally for one keyword. Capitals and spacing do not
 * matter; the comparison runs here because SQLite only folds the case of ASCII letters.
 */
export async function findScansOf(businessName: string, keyword?: string) {
    const scans = await prisma.scan.findMany({
        where: { businessName: { not: null } },
        select: {
            id: true, keyword: true, businessName: true, status: true, currentRunId: true, createdAt: true,
            centerLat: true, centerLng: true, radius: true, gridSize: true,
        },
        orderBy: { createdAt: 'desc' },
    });
    return scans.filter(scan =>
        normalizeName(scan.businessName) === normalizeName(businessName)
        && (keyword === undefined || normalizeName(scan.keyword) === normalizeName(keyword)));
}
