import { GEOCODER_USER_AGENT } from './nominatim';

/** Client for the Overpass API (OpenStreetMap places inside an area). */

const ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
];
const MAX_CACHED_AREAS = 50;

export interface OverpassElement {
    type: string;
    id: number;
    lat?: number;
    lon?: number;
    center?: { lat: number; lon: number };
    tags?: Record<string, string>;
}

const globalForOverpass = globalThis as unknown as { __overpass?: Map<string, OverpassElement[]> };
const cache = (globalForOverpass.__overpass ??= new Map());

/** Neighborhood-like places inside an OpenStreetMap area. Throws when no server answers. */
export async function queryNeighborhoods(osmType: 'relation' | 'way', osmId: number): Promise<OverpassElement[]> {
    const key = `${osmType}/${osmId}`;
    const cached = cache.get(key);
    if (cached) return cached;

    const kinds = 'suburb|neighbourhood|neighborhood|quarter|village|hamlet';
    const query = `[out:json][timeout:25];${osmType}(${osmId});map_to_area->.searchArea;(` +
        `nwr["place"~"^(${kinds})$"]["name"](area.searchArea);` +
        `relation["admin_level"~"^(9|10|11)$"]["name"](area.searchArea);` +
        `);out center;`;

    let lastError: unknown;
    for (const endpoint of ENDPOINTS) {
        try {
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'User-Agent': GEOCODER_USER_AGENT,
                },
                body: `data=${encodeURIComponent(query)}`,
                signal: AbortSignal.timeout(28_000),
                cache: 'no-store',
            });
            if (!res.ok) throw new Error(`Overpass returned HTTP ${res.status}`);
            const data = await res.json();
            const elements: OverpassElement[] = data.elements || [];
            // A server-side timeout is reported with status 200 and a remark.
            if (elements.length === 0 && data.remark) throw new Error(data.remark);
            cache.set(key, elements);
            if (cache.size > MAX_CACHED_AREAS) cache.delete(cache.keys().next().value!);
            return elements;
        } catch (err) {
            lastError = err;
        }
    }
    throw lastError;
}
