import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';

export async function GET() {
    try {
        const settings = await prisma.globalSetting.findMany();
        const settingsMap = settings.reduce((acc, curr) => {
            acc[curr.key] = curr.value;
            return acc;
        }, {} as Record<string, string>);

        return NextResponse.json({ settings: settingsMap });
    } catch (error) {
        logger.error('Settings GET error', 'SETTINGS', { error: String(error) });
        return NextResponse.json({ settings: {}, error: 'Failed to fetch settings' }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const body = await req.json().catch(() => null);
    const key = body?.key;
    const value = body?.value;
    if (typeof key !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(key)) {
        return NextResponse.json({ error: 'key must be 1 to 100 letters, digits or _ . -' }, { status: 400 });
    }
    if (value === undefined || value === null || typeof value === 'object') {
        return NextResponse.json({ error: 'value must be text, a number or a boolean' }, { status: 400 });
    }

    try {
        const setting = await prisma.globalSetting.upsert({
            where: { key },
            update: { value: String(value) },
            create: { key, value: String(value) },
        });

        return NextResponse.json(setting);
    } catch (error) {
        logger.error('Setting update failed', 'SETTINGS', { error: String(error) });
        return NextResponse.json({ error: 'Failed to update setting' }, { status: 500 });
    }
}
