import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import { isLinkLocal, sendWebhook } from '@/lib/webhookDispatcher';

const servers: Server[] = [];
afterEach(() => { servers.splice(0).forEach(s => s.close()); });

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('webhook destinations', () => {
    it.each(['169.254.169.254', '[::ffff:169.254.169.254]', '[::ffff:a9fe:a9fe]', '[fe80::1]', 'FE80::1'])('recognises %s as link-local', address => {
        expect(isLinkLocal(address)).toBe(true);
    });

    it.each(['127.0.0.1', '192.168.1.20', '10.0.0.5', '8.8.8.8', '[::1]', 'fd00::1', '169.253.1.1'])('allows %s', address => {
        expect(isLinkLocal(address)).toBe(false);
    });

    it.each(['http://169.254.169.254/latest/meta-data', 'http://[::ffff:169.254.169.254]/', 'http://2852039166/'])('never contacts %s', async url => {
        await expect(sendWebhook({ url, secret: null }, 'TEST', {})).resolves.toMatchObject({ success: false, error: expect.stringContaining('Link-local') });
    });

    it('delivers to a receiver on the own computer or network', async () => {
        const url = await listen((_req, res) => res.end('ok'));
        await expect(sendWebhook({ url, secret: null }, 'TEST', {})).resolves.toMatchObject({ success: true, status: 200 });
    });

    it('does not follow a redirect with the signed message', async () => {
        const reached = vi.fn();
        const target = await listen((_req, res) => { reached(); res.end(); });
        const url = await listen((_req, res) => { res.writeHead(307, { Location: target }).end(); });
        await expect(sendWebhook({ url, secret: 's' }, 'TEST', {})).resolves.toMatchObject({ success: false, status: 307 });
        expect(reached).not.toHaveBeenCalled();
    });
});
