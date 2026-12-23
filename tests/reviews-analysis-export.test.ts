import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { buildReviewCsv, buildReviewJson, buildReviewWorkbook, csvCell, excelText, reportFileName } from '../src/lib/reviewExport';
import { buildReviewReport, describeBasis, describeChange, describeReading, describeReplyBasis, reviewFlow, type ReviewAnalysisDetail } from '../src/lib/reviewReport';
import { buildReviewReportHtml } from '../src/lib/reviewReportHtml';
import { readProgressStream, type ProgressLine } from '../src/lib/reviewStream';

// West of Greenwich the evening is already the next day in UTC
vi.hoisted(() => { process.env.TZ = 'America/Chicago'; });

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
        runs: [{ runId: 'run0', runAt: '2026-03-02T12:00:00.000Z', reviewCount: 3, label: 'Run 1' }],
        activeRunId: 'run0', currentRunId: 'run0', collection: null, ...extra,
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

    it('dates files by the day on this computer', () => {
        expect(reportFileName({ ...report, capturedAt: '2026-12-23T02:58:00.000Z' }, 'csv')).toMatch(/_2026-12-22\.csv$/);
    });

    it('says when there is too little text for topics instead of leaving the section empty', () => {
        const starsOnly = buildReviewReport(detail({ reviews: [reviewRow(1, 5), reviewRow(2, 4)] }));
        expect(buildReviewReportHtml(starsOnly)).toContain('<h2>What customers talk about</h2><p>Not enough written reviews to find topics.</p>');
        const written = buildReviewReport(detail({ reviews: [reviewRow(1, 5, 'The staff was friendly and helpful.')] }));
        expect(buildReviewReportHtml(written)).not.toContain('Not enough written reviews');
    });
});

describe('a report with reviews kept from earlier runs', () => {
    const kept = (id: number, rating: number, extra = {}) => reviewRow(id, rating, `Kept text ${id}`, { carriedOver: true, readAt: '2026-02-16T18:00:00.000Z', publishedDate: '11 months ago', ...extra });
    const fresh = (id: number, rating: number, extra = {}) => reviewRow(id, rating, `Fresh text ${id}`, { responseText: `Thank you ${id}`, responseDate: 'a month ago', ...extra });
    const report = buildReviewReport(detail({
        reviews: [...[1, 2, 3, 4, 5].map(n => fresh(n, 5)), ...Array.from({ length: 20 }, (_, i) => kept(10 + i, i < 8 ? 1 : 5))],
        totalReviews: 30, averageRating: 4.6,
        runs: [{ runId: 'run0', runAt: '2026-12-22T20:00:00.000Z', reviewCount: 25, label: 'Run 2' }],
    }));
    const reading = '5 read on December 22, 2026, 20 kept from earlier runs (last read February 16, 2026)';

    it('says how many were read now and how many earlier', () => {
        expect(describeBasis(report)).toBe('25 of 30 reviews (83.3%)');
        expect(describeReading(report)).toBe(reading);
        const mixed = buildReviewReport(detail({ reviews: [fresh(1, 5), kept(2, 5), kept(3, 5, { readAt: '2026-01-05T18:00:00.000Z' })] }));
        expect(describeReading(mixed)).toContain('last read between January 5, 2026 and February 16, 2026');
        expect(describeReading(buildReviewReport(detail()))).toBe('read on March 2, 2026');
    });

    it('bases statements about owner replies on the reviews read now', () => {
        const { overview, responses, actions, competitive } = report.analysis;
        expect(overview.responseRate).toBe(100);
        expect(responses).toMatchObject({ basis: 5, totalResponses: 5, responseRate: 100, responseRateNegative: null, unrespondedNegatives: [], keptWithoutReply: 8 });
        expect([...overview.weaknessesSummary, ...overview.riskAlerts].filter(s => /repl/i.test(s))).toEqual([]);
        expect(actions.priorityIssues.map(i => i.issue)).not.toContain('Negative reviews without a reply');
        expect(actions.suggestedResponses).toEqual([]);
        expect(actions.quickWins).toContain('Check on Google whether the 8 older negative reviews that had no reply when they were last read are still unanswered');
        expect(competitive.industryBenchmark.map(b => b.metric)).not.toContain('Response Rate');
        expect(describeReplyBasis(report)).toBe('Based on the 5 reviews read on December 22, 2026. The other 20 were last read February 16, 2026, and the owner may have replied since. 8 negative reviews among them had no reply at that time.');
        expect(describeReplyBasis(buildReviewReport(detail()))).toBeNull();
    });

    it('still reports unanswered reviews that were read now', () => {
        const open = buildReviewReport(detail({ reviews: [...Array.from({ length: 10 }, (_, i) => reviewRow(i, 1, 'Bad')), kept(50, 1)] }));
        expect(open.analysis.actions.priorityIssues.find(i => i.issue === 'Negative reviews without a reply')?.evidence).toBe('No owner reply to 10 of 10 negative reviews (1-2 stars)');
        expect(open.analysis.overview.weaknessesSummary).toContain('Owner replies to only 0% of the reviews read in this run');
    });

    it('marks them in the PDF', () => {
        const html = buildReviewReportHtml(report);
        expect(html).toContain(`<p>25 of 30 reviews (83.3%): ${reading}</p>`);
        expect(html).toContain('may have been edited, answered or removed since');
        expect(html).toContain('of the 5 reviews read in this run');
        expect(html).toContain('The other 20 were last read February 16, 2026');
        expect(html).not.toContain('Negative reviews without a reply');
        expect(html.match(/Kept from an earlier run, last read February 16, 2026\. No owner reply at that time\./g)).toHaveLength(20);
        expect(buildReviewReportHtml(buildReviewReport(detail()))).not.toMatch(/earlier run/);
    });

    it('marks them in the workbook, the CSV and the JSON', async () => {
        const workbook = await buildReviewWorkbook(report);
        const summary = workbook.getWorksheet('Executive Summary')!;
        expect(summary.getCell('A2').value).toContain(reading);
        const cells: unknown[][] = [];
        summary.eachRow(row => cells.push([1, 2, 3].map(n => row.getCell(n).value)));
        expect(cells).toContainEqual(['Read in this run', 5, '']);
        expect(cells.find(c => c[0] === 'Kept from earlier runs')?.[1]).toBe(20);
        expect(cells.find(c => c[0] === 'Response rate')?.[2]).toBe(describeReplyBasis(report));

        const [header, ...rows] = parseCsv(buildReviewCsv(report));
        const column = (name: string, row: string[]) => row[header.indexOf(name)];
        const lines = rows.map(r => [column('Read in This Run', r), column('Last Read', r), column('Shown on Google', r)]);
        expect(lines.filter(l => l[0] === 'Yes')).toEqual(Array(5).fill(['Yes', '2026-12-22', '2 months ago']));
        expect(lines.filter(l => l[0] === 'No')).toEqual(Array(20).fill(['No', '2026-02-16', '']));
        const sheet = workbook.getWorksheet('All Reviews')!;
        expect(sheet.getColumn('readNow').values.filter(v => v === 'No')).toHaveLength(20);
        expect(sheet.getColumn('lastRead').values.filter(v => v === '2026-02-16')).toHaveLength(20);

        const json = buildReviewJson(report);
        expect(json.metadata).toMatchObject({ reviewsReadInThisRun: 5, reviewsKeptFromEarlierRuns: 20, replyBasis: describeReplyBasis(report) });
        expect(json.reviews.filter(r => !r.readInThisRun).map(r => r.lastReadAt)).toEqual(Array(20).fill('2026-02-16T18:00:00.000Z'));
    });
});

describe('buildReviewReport', () => {
    const snapshots = [
        { runId: 'run0', capturedAt: '2026-01-10T00:00:00.000Z', totalReviews: 100, averageRating: 4.0, ratingDistribution: { 1: 20, 2: 0, 3: 0, 4: 20, 5: 60 }, limited: true },
        { runId: 'run1', capturedAt: '2026-03-02T00:00:00.000Z', totalReviews: 112, averageRating: 4.1, ratingDistribution: { 1: 21, 2: 0, 3: 0, 4: 20, 5: 71 }, limited: true },
    ];
    const runs = snapshots.map((s, i) => ({ runId: s.runId, runAt: s.capturedAt, reviewCount: 3, label: `Run ${i + 1}` }));

    it('compares the profile with the previous run', () => {
        const report = buildReviewReport(detail({ runs, snapshots, activeRunId: 'run1', currentRunId: 'run1', totalReviews: 112 }));
        expect(describeChange(report.change!)).toBe('+12 reviews (5★ +11, 1★ +1), average 4.00 to 4.07');
        expect(describeBasis(report)).toBe('3 of 112 reviews (2.7%)');
        expect(report.analysis.overview.averageRating).toBeCloseTo(4.07, 2);
        expect(reviewFlow(report)).toEqual({ perMonth: null, freshness: null, busiestMonth: null, weightedRating: null });
    });

    it('describes an earlier run with the figures of that time', () => {
        const report = buildReviewReport(detail({ runs, snapshots, activeRunId: 'run0', currentRunId: 'run1', totalReviews: 112, averageRating: 4.1 }));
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
