import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

/**
 * Offline postal code lookup.
 *
 * Reads the per-country files in data/postal that scripts/build-postal-data.js
 * generates from GeoNames (https://www.geonames.org, CC BY 4.0). The file
 * layout is described there.
 *
 * Coverage: 121 countries, 1.8M+ postal codes with coordinates.
 */

export interface PostalPoint {
    postalCode: string;
    placeName: string;
    lat: number;
    lng: number;
}

interface CountryData {
    codes: string[];
    names: string[];
    lats: Float64Array;
    lngs: Float64Array;
}

const COORD_SCALE = 1e4;

// The largest countries hold 200k entries, so only the last few stay in memory.
const MAX_CACHED_COUNTRIES = 4;
const cache = new Map<string, CountryData>();

function dataDir(): string {
    return process.env.GEORANKER_DATA_DIR
        ? path.join(process.env.GEORANKER_DATA_DIR, 'postal')
        : path.join(process.cwd(), 'data', 'postal');
}

function countryFile(countryCode: string): string | null {
    const cc = countryCode.toUpperCase();
    return /^[A-Z]{2}$/.test(cc) ? path.join(dataDir(), `${cc}.br`) : null;
}

/**
 * Check if postal data is available for a country.
 */
export function hasPostalData(countryCode: string): boolean {
    const file = countryFile(countryCode);
    return file !== null && fs.existsSync(file);
}

function decode(file: string): CountryData {
    const text = zlib.brotliDecompressSync(fs.readFileSync(file)).toString('utf8');
    const [codes, names, lats, lngs] = text.split('\f').map((block) => block.split('\n'));
    const accumulate = (deltas: string[]) => {
        const out = new Float64Array(deltas.length);
        let sum = 0;
        for (let i = 0; i < deltas.length; i++) {
            sum += Number(deltas[i]);
            out[i] = sum / COORD_SCALE;
        }
        return out;
    };
    return { codes, names, lats: accumulate(lats), lngs: accumulate(lngs) };
}

function loadCountry(countryCode: string): CountryData | null {
    const cc = countryCode.toUpperCase();
    const cached = cache.get(cc);
    if (cached) {
        cache.delete(cc);
        cache.set(cc, cached);
        return cached;
    }

    const file = countryFile(cc);
    if (!file || !fs.existsSync(file)) {
        console.warn(`[PostalLookup] No postal data for country: ${cc}`);
        return null;
    }

    try {
        const data = decode(file);
        cache.set(cc, data);
        if (cache.size > MAX_CACHED_COUNTRIES) cache.delete(cache.keys().next().value!);
        return data;
    } catch (err) {
        console.error(`[PostalLookup] Failed to load ${cc}:`, err);
        return null;
    }
}

/** Collect the matching entries, one point per postal code at their centroid. */
function collect(
    countryCode: string,
    matches: (data: CountryData, index: number) => boolean
): PostalPoint[] {
    const data = loadCountry(countryCode);
    if (!data) return [];

    const groups = new Map<string, { name: string; lat: number; lng: number; count: number }>();
    for (let i = 0; i < data.codes.length; i++) {
        if (!matches(data, i)) continue;
        const group = groups.get(data.codes[i]);
        if (group) {
            group.lat += data.lats[i];
            group.lng += data.lngs[i];
            group.count++;
        } else {
            groups.set(data.codes[i], { name: data.names[i], lat: data.lats[i], lng: data.lngs[i], count: 1 });
        }
    }

    return Array.from(groups, ([postalCode, g]) => ({
        postalCode,
        placeName: g.name,
        lat: g.lat / g.count,
        lng: g.lng / g.count,
    }));
}

/**
 * Find postal codes by EXACT city name match (strict).
 *
 * Only matches entries where the place name IS the city name, not where the
 * city name appears as a substring. This prevents "Chicago" from matching
 * "Chicago Park" in California.
 */
export function findPostalCodesByCity(countryCode: string, cityName: string): PostalPoint[] {
    const city = cityName.toLowerCase().trim();
    return collect(countryCode, (d, i) => d.names[i].toLowerCase() === city);
}

/**
 * Find postal codes within a bounding box.
 */
export function findPostalCodesInBbox(
    countryCode: string,
    south: number,
    north: number,
    west: number,
    east: number
): PostalPoint[] {
    const inLng = west <= east
        ? (lng: number) => lng >= west && lng <= east
        : (lng: number) => lng >= west || lng <= east; // box crosses the date line
    return collect(countryCode, (d, i) => d.lats[i] >= south && d.lats[i] <= north && inLng(d.lngs[i]));
}

/**
 * Find postal codes within a radius of a center point.
 */
export function findPostalCodesInRadius(
    countryCode: string,
    centerLat: number,
    centerLng: number,
    radiusKm: number
): PostalPoint[] {
    return collect(countryCode, (d, i) => haversineKm(centerLat, centerLng, d.lats[i], d.lngs[i]) <= radiusKm);
}

/**
 * Find postal codes that start with a prefix. Spaces and case are ignored, so
 * "sw1a" and "SW1 A" find the same codes.
 */
export function findPostalCodesByPrefix(countryCode: string, prefix: string, limit = 20): PostalPoint[] {
    const normalize = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();
    const wanted = normalize(prefix);
    if (!wanted) return [];
    return collect(countryCode, (d, i) => normalize(d.codes[i]).startsWith(wanted)).slice(0, limit);
}

/**
 * Drop points that lie on top of an earlier one.
 *
 * GeoNames places PO-box and single-building codes at one shared coordinate
 * (20 Chicago ZIP codes have the same one). Scanning that spot more than once
 * costs time and counts it several times in the averages.
 */
export function dropOverlappingPoints<T extends { lat: number; lng: number }>(points: T[], minDistanceKm: number): T[] {
    const cell = minDistanceKm / 111;
    const kept = new Map<string, T[]>();
    const result: T[] = [];
    for (const point of points) {
        const row = Math.floor(point.lat / cell);
        const lngCell = cell / Math.max(0.01, Math.cos(point.lat * Math.PI / 180));
        const col = Math.floor(point.lng / lngCell);
        let overlaps = false;
        for (let r = row - 1; r <= row + 1 && !overlaps; r++) {
            for (let c = col - 2; c <= col + 2 && !overlaps; c++) {
                overlaps = (kept.get(`${r}:${c}`) || [])
                    .some((k) => haversineKm(k.lat, k.lng, point.lat, point.lng) < minDistanceKm);
            }
        }
        if (overlaps) continue;
        const key = `${row}:${col}`;
        if (!kept.has(key)) kept.set(key, []);
        kept.get(key)!.push(point);
        result.push(point);
    }
    return result;
}

/**
 * Reduce a list to `max` points that still cover the whole area: start at the
 * point nearest the center, then repeatedly take the one farthest from all
 * points taken so far.
 */
export function spreadPoints<T extends { lat: number; lng: number }>(
    points: T[],
    max: number,
    center: { lat: number; lng: number }
): T[] {
    if (points.length <= max) return points;

    const scale = Math.cos(center.lat * Math.PI / 180);
    const distance = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
        (a.lat - b.lat) ** 2 + ((a.lng - b.lng) * scale) ** 2;

    let current = 0;
    for (let i = 1; i < points.length; i++) {
        if (distance(points[i], center) < distance(points[current], center)) current = i;
    }
    const nearestTaken = new Float64Array(points.length).fill(Infinity);
    const taken: number[] = [];
    while (taken.length < max) {
        taken.push(current);
        nearestTaken[current] = -1;
        let farthest = current;
        for (let i = 0; i < points.length; i++) {
            if (nearestTaken[i] < 0) continue;
            nearestTaken[i] = Math.min(nearestTaken[i], distance(points[i], points[current]));
            if (nearestTaken[i] > nearestTaken[farthest]) farthest = i;
        }
        current = farthest;
    }
    return taken.sort((a, b) => a - b).map((i) => points[i]);
}

/**
 * Haversine distance in kilometers between two lat/lng points.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Get the list of available countries with postal data.
 */
export function getAvailableCountries(): Record<string, number> {
    try {
        return JSON.parse(fs.readFileSync(path.join(dataDir(), '_index.json'), 'utf8'));
    } catch {
        return {};
    }
}
