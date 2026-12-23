import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildScanPdf } from '@/lib/exportPdf';
import { createReport, safeFileName } from '@/lib/exportReport';
import { addSheet, buildAllScansWorkbook, buildScanWorkbook } from '@/lib/exportXlsx';
import { ACME, BOLT, point, serp } from './fixtures/analytics/points';

const FORMULA = { name: '=HYPERLINK("http://evil.example","x")', cid: '3001', address: '+1 Main St', category: '@home', phone: '-5' };
const ARABIC = { name: 'مطعم الشام للمشويات', cid: '3002', rating: 4.5, reviews: 0 };

const points = [
    point(0, serp(ACME, FORMULA, ARABIC), ACME.cid),
    point(1, serp(BOLT, FORMULA), ACME.cid),
    point(2, '[]', ACME.cid, { error: 'blocked' }),
].map((p, i) => ({ ...p, capturedAt: new Date(Date.UTC(2026, 0, 5, 9, i)).toISOString() }));
const scan = { keyword: 'plumber', businessName: ACME.name, placeId: ACME.cid, radius: 5, gridSize: 3, shape: 'SQUARE', centerLat: 40, centerLng: -80 };

/** Writes the workbook and reads it back, as Excel would. */
async function reopen(workbook: ExcelJS.Workbook) {
    const copy = new ExcelJS.Workbook();
    await copy.xlsx.load(await workbook.xlsx.writeBuffer());
    return copy;
}
const table = (sheet: ExcelJS.Worksheet) => {
    const [header, ...rows] = sheet.getSheetValues().slice(1).map(row => (row as ExcelJS.CellValue[]).slice(1));
    return rows.map(row => Object.fromEntries(header.map((name, i) => [name, row[i]])));
};

const WARNING = 'This scan tracks "Acme" by name only. The ranks belong to "Acme Plumbing" (1 point).';

describe('Excel export', () => {
    it('holds the figures of the run, without the failed point', async () => {
        const workbook = await reopen(buildScanWorkbook(createReport('plumber', points, scan)));
        expect(workbook.worksheets.map(s => s.name)).toEqual(['Summary', 'Businesses', 'Grid Points', 'plumber']);
        const [summary, businesses, grid, results] = workbook.worksheets.map(table);

        const figures = Object.fromEntries(summary.map(r => [r.Figure, r.Value]));
        expect(figures).toMatchObject({
            'Grid points': 3, 'Points captured': 2, 'Points without data': 1,
            'Found %': 50, 'Average rank': 1, ATGR: 11, 'Top 3 % (SoLV)': 50,
        });
        expect(businesses).toHaveLength(4);
        expect(businesses.find(b => b['Business Name'] === ACME.name)).toMatchObject({ Tracked: 'Yes', 'Points Found': 1, 'ATGR (whole grid)': 11, CID: ACME.cid });
        expect(grid.map(r => [r.Status, r.Rank])).toEqual([['Ranked', 1], ['Not in results', undefined], ['No data', undefined]]);
        expect(results).toHaveLength(5);
        // A review count of 0 beside a rating was never captured
        expect(results.find(r => r['Business Name'] === ARABIC.name)).toMatchObject({ Rating: 4.5, Reviews: undefined });
    });

    it('warns when the ranks may belong to another business', async () => {
        const byName = { ...scan, businessName: 'Acme', placeId: null };
        const [summary] = (await reopen(buildScanWorkbook(createReport('plumber', points, byName)))).worksheets.map(table);
        expect(Object.values(summary.find(r => r.Figure === 'Matched by')!)).toEqual(['Matched by', 'Name only', WARNING]);
        expect(table((await reopen(buildAllScansWorkbook([{ scan: byName, report: createReport('plumber', points, byName) }]))).worksheets[0]))
            .toMatchObject([{ Warning: WARNING }]);

        for (const sure of [scan, { ...scan, placeId: null }]) {
            const [figures] = (await reopen(buildScanWorkbook(createReport('plumber', points, sure)))).worksheets.map(table);
            expect(figures.map(r => r.Figure)).not.toContain('Matched by');
        }
    });

    it('stores text that looks like a formula as text', async () => {
        const workbook = await reopen(buildScanWorkbook(createReport('=1+1', points, scan)));
        let suspicious = 0;
        for (const sheet of workbook.worksheets) {
            sheet.eachRow(row => row.eachCell(cell => {
                expect(cell.type).not.toBe(ExcelJS.ValueType.Formula);
                if (typeof cell.value === 'string' && /^[=+\-@]/.test(cell.value)) {
                    suspicious++;
                    expect(cell.numFmt).toBe('@');
                }
            }));
        }
        expect(suspicious).toBeGreaterThan(5);
    });

    it('finds a valid, unique sheet name for any keyword', async () => {
        const workbook = new ExcelJS.Workbook();
        const names = ['a/b\\c?d*e[f]g:h', "'quoted'", 'History', '', '???', 'x'.repeat(60), 'X'.repeat(60), '🔧'.repeat(30)].map(n => addSheet(workbook, n).name);
        for (const name of names) {
            expect(name.length).toBeGreaterThan(0);
            expect(name.length).toBeLessThanOrEqual(31);
            expect(name).not.toMatch(/[\\/?*[\]:]|^'|'$|^history$/i);
        }
        expect(new Set(names.map(n => n.toLowerCase())).size).toBe(names.length);
        await expect(reopen(workbook)).resolves.toBeDefined();
    });

    it('exports all scans, also those without results', async () => {
        const workbook = await reopen(buildAllScansWorkbook([
            { scan, report: createReport('plumber', points, scan) },
            { scan, report: createReport('Plumber', points, scan) },
            { scan: { keyword: 'empty', status: 'FAILED' }, report: null, problem: 'No results yet' },
        ]));
        expect(workbook.worksheets.map(s => s.name)).toEqual(['All Scans Summary', 'plumber', 'Plumber (2)']);
        const rows = table(workbook.worksheets[0]);
        expect(rows[0]).toMatchObject({ 'Points Captured': 2, 'Points Without Data': 1, 'Found %': 50, 'Businesses Sheet': 'plumber' });
        expect(rows[2]).toMatchObject({ Keyword: 'empty', 'Businesses Sheet': 'No results yet' });
        expect(rows[2]['Avg Rank (where found)']).toBeUndefined();
    });
});

describe('PDF export', () => {
    // The text as it stands in the file, whatever lines it was broken into
    const textOf = (data: typeof points, details: object) => [...buildScanPdf(createReport('plumber', data, details)).output().matchAll(/\((.*)\) Tj/g)]
        .map(match => match[1].replace(/\\(.)/g, '$1')).join(' ');

    it('warns when the ranks may belong to another business', () => {
        expect(textOf(points, { ...scan, businessName: 'Acme', placeId: null })).toContain(WARNING);
        for (const sure of [scan, { ...scan, placeId: null }]) expect(textOf(points, sure)).not.toContain('by name only');
    });

    it('says when Google has no results at all', () => {
        const nothing = Array.from({ length: 9 }, (_, i) => ({ ...points[0], ...point(i, '[]', ACME.cid) }));
        const text = textOf(nothing, scan);
        expect(text).toContain('Google has no results for this keyword at any captured point.');
        expect(text).not.toMatch(/NaN|undefined|Infinity/);
        expect(buildScanPdf(createReport('plumber', nothing, scan)).getNumberOfPages()).toBe(2);
    });

    it('is written for full, failed, empty and very large scans', () => {
        const pagesOf = (data: typeof points, details = {}) => buildScanPdf(createReport('plumber', data, details)).getNumberOfPages();
        expect(pagesOf(points, scan)).toBe(3);
        expect(pagesOf([points[2]], scan)).toBe(2);
        expect(pagesOf([], scan)).toBe(1);
        // Without the scan's details, as when only the results are at hand
        expect(pagesOf([points[0]])).toBe(3);

        const long = { name: 'Plumbing and heating '.repeat(12), cid: '4001' };
        const many = Array.from({ length: 225 }, (_, i) => ({ ...points[0], ...point(i, serp(long, ACME), ACME.cid) }));
        const doc = buildScanPdf(createReport('plumber', many, scan));
        expect(doc.getNumberOfPages()).toBeGreaterThan(10);
        // The last point is there: nothing is cut off
        expect(doc.output()).toContain(`${many[224].lat.toFixed(4)}, ${many[224].lng.toFixed(4)}`);
    });
});

it('makes file names that every system accepts', () => {
    expect(safeFileName('cash for cars')).toBe('cash_for_cars');
    expect(safeFileName('a/b\\c:d*e?"f"<g>|h')).toBe('a_b_c_d_e_f_g_h');
    expect(safeFileName('../../etc/passwd')).not.toMatch(/[/\\]|^\./);
    expect(safeFileName('مطعم الشام')).toBe('مطعم_الشام');
    expect(safeFileName('???')).toBe('scan');
    expect([...safeFileName('🔧'.repeat(200))]).toHaveLength(80);
});
