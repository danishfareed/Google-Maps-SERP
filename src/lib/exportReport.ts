/** What the XLSX and PDF exports have in common. */

import { analyzeMarket, doubtfulMatchNote, type Market, type MarketGridPoint, type MarketPoint } from './marketAnalysis';

export interface ExportScan {
    id?: string;
    keyword?: string;
    status?: string;
    gridSize?: number;
    radius?: number;
    shape?: string | null;
    frequency?: string;
    createdAt?: string | Date;
    centerLat?: number;
    centerLng?: number;
    businessName?: string | null;
    placeId?: string | null;
}

export interface ExportPoint extends MarketPoint {
    topResults: string;
    capturedAt?: string | null;
}

export interface ExportReport {
    keyword: string;
    scan: ExportScan;
    points: ExportPoint[];
    market: Market;
    /** Whether the scan looks for a business. Without one, "not found" means nothing. */
    tracksBusiness: boolean;
    targetName: string | null;
    /** Whose ranks these are when that is in doubt, otherwise null. */
    matchNote: string | null;
    /** When the last point of the run was captured. */
    capturedAt: Date | null;
}

export function createReport(keyword: string, points: ExportPoint[], scan: ExportScan = {}): ExportReport {
    const market = analyzeMarket(points, scan);
    const captures = points.map(p => Date.parse(p.capturedAt ?? '')).filter(Number.isFinite);
    return {
        keyword, scan, points, market,
        tracksBusiness: Boolean(scan.businessName?.trim() || scan.placeId?.trim() || market.target),
        targetName: scan.businessName?.trim() || market.target?.name || null,
        matchNote: doubtfulMatchNote(points, scan, 'point'),
        capturedAt: captures.length > 0 ? new Date(captures.reduce((a, b) => Math.max(a, b))) : null,
    };
}

export function gridDescription(scan: ExportScan): string {
    if (scan.shape === 'ZIP') return 'Postal codes';
    if (scan.shape === 'SMART') return 'Smart city grid';
    if (!scan.gridSize) return '';
    return scan.shape === 'CIRCLE' ? `Circle, size ${scan.gridSize}` : `${scan.gridSize} x ${scan.gridSize}`;
}

export function pointStatusLabel(point: MarketGridPoint, tracksBusiness: boolean): string {
    if (point.status === 'not_captured') return 'No data';
    if (!tracksBusiness) return 'Captured';
    return point.status === 'ranked' ? 'Ranked' : 'Not in results';
}

/** A file name every operating system accepts, in any script. */
export function safeFileName(name: string): string {
    const cleaned = name.normalize('NFC')
        .replace(/[\\/:*?"<>|\p{C}]/gu, ' ')
        .trim()
        .replace(/\s+/g, '_')
        .replace(/^\.+/, '');
    return [...cleaned].slice(0, 80).join('').replace(/[._]+$/, '') || 'scan';
}

export function isoDay(date: Date | null): string {
    if (!date) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
