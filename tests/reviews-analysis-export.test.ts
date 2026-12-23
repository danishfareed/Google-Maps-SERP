import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildReviewCsv, buildReviewJson, buildReviewWorkbook, csvCell, excelText, reportFileName } from '../src/lib/reviewExport';
import { buildReviewReport, describeBasis, describeChange, reviewFlow, type ReviewAnalysisDetail } from '../src/lib/reviewReport';
import { buildReviewReportHtml } from '../src/lib/reviewReportHtml';
import { readProgressStream, type ProgressLine } from '../src/lib/reviewStream';

const reviewRow = (id: number, rating: number, text?: string, extra = {}) => ({
    id: `r${id}`, reviewerName: `Reviewer ${id}`, reviewerUrl: `https://www.google.com/maps/contrib/${1000 + id}`, rating, text, publishedDate: '2 months ago', ...extra,
});

function detail(extra: Partial<ReviewAnalysisDetail> = {}): ReviewAnalysisDetail {
    return {
        id: 'a1', businessName: 'Café 日本 <b>', businessUrl: 'https://www.google.com/maps/place/x', totalReviews: 3, averageRating: 3.7, status: 'COMPLETED',
        createdAt: '2026-03-01T00:00:00.000Z',
        reviews: [
            reviewRow(1, 5, 'مكان رائع 👍', { reviewCount: 12 }),
            reviewRow(2, 1, '=HYPERLINK("http://example.com","click") <script>alert(1)</script>, "quoted"\nsecond line'),
            reviewRow(3, 5, 'x'.repeat(40_000), { publishedDate: 'a week ago', responseText: '+Thanks' }),
        ],
        runs: [{ runId: 'run0', runAt: '2026-03-02T00:00:00.000Z', reviewCount: 3, label: 'Run 1' }],
        activeRunId: 'run0', collection: null, ...extra,
    } as ReviewAnalysisDetail;
}

/** Minimal reader for quoted CSV. */
function parseCsv(csv: string): string[][] {
    const rows: string[][] = [[]];
    for (const [, quoted, plain, end] of csv.replace(/^\uFEFF/, '').matchAll(/(?:"((?:[^"]|"")*)"|([^,\r\n]*))(,|\r\n)/g)) {
        rows.at(-1)!.push(quoted !== undefined ? quoted.replace(/""/g, '"') : plain);
        if (end !== ',') rows.push([]);
    }
    return rows.slice(0, -1);
}

describe('cells', () => {
    it.each(['=1+1', '+49 30 1234', '-5 stars', '@home', '\t=1', ' =1', '＝1'])('defuses %j in CSV', value => {
        expect(parseCsv(`${csvCell(value)}\r\n`)[0][0]).toBe(`'${value}`);
    });

    it('keeps normal values and numbers', () => {
        expect([csvCell('Good = great'), csvCell(-0.5), csvCell(null), csvCell('a,b "c"')]).toEqual(['Good = great', '-0.5', '', '"a,b ""c"""']);
    });

    it('keeps texts within the limits of Excel', () => {
        expect(excelText('x'.repeat(40_000)).length).toBeLessThanOrEqual(32_767);
        expect(excelText('a\u0000b\u0007c\nd')).toBe('abc\nd');
    });
});

describe('exports', () => {
    const report = buildReviewReport(detail());

    it('writes a workbook with every review, numbers as numbers and no formulas', async () => {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(await (await buildReviewWorkbook(report)).xlsx.writeBuffer() as any);
        expect(workbook.worksheets.map(s => s.name)).toEqual(expect.arrayContaining(['Executive Summary', 'All Reviews', 'Insights', 'Action Items']));
        const sheet = workbook.getWorksheet('All Reviews')!;
        expect(sheet.actualRowCount).toBe(4);
        expect(sheet.getCell('A2').value).toBe('Reviewer 3');
        const types = new Set<number>();
        workbook.eachSheet(s => s.eachRow(row => row.eachCell(cell => { types.add(cell.type); })));
        expect(types.has(ExcelJS.ValueType.Formula)).toBe(false);
        const ratings = [2, 3, 4].map(row => sheet.getCell(row, 2).value);
        expect(ratings.every(value => typeof value === 'number')).toBe(true);
    });

    it('writes one CSV row per review that reads back unchanged', () => {
        const csv = buildReviewCsv(report);
        expect(csv.startsWith('\uFEFF')).toBe(true);
        const rows = parseCsv(csv);
        expect(rows).toHaveLength(4);
        expect(new Set(rows.map(r => r.length)).size).toBe(1);
        expect(rows.flat()).toContain('مكان رائع 👍');
        expect(rows.flat()).toContain(`'${report.reviews[1].text}`);
        expect(rows.flat()).toContain("'+Thanks");
    });

    it('writes JSON with the metrics and the original texts', () => {
        const json = JSON.parse(JSON.stringify(buildReviewJson(report)));
        expect(json.metadata).toMatchObject({ totalReviews: 3, averageRating: 3.7 });
        expect(json.reviews).toHaveLength(3);
        expect(json.reviews.map((r: any) => r.text)).toContain(report.reviews[1].text);
        expect(json.metrics.overview.averageRating).toBeCloseTo(3.67, 2);
    });

    it('escapes everything in the printable report', () => {
        const html = buildReviewReportHtml(report);
        expect(html).not.toMatch(/<script|<b>(?=<)/);
        expect(html).toContain('Café 日本 &lt;b&gt;');
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).not.toMatch(/NaN|undefined|\bnull\b/);
        expect(html).not.toMatch(/(?:src|href)=["']?http/);
    });

    it('keeps letters of every script in file names', () => {
        expect(reportFileName(report, 'pdf')).toBe('Café_日本_b_reviews_2026-03-02.pdf');
    });
});

describe('buildReviewReport', () => {
    const snapshots = [
        { runId: 'run0', capturedAt: '2026-01-10T00:00:00.000Z', totalReviews: 100, averageRating: 4.0, ratingDistribution: { 1: 20, 2: 0, 3: 0, 4: 20, 5: 60 }, limited: true },
        { runId: 'run1', capturedAt: '2026-03-02T00:00:00.000Z', totalReviews: 112, averageRating: 4.1, ratingDistribution: { 1: 21, 2: 0, 3: 0, 4: 20, 5: 71 }, limited: true },
    ];
    const runs = snapshots.map((s, i) => ({ runId: s.runId, runAt: s.capturedAt, reviewCount: 3, label: `Run ${i + 1}` }));

    it('compares the profile with the previous run', () => {
        const report = buildReviewReport(detail({ runs, snapshots, activeRunId: 'run1', totalReviews: 112 }));
        expect(describeChange(report.change!)).toBe('+12 reviews (5★ +11, 1★ +1), average 4.00 to 4.07');
        expect(describeBasis(report)).toBe('3 of 112 reviews (2.7%)');
        expect(report.analysis.overview.averageRating).toBeCloseTo(4.07, 2);
        expect(reviewFlow(report)).toEqual({ perMonth: null, freshness: null, busiestMonth: null, weightedRating: null });
    });

    it('describes an earlier run with the figures of that time', () => {
        const report = buildReviewReport(detail({ runs, snapshots, activeRunId: 'run0', totalReviews: 112, averageRating: 4.1 }));
        expect(report).toMatchObject({ googleRating: 4, googleTotal: 100, change: null, capturedAt: '2026-01-10T00:00:00.000Z' });
    });

    it('works without snapshots and without reviews', () => {
        expect(describeBasis(buildReviewReport(detail()))).toBe('3 reviews');
        expect(buildReviewReport(detail({ reviews: [], totalReviews: 0, averageRating: 0 }))).toMatchObject({ googleRating: null, change: null, reviews: [] });
    });
});

describe('readProgressStream', () => {
    const respond = (chunks: Uint8Array[]) => new Response(new ReadableStream({
        start(controller) { chunks.forEach(c => controller.enqueue(c)); controller.close(); },
    }), { headers: { 'content-type': 'text/event-stream' } });
    const events = (...items: object[]) => new TextEncoder().encode(items.map(i => `data: ${JSON.stringify(i)}\n\n`).join(''));
    const read = async (response: Response) => {
        const lines: ProgressLine[] = [];
        return { outcome: await readProgressStream(response, line => lines.push(line)), lines };
    };

    it('reads events that are split anywhere, even inside a character', async () => {
        const bytes = events({ msg: 'Größe 日本', type: 'info' }, { msg: 'Done', type: 'success' }, { type: 'complete', result: { id: 'a1' } });
        const { outcome, lines } = await read(respond([...bytes].map(b => Uint8Array.of(b))));
        expect(lines).toEqual([{ msg: 'Größe 日本', type: 'info' }, { msg: 'Done', type: 'success' }]);
        expect(outcome).toEqual({ ok: true, result: { id: 'a1' }, error: undefined });
    });

    it('reports an error event and a stream that just ends as a failure', async () => {
        expect((await read(respond([events({ msg: 'Error: blocked', type: 'error' })]))).outcome).toMatchObject({ ok: false, error: 'Error: blocked' });
        expect((await read(respond([events({ msg: 'Working', type: 'info' })]))).outcome).toMatchObject({ ok: false, error: expect.stringMatching(/connection ended/) });
    });

    it('reports an answer that is not a stream', async () => {
        expect((await read(Response.json({ error: 'Invalid URL' }, { status: 400 }))).outcome).toEqual({ ok: false, error: 'Invalid URL' });
        expect((await read(new Response('<html>', { status: 502 }))).outcome.error).toMatch(/502/);
    });
});
