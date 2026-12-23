import { vi } from 'vitest';

export interface FakeListing { name: string; rank: number; cid?: string; placeId?: string }

/** What the fake Google Maps answers. Replace per test. */
export const google: { search: (keyword: string, lat: number, lng: number, page: any) => Promise<FakeListing[]> } = {
    search: async () => [],
};

export const browserStats = { missing: false, launched: 0, open: 0, proxies: [] as any[], launchOptions: null as any };

export const scraperMock = () => ({
    scrapeGMB: (page: any, keyword: string, lat: number, lng: number) =>
        Promise.race([google.search(keyword, lat, lng, page), page.closed]),
});

class BrowserMissingError extends Error { }
const missingBrowser = () => new BrowserMissingError('The browser is not installed.');

export const browserMock = () => ({
    BrowserMissingError,
    findMissingBrowser: async () => (browserStats.missing ? missingBrowser() : null),
    getElectronLaunchDefaults: () => ({}),
    desktopUserAgent: () => 'test',
    launchChromium: vi.fn(async (options?: any) => {
        if (browserStats.missing) throw missingBrowser();
        browserStats.launchOptions = options;
        browserStats.launched++;
        browserStats.open++;
        let connected = true;
        let rejectPages: (e: Error) => void;
        const closed = new Promise<never>((_, reject) => { rejectPages = reject; });
        closed.catch(() => { });
        return {
            isConnected: () => connected,
            close: async () => {
                if (connected) browserStats.open--;
                connected = false;
                rejectPages(new Error('Target page, context or browser has been closed'));
            },
            newContext: async (options: any) => {
                if (!connected) throw new Error('Target page, context or browser has been closed');
                browserStats.proxies.push(options.proxy ?? null);
                return { newPage: async () => ({ closed }), close: async () => { } };
            },
        };
    }),
});

export async function until<T>(read: () => Promise<T> | T, ok: (value: T) => boolean, timeoutMs = 5000): Promise<T> {
    const end = Date.now() + timeoutMs;
    for (;;) {
        const value = await read();
        if (ok(value)) return value;
        if (Date.now() > end) throw new Error(`Condition not met in time. Last value: ${JSON.stringify(value)}`);
        await new Promise(r => setTimeout(r, 10));
    }
}

export const jsonRequest = (method: string, body?: unknown, url = 'http://localhost/') =>
    new Request(url, { method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });

export const routeParams = (id: string) => ({ params: Promise.resolve({ id }) });
