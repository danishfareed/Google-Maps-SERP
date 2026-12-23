import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import type { Webhook } from '@prisma/client';
import { sendWebhook } from '@/lib/webhookDispatcher';
import { logger } from '@/lib/logger';

const VALID_EVENT_TYPES = [
    'SCAN_COMPLETE',
    'RANK_CHANGE',
    'SCAN_FAILED',
    'REVIEW_COMPLETE',
] as const;

/** Shown instead of a stored secret. Sending it back leaves the secret unchanged. */
const SECRET_MASK = '••••••••';

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });
const notFound = () => NextResponse.json({ error: 'Webhook not found' }, { status: 404 });

function validateUrl(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > 2000) return 'A valid HTTP/HTTPS url is required';
    try {
        const url = new URL(value);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'A valid HTTP/HTTPS url is required';
        // fetch() refuses such addresses, so every delivery would fail
        if (url.username || url.password) return 'The url must not contain a username or password';
        return null;
    } catch {
        return 'A valid HTTP/HTTPS url is required';
    }
}

function validateEvents(events: unknown): string | null {
    if (!Array.isArray(events) || events.length === 0) return 'events must be a non-empty array';
    const invalid = events.filter(e => typeof e !== 'string' || !(VALID_EVENT_TYPES as readonly string[]).includes(e));
    return invalid.length > 0
        ? `Invalid event types: ${invalid.join(', ')}. Valid types: ${VALID_EVENT_TYPES.join(', ')}`
        : null;
}

function validateSecret(secret: unknown): string | null {
    return secret && (typeof secret !== 'string' || secret.length > 500) ? 'secret must be text of 500 characters or less' : null;
}

function publicWebhook(webhook: Webhook) {
    let events: string[] = [];
    try {
        events = JSON.parse(webhook.events);
    } catch { /* one damaged row must not hide the others */ }
    return { ...webhook, events, secret: webhook.secret ? SECRET_MASK : null, hasSecret: !!webhook.secret };
}

export async function GET() {
    try {
        const webhooks = await prisma.webhook.findMany({
            orderBy: { createdAt: 'desc' },
        });

        return NextResponse.json({ webhooks: webhooks.map(publicWebhook) });
    } catch (error) {
        logger.error('Webhooks GET error', 'WEBHOOK', { error: String(error) });
        return NextResponse.json(
            { webhooks: [], error: 'Failed to fetch webhooks' },
            { status: 500 }
        );
    }
}

export async function POST(req: Request) {
    const body = await req.json().catch(() => null);
    if (!body) return badRequest('Request body must be JSON');

    const invalid = validateUrl(body.url) ?? validateEvents(body.events) ?? validateSecret(body.secret);
    if (invalid) return badRequest(invalid);

    try {
        const webhook = await prisma.webhook.create({
            data: {
                url: body.url,
                events: JSON.stringify([...new Set(body.events as string[])]),
                secret: body.secret || null,
            },
        });

        logger.info(`Webhook created: ${webhook.id} -> ${new URL(webhook.url).host}`, 'WEBHOOK', {
            events: body.events,
        });

        return NextResponse.json(publicWebhook(webhook));
    } catch (error) {
        logger.error('Webhook creation failed', 'WEBHOOK', {
            error: String(error),
        });
        return NextResponse.json(
            { error: 'Failed to create webhook', details: String(error) },
            { status: 500 }
        );
    }
}

/** Change url, events, secret or enabled of an existing webhook. */
export async function PUT(req: Request) {
    const body = await req.json().catch(() => null);
    if (typeof body?.id !== 'string') return badRequest('id is required');

    const invalid = (body.url !== undefined ? validateUrl(body.url) : null)
        ?? (body.events !== undefined ? validateEvents(body.events) : null)
        ?? validateSecret(body.secret)
        ?? (body.enabled !== undefined && typeof body.enabled !== 'boolean' ? 'enabled must be true or false' : null);
    if (invalid) return badRequest(invalid);

    try {
        const { count } = await prisma.webhook.updateMany({
            where: { id: body.id },
            data: {
                url: body.url,
                enabled: body.enabled,
                events: body.events ? JSON.stringify([...new Set(body.events as string[])]) : undefined,
                secret: body.secret === undefined || body.secret === SECRET_MASK ? undefined : body.secret || null,
            },
        });
        if (count === 0) return notFound();
        return NextResponse.json(publicWebhook(await prisma.webhook.findUniqueOrThrow({ where: { id: body.id } })));
    } catch (error) {
        logger.error('Webhook update failed', 'WEBHOOK', { error: String(error) });
        return NextResponse.json({ error: 'Failed to update webhook' }, { status: 500 });
    }
}

/** { id, action: "TEST" } sends a sample request and reports how the receiver answered. */
export async function PATCH(req: Request) {
    const body = await req.json().catch(() => null);
    if (body?.action !== 'TEST' || typeof body?.id !== 'string') return badRequest('Send { id, action: "TEST" }');

    try {
        const webhook = await prisma.webhook.findUnique({ where: { id: body.id } });
        if (!webhook) return notFound();

        const delivery = await sendWebhook(webhook, 'TEST', {
            message: 'Test delivery from GBP Rank Tracker',
            webhookId: webhook.id,
            events: publicWebhook(webhook).events,
        });
        return NextResponse.json(delivery);
    } catch (error) {
        logger.error('Webhook test failed', 'WEBHOOK', { error: String(error) });
        return NextResponse.json({ error: 'Failed to test webhook' }, { status: 500 });
    }
}

export async function DELETE(req: Request) {
    try {
        const { searchParams } = new URL(req.url);
        const id = searchParams.get('id');
        if (!id) return badRequest('id query parameter is required');

        const { count } = await prisma.webhook.deleteMany({ where: { id } });
        if (count === 0) return notFound();

        logger.info(`Webhook deleted: ${id}`, 'WEBHOOK');

        return NextResponse.json({ success: true, id });
    } catch (error) {
        logger.error('Webhook deletion failed', 'WEBHOOK', {
            error: String(error),
        });
        return NextResponse.json(
            { error: 'Failed to delete webhook', details: String(error) },
            { status: 500 }
        );
    }
}
