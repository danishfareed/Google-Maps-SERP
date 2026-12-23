import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { GRID_SHAPES, generateGrid, parseCustomPoints, toNumber, type GridShape } from '@/lib/grid';
import { logger } from '@/lib/logger';

/** Used until this installation has captured enough points to know its own pace. */
const DEFAULT_SECONDS_PER_POINT = 7;
const MIN_SAMPLES = 8;
const PACE_SAMPLE_SIZE = 25;
const PACE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const BROWSER_SETUP_SECONDS = 5;
const COMPLETION_SECONDS = 3;

/** Median time between two consecutive points in recent scans, or null without enough data. */
async function observedSecondsPerPoint(): Promise<number | null> {
    const recent = await prisma.result.findMany({
        where: { error: null, capturedAt: { gte: new Date(Date.now() - PACE_MAX_AGE_MS) } },
        orderBy: { capturedAt: 'desc' },
        take: PACE_SAMPLE_SIZE,
        select: { scanId: true, runId: true, capturedAt: true },
    });
    const later = new Map<string, number>();
    const gaps: number[] = [];
    for (const row of recent) {
        const run = `${row.scanId}/${row.runId}`;
        const time = row.capturedAt.getTime();
        const next = later.get(run);
        // Longer gaps are cooldowns or a run resumed later, not the normal pace
        if (next !== undefined && next - time > 0 && next - time < 120_000) gaps.push((next - time) / 1000);
        later.set(run, time);
    }
    if (gaps.length < MIN_SAMPLES) return null;
    return gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
}

// Estimates scan duration from the real grid and the pace of earlier scans
export async function POST(req: Request) {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
        return NextResponse.json({ error: 'Invalid parameters' }, { status: 400 });
    }

    const parsedGridSize = Math.min(Math.max(Math.round(toNumber(body.gridSize)) || 3, 1), 15);
    const parsedRadius = Math.min(Math.max(toNumber(body.radius) || 5, 0.5), 100);
    const shape: GridShape = GRID_SHAPES.includes(body.shape) ? body.shape : 'SQUARE';

    let totalPoints: number;
    if (Array.isArray(body.customPoints) && body.customPoints.length > 0) {
        const parsed = parseCustomPoints(body.customPoints);
        if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
        totalPoints = parsed.points.length;
    } else {
        totalPoints = generateGrid(0, 0, parsedRadius, parsedGridSize, shape).length;
    }

    const observed = await observedSecondsPerPoint().catch(error => {
        logger.warn('Could not read the pace of earlier scans', 'API', { error: String(error) });
        return null;
    });
    const secondsPerPoint = observed ?? DEFAULT_SECONDS_PER_POINT;
    const totalSeconds = BROWSER_SETUP_SECONDS + totalPoints * secondsPerPoint + COMPLETION_SECONDS;
    const minutes = Math.ceil(totalSeconds / 60);

    // Format human-readable estimate
    let estimate: string;
    if (minutes <= 1) estimate = 'Less than a minute';
    else if (minutes < 60) estimate = `About ${minutes} minutes`;
    else {
        const hrs = Math.floor(minutes / 60);
        const mins = minutes % 60;
        estimate = mins > 0 ? `About ${hrs}h ${mins}m` : `About ${hrs} hour${hrs > 1 ? 's' : ''}`;
    }

    return NextResponse.json({
        totalPoints,
        estimatedSeconds: Math.round(totalSeconds),
        estimatedMinutes: minutes,
        estimate,
        breakdown: {
            pointsPerSide: parsedGridSize,
            shape,
            radius: parsedRadius,
            avgTimePerPoint: `${secondsPerPoint.toFixed(1)}s`,
            basedOn: observed ? 'recent scans' : 'default pace',
        }
    });
}
