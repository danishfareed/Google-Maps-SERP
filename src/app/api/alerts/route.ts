import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';

export async function GET() {
    try {
        const [alerts, unreadCount] = await Promise.all([
            prisma.alert.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
            prisma.alert.count({ where: { read: false } }),
        ]);
        return NextResponse.json({ alerts, unreadCount });
    } catch (error) {
        logger.error('Alerts GET error', 'ALERTS', { error: String(error) });
        return NextResponse.json({ alerts: [], error: 'Failed to fetch alerts' }, { status: 500 });
    }
}

/** Mark one alert ({ id, read }) or all of them ({ all: true }) as read. */
export async function POST(req: Request) {
    const body = await req.json().catch(() => null);
    const read = body?.read ?? true;
    if (typeof read !== 'boolean' || (body?.all !== true && typeof body?.id !== 'string')) {
        return NextResponse.json({ error: 'Send { id, read } or { all: true }' }, { status: 400 });
    }

    try {
        if (body.all === true) {
            const { count } = await prisma.alert.updateMany({ where: { read: !read }, data: { read } });
            return NextResponse.json({ success: true, count });
        }
        const { count } = await prisma.alert.updateMany({ where: { id: body.id }, data: { read } });
        if (count === 0) return NextResponse.json({ error: 'Alert not found' }, { status: 404 });
        return NextResponse.json(await prisma.alert.findUnique({ where: { id: body.id } }));
    } catch (error) {
        logger.error('Alert update failed', 'ALERTS', { error: String(error) });
        return NextResponse.json({ error: 'Failed to update alert' }, { status: 500 });
    }
}

/** Delete one alert ({ id }) or all of them ({ all: true }). */
export async function DELETE(req: Request) {
    const body = await req.json().catch(() => null);
    if (body?.all !== true && typeof body?.id !== 'string') {
        return NextResponse.json({ error: 'Send { id } or { all: true }' }, { status: 400 });
    }

    try {
        const { count } = await prisma.alert.deleteMany({ where: body.all === true ? {} : { id: body.id } });
        if (count === 0 && body.all !== true) return NextResponse.json({ error: 'Alert not found' }, { status: 404 });
        return NextResponse.json({ success: true, count });
    } catch (error) {
        logger.error('Alert delete failed', 'ALERTS', { error: String(error) });
        return NextResponse.json({ error: 'Failed to delete alert' }, { status: 500 });
    }
}
