import { plannedPoints, type GridConfig } from './reportData';

/** What the scan list needs to know about a scan. */
export interface ScanListItem extends Omit<GridConfig, 'customPoints'> {
    id: string;
    keyword: string;
    status: string;
    frequency: string;
    createdAt: string;
    nextRun: string | null;
    businessName: string | null;
    placeId: string | null;
    pinCount: number;
}

type StoredScan = Omit<ScanListItem, 'pinCount' | 'createdAt' | 'nextRun'> & {
    customPoints: string | null;
    createdAt: string | Date;
    nextRun: string | Date | null;
};

/** Counts the pins and leaves the list of them behind, which can be long. */
export function toListItem(scan: StoredScan): ScanListItem {
    return {
        id: scan.id,
        keyword: scan.keyword,
        status: scan.status,
        frequency: scan.frequency,
        createdAt: new Date(scan.createdAt).toISOString(),
        nextRun: scan.nextRun ? new Date(scan.nextRun).toISOString() : null,
        businessName: scan.businessName,
        placeId: scan.placeId,
        centerLat: scan.centerLat,
        centerLng: scan.centerLng,
        radius: scan.radius,
        gridSize: scan.gridSize,
        shape: scan.shape,
        pinCount: plannedPoints(scan).length,
    };
}

/** True when every word of the query appears in one of the texts. */
export function matchesSearch(query: string, texts: Array<string | null | undefined>): boolean {
    const haystack = texts.filter(Boolean).join(' ').toLowerCase();
    return query.toLowerCase().split(/\s+/).every(word => haystack.includes(word));
}
