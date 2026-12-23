import http from 'http';
import https from 'https';

export interface ProxyTestResult {
    success: boolean;
    latency?: number;
    error?: string;
    /** The test failed because of this computer's connection, so it says nothing about the proxy. */
    localFault?: boolean;
}

export interface ProxyAddress {
    host: string;
    port: number;
    username?: string;
    password?: string;
}

const TEST_HOST = 'www.google.com';
const TEST_TIMEOUT_MS = 8000;
const LOCAL_FAULTS = new Set(['ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH', 'EHOSTDOWN', 'EAI_AGAIN', 'EADDRNOTAVAIL']);

/**
 * Check that a proxy can carry a scan: open an encrypted tunnel to Google and
 * get the expected answer through it. A plain HTTP request is not enough, many
 * public proxies serve those but refuse the tunnel Google Maps needs, and others
 * answer every request with a page of their own.
 */
export async function checkProxy(
    host: string,
    port: number,
    username?: string | null,
    password?: string | null
): Promise<ProxyTestResult> {
    const start = Date.now();

    return new Promise((resolve) => {
        let settled = false;
        let tunnel: { destroy(): void } | undefined;
        const finish = (result: ProxyTestResult) => {
            if (settled) return;
            settled = true;
            clearTimeout(deadline);
            resolve(result);
            tunnel?.destroy();
            connect.destroy();
        };
        const fail = (err: NodeJS.ErrnoException) =>
            finish({ success: false, error: err.message || err.code || 'Connection failed', localFault: LOCAL_FAULTS.has(err.code ?? '') || undefined });

        const headers: Record<string, string> = { Host: `${TEST_HOST}:443` };
        if (username) {
            headers['Proxy-Authorization'] = 'Basic ' + Buffer.from(`${username}:${password ?? ''}`).toString('base64');
        }

        const deadline = setTimeout(() => finish({ success: false, error: 'TIMEOUT' }), TEST_TIMEOUT_MS);
        const connect = http.request({ host, port, method: 'CONNECT', path: `${TEST_HOST}:443`, headers, agent: false });
        connect.on('error', fail);
        connect.on('connect', (res, socket) => {
            tunnel = socket;
            socket.on('error', fail);
            if (res.statusCode !== 200) {
                finish({
                    success: false,
                    error: res.statusCode === 407 ? 'Proxy rejected the username or password' : `Proxy refused the tunnel (HTTP ${res.statusCode})`,
                });
                return;
            }
            const request = https.get(
                { host: TEST_HOST, path: '/generate_204', socket, servername: TEST_HOST, agent: false } as https.RequestOptions,
                (reply) => {
                    reply.resume();
                    const latency = Date.now() - start;
                    if (reply.statusCode === 204) finish({ success: true, latency });
                    else finish({ success: false, latency, error: `Unexpected answer from Google (HTTP ${reply.statusCode})` });
                }
            );
            request.on('error', fail);
        });
        connect.end();
    });
}

/**
 * Validates a batch of proxies with controlled concurrency
 */
export async function validateProxyBatch(proxies: any[], concurrency: number = 10): Promise<any[]> {
    const results: any[] = [];
    const queue = [...proxies];

    async function worker() {
        while (queue.length > 0) {
            const proxy = queue.shift();
            if (!proxy) continue;

            const result = await checkProxy(proxy.host, proxy.port, proxy.username, proxy.password);
            results.push({
                id: proxy.id,
                host: proxy.host,
                port: proxy.port,
                ...result
            });
        }
    }

    const workers = Array(Math.min(concurrency, proxies.length)).fill(null).map(worker);
    await Promise.all(workers);

    return results;
}

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?)*$/i;
const NUMERIC_HOST = /^[\d.]+$/;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/;

/**
 * Read a proxy the way providers hand them out. The host may hold a complete
 * address: "1.2.3.4:8080", "http://user:pass@host:8080" or "host:8080:user:pass".
 */
export function parseProxyAddress(input: { host?: unknown; port?: unknown; username?: unknown; password?: unknown }): ProxyAddress | { error: string } {
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
    let host = text(input.host);
    let port = text(input.port);
    let username = text(input.username);
    let password = typeof input.password === 'string' ? input.password : '';

    const scheme = host.match(/^([a-z][a-z0-9+.-]*):\/\//i)?.[1].toLowerCase();
    if (scheme && scheme !== 'http') {
        return { error: `Only HTTP proxies are supported, not ${scheme}. Most providers offer an HTTP port for the same proxy.` };
    }
    if (scheme) host = host.slice(scheme.length + 3).replace(/\/+$/, '');

    const at = host.lastIndexOf('@');
    if (at >= 0) {
        const [user, ...pass] = host.slice(0, at).split(':');
        username = username || safeDecode(user);
        password = password || safeDecode(pass.join(':'));
        host = host.slice(at + 1);
    }
    const parts = host.split(':');
    if (parts.length === 2 || parts.length === 4) {
        host = parts[0];
        port = port || parts[1];
        username = username || parts[2] || '';
        password = password || parts[3] || '';
    }

    if (!host || !port) return { error: 'Host and Port are required' };
    if (!HOSTNAME.test(host) || (NUMERIC_HOST.test(host) && !IPV4.test(host))) return { error: 'Invalid proxy host' };
    if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return { error: 'Invalid port number' };

    return { host: host.toLowerCase(), port: Number(port), username: username || undefined, password: password || undefined };
}

function safeDecode(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}
