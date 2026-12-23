export interface GridPoint {
    lat: number;
    lng: number;
    id?: string;
    name?: string;
}

export type GridShape = 'SQUARE' | 'CIRCLE' | 'ZIP' | 'SMART';

export const GRID_SHAPES: GridShape[] = ['SQUARE', 'CIRCLE', 'ZIP', 'SMART'];

/** Upper bound for one scan. The city grids stay well below this. */
export const MAX_GRID_POINTS = 500;

const KM_PER_DEGREE = 111.111;
/** Google Maps uses Web Mercator, which ends here. */
const MAX_LATITUDE = 85;

/** Move a coordinate by a distance in km, staying inside valid map coordinates. */
function offsetKm(lat: number, lng: number, northKm: number, eastKm: number): { lat: number; lng: number } {
    const kmPerLngDegree = KM_PER_DEGREE * Math.cos(Math.min(Math.abs(lat), MAX_LATITUDE) * (Math.PI / 180));
    const newLat = lat + northKm / KM_PER_DEGREE;
    const newLng = lng + eastKm / kmPerLngDegree;
    return {
        lat: Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, newLat)),
        lng: newLng > 180 ? newLng - 360 : newLng < -180 ? newLng + 360 : newLng,
    };
}

/**
 * Lay out the points of a scan around a centre. The result depends only on the
 * arguments: resuming a scan and comparing runs both rely on getting the same
 * coordinates every time.
 */
export function generateGrid(
    centerLat: number,
    centerLng: number,
    radiusKm: number,
    gridSize: number,
    shape: GridShape = 'SQUARE'
): GridPoint[] {
    if (shape === 'CIRCLE') {
        return generateCircleGrid(centerLat, centerLng, radiusKm, gridSize);
    }

    if (shape === 'ZIP') {
        return generateZipGrid(centerLat, centerLng, radiusKm, gridSize);
    }

    if (shape === 'SMART') {
        return generateSmartGrid(centerLat, centerLng, radiusKm);
    }

    if (gridSize <= 1) return [{ lat: centerLat, lng: centerLng, id: 'sq-0-0' }];

    const points: GridPoint[] = [];
    const step = (radiusKm * 2) / (gridSize - 1);

    for (let i = 0; i < gridSize; i++) {
        for (let j = 0; j < gridSize; j++) {
            points.push({
                ...offsetKm(centerLat, centerLng, i * step - radiusKm, j * step - radiusKm),
                id: `sq-${i}-${j}`
            });
        }
    }

    return points;
}

function generateCircleGrid(centerLat: number, centerLng: number, radiusKm: number, gridSize: number): GridPoint[] {
    const points: GridPoint[] = [];
    points.push({ lat: centerLat, lng: centerLng, id: 'center' }); // Always include center

    const rings = Math.floor(gridSize / 2);

    for (let r = 1; r <= rings; r++) {
        const ringRadius = (radiusKm * r) / rings;
        const numPoints = r * 6; // Hexagonal-ish distribution

        for (let i = 0; i < numPoints; i++) {
            const bearing = ((i * 360) / numPoints) * (Math.PI / 180);
            points.push({
                ...offsetKm(centerLat, centerLng, ringRadius * Math.cos(bearing), ringRadius * Math.sin(bearing)),
                id: `circle-${r}-${i}`
            });
        }
    }

    return points;
}

/**
 * Stand-in for real postal code points when a ZIP scan arrives without them:
 * gridSize x gridSize points spread evenly over the whole area (sunflower layout).
 */
function generateZipGrid(centerLat: number, centerLng: number, radiusKm: number, gridSize: number): GridPoint[] {
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const count = Math.max(1, gridSize * gridSize);

    return Array.from({ length: count }, (_, i) => {
        const distance = count > 1 ? radiusKm * Math.sqrt(i / (count - 1)) : 0;
        const bearing = i * goldenAngle;
        return {
            ...offsetKm(centerLat, centerLng, distance * Math.cos(bearing), distance * Math.sin(bearing)),
            id: `zip-${i}`
        };
    });
}

function generateSmartGrid(centerLat: number, centerLng: number, radiusKm: number): GridPoint[] {
    const points: GridPoint[] = [];

    // Smart grid focused on center
    points.push({ lat: centerLat, lng: centerLng, id: 'smart-center' });

    // Ring configuration: [distanceFromCenterInKm, pointSpacingInKm]
    // We scale this based on the total radius requested
    const ringConfigs = [
        { dist: 0.15, spacing: 0.3 },
        { dist: 0.4, spacing: 0.5 },
        { dist: 0.8, spacing: 0.8 },
        { dist: 1.5, spacing: 1.2 },
        { dist: 3.0, spacing: 2.0 },
        { dist: 6.0, spacing: 4.0 },
        { dist: 12.0, spacing: 8.0 }
    ];

    // Scale factor: map the ring configs (designed for 0-12km range) to the actual radius
    const scaleFactor = radiusKm / ringConfigs[ringConfigs.length - 1].dist;

    ringConfigs.forEach((ring, ringIdx) => {
        const actualDist = ring.dist * scaleFactor;
        const numPoints = Math.max(3, Math.floor((2 * Math.PI * ring.dist) / ring.spacing));

        for (let i = 0; i < numPoints; i++) {
            const angle = (2 * Math.PI * i) / numPoints;
            points.push({
                ...offsetKm(centerLat, centerLng, actualDist * Math.cos(angle), actualDist * Math.sin(angle)),
                id: `smart-${ringIdx}-${i}`
            });
        }
    });

    return points;
}

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
    return typeof lat === 'number' && typeof lng === 'number' &&
        Number.isFinite(lat) && Number.isFinite(lng) &&
        Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export type ParsedPoints = { points: GridPoint[] } | { error: string };

/**
 * Check a hand-made or fetched list of points before it is stored or scanned.
 * Repeated coordinates are merged: they would only be searched twice.
 */
export function parseCustomPoints(input: unknown): ParsedPoints {
    if (!Array.isArray(input)) return { error: 'customPoints must be an array of { lat, lng } objects' };

    const points: GridPoint[] = [];
    const seen = new Set<string>();
    for (const [index, raw] of input.entries()) {
        const lat = toNumber(raw?.lat);
        const lng = toNumber(raw?.lng);
        if (!isValidCoordinate(lat, lng)) {
            return { error: `customPoints[${index}] does not have a valid lat (-90 to 90) and lng (-180 to 180)` };
        }
        const key = `${lat.toFixed(6)},${lng.toFixed(6)}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const point: GridPoint = { lat, lng };
        if (typeof raw.id === 'string' || typeof raw.id === 'number') point.id = String(raw.id).slice(0, 100);
        if (typeof raw.name === 'string') point.name = raw.name.slice(0, 200);
        points.push(point);
    }
    if (points.length > MAX_GRID_POINTS) {
        return { error: `A scan can have at most ${MAX_GRID_POINTS} points, got ${points.length}` };
    }
    return { points };
}

/** Accepts numbers and numeric strings; anything else becomes NaN rather than 0. */
export function toNumber(value: unknown): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.trim() !== '') return Number(value);
    return NaN;
}

/** The points a stored scan has to visit. */
export function pointsForScan(scan: {
    customPoints: string | null;
    centerLat: number;
    centerLng: number;
    radius: number;
    gridSize: number;
    shape: string;
}): GridPoint[] {
    if (scan.customPoints) {
        let stored: unknown;
        try {
            stored = JSON.parse(scan.customPoints);
        } catch {
            throw new Error('The saved grid points of this scan are damaged. Please create the scan again.');
        }
        if (Array.isArray(stored) && stored.length > 0) {
            const parsed = parseCustomPoints(stored);
            if ('error' in parsed) throw new Error(`The saved grid points of this scan are not usable: ${parsed.error}`);
            return parsed.points;
        }
    }
    return generateGrid(scan.centerLat, scan.centerLng, scan.radius, scan.gridSize, scan.shape as GridShape);
}
