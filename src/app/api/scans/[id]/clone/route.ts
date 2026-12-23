import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { enqueueScan } from '@/lib/scanQueue';
import { computeNextRun } from '@/lib/scheduler';
import { createRunId } from '@/lib/runId';
import { GRID_SHAPES, isValidCoordinate, toNumber } from '@/lib/grid';
import { cleanBusinessId } from '@/lib/rankMatch';
import { logger } from '@/lib/logger';

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

// Copy an existing scan's configuration into a new scan and start it
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;

    try {
        const original = await prisma.scan.findUnique({ where: { id } });
        if (!original) {
            return NextResponse.json({ error: 'Scan not found' }, { status: 404 });
        }

        // Allow overrides from request body
        const overrides: any = (await request.json().catch(() => null)) ?? {}; // no body is fine

        const keyword = String(overrides.keyword || original.keyword).trim();
        const centerLat = toNumber(overrides.centerLat ?? original.centerLat);
        const centerLng = toNumber(overrides.centerLng ?? original.centerLng);
        const radius = toNumber(overrides.radius ?? original.radius);
        const gridSize = toNumber(overrides.gridSize ?? original.gridSize);
        const shape = overrides.shape || original.shape;
        const frequency = overrides.frequency || 'ONCE';
        if (!keyword || keyword.length > 200) return badRequest('Keyword must be 1 to 200 characters');
        if (!isValidCoordinate(centerLat, centerLng)) return badRequest('centerLat and centerLng are not a valid location');
        if (!(radius >= 0.5 && radius <= 100)) return badRequest('radius must be between 0.5 and 100 km');
        if (!(Number.isInteger(gridSize) && gridSize >= 1 && gridSize <= 15)) return badRequest('gridSize must be between 1 and 15');
        if (!GRID_SHAPES.includes(shape)) return badRequest(`shape must be one of ${GRID_SHAPES.join(', ')}`);
        if (!['ONCE', 'DAILY', 'WEEKLY'].includes(frequency)) return badRequest('frequency must be one of ONCE, DAILY, WEEKLY');

        // Saved points describe the original area; a different area or grid needs new ones
        const sameGrid = centerLat === original.centerLat && centerLng === original.centerLng &&
            radius === original.radius && gridSize === original.gridSize && shape === original.shape;

        // A different business must not inherit the original's id
        const businessName = overrides.businessName ?? original.businessName;
        const inheritedId = businessName === original.businessName ? original.placeId : null;

        const now = new Date();
        const clone = await prisma.scan.create({
            data: {
                keyword,
                createdAt: now,
                centerLat,
                centerLng,
                radius,
                gridSize,
                shape,
                customPoints: sameGrid ? original.customPoints : null,
                frequency,
                nextRun: computeNextRun(frequency, now, now),
                businessName: businessName || null,
                placeId: cleanBusinessId(overrides.placeId ?? inheritedId),
                currentRunId: createRunId(),
                status: 'PENDING',
            },
        });
        const queueResult = enqueueScan(clone.id);

        logger.info(`Scan cloned: ${id} → ${clone.id} (${queueResult})`, 'API', { originalId: id, cloneId: clone.id });

        return NextResponse.json({ success: true, scan: clone });
    } catch (error: any) {
        logger.error('Scan clone error', 'API', { scanId: id, error: error.message });
        return NextResponse.json({ error: 'Failed to clone scan' }, { status: 500 });
    }
}
