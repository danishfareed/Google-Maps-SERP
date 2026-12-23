import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import type { Proxy } from '@prisma/client';
import { parseProxyAddress } from '@/lib/proxy-tester';
import { logger } from '@/lib/logger';

/** Shown instead of a stored password. Sending it back leaves the password unchanged. */
const PASSWORD_MASK = '••••••••';
const PROXY_TYPES = ['RESIDENTIAL', 'DATACENTER'];
/** Proxies tested by one validation request; repeating it continues with the rest of the pool. */
const VALIDATION_BATCH = 100;

function publicProxy(proxy: Proxy) {
    return { ...proxy, password: proxy.password ? PASSWORD_MASK : null, hasPassword: !!proxy.password };
}

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function GET() {
    try {
        const proxies = await prisma.proxy.findMany({
            orderBy: { createdAt: 'desc' },
        });
        return NextResponse.json({ proxies: proxies.map(publicProxy) });
    } catch (error) {
        logger.error('Proxies GET error', 'PROXY', { error: String(error) });
        return NextResponse.json({ proxies: [], error: 'Failed to fetch proxies' }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const data = await req.json().catch(() => null);
    if (!data) return badRequest('Request body must be JSON');

    const address = parseProxyAddress(data);
    if ('error' in address) return badRequest(address.error);
    if (data.type && !PROXY_TYPES.includes(data.type)) return badRequest(`type must be one of ${PROXY_TYPES.join(', ')}`);

    try {
        // Check for duplicates
        const existing = await prisma.proxy.findFirst({ where: { host: address.host, port: address.port } });
        if (existing) {
            return NextResponse.json({ error: 'Proxy already exists in pool' }, { status: 409 });
        }

        const proxy = await prisma.proxy.create({
            data: {
                host: address.host,
                port: address.port,
                username: address.username || null,
                password: address.password || null,
                type: data.type || 'RESIDENTIAL',
                enabled: data.enabled !== false,
            },
        });
        return NextResponse.json(publicProxy(proxy));
    } catch (error: any) {
        logger.error('Proxy creation failed', 'PROXY', { message: error.message, code: error.code });
        return NextResponse.json({
            error: 'Failed to create proxy',
            details: error.message
        }, { status: 500 });
    }
}

export async function PUT(req: Request) {
    const body = await req.json().catch(() => null);
    if (!body?.id) return badRequest('Proxy ID required');

    try {
        const current = await prisma.proxy.findUnique({ where: { id: body.id } });
        if (!current) return NextResponse.json({ error: 'Proxy not found' }, { status: 404 });

        const changesAddress = ['host', 'port', 'username', 'password'].some(field => body[field] !== undefined);
        const address = parseProxyAddress({
            host: body.host ?? current.host,
            port: body.port ?? current.port,
            username: body.username ?? current.username,
            password: body.password === undefined || body.password === PASSWORD_MASK ? current.password : body.password,
        });
        if (changesAddress && 'error' in address) return badRequest(address.error);
        // Otherwise anyone who can reach this route could have the stored password sent to a server of their own
        const movesTo = 'error' in address ? null : address;
        if (movesTo && current.password && (movesTo.host !== current.host || movesTo.port !== current.port)
            && (body.password === undefined || body.password === PASSWORD_MASK)) {
            return badRequest('Enter the password again to use it with another host or port');
        }
        if (body.type !== undefined && !PROXY_TYPES.includes(body.type)) return badRequest(`type must be one of ${PROXY_TYPES.join(', ')}`);
        if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return badRequest('enabled must be true or false');

        const proxy = await prisma.proxy.update({
            where: { id: current.id },
            data: {
                type: body.type,
                enabled: body.enabled,
                ...(changesAddress && !('error' in address) ? {
                    host: address.host,
                    port: address.port,
                    username: address.username || null,
                    password: address.password || null,
                    // Earlier test results do not apply to a changed proxy
                    status: 'UNTESTED',
                } : {}),
                // Switching a proxy back on is a request to use it again
                ...(body.enabled === true && !current.enabled && current.status === 'DEAD' ? { status: 'UNTESTED' } : {}),
            },
        });
        return NextResponse.json(publicProxy(proxy));
    } catch (error: any) {
        if (error?.code === 'P2002') return NextResponse.json({ error: 'Proxy already exists in pool' }, { status: 409 });
        logger.error('Proxy update failed', 'PROXY', { error: String(error) });
        return NextResponse.json({ error: 'Failed to update proxy' }, { status: 500 });
    }
}

export async function DELETE(req: Request) {
    try {
        const { searchParams } = new URL(req.url);
        const id = searchParams.get('id');

        if (id === 'all') {
            await prisma.proxy.deleteMany({});
            return NextResponse.json({ success: true, message: 'Proxy pool purged' });
        }

        if (!id) return badRequest('Proxy ID required');

        const { count } = await prisma.proxy.deleteMany({ where: { id } });
        if (count === 0) return NextResponse.json({ error: 'Proxy not found' }, { status: 404 });
        return NextResponse.json({ success: true });
    } catch (error) {
        logger.error('Proxy delete failed', 'PROXY', { error: String(error) });
        return NextResponse.json({ error: 'Failed to delete proxy' }, { status: 500 });
    }
}

export async function PATCH(req: Request) {
    const body = await req.json().catch(() => null);
    if (body?.action !== 'VALIDATE_ALL') return badRequest('Invalid action');

    try {
        const { validateProxyBatch } = await import('@/lib/proxy-tester');

        // Longest untested first, so that repeated requests work through a large pool
        const enabled = await prisma.proxy.count({ where: { enabled: true } });
        const batch = await prisma.proxy.findMany({
            where: { enabled: true },
            orderBy: { lastTestedAt: { sort: 'asc', nulls: 'first' } },
            take: VALIDATION_BATCH,
        });

        logger.info(`Validating ${batch.length} of ${enabled} proxies`, 'PROXY');
        const results = await validateProxyBatch(batch, 25);

        const conclusive = results.filter(r => !r.localFault);
        if (results.length > 0 && conclusive.length === 0) {
            return NextResponse.json({ error: 'No internet connection, the proxies were not tested' }, { status: 503 });
        }
        await prisma.$transaction(conclusive.map(r => prisma.proxy.updateMany({
            where: { id: r.id },
            data: { status: r.success ? 'ACTIVE' : 'DEAD', lastTestedAt: new Date() },
        })));

        return NextResponse.json({
            success: true,
            tested: conclusive.length,
            active: conclusive.filter(r => r.success).length,
            dead: conclusive.filter(r => !r.success).length,
            remaining: enabled - batch.length,
        });
    } catch (error: any) {
        logger.error('Proxy validation failed', 'PROXY', { error: error.message });
        return NextResponse.json({ error: 'Proxy validation failed' }, { status: 500 });
    }
}
