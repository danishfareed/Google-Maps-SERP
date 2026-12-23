import ExcelJS from 'exceljs';
import { cidToMapsUrl } from './analysis';
import { gridDescription, pointStatusLabel, type ExportReport, type ExportScan } from './exportReport';
import { cleanAddress, parseTopResults, type MarketBusiness } from './marketAnalysis';
import { NOT_FOUND_RANK, round, type RankSummary } from './rankMetrics';

type Value = string | number | Date | null | undefined;

interface Column<T> {
    header: string;
    width: number;
    value: (row: T) => Value;
}

const MAX_CELL_LENGTH = 32_000;
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } } as const;
const TARGET_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } } as const;

/**
 * Text is always stored as text, so Excel shows "=1+1" instead of calculating it. Business names
 * come from the web; the text format keeps such a cell harmless when somebody edits it later.
 */
function setCell(cell: ExcelJS.Cell, value: Value) {
    if (value === null || value === undefined || value === '') return;
    if (typeof value === 'number') {
        if (Number.isFinite(value)) cell.value = value;
    } else if (value instanceof Date) {
        // Excel has no time zones: write the local wall clock time
        cell.value = new Date(value.getTime() - value.getTimezoneOffset() * 60_000);
        cell.numFmt = 'yyyy-mm-dd hh:mm';
    } else {
        const text = String(value).replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, ' ').slice(0, MAX_CELL_LENGTH);
        cell.value = text;
        if (/^\s*[=+\-@]/.test(text)) cell.numFmt = '@';
    }
}

/** Sheet names have at most 31 characters, exclude \ / ? * [ ] : and must differ in more than case. */
export function addSheet(workbook: ExcelJS.Workbook, name: string): ExcelJS.Worksheet {
    const cleaned = name.normalize('NFC')
        .replace(/[\\/?*[\]:\p{C}]/gu, ' ').replace(/\s+/g, ' ').replace(/^['\s]+|['\s]+$/g, '');
    const base = !cleaned || /^history$/i.test(cleaned) ? `Scan ${cleaned}`.trim() : cleaned;
    const taken = new Set(workbook.worksheets.map(sheet => sheet.name.toLowerCase()));

    // Excel counts UTF-16 units; cutting by character keeps emoji whole
    const cut = (length: number) => {
        let text = '';
        for (const char of base) {
            if (text.length + char.length > length) break;
            text += char;
        }
        return text.replace(/['\s]+$/, '');
    };
    let unique = cut(31);
    for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${cut(31 - ` (${n})`.length)} (${n})`;
    return workbook.addWorksheet(unique);
}

function addTable<T>(sheet: ExcelJS.Worksheet, columns: Column<T>[], rows: T[], highlight?: (row: T) => boolean) {
    sheet.columns = columns.map(({ width }) => ({ width }));
    const header = sheet.getRow(1);
    columns.forEach((column, i) => {
        const cell = header.getCell(i + 1);
        cell.value = column.header;
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = HEADER_FILL;
    });
    rows.forEach((item, r) => {
        const row = sheet.getRow(r + 2);
        columns.forEach((column, i) => setCell(row.getCell(i + 1), column.value(item)));
        if (highlight?.(item)) columns.forEach((_, i) => { row.getCell(i + 1).fill = TARGET_FILL; });
    });
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    if (rows.length > 0) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: columns.length } };
}

const mapsUrl = (biz: { url?: string; cid?: string | null }) => biz.url || (biz.cid ? cidToMapsUrl(biz.cid) : null);

const BUSINESS_COLUMNS: Column<MarketBusiness>[] = [
    { header: 'Business Name', width: 42, value: b => b.name },
    { header: 'Tracked', width: 9, value: b => (b.isTarget ? 'Yes' : null) },
    { header: 'Points Found', width: 13, value: b => b.appearances },
    { header: 'Found %', width: 10, value: b => round(b.coverage) },
    { header: 'Avg Rank (where found)', width: 22, value: b => round(b.avgRank, 2) },
    { header: 'ATGR (whole grid)', width: 18, value: b => round(b.atgr, 2) },
    { header: 'Best Rank', width: 10, value: b => b.bestRank },
    { header: 'Top 3 %', width: 10, value: b => round(b.solv) },
    { header: 'Share of Voice %', width: 16, value: b => round(b.shareOfVoice, 2) },
    { header: 'Rating', width: 8, value: b => b.rating },
    { header: 'Reviews', width: 9, value: b => b.reviews },
    { header: 'Category', width: 26, value: b => b.category },
    { header: 'Phone', width: 18, value: b => b.phone },
    { header: 'Website', width: 34, value: b => b.website },
    { header: 'Address', width: 44, value: b => b.address },
    { header: 'Place ID', width: 32, value: b => b.placeId },
    { header: 'CID', width: 23, value: b => b.cid },
    { header: 'Google Maps', width: 50, value: mapsUrl },
];

function addBusinessSheet(workbook: ExcelJS.Workbook, name: string, { market }: ExportReport) {
    addTable(addSheet(workbook, name), BUSINESS_COLUMNS, market.businesses, b => b.isTarget);
}

function addSummarySheet(workbook: ExcelJS.Workbook, report: ExportReport) {
    const { keyword, scan, market, tracksBusiness, targetName, matchNote, capturedAt } = report;
    const s = market.summary;
    const rows: Array<[label: string, value: Value, note?: string]> = [
        ['Keyword', keyword],
        ['Tracked business', tracksBusiness ? targetName : 'None'],
        ...(matchNote ? [['Matched by', 'Name only', matchNote] as [string, Value, string]] : []),
        ['Captured at', capturedAt],
        ['Grid', gridDescription(scan)],
        ['Radius (km)', scan.radius],
        ['Center latitude', scan.centerLat],
        ['Center longitude', scan.centerLng],
        ['Grid points', s.totalPoints],
        ['Points captured', s.capturedPoints],
        ['Points without data', s.failedPoints, 'The search failed there. These points are left out of every figure below.'],
    ];
    if (tracksBusiness) {
        rows.push(
            ['Points where found', s.foundPoints],
            ['Found %', round(s.coverage), 'Share of captured points where the business is in the results.'],
            ['Average rank', round(s.avgRank, 2), 'Only over the points where the business was found. Read it together with "Found %".'],
            ['ATGR', round(s.atgr, 2), `Average rank over all captured points, with "not found" counted as ${NOT_FOUND_RANK}.`],
            ['Top 3 % (SoLV)', round(s.solv), 'Share of captured points where the business is in the top 3.'],
            ['Top 10 %', round(s.top10Pct)],
            ['Visibility %', round(s.visibility), 'Weighted by typical click rates per position; 100 means #1 at every point.'],
            ['Share of voice %', round(market.target?.shareOfVoice ?? 0, 2), 'Share of the modelled clicks of all businesses on this grid.'],
        );
    }
    rows.push(['Different businesses', market.businesses.length]);

    const sheet = addSheet(workbook, 'Summary');
    addTable(sheet, [
        { header: 'Figure', width: 24, value: r => r[0] },
        { header: 'Value', width: 42, value: r => r[1] },
        { header: 'Meaning', width: 90, value: r => r[2] },
    ], rows);
    sheet.autoFilter = undefined;
    sheet.getColumn(2).alignment = { horizontal: 'left' };
}

function addPointSheet(workbook: ExcelJS.Workbook, { market, points, tracksBusiness }: ExportReport) {
    const rows = market.points.map((point, i) => ({
        point, number: i + 1, stored: points[i],
        leaders: [...point.entries].sort((a, b) => a.rank - b.rank).slice(0, 3),
    }));
    type Row = (typeof rows)[number];
    const leader = (n: number): Column<Row> => ({
        header: `#${n}`, width: 36, value: r => r.leaders.find(e => e.rank === n)?.business.name,
    });
    addTable<Row>(addSheet(workbook, 'Grid Points'), [
        { header: 'Point', width: 8, value: r => r.number },
        { header: 'Latitude', width: 12, value: r => round(r.point.lat, 6) },
        { header: 'Longitude', width: 12, value: r => round(r.point.lng, 6) },
        { header: 'Status', width: 15, value: r => pointStatusLabel(r.point, tracksBusiness) },
        ...(tracksBusiness ? [{ header: 'Rank', width: 8, value: (r: Row) => r.point.targetRank }] : []),
        leader(1), leader(2), leader(3),
        { header: 'Captured At', width: 17, value: r => (r.stored.capturedAt ? new Date(r.stored.capturedAt) : null) },
        { header: 'Problem', width: 50, value: r => r.stored.error },
    ], rows);
}

function addResultSheet(workbook: ExcelJS.Workbook, { keyword, points, market }: ExportReport) {
    const rows = points.flatMap((point, i) => {
        // The analysis knows which details are unreliable, such as a review count of 0 beside a rating
        const businessAt = new Map(market.points[i].entries.map(e => [e.rank, e.business]));
        return point.error ? [] : parseTopResults(point.topResults).map(entry => ({ entry, point, business: businessAt.get(entry.rank) }));
    });
    addTable(addSheet(workbook, keyword), [
        { header: 'Rank', width: 8, value: r => r.entry.rank },
        { header: 'Business Name', width: 42, value: r => r.entry.name.trim() },
        { header: 'Rating', width: 8, value: r => r.entry.rating || null },
        { header: 'Reviews', width: 9, value: r => (r.business && r.business.reviews === undefined ? null : r.entry.reviews) },
        { header: 'Address', width: 50, value: r => cleanAddress(r.entry.address) },
        { header: 'URL', width: 60, value: r => mapsUrl(r.entry) },
        { header: 'Point Lat', width: 12, value: r => round(r.point.lat, 6) },
        { header: 'Point Lng', width: 12, value: r => round(r.point.lng, 6) },
    ], rows, r => Boolean(r.business?.isTarget));
}

function newWorkbook() {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'GBP Rank Tracker';
    workbook.created = new Date();
    return workbook;
}

export function buildScanWorkbook(report: ExportReport): ExcelJS.Workbook {
    const workbook = newWorkbook();
    addSummarySheet(workbook, report);
    addBusinessSheet(workbook, 'Businesses', report);
    addPointSheet(workbook, report);
    addResultSheet(workbook, report);
    return workbook;
}

export interface ScanOverview {
    scan: ExportScan;
    /** Null when the results could not be loaded or there are none. */
    report: ExportReport | null;
    problem?: string;
}

/** One line per scan, and a sheet with the businesses of every scan that has results. */
export function buildAllScansWorkbook(scans: ScanOverview[]): ExcelJS.Workbook {
    const workbook = newWorkbook();
    const figure = (read: (s: RankSummary) => number | null) => ({ report }: ScanOverview) =>
        (report?.tracksBusiness && report.market.capturedPoints > 0 ? read(report.market.summary) : null);

    const summary = addSheet(workbook, 'All Scans Summary');
    const sheetNames = scans.map(({ report }) => {
        if (!report || report.market.businesses.length === 0) return null;
        addBusinessSheet(workbook, report.keyword, report);
        return workbook.worksheets[workbook.worksheets.length - 1].name;
    });

    addTable(summary, [
        { header: 'Keyword', width: 32, value: r => r.scan.keyword },
        { header: 'Tracked Business', width: 34, value: r => r.scan.businessName },
        { header: 'Status', width: 13, value: r => r.scan.status },
        { header: 'Schedule', width: 10, value: r => r.scan.frequency },
        { header: 'Grid', width: 17, value: r => gridDescription(r.scan) },
        { header: 'Radius (km)', width: 12, value: r => r.scan.radius },
        { header: 'Created At', width: 17, value: r => (r.scan.createdAt ? new Date(r.scan.createdAt) : null) },
        { header: 'Last Captured', width: 17, value: r => r.report?.capturedAt },
        { header: 'Center Lat', width: 12, value: r => r.scan.centerLat },
        { header: 'Center Lng', width: 12, value: r => r.scan.centerLng },
        { header: 'Points Captured', width: 16, value: r => r.report?.market.capturedPoints },
        { header: 'Points Without Data', width: 19, value: r => r.report?.market.summary.failedPoints },
        { header: 'Found %', width: 10, value: figure(s => round(s.coverage)) },
        { header: 'Avg Rank (where found)', width: 22, value: figure(s => round(s.avgRank, 2)) },
        { header: 'ATGR (whole grid)', width: 18, value: figure(s => round(s.atgr, 2)) },
        { header: 'Top 3 %', width: 10, value: figure(s => round(s.solv)) },
        { header: 'Visibility %', width: 12, value: figure(s => round(s.visibility)) },
        { header: 'Warning', width: 60, value: r => r.report?.matchNote },
        { header: 'Businesses Sheet', width: 32, value: r => sheetNames[scans.indexOf(r)] ?? r.problem },
    ], scans);
    return workbook;
}
