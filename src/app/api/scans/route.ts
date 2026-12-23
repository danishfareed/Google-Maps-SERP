import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { enqueueScan } from '@/lib/scanQueue';
import { computeNextRun } from '@/lib/scheduler';
import { createRunId } from '@/lib/runId';
import { GRID_SHAPES, isValidCoordinate, parseCustomPoints, toNumber, type GridShape } from '@/lib/grid';
import { cleanBusinessId } from '@/lib/rankMatch';
import { logger } from '@/lib/logger';

const FREQUENCIES = ['ONCE', 'DAILY', 'WEEKLY'];

export async function GET() {
    try {
        const scans = await prisma.scan.findMany({
            orderBy: { createdAt: 'desc' },
        });
        return NextResponse.json({ scans });
    } catch (error) {
        logger.error('Scans GET error', 'SCANNER', { error: String(error) });
        return NextResponse.json({ scans: [], error: 'Failed to fetch scans' }, { status: 500 });
    }
}

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function POST(req: Request) {
    let body: any;
    try {
        body = await req.json();
    } catch {
        return badRequest('Request body must be JSON');
    }

    try {
        const { keyword, radius, gridSize, frequency, businessName, shape, customPoints, lat, lng, placeId } = body ?? {};

        if (!keyword || typeof keyword !== 'string' || !keyword.trim()) return badRequest('Keyword is required');
        if (keyword.length > 200) return badRequest('Keyword must be 200 characters or less');
        if (businessName && (typeof businessName !== 'string' || businessName.length > 300)) {
            return badRequest('Business name must be text of 300 characters or less');
        }
        if (shape && !GRID_SHAPES.includes(shape)) return badRequest(`shape must be one of ${GRID_SHAPES.join(', ')}`);
        if (frequency && !FREQUENCIES.includes(frequency)) return badRequest(`frequency must be one of ${FREQUENCIES.join(', ')}`);

        let points: { lat: number; lng: number }[] | null = null;
        if (customPoints && !(Array.isArray(customPoints) && customPoints.length === 0)) {
            const parsed = parseCustomPoints(customPoints);
            if ('error' in parsed) return badRequest(parsed.error);
            points = parsed.points;
        }

        let centerLat = toNumber(lat);
        let centerLng = toNumber(lng);
        if (points && lat == null && lng == null) {
            centerLat = points.reduce((sum, p) => sum + p.lat, 0) / points.length;
            centerLng = points.reduce((sum, p) => sum + p.lng, 0) / points.length;
        }
        if (!isValidCoordinate(centerLat, centerLng)) {
            return badRequest('A valid location is required: lat between -90 and 90, lng between -180 and 180');
        }

        // Clamp to supported bounds
        const parsedRadius = Math.min(Math.max(toNumber(radius) || 5, 0.5), 100);
        const parsedGridSize = Math.min(Math.max(Math.round(toNumber(gridSize)) || 3, 1), 15);

        const targetName = businessName?.trim() || null;
        const targetId = cleanBusinessId(typeof placeId === 'number' ? String(placeId) : placeId);
        if (placeId && !targetId) {
            if (!targetName) return badRequest('placeId is not a Google Place ID (ChIJ...) or CID');
            logger.warn(`Ignoring unrecognised business id for "${targetName}"; matching by name`, 'API', { placeId: String(placeId).slice(0, 200) });
        }

        const now = new Date();
        const scan = await prisma.scan.create({
            data: {
                keyword: keyword.trim(),
                createdAt: now,
                centerLat,
                centerLng,
                radius: parsedRadius,
                gridSize: parsedGridSize,
                shape: (shape as GridShape) || 'SQUARE',
                customPoints: points ? JSON.stringify(points) : null,
                frequency: frequency || 'ONCE',
                nextRun: computeNextRun(frequency || 'ONCE', now, now),
                businessName: targetName,
                placeId: targetId,
                currentRunId: createRunId(),
                status: 'PENDING',
            },
        });

        // Start scan via queue (respects concurrency limit)
        const queueResult = enqueueScan(scan.id);
        logger.info(`New scan created: "${scan.keyword}" (${queueResult})`, 'API', { scanId: scan.id });

        return NextResponse.json(scan);
    } catch (error) {
        logger.error('Scan creation failed', 'SCANNER', { error: String(error), stack: error instanceof Error ? error.stack : undefined });
        return NextResponse.json({ error: 'Failed to create scan', details: String(error) }, { status: 500 });
    }
}
