/**
 * Exports of ranking scans, for the browser. The file formats need large libraries, which are only
 * loaded when somebody exports something.
 */

import { loadBranding } from './branding';
import { createReport, isoDay, safeFileName, type ExportPoint, type ExportScan } from './exportReport';
import type { ScanOverview } from './exportXlsx';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function download(content: BlobPart, type: string, fileName: string) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    // The browser reads the file after click() returns
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** One run of a scan as a workbook: figures, businesses, grid points and every captured result. */
export async function exportToXLSX(scanName: string, data: ExportPoint[], scan?: ExportScan) {
    const { buildScanWorkbook } = await import('./exportXlsx');
    const report = createReport(scanName, data, scan);
    const buffer = await buildScanWorkbook(report).xlsx.writeBuffer();
    download(buffer as ArrayBuffer, XLSX_TYPE, `${fileStem(scanName, report.capturedAt)}_results.xlsx`);
}

type ListedScan = ExportScan & { results?: unknown[] };

/** The current run of every given scan. Results are loaded here because scan lists do not include them. */
export async function exportAllScansToXLSX(
    scans: ListedScan[], onProgress?: (done: number, total: number) => void,
) {
    const { buildAllScansWorkbook } = await import('./exportXlsx');
    const overviews: ScanOverview[] = [];
    for (const scan of scans) {
        overviews.push(await loadOverview(scan));
        onProgress?.(overviews.length, scans.length);
    }
    const buffer = await buildAllScansWorkbook(overviews).xlsx.writeBuffer();
    download(buffer as ArrayBuffer, XLSX_TYPE, `GBP_Rank_Tracker_All_Scans_${isoDay(new Date())}.xlsx`);
}

async function loadOverview(scan: ListedScan): Promise<ScanOverview> {
    let points = scan.results as ExportPoint[] | undefined;
    if (!points?.length && scan.id) {
        try {
            const response = await fetch(`/api/scans/${encodeURIComponent(scan.id)}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            points = (await response.json()).scan.results;
        } catch {
            return { scan, report: null, problem: 'Results could not be loaded' };
        }
    }
    return points?.length
        ? { scan, report: createReport(scan.keyword ?? 'Scan', points, scan) }
        : { scan, report: null, problem: 'No results yet' };
}

/** A printable report of one run: figures, rank map, competitors and all grid points. */
export async function exportToPDF(scanName: string, data: ExportPoint[], scan?: ExportScan) {
    const { buildScanPdf } = await import('./exportPdf');
    const report = createReport(scanName, data, scan);
    download(buildScanPdf(report, await loadBranding()).output('arraybuffer'), 'application/pdf',
        `${fileStem(scanName, report.capturedAt)}_GBP_Rank_Tracker_Report.pdf`);
}

function fileStem(scanName: string, capturedAt: Date | null): string {
    return [safeFileName(scanName), isoDay(capturedAt)].filter(Boolean).join('_');
}
