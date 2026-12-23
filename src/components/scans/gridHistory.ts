import { generateGrid, type GridPoint, type GridShape } from '@/lib/grid';
import { coordKey } from '@/lib/rankMetrics';

export interface GridPin extends GridPoint {
    id: string;
    name?: string;
}

/** Everything that defines where a scan looks, including pins the user moved or removed. */
export interface GridState {
    centerLat: number;
    centerLng: number;
    radius: number;
    gridSize: number;
    shape: GridShape;
    /** Pins of the grid before any of them was moved or removed. */
    original: GridPin[];
    pins: GridPin[];
}

export interface GridHistory {
    present: GridState;
    past: GridState[];
    future: GridState[];
    lastKey?: string;
}

export const MIN_PINS = 1;
const MAX_HISTORY = 100;
const KM_PER_DEGREE = 111.111;

export function isCityShape(shape: GridShape): boolean {
    return shape === 'ZIP' || shape === 'SMART';
}

/** Unique locations with unique ids: a second pin on the same spot would only repeat a search. */
export function normalizePins(points: Array<{ lat: unknown; lng: unknown; id?: unknown; name?: unknown }>): GridPin[] {
    const pins: GridPin[] = [];
    const spots = new Set<string>();
    const ids = new Set<string>();
    for (const point of points) {
        const lat = Number(point?.lat);
        const lng = Number(point?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
        const spot = coordKey(lat, lng);
        if (spots.has(spot)) continue;
        spots.add(spot);
        let id = typeof point.id === 'string' && point.id ? point.id : `pin-${pins.length}`;
        while (ids.has(id)) id = `${id}-${pins.length}`;
        ids.add(id);
        pins.push({ lat, lng, id, ...(typeof point.name === 'string' && point.name ? { name: point.name } : {}) });
    }
    return pins;
}

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
    const rad = Math.PI / 180;
    const dLat = (bLat - aLat) * rad;
    const dLng = (bLng - aLng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

type Geometry = Pick<GridState, 'centerLat' | 'centerLng' | 'radius' | 'gridSize' | 'shape'>;

export function buildGrid(geometry: Geometry): GridState {
    const { centerLat, centerLng, radius, gridSize, shape } = geometry;
    const pins = normalizePins(generateGrid(centerLat, centerLng, radius, gridSize, shape));
    return { centerLat, centerLng, radius, gridSize, shape, original: pins, pins };
}

/** A grid from a list of locations, such as the postal codes of a city or a saved preset. */
export function buildPinnedGrid(geometry: Omit<Geometry, 'radius'> & { radius?: number }, points: Parameters<typeof normalizePins>[0]): GridState {
    const pins = normalizePins(points);
    const reach = Math.max(0, ...pins.map(p => distanceKm(geometry.centerLat, geometry.centerLng, p.lat, p.lng)));
    const radius = geometry.radius ?? Math.min(100, Math.max(0.5, Math.ceil(reach * 2) / 2));
    return { ...geometry, radius, original: pins, pins };
}

export function startHistory(present: GridState): GridHistory {
    return { present, past: [], future: [] };
}

/** `key` merges consecutive changes of the same kind (dragging a slider) into one undo step. */
function commit(history: GridHistory, next: GridState, key?: string): GridHistory {
    if (next === history.present) return history;
    if (key && key === history.lastKey) return { ...history, present: next, future: [] };
    return {
        present: next,
        past: [...history.past, history.present].slice(-MAX_HISTORY),
        future: [],
        lastKey: key,
    };
}

export function replaceGrid(history: GridHistory, next: GridState, key?: string): GridHistory {
    return commit(history, next, key);
}

/** Changes the settings of a generated grid. This lays out new pins and drops individual edits. */
export function changeGeometry(history: GridHistory, patch: Partial<Geometry>): GridHistory {
    return commit(history, buildGrid({ ...history.present, ...patch }), `geometry:${Object.keys(patch).join()}`);
}

/** Moves the whole grid, keeping its size on the ground and every pin the user moved or removed. */
export function moveGrid(history: GridHistory, centerLat: number, centerLng: number): GridHistory {
    const { present } = history;
    if (centerLat === present.centerLat && centerLng === present.centerLng) return history;
    const cos = (lat: number) => Math.max(0.01, Math.cos(lat * (Math.PI / 180)));
    const stretch = cos(present.centerLat) / cos(centerLat);
    const shift = (pin: GridPin): GridPin => ({
        ...pin,
        lat: Math.min(90, Math.max(-90, centerLat + (pin.lat - present.centerLat))),
        lng: centerLng + (pin.lng - present.centerLng) * stretch,
    });
    return commit(history, {
        ...present,
        centerLat,
        centerLng,
        original: present.original.map(shift),
        pins: present.pins.map(shift),
    });
}

export function movePin(history: GridHistory, id: string, lat: number, lng: number, key?: string): GridHistory {
    const { present } = history;
    if (!present.pins.some(p => p.id === id && (p.lat !== lat || p.lng !== lng))) return history;
    return commit(history, { ...present, pins: present.pins.map(p => (p.id === id ? { ...p, lat, lng } : p)) }, key);
}

/** Moves a pin by a distance on the ground, for keyboard use. */
export function nudgePin(history: GridHistory, id: string, northKm: number, eastKm: number): GridHistory {
    const pin = history.present.pins.find(p => p.id === id);
    if (!pin) return history;
    const lat = pin.lat + northKm / KM_PER_DEGREE;
    const lng = pin.lng + eastKm / (KM_PER_DEGREE * Math.max(0.01, Math.cos(pin.lat * (Math.PI / 180))));
    return movePin(history, id, lat, lng, `nudge:${id}`);
}

export function removePin(history: GridHistory, id: string): GridHistory {
    const { present } = history;
    if (present.pins.length <= MIN_PINS || !present.pins.some(p => p.id === id)) return history;
    return commit(history, { ...present, pins: present.pins.filter(p => p.id !== id) });
}

export function removedPins({ original, pins }: Pick<GridState, 'original' | 'pins'>): GridPin[] {
    const kept = new Set(pins.map(p => p.id));
    return original.filter(p => !kept.has(p.id));
}

/** Brings back every removed pin where it was; pins the user moved stay where they are. */
export function restoreRemoved(history: GridHistory): GridHistory {
    const { present } = history;
    if (removedPins(present).length === 0) return history;
    const current = new Map(present.pins.map(p => [p.id, p]));
    return commit(history, { ...present, pins: present.original.map(p => current.get(p.id) ?? p) });
}

export function undo(history: GridHistory): GridHistory {
    const previous = history.past.at(-1);
    if (!previous) return history;
    return { present: previous, past: history.past.slice(0, -1), future: [history.present, ...history.future] };
}

export function redo(history: GridHistory): GridHistory {
    const [next, ...rest] = history.future;
    if (!next) return history;
    return { present: next, past: [...history.past, history.present], future: rest };
}
