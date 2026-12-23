/**
 * Client for Nominatim (OpenStreetMap geocoding).
 *
 * The public server allows at most one request per second per application, asks
 * for an identifying User-Agent and requires results to be cached. All routes go
 * through this module so that these limits hold for the app as a whole.
 * https://operations.osmfoundation.org/policies/nominatim/
 */

const BASE_URL = 'https://nominatim.openstreetmap.org';
const MIN_INTERVAL_MS = 1100;
const MAX_CACHE_ENTRIES = 2000;
const MAX_WAITING = 200;

export const GEOCODER_USER_AGENT = `GBPRankTracker/${process.env.NEXT_PUBLIC_APP_VERSION || '1.0'}`;

export class GeocoderError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
    }
}

interface GeocoderState {
    cache: Map<string, unknown>;
    pending: Map<string, Promise<unknown>>;
    queue: Promise<unknown>;
    waiting: number;
    lastRequestAt: number;
}

// Kept on globalThis because route handlers are bundled separately and each
// bundle would otherwise get its own queue.
const globalForGeocoder = globalThis as unknown as { __nominatim?: GeocoderState };
const state: GeocoderState = (globalForGeocoder.__nominatim ??= {
    cache: new Map(),
    pending: new Map(),
    queue: Promise.resolve(),
    waiting: 0,
    lastRequestAt: 0,
});

async function request(url: string, timeoutMs: number): Promise<unknown> {
    const wait = state.lastRequestAt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    state.lastRequestAt = Date.now();

    let res: Response;
    try {
        res = await fetch(url, {
            headers: { 'User-Agent': GEOCODER_USER_AGENT, 'Accept-Language': 'en-US,en;q=0.9' },
            signal: AbortSignal.timeout(timeoutMs),
            cache: 'no-store',
        });
    } catch (err: any) {
        const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
        throw new GeocoderError(
            timedOut
                ? 'The address service (OpenStreetMap) did not answer in time. Please try again.'
                : 'The address service (OpenStreetMap) could not be reached. Check your internet connection.',
            timedOut ? 504 : 502
        );
    }
    if (res.status === 429 || res.status === 403) {
        throw new GeocoderError('The address service (OpenStreetMap) is limiting requests. Please try again in a few minutes.', 429);
    }
    if (!res.ok) throw new GeocoderError(`The address service (OpenStreetMap) returned an error (${res.status}).`, 502);
    try {
        return await res.json();
    } catch {
        throw new GeocoderError('The address service (OpenStreetMap) returned an unreadable answer.', 502);
    }
}

/** Run a Nominatim query, cached and rate limited. Throws GeocoderError. */
export async function nominatim<T = any>(
    endpoint: 'search' | 'reverse',
    params: Record<string, string | number>,
    timeoutMs = 15_000
): Promise<T> {
    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const url = `${BASE_URL}/${endpoint}?${query}`;

    if (state.cache.has(url)) {
        const hit = state.cache.get(url);
        state.cache.delete(url);
        state.cache.set(url, hit);
        return hit as T;
    }
    const inFlight = state.pending.get(url);
    if (inFlight) return inFlight as Promise<T>;
    if (state.waiting >= MAX_WAITING) {
        throw new GeocoderError('Too many address lookups are waiting. Please try again shortly.', 429);
    }

    state.waiting++;
    const run = state.queue.then(() => request(url, timeoutMs));
    state.queue = run.catch(() => undefined);
    const result = run
        .then((data) => {
            state.cache.set(url, data);
            if (state.cache.size > MAX_CACHE_ENTRIES) state.cache.delete(state.cache.keys().next().value!);
            return data;
        })
        .finally(() => {
            state.waiting--;
            state.pending.delete(url);
        });
    state.pending.set(url, result);
    return result as Promise<T>;
}
