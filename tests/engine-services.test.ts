import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserStats, google, jsonRequest, until } from './fixtures/engine/fakes';

const cleanup = await vi.hoisted(async () => (await import('./fixtures/engine/db')).useTemporaryDatabase());
vi.mock('@/lib/scraper', async () => (await import('./fixtures/engine/fakes')).scraperMock());
vi.mock('@/lib/browser', async () => (await import('./fixtures/engine/fakes')).browserMock());

import { prisma } from '@/lib/prisma';
import { createTables } from './fixtures/engine/db';
import { LOG_RETENTION, logger, pruneLogs } from '@/lib/logger';
import { checkProxy, parseProxyAddress } from '@/lib/proxy-tester';
import { dispatchWebhook, webhookRetryDelaysMs } from '@/lib/webhookDispatcher';
import { isScanActive } from '@/lib/scanQueue';
import { scanTiming } from '@/lib/scanner';
import { POST as createScan } from '@/app/api/scans/route';
import { POST as estimate } from '@/app/api/scans/estimate/route';
import * as proxies from '@/app/api/proxies/route';
import * as webhooks from '@/app/api/webhooks/route';
import * as alerts from '@/app/api/alerts/route';
import { GET as getLogs } from '@/app/api/logs/route';

const servers: http.Server[] = [];
async function listen(handler: http.RequestListener, onConnect?: (req: http.IncomingMessage, socket: any) => void) {
    const server = http.createServer(handler);
    if (onConnect) server.on('connect', onConnect);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    return (server.address() as AddressInfo).port;
}
const everythingLogged = async () => JSON.stringify(await prisma.systemLog.findMany());

beforeAll(async () => {
    await createTables(prisma);
    vi.spyOn(console, 'log').mockImplementation(() => { });
    Object.assign(scanTiming, { pointDelayMs: [0, 0], retryDelayMs: 1, cooldownMs: 5 });
    webhookRetryDelaysMs.splice(0, 2, 1, 1);
});
afterAll(async () => {
    servers.forEach(s => { s.closeAllConnections(); s.close(); });
    await prisma.$disconnect();
    cleanup();
});
beforeEach(async () => {
    for (const table of [prisma.scan, prisma.proxy, prisma.webhook, prisma.alert, prisma.systemLog, prisma.globalSetting] as any[]) await table.deleteMany();
    browserStats.proxies = [];
});

describe('proxy addresses', () => {
    it.each([
        [{ host: '1.2.3.4', port: '8080' }, { host: '1.2.3.4', port: 8080 }],
        [{ host: '1.2.3.4:3128' }, { host: '1.2.3.4', port: 3128 }],
        [{ host: 'http://user:p%40ss@Proxy.Example.com:8080/' }, { host: 'proxy.example.com', port: 8080, username: 'user', password: 'p@ss' }],
        [{ host: 'gate.example.com:7000:user:secret' }, { host: 'gate.example.com', port: 7000, username: 'user', password: 'secret' }],
        [{ host: 'gate.example.com', port: 7000, username: 'token' }, { host: 'gate.example.com', port: 7000, username: 'token' }],
    ])('reads %o', (input, expected) => {
        expect(parseProxyAddress(input)).toEqual(expected);
    });
    it.each([
        [{ host: '1.2.3.4' }], [{ port: 80 }], [{ host: '1.2.3.4', port: 70000 }], [{ host: '1.2.3.999', port: 80 }],
        [{ host: 'bad host', port: 80 }], [{ host: 'socks5://1.2.3.4', port: 1080 }], [{ host: '1.2.3.4', port: '80abc' }],
    ])('rejects %o', (input) => {
        expect(parseProxyAddress(input)).toHaveProperty('error');
    });
});

describe('checkProxy', () => {
    it('refuses a proxy that serves plain pages but no tunnel', async () => {
        const port = await listen((_, res) => { res.writeHead(200); res.end('welcome'); }, (_, socket) => socket.end('HTTP/1.1 405 Method Not Allowed\r\n\r\n'));
        expect(await checkProxy('127.0.0.1', port)).toMatchObject({ success: false, error: 'Proxy refused the tunnel (HTTP 405)' });
    });
    it('sends credentials and reports when they are wrong', async () => {
        let sent: string | undefined;
        const port = await listen(() => { }, (req, socket) => { sent = req.headers['proxy-authorization']; socket.end('HTTP/1.1 407 Auth\r\n\r\n'); });
        expect(await checkProxy('127.0.0.1', port, 'token')).toMatchObject({ success: false, error: 'Proxy rejected the username or password' });
        expect(Buffer.from(sent!.split(' ')[1], 'base64').toString()).toBe('token:');
    });
    it('refuses a proxy that answers for Google itself', async () => {
        const port = await listen(() => { }, (_, socket) => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); socket.once('data', () => socket.end('not tls at all')); });
        expect((await checkProxy('127.0.0.1', port)).success).toBe(false);
    });
    it('notices that nothing is listening', async () => {
        expect(await checkProxy('127.0.0.1', 1)).toMatchObject({ success: false, localFault: undefined });
    });
});

describe('proxies during a scan', () => {
    const scan = async () => {
        const { id } = await (await createScan(jsonRequest('POST', { keyword: 'k', lat: 1, lng: 1, gridSize: 1 }))).json();
        await until(() => isScanActive(id), a => !a);
        return prisma.scan.findUniqueOrThrow({ where: { id }, include: { results: true } });
    };
    const add = (port: number, extra = {}) => prisma.proxy.create({ data: { host: '127.0.0.1', port, ...extra } });
    beforeEach(() => prisma.globalSetting.create({ data: { key: 'useSystemProxy', value: 'false' } }));

    it('uses the pool, passes credentials and records that the proxy works', async () => {
        google.search = async () => [{ name: 'A', rank: 1 }];
        const proxy = await add(8080, { username: 'u', password: 'p' });
        expect((await scan()).status).toBe('COMPLETED');
        expect(browserStats.proxies).toEqual([{ server: 'http://127.0.0.1:8080', username: 'u', password: 'p' }]);
        expect(await prisma.proxy.findUnique({ where: { id: proxy.id } })).toMatchObject({ status: 'ACTIVE' });
        // Google hangs over HTTP/2 behind a proxy with a password
        expect(browserStats.launchOptions.args).toContain('--disable-http2');
    });

    it('retires a dead proxy, continues without it and leaves it enabled for a later test', async () => {
        google.search = async () => {
            if (browserStats.proxies.at(-1)) throw new Error('page.goto: net::ERR_PROXY_CONNECTION_FAILED at https://x');
            return [{ name: 'A', rank: 1 }];
        };
        const proxy = await add(1);
        expect(await scan()).toMatchObject({ status: 'COMPLETED', results: [{ error: null }] });
        expect(await prisma.proxy.findUnique({ where: { id: proxy.id } })).toMatchObject({ status: 'DEAD', enabled: true });
        expect(await everythingLogged()).toMatch(/No usable proxy left/);
    });

    it.each(['Google shows a captcha', 'Google Maps results could not be read'])('does not blame the proxy for "%s"', async (message) => {
        google.search = async () => { throw new Error(message); };
        const proxy = await add(1);
        await scan();
        expect(await prisma.proxy.findUnique({ where: { id: proxy.id } })).toMatchObject({ status: 'UNTESTED', enabled: true });
    });
});

describe('/api/proxies', () => {
    it('never returns a password and keeps it when the mask is sent back', async () => {
        const created = await (await proxies.POST(jsonRequest('POST', { host: 'gate.example.com', port: 7000, username: 'u', password: 'topsecret' }))).json();
        expect(created).toMatchObject({ hasPassword: true });
        const text = await (await proxies.GET()).text();
        expect(text + JSON.stringify(created)).not.toContain('topsecret');

        await proxies.PUT(jsonRequest('PUT', { id: created.id, password: created.password, enabled: false }));
        expect(await prisma.proxy.findUnique({ where: { id: created.id } })).toMatchObject({ password: 'topsecret', enabled: false });
        expect(await everythingLogged()).not.toContain('topsecret');
    });
    it.each([{ host: 'other.example.com' }, { port: 7001 }, { host: 'other.example.com:7000' }])('does not send a stored password to another address (%j)', async (address) => {
        const { id, password: mask } = await (await proxies.POST(jsonRequest('POST', { host: 'gate.example.com', port: 7000, username: 'u', password: 'topsecret' }))).json();
        for (const password of [undefined, mask]) {
            expect((await proxies.PUT(jsonRequest('PUT', { id, ...address, password }))).status).toBe(400);
        }
        expect(await prisma.proxy.findUnique({ where: { id } })).toMatchObject({ host: 'gate.example.com', port: 7000, password: 'topsecret' });

        expect((await proxies.PUT(jsonRequest('PUT', { id, host: 'other.example.com', port: 7000, password: 'new' }))).status).toBe(200);
        expect(await prisma.proxy.findUnique({ where: { id } })).toMatchObject({ host: 'other.example.com', password: 'new' });
    });
    it('validates and reports missing entries', async () => {
        expect((await proxies.POST(jsonRequest('POST', { host: 'x y', port: 1 }))).status).toBe(400);
        await proxies.POST(jsonRequest('POST', { host: '1.2.3.4', port: 80 }));
        expect((await proxies.POST(jsonRequest('POST', { host: 'http://1.2.3.4:80' }))).status).toBe(409);
        expect((await proxies.PUT(jsonRequest('PUT', { id: 'nope', enabled: true }))).status).toBe(404);
        expect((await proxies.DELETE(jsonRequest('DELETE', undefined, 'http://localhost/?id=nope'))).status).toBe(404);
    });
    it('tests the longest untested proxies first', async () => {
        await prisma.proxy.create({ data: { host: '127.0.0.1', port: 1, lastTestedAt: new Date(), status: 'ACTIVE' } });
        const result = await (await proxies.PATCH(jsonRequest('PATCH', { action: 'VALIDATE_ALL' }))).json();
        expect(result).toMatchObject({ success: true, tested: 1, active: 0, dead: 1, remaining: 0 });
        expect(await prisma.proxy.findFirst()).toMatchObject({ status: 'DEAD', enabled: true });
    });
});

describe('webhooks', () => {
    let received: { headers: http.IncomingHttpHeaders; body: string }[] = [];
    let answers: number[] = [];
    let port: number;
    beforeAll(async () => {
        port = await listen((req, res) => {
            let body = '';
            req.on('data', c => { body += c; });
            req.on('end', () => { received.push({ headers: req.headers, body }); res.writeHead(answers.shift() ?? 200); res.end('ok'); });
        });
    });
    beforeEach(() => { received = []; answers = []; });
    const add = async (events = ['SCAN_COMPLETE'], extra = {}) =>
        (await webhooks.POST(jsonRequest('POST', { url: `http://127.0.0.1:${port}/hook/private-path`, events, secret: 's3cr3t', ...extra }))).json();

    it('signs the exact body and hides the secret', async () => {
        const hook = await add();
        expect(JSON.stringify(hook) + await (await webhooks.GET()).text()).not.toContain('s3cr3t');
        await dispatchWebhook('SCAN_COMPLETE', { a: 1 });
        await dispatchWebhook('SCAN_FAILED', { a: 1 });
        expect(received).toHaveLength(1);
        expect(received[0].headers['x-webhook-signature']).toBe(createHmac('sha256', 's3cr3t').update(received[0].body).digest('hex'));
        expect(JSON.parse(received[0].body)).toMatchObject({ event: 'SCAN_COMPLETE', payload: { a: 1 } });
        expect(await everythingLogged()).not.toMatch(/s3cr3t|private-path/);
    });

    it('tries again after a temporary failure, not after a refusal, and logs the truth', async () => {
        await add();
        answers = [500, 503, 200];
        await dispatchWebhook('SCAN_COMPLETE', {});
        expect(received).toHaveLength(3);
        answers = [404];
        await dispatchWebhook('SCAN_COMPLETE', {});
        expect(received).toHaveLength(4);
        expect((await prisma.systemLog.findMany({ where: { level: 'ERROR' } })).map(l => l.message).join()).toMatch(/not delivered.*HTTP 404/);
    });

    it('can be tested, changed, disabled and deleted', async () => {
        const hook = await add();
        const test = async () => (await webhooks.PATCH(jsonRequest('PATCH', { id: hook.id, action: 'TEST' }))).json();
        expect(await test()).toMatchObject({ success: true, status: 200 });
        expect(received[0].headers['x-webhook-event']).toBe('TEST');
        answers = [401];
        expect(await test()).toMatchObject({ success: false, status: 401 });

        const changed = await (await webhooks.PUT(jsonRequest('PUT', { id: hook.id, enabled: false, secret: hook.secret, events: ['SCAN_FAILED'] }))).json();
        expect(changed).toMatchObject({ enabled: false, events: ['SCAN_FAILED'], hasSecret: true });
        expect(await prisma.webhook.findUnique({ where: { id: hook.id } })).toMatchObject({ secret: 's3cr3t' });
        received = [];
        await dispatchWebhook('SCAN_FAILED', {});
        expect(received).toHaveLength(0);

        const remove = () => webhooks.DELETE(jsonRequest('DELETE', undefined, `http://localhost/?id=${hook.id}`));
        expect((await remove()).status).toBe(200);
        expect((await remove()).status).toBe(404);
    });

    it.each([
        [{ url: 'ftp://x' }], [{ url: 'nope' }], [{ url: 'http://u:p@example.com' }], [{ events: [] }], [{ events: ['X'] }], [{ secret: { a: 1 } }],
    ])('rejects %o', async (extra) => {
        expect((await webhooks.POST(jsonRequest('POST', { url: 'https://example.com', events: ['SCAN_COMPLETE'], ...extra }))).status).toBe(400);
    });

    it('sends the real average with a completed scan', async () => {
        await add();
        let n = 0;
        google.search = async () => { n++; if (n === 4) throw new Error('unreadable'); return n === 1 ? [{ name: 'Zara', rank: 4 }] : [{ name: 'Other', rank: 1 }]; };
        const { id } = await (await createScan(jsonRequest('POST', { keyword: 'k', lat: 1, lng: 1, gridSize: 2, businessName: 'Zara' }))).json();
        await until(() => received.length, count => count === 1);
        expect(JSON.parse(received[0].body).payload).toMatchObject({ scanId: id, avgRank: 4, totalPoints: 4, rankedPoints: 1, capturedPoints: 4 });
    });
});

describe('alerts', () => {
    it('can be read and cleared, one by one or together', async () => {
        const make = () => prisma.alert.create({ data: { type: 'RANK_UP', message: 'm', scanId: 's' } });
        const [a] = [await make(), await make(), await make()];
        expect(await (await alerts.GET()).json()).toMatchObject({ unreadCount: 3 });
        expect(await (await alerts.POST(jsonRequest('POST', { id: a.id, read: true }))).json()).toMatchObject({ id: a.id, read: true });
        expect(await (await alerts.POST(jsonRequest('POST', { all: true }))).json()).toMatchObject({ count: 2 });
        expect((await alerts.POST(jsonRequest('POST', { id: 'nope', read: true }))).status).toBe(404);
        expect((await alerts.DELETE(jsonRequest('DELETE', {}))).status).toBe(400);
        expect((await alerts.DELETE(jsonRequest('DELETE', { id: a.id }))).status).toBe(200);
        await alerts.DELETE(jsonRequest('DELETE', { all: true }));
        expect(await prisma.alert.count()).toBe(0);
    });
});

describe('logs', () => {
    it('keeps the newest entries only', async () => {
        const old = { maxRows: LOG_RETENTION.maxRows };
        LOG_RETENTION.maxRows = 20;
        await prisma.systemLog.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ message: `m${i}`, createdAt: new Date(Date.now() - (50 - i) * 1000) })) });
        await prisma.systemLog.create({ data: { message: 'ancient', createdAt: new Date(Date.now() - 90 * 86_400_000) } });
        expect(await pruneLogs()).toBe(31);
        const left = await prisma.systemLog.findMany({ orderBy: { createdAt: 'asc' } });
        expect(left).toHaveLength(20);
        expect(left[0].message).toBe('m30');
        Object.assign(LOG_RETENTION, old);
    });
    it('does not store debug lines or credentials', async () => {
        await logger.debug('noise');
        await logger.warn('proxy http://bob:hunter2@10.0.0.1:80 failed', 'X', { password: 'hunter2', nested: { apiKey: 'k3y' }, big: BigInt(5) });
        const rows = await prisma.systemLog.findMany();
        expect(rows).toHaveLength(1);
        expect(JSON.stringify(rows)).not.toMatch(/hunter2|k3y/);
    });
    it.each(['abc', '-5', '0', '999999999'])('accepts limit=%s', async (limit) => {
        await logger.info('hello');
        const res = await getLogs(new Request(`http://localhost/?limit=${limit}`));
        expect(res.status).toBe(200);
        expect((await res.json()).logs).toHaveLength(1);
    });
});

describe('estimate', () => {
    const ask = async (body: object) => (await estimate(jsonRequest('POST', body))).json();
    it('counts the points that will really be searched', async () => {
        expect((await ask({ gridSize: 5, shape: 'CIRCLE' })).totalPoints).toBe(19);
        expect((await ask({ gridSize: 5, shape: 'SMART' })).totalPoints).toBe(49);
        expect((await ask({ gridSize: 5, customPoints: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }] })).totalPoints).toBe(2);
    });
    const captureEvery20Seconds = async (startedAt: number) => {
        const scan = await prisma.scan.create({ data: { keyword: 'k', centerLat: 1, centerLng: 1, radius: 1, status: 'COMPLETED' } });
        await prisma.result.createMany({ data: Array.from({ length: 20 }, (_, i) => ({ scanId: scan.id, runId: 'r', lat: i, lng: 1, topResults: '[]', capturedAt: new Date(startedAt + i * 20_000) })) });
    };
    it('ignores the pace of scans from months ago', async () => {
        await captureEvery20Seconds(1_700_000_000_000);
        expect((await ask({ gridSize: 3 })).breakdown.basedOn).toBe('default pace');
    });
    it('learns the pace from recent scans', async () => {
        await captureEvery20Seconds(Date.now() - 86_400_000);
        expect(await ask({ gridSize: 3 })).toMatchObject({ totalPoints: 9, estimatedSeconds: 188, breakdown: { avgTimePerPoint: '20.0s', basedOn: 'recent scans' } });
    });
});
