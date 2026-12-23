import { generateGrid, type GridShape } from '@/lib/grid';
import type { Market, TopResult } from '@/lib/marketAnalysis';
import { coordKey, pointStatus } from '@/lib/rankMetrics';

export interface ReportPoint {
    id: string;
    lat: number;
    lng: number;
    rank: number | null;
    topResults: string;
    targetName?: string | null;
    placeId?: string | null;
    cid?: string | null;
    error?: string | null;
    capturedAt?: string | null;
}

export interface ScanTarget {
    businessName?: string | null;
    placeId?: string | null;
}

export interface GridConfig {
    centerLat: number;
    centerLng: number;
    radius: number;
    gridSize: number;
    shape?: string | null;
    customPoints?: string | null;
}

export interface ReportScan extends GridConfig, ScanTarget {
    id: string;
    keyword: string;
    status: string;
    frequency: string;
    nextRun?: string | null;
    createdAt: string;
    currentRunId?: string | null;
    results: ReportPoint[];
}

export interface ReportRun {
    runId: string;
    runAt: string;
    resultCount: number;
}

/**
 * What a pin on the report map stands for. `pending` is a pin the run has not reached,
 * `no_data` one where the search failed; neither says anything about the ranking there.
 */
export type PinState = 'ranked' | 'not_found' | 'no_target' | 'no_data' | 'pending';

/** A pin as the report map shows it. */
export interface MapPoint {
    id: string;
    lat: number;
    lng: number;
    rank: number | null;
    state: PinState;
    /** Why a point has no data. */
    reason?: string;
}

export function pointTitle(point: Pick<MapPoint, 'state' | 'rank'>): string {
    switch (point.state) {
        case 'ranked': return `Rank #${point.rank}`;
        case 'not_found': return 'Not found';
        case 'no_target': return 'No target set';
        case 'no_data': return 'No data';
        case 'pending': return 'Not scanned';
    }
}

export function isActive(status: string): boolean {
    return status === 'RUNNING' || status === 'PENDING';
}

export function hasTarget(scan: ScanTarget): boolean {
    return Boolean(scan.businessName?.trim() || scan.placeId?.trim());
}

export function pinState(point: Pick<ReportPoint, 'rank' | 'topResults' | 'error'>, targetSet: boolean): PinState {
    const status = pointStatus(point);
    if (status === 'not_captured') return 'no_data';
    if (status === 'ranked') return 'ranked';
    return targetSet ? 'not_found' : 'no_target';
}

export function noDataReason(point: Pick<ReportPoint, 'error'>): string {
    return point.error?.trim() || 'No listings were stored for this pin. The search most likely failed.';
}

/** All entries stored for a pin, ads included, in the order Google showed them. */
export function parseListings(json: string | null | undefined): TopResult[] {
    if (!json) return [];
    try {
        const parsed = JSON.parse(json);
        return Array.isArray(parsed) ? parsed.filter(l => l && typeof l.name === 'string' && l.name) : [];
    } catch {
        return [];
    }
}

/**
 * One result per location, the most recent one. Older versions stored every run of a recurring
 * scan under the same run id, which stacks several pins on the same spot.
 */
export function latestPerLocation<T extends { lat: number; lng: number; capturedAt?: string | null }>(points: T[]): T[] {
    const latest = new Map<string, T>();
    const time = (p: T) => (p.capturedAt ? new Date(p.capturedAt).getTime() || 0 : 0);
    for (const point of points) {
        const key = coordKey(point.lat, point.lng);
        const known = latest.get(key);
        if (!known || time(point) >= time(known)) latest.set(key, point);
    }
    return [...latest.values()];
}

/** The locations a scan visits: its stored pins, or the grid its settings describe. */
export function plannedPoints(scan: GridConfig): Array<{ lat: number; lng: number }> {
    if (scan.customPoints) {
        try {
            const points = JSON.parse(scan.customPoints);
            if (Array.isArray(points) && points.length > 0) return latestPerLocation(points);
        } catch { /* fall through to the generated grid */ }
    }
    return generateGrid(scan.centerLat, scan.centerLng, scan.radius, scan.gridSize, (scan.shape || 'SQUARE') as GridShape);
}

const SHAPE_LABELS: Record<string, string> = { CIRCLE: 'Circle', ZIP: 'Postal codes', SMART: 'Smart city' };

export function gridLabel(scan: Pick<GridConfig, 'shape' | 'gridSize'>): string {
    return SHAPE_LABELS[scan.shape || ''] ?? `${scan.gridSize}x${scan.gridSize}`;
}

/** Position of one business at every point the market was built from, in the same order. */
export function ranksOf(market: Market, businessKey: string): Array<number | null> {
    return market.points.map(p => p.entries.find(e => e.business.key === businessKey)?.rank ?? null);
}
