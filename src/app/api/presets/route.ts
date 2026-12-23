import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';

export async function GET() {
    try {
        const presets = await prisma.gridPreset.findMany({
            orderBy: { createdAt: 'desc' }
        });
        return NextResponse.json({ presets });
    } catch (error) {
        logger.error('Presets GET error', 'PRESETS', { error: String(error) });
        return NextResponse.json({ presets: [], error: 'Failed to fetch presets' }, { status: 500 });
    }
}

const inRange = (value: unknown, min: number, max: number) =>
    value !== null && value !== '' && Number(value) >= min && Number(value) <= max;

export async function POST(req: Request) {
    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ error: 'Request body must be JSON' }, { status: 400 });

    try {
        const { name, centerLat, centerLng, radius, description, gridSize, shape, customPoints, locationName } = body;

        if (!name || typeof name !== 'string' || !name.trim()) {
            return NextResponse.json({ error: 'name is required and must be a non-empty string' }, { status: 400 });
        }
        if (centerLat == null || centerLng == null || radius == null) {
            return NextResponse.json({ error: 'centerLat, centerLng, and radius are required' }, { status: 400 });
        }

        if (!inRange(centerLat, -90, 90) || !inRange(centerLng, -180, 180) || !inRange(radius, 0, 1000)) {
            return NextResponse.json({ error: 'centerLat, centerLng and radius must be valid numbers' }, { status: 400 });
        }
        if (gridSize != null && !(inRange(gridSize, 1, 100) && Number.isInteger(Number(gridSize)))) {
            return NextResponse.json({ error: 'gridSize must be a whole number from 1 to 100' }, { status: 400 });
        }

        const preset = await prisma.gridPreset.create({
            data: {
                name: name.trim(),
                description: description ?? null,
                centerLat: Number(centerLat),
                centerLng: Number(centerLng),
                radius: Number(radius),
                gridSize: gridSize != null ? Number(gridSize) : undefined,
                shape: shape ?? undefined,
                customPoints: customPoints != null
                    ? (typeof customPoints === 'object' ? JSON.stringify(customPoints) : String(customPoints))
                    : null,
                locationName: locationName ?? null,
            }
        });

        logger.info(`Preset created: ${preset.name}`, 'PRESETS', { id: preset.id });
        return NextResponse.json({ preset }, { status: 201 });
    } catch (error) {
        logger.error('Preset creation failed', 'PRESETS', { error: String(error) });
        return NextResponse.json({ error: 'Failed to create preset' }, { status: 500 });
    }
}

export async function DELETE(req: Request) {
    try {
        const { searchParams } = new URL(req.url);
        const id = searchParams.get('id');

        if (!id) {
            return NextResponse.json({ error: 'id query param is required' }, { status: 400 });
        }

        const existing = await prisma.gridPreset.findUnique({ where: { id } });
        if (!existing) {
            return NextResponse.json({ error: 'Preset not found' }, { status: 404 });
        }

        await prisma.gridPreset.delete({ where: { id } });
        logger.info(`Preset deleted: ${existing.name}`, 'PRESETS', { id });
        return NextResponse.json({ success: true });
    } catch (error) {
        logger.error('Preset delete failed', 'PRESETS', { error: String(error) });
        return NextResponse.json({ error: 'Failed to delete preset' }, { status: 500 });
    }
}
