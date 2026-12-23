import { NextResponse } from 'next/server';
import { Country } from 'country-state-city';
import { logger } from '@/lib/logger';
import { GeocoderError, nominatim } from '@/lib/nominatim';
import { queryNeighborhoods } from '@/lib/overpass';
import {
    dropOverlappingPoints,
    findPostalCodesByCity,
    findPostalCodesInBbox,
    findPostalCodesInRadius,
    hasPostalData,
    spreadPoints,
    type PostalPoint,
} from '@/lib/postalLookup';

/**
 * City grid API: turns a city into scan points at its postal codes or
 * neighborhoods.
 *
 * ZIP CODES: offline GeoNames database, see lib/postalLookup.
 * NEIGHBORHOODS: OpenStreetMap places via the Overpass API.
 *
 * When neither yields points, an evenly spaced grid over the city is returned
 * and `source` is "grid", with a `notice` explaining why.
 */

interface GridPoint {
    lat: number;
    lng: number;
    name: string;
    id: string;
}

interface Bbox {
    south: number;
    north: number;
    west: number;
    east: number;
}

type Polygon = number[][][]; // rings of [lng, lat]; the first one is the outline

/** Each point is one browser search, so larger cities are thinned out. */
const MAX_POINTS = 100;
const MIN_ZIP_DISTANCE_KM = 0.25;
const MIN_NEIGHBORHOOD_DISTANCE_KM = 0.4;
/** Fewer locations than this do not show how rankings vary across a city. */
const MIN_POINTS = 3;

/** US military mail codes carry the coordinates of bases abroad. */
const MILITARY_MAIL = /^[AFD]PO A[AEP]$/;

/** Territories OpenStreetMap files under their country but GeoNames lists separately. */
const POSTAL_TERRITORIES: Record<string, string[]> = {
    US: ['PR', 'VI', 'GU', 'AS', 'MP'],
    FR: ['GP', 'MQ', 'GF', 'RE', 'YT', 'PM', 'MF', 'WF', 'NC'],
    NO: ['SJ'],
    FI: ['AX'],
};

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const city = searchParams.get('city')?.trim();
    const state = searchParams.get('state')?.trim();
    const country = searchParams.get('country')?.trim();
    const type = searchParams.get('type');

    if (!city || (type !== 'zip' && type !== 'neighborhood')) {
        return NextResponse.json({ error: 'City and type (zip or neighborhood) are required' }, { status: 400 });
    }

    try {
        const place = await findCity([city, state, country].filter(Boolean).join(', '));
        if (!place) {
            return NextResponse.json({ error: 'City not found. Try a different name or spelling.' }, { status: 404 });
        }

        const cityMeta = {
            name: place.display_name as string,
            lat: parseFloat(place.lat),
            lng: parseFloat(place.lon),
        };
        const [south, north, west, east] = (place.boundingbox as string[]).map(parseFloat);
        const bbox: Bbox = { south, north, west, east };
        const outline = toPolygons(place.geojson);
        const countryCode = place.address?.country_code?.toUpperCase() || countryCodeOf(country || '');

        const found = type === 'zip'
            ? getZipCodePoints(countryCode, city, bbox, outline, cityMeta)
            : await getNeighborhoodPoints(place);

        let source: 'zip' | 'neighborhood' | 'grid' = type;
        let notice = found.notice;
        let points = spreadPoints(found.points, MAX_POINTS, cityMeta);

        if (points.length === 0) {
            source = 'grid';
            points = generateAreaGrid(bbox, outline, cityMeta, city);
        } else if (found.points.length > points.length) {
            notice = `${city} has ${found.points.length} ${type === 'zip' ? 'postal codes' : 'neighborhoods'}. ` +
                `${points.length} of them, spread evenly over the city, were selected.`;
        }

        return NextResponse.json({ points, cityMeta, source, totalFound: found.points.length, notice });
    } catch (error: any) {
        if (error instanceof GeocoderError) {
            return NextResponse.json({ error: error.message }, { status: error.status });
        }
        logger.error('City grid failed', 'GEOCODER', { city, type, error: error?.message || String(error) });
        return NextResponse.json({ error: `Failed to generate smart grid: ${error.message || 'Unknown error'}` }, { status: 500 });
    }
}

/** The best match with an area (city limits), or the best match overall. */
async function findCity(query: string): Promise<any | null> {
    const matches = await nominatim<any[]>('search', {
        q: query,
        format: 'json',
        limit: 5,
        addressdetails: 1,
        polygon_geojson: 1,
        polygon_threshold: 0.001,
    });
    if (!Array.isArray(matches) || matches.length === 0) return null;
    const hasArea = (m: any) => m.osm_type === 'relation' && (m.class === 'boundary' || m.class === 'place');
    return matches.find(hasArea) || matches[0];
}

function countryCodeOf(name: string): string {
    const wanted = name.toLowerCase();
    return Country.getAllCountries()
        .find((c) => c.name.toLowerCase() === wanted || c.isoCode.toLowerCase() === wanted)?.isoCode || '';
}

// ── ZIP codes ───────────────────────────────────────────────────────────────

function getZipCodePoints(
    countryCode: string,
    cityName: string,
    bbox: Bbox,
    outline: Polygon[],
    center: { lat: number; lng: number }
): { points: GridPoint[]; notice?: string } {
    const sources = [countryCode, ...(POSTAL_TERRITORIES[countryCode] || [])].filter((cc) => cc && hasPostalData(cc));
    if (sources.length === 0) {
        return { points: [], notice: 'No postal code data is available for this country. An evenly spaced grid is used instead.' };
    }

    // The box around a city also covers its neighbors, so prefer the codes that
    // lie inside the city limits when those are known.
    let results: PostalPoint[] = sources.flatMap((cc) =>
        findPostalCodesInBbox(cc, bbox.south, bbox.north, bbox.west, bbox.east))
        .filter((p) => !MILITARY_MAIL.test(p.placeName));
    if (outline.length > 0) {
        const inside = results.filter((p) => isInside(p, outline));
        if (inside.length > 0) results = inside;
    }

    // Small towns: their only postal code can lie just outside the limits.
    if (results.length < MIN_POINTS) {
        const named = sources.flatMap((cc) => findPostalCodesByCity(cc, cityName))
            .filter((p) => distanceDeg(p, center) < 0.5);
        if (named.length > results.length) results = named;
    }
    if (results.length < MIN_POINTS) {
        const nearby = sources.flatMap((cc) => findPostalCodesInRadius(cc, center.lat, center.lng, 10));
        if (nearby.length > results.length) results = nearby;
    }

    const points = dropOverlappingPoints(results, MIN_ZIP_DISTANCE_KM).map((r, i) => ({
        lat: round6(r.lat),
        lng: round6(r.lng),
        name: `${r.postalCode} — ${r.placeName}`,
        id: `zip-${r.postalCode}-${i}`,
    }));
    return points.length >= MIN_POINTS
        ? { points }
        : { points: [], notice: `Too few postal code locations are known for ${cityName}. An evenly spaced grid is used instead.` };
}

// ── Neighborhoods ───────────────────────────────────────────────────────────

async function getNeighborhoodPoints(place: any): Promise<{ points: GridPoint[]; notice?: string }> {
    const fallback = 'An evenly spaced grid is used instead.';
    if (place.osm_type !== 'relation' && place.osm_type !== 'way') {
        return { points: [], notice: `OpenStreetMap has no city limits for this place. ${fallback}` };
    }

    try {
        const elements = await queryNeighborhoods(place.osm_type, Number(place.osm_id));
        const seen = new Map<string, GridPoint[]>();
        const points: GridPoint[] = [];
        for (const el of elements) {
            const lat = el.lat ?? el.center?.lat;
            const lng = el.lon ?? el.center?.lon;
            const name = el.tags?.['name:en'] || el.tags?.name;
            if (typeof lat !== 'number' || typeof lng !== 'number' || !name) continue;

            // The same neighborhood is often mapped as a point and as an area.
            const point = { lat: round6(lat), lng: round6(lng), name, id: `nb-${el.type}-${el.id}` };
            const sameName = seen.get(name.toLowerCase()) || [];
            if (sameName.some((p) => distanceDeg(p, point) < 0.05)) continue;
            seen.set(name.toLowerCase(), [...sameName, point]);
            points.push(point);
        }
        const distinct = dropOverlappingPoints(points, MIN_NEIGHBORHOOD_DISTANCE_KM);
        return distinct.length >= MIN_POINTS
            ? { points: distinct }
            : { points: [], notice: `OpenStreetMap lists too few neighborhoods for this city. ${fallback}` };
    } catch (error: any) {
        logger.warn('Neighborhood lookup failed', 'GEOCODER', { error: error?.message || String(error) });
        return { points: [], notice: `The neighborhood service (OpenStreetMap) is not answering right now. ${fallback}` };
    }
}

// ── Fallback grid ───────────────────────────────────────────────────────────

function generateAreaGrid(
    bbox: Bbox,
    outline: Polygon[],
    center: { lat: number; lng: number },
    city: string
): GridPoint[] {
    const kmPerLng = 111 * Math.cos(center.lat * Math.PI / 180);
    const width = (bbox.east - bbox.west) * kmPerLng;
    const height = (bbox.north - bbox.south) * 111;

    // A place without an extent of its own (a map pin) gets 8 x 8 km around it.
    const area = width < 2 || height < 2
        ? { south: center.lat - 4 / 111, north: center.lat + 4 / 111, west: center.lng - 4 / kmPerLng, east: center.lng + 4 / kmPerLng }
        : bbox;

    for (let size = width * height > 1500 ? 7 : 5; size <= 9; size += 2) {
        const points: GridPoint[] = [];
        for (let i = 0; i < size; i++) {
            for (let j = 0; j < size; j++) {
                const point = {
                    lat: round6(area.south + (area.north - area.south) * (i + 0.5) / size),
                    lng: round6(area.west + (area.east - area.west) * (j + 0.5) / size),
                };
                if (area === bbox && outline.length > 0 && !isInside(point, outline)) continue;
                points.push({ ...point, name: `${city} Zone ${points.length + 1}`, id: `grid-${i}-${j}` });
            }
        }
        if (points.length >= 9) return points;
    }

    return generateAreaGrid({ south: 0, north: 0, west: 0, east: 0 }, [], center, city);
}

// ── Geometry ────────────────────────────────────────────────────────────────

function toPolygons(geojson: any): Polygon[] {
    if (geojson?.type === 'Polygon') return [geojson.coordinates];
    if (geojson?.type === 'MultiPolygon') return geojson.coordinates;
    return [];
}

function isInside(point: { lat: number; lng: number }, polygons: Polygon[]): boolean {
    return polygons.some(([outer, ...holes]) => inRing(point, outer) && !holes.some((hole) => inRing(point, hole)));
}

function inRing({ lat, lng }: { lat: number; lng: number }, ring: number[][]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

function distanceDeg(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180));
}

function round6(value: number): number {
    return Math.round(value * 1e6) / 1e6;
}
