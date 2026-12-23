import { createHmac } from 'crypto';
import { lookup } from 'dns/promises';
import type { Webhook } from '@prisma/client';
import { prisma } from './prisma';
import { logger } from './logger';

const WEBHOOK_TIMEOUT_MS = 8000;

/** Pauses before the second and third attempt. */
export const webhookRetryDelaysMs = [2000, 10_000];

export interface WebhookDelivery {
    success: boolean;
    status?: number;
    error?: string;
    durationMs: number;
}

/** Webhook addresses often contain a secret path (Slack, Zapier), so only the host is logged. */
function hostOf(url: string): string {
    try {
        return new URL(url).host;
    } catch {
        return 'invalid url';
    }
}

/**
 * Link-local addresses are where cloud machines serve their credentials. Other
 * private addresses stay allowed: n8n or Home Assistant on the own network is a
 * normal receiver.
 */
export function isLinkLocal(address: string): boolean {
    const ip = address.toLowerCase().replace(/^\[|\]$/g, '');
    const mapped = ip.match(/^::ffff:([0-9a-f]{1,4}):[0-9a-f]{1,4}$/);
    return /^(::ffff:)?169\.254\./.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip) || (mapped !== null && parseInt(mapped[1], 16) === 0xa9fe);
}

async function resolvesToLinkLocal(url: string): Promise<boolean> {
    const { hostname } = new URL(url);
    if (isLinkLocal(hostname)) return true;
    const addresses = await lookup(hostname.replace(/^\[|\]$/g, ''), { all: true }).catch(() => []);
    return addresses.some(({ address }) => isLinkLocal(address));
}

/** Send one signed request to a webhook. Never throws. */
export async function sendWebhook(webhook: Pick<Webhook, 'url' | 'secret'>, event: string, payload: Record<string, any>): Promise<WebhookDelivery> {
    const body = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'GBP-Rank-Tracker',
        'X-Webhook-Event': event,
    };
    if (webhook.secret) {
        headers['X-Webhook-Signature'] = createHmac('sha256', webhook.secret).update(body).digest('hex');
    }

    const start = Date.now();
    try {
        if (await resolvesToLinkLocal(webhook.url)) {
            return { success: false, error: 'Link-local addresses are not allowed', durationMs: Date.now() - start };
        }
        const response = await fetch(webhook.url, {
            method: 'POST',
            headers,
            body,
            // A receiver must not pass the signed message on to another address
            redirect: 'manual',
            signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
        });
        await response.body?.cancel();
        return {
            success: response.ok,
            status: response.status,
            error: response.ok ? undefined
                : response.status >= 300 && response.status < 400 ? `The receiver redirects (HTTP ${response.status}). Enter the final address instead`
                    : `The receiver answered with HTTP ${response.status}`,
            durationMs: Date.now() - start,
        };
    } catch (error: any) {
        const reason = error?.name === 'TimeoutError'
            ? `No answer within ${WEBHOOK_TIMEOUT_MS / 1000} seconds`
            : error?.cause?.code || error?.cause?.message || error?.message || 'Request failed';
        return { success: false, error: String(reason), durationMs: Date.now() - start };
    }
}

/** Another attempt only makes sense when the receiver may recover. */
function isTemporary(delivery: WebhookDelivery): boolean {
    return delivery.status === undefined || delivery.status >= 500 || delivery.status === 429;
}

export async function dispatchWebhook(
    event: string,
    payload: Record<string, any>
): Promise<void> {
    let webhooks: Webhook[];
    try {
        webhooks = await prisma.webhook.findMany({
            where: { enabled: true },
        });
    } catch (error) {
        logger.error('Failed to fetch webhooks for dispatch', 'WEBHOOK', {
            event,
            error: String(error),
        });
        return;
    }

    // Filter to webhooks whose events JSON array contains this event type
    const matching = webhooks.filter((w) => {
        try {
            const events: string[] = JSON.parse(w.events);
            return events.includes(event);
        } catch {
            return false;
        }
    });

    await Promise.all(matching.map(async (webhook) => {
        let delivery = await sendWebhook(webhook, event, payload);
        let attempts = 1;
        for (const delay of webhookRetryDelaysMs) {
            if (delivery.success || !isTemporary(delivery)) break;
            await new Promise(resolve => setTimeout(resolve, delay));
            delivery = await sendWebhook(webhook, event, payload);
            attempts++;
        }

        const details = { event, webhookId: webhook.id, status: delivery.status, attempts, error: delivery.error };
        if (delivery.success) {
            await logger.info(`Webhook delivered: ${event} -> ${hostOf(webhook.url)} (${delivery.status})`, 'WEBHOOK', details);
        } else {
            await logger.error(`Webhook not delivered: ${event} -> ${hostOf(webhook.url)}: ${delivery.error}`, 'WEBHOOK', details);
        }
    }));
}
