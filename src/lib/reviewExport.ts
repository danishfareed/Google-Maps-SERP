/**
 * reviewExport.ts
 *
 * Review report as XLSX, CSV, JSON and PDF. The build* functions are pure, the export*
 * functions save the result as a file from the browser.
 */

import { loadBranding } from './branding';
import type { Workbook, Worksheet } from 'exceljs';
import { isoDay } from './exportReport';
import {
    describeChange, describeReading, describeReplyBasis, lastReadAt, longDate, newestFirst, readingCounts, reviewDate, reviewFlow, type ReportReview, type ReviewReport
} from './reviewReport';

const EXCEL_CELL_LIMIT = 32_767;
const VIOLET = 'FF6D28D9';

// ============================================================
// CELL SAFETY
// ============================================================

/** Characters that XML cannot carry, and texts longer than Excel accepts. */
export function excelText(value: string | null | undefined): string {
    const clean = (value || '').toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
    return clean.length <= EXCEL_CELL_LIMIT ? clean : `${clean.slice(0, EXCEL_CELL_LIMIT - 20).toWellFormed()}... [shortened]`;
}

/** Quoted when needed. Texts that a spreadsheet would run as a formula get a leading apostrophe. */
export function csvCell(value: string | number | null | undefined): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return String(value);
    const text = /^\s*[=+\-@\t\r＝＋－＠]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// ============================================================
// XLSX
// ============================================================

export async function buildReviewWorkbook(report: ReviewReport): Promise<Workbook> {
    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'GBP Rank Tracker';
    workbook.created = new Date();

    addSummarySheet(workbook, report);
    addReviewsSheet(workbook, report);
    addInsightsSheet(workbook, report);
    addActionsSheet(workbook, report);
    addFlaggedSheet(workbook, report);
    addTrendsSheet(workbook, report);
    return workbook;
}

function addSummarySheet(workbook: Workbook, report: ReviewReport) {
    const { overview, ratings, sentiment, responses, legitimacy, temporal, coverage } = report.analysis;
    const flow = reviewFlow(report);
    const { now, kept } = readingCounts(report);
    const replyBasis = describeReplyBasis(report) ?? undefined;
    const sheet = workbook.addWorksheet('Executive Summary');
    sheet.columns = [{ width: 38 }, { width: 30 }, { width: 70 }];

    sheet.addRow([excelText(`${report.businessName}: Google review report`)]).font = { bold: true, size: 16, color: { argb: VIOLET } };
    sheet.addRow([`Reviews${kept ? ':' : ''} ${describeReading(report)}. Exported on ${longDate(new Date().toISOString())}.`]).font = { color: { argb: 'FF6B7280' } };

    const section = (title: string) => {
        sheet.addRow([]);
        const row = sheet.addRow([title]);
        row.font = { bold: true, size: 12, color: { argb: VIOLET } };
        row.getCell(1).fill = row.getCell(2).fill = row.getCell(3).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F3FF' } };
    };
    const metric = (label: string, value: string | number | null | undefined, format?: string, note?: string) => {
        const row = sheet.addRow([label, value ?? 'N/A', note ?? '']);
        row.getCell(1).font = { bold: true };
        row.getCell(2).alignment = { horizontal: 'left' };
        row.getCell(3).font = { color: { argb: 'FF6B7280' } };
        if (format && typeof value === 'number') row.getCell(2).numFmt = format;
    };
    const PERCENT = '0.0"%"';
    const OF_100 = '0"/100"';

    section('Data basis');
    metric('Reviews on Google', report.googleTotal, undefined, report.googleTotal === null ? 'Not recorded for this run.'
        : kept && report.googleTotal < now + kept ? 'Fewer than in this report, so some have been removed from Google.' : undefined);
    metric('Reviews in this report', now + kept);
    if (kept) {
        metric('Read in this run', now);
        metric('Kept from earlier runs', kept, undefined, 'They may have been edited, answered or removed since. The sheet "All Reviews" shows when each was last read.');
    }
    metric('Coverage', coverage?.percentage, PERCENT, coverage?.isPartial ? 'Only part of the reviews could be collected. Treat topics, sentiment and trends as a sample.' : undefined);
    if (coverage?.ratingSource === 'google') metric('Star figures', "Google's own counts", undefined, 'Cover all reviews, not only the collected ones.');
    if (coverage?.duplicatesRemoved) metric('Duplicates left out', coverage.duplicatesRemoved);
    if (coverage?.unreadableRemoved) metric('Unreadable rows left out', coverage.unreadableRemoved);

    section('Overview');
    metric('Rating on Google', report.googleRating, '0.0');
    metric('Average rating', overview.averageRating, '0.00');
    if (report.change) metric('Change since the previous run', describeChange(report.change), undefined, `Google profile on ${new Date(report.change.since).toLocaleDateString()} compared with this run.`);
    metric('Health score', overview.healthScore, OF_100, 'Combines rating, sentiment, reply rate, authenticity and promoters.');
    metric('Grade', overview.gradeLabel);
    metric('Net Promoter Score (estimate)', overview.netPromoterScore, undefined, '5★ minus 1-3★ reviews, in percent of all reviews.');
    metric('Customer satisfaction index', overview.customerSatisfactionIndex, OF_100, 'All 1★ = 0, all 5★ = 100.');
    metric('Response rate', overview.responseRate, PERCENT, replyBasis);
    metric('Suspicious reviews', overview.fakeReviewPercentage, PERCENT);
    metric('Momentum', overview.reputationMomentum, undefined, 'Last three months compared with before.');
    metric('Average sentiment', overview.sentimentScore, '0.000', 'From -1 to +1.');

    section('Ratings');
    [...ratings.distribution].reverse().forEach(d => metric(`${d.rating}★ reviews`, d.count, undefined, `${d.percentage}%`));
    metric('Trend', ratings.improvingOrDeclining);
    metric('Recent average minus overall', ratings.recentVsOverallDelta, '+0.00;-0.00;0.00');
    metric('Recency-weighted rating', flow.weightedRating, '0.00', 'A review loses half its weight every 12 months.');
    metric('Bayesian average', ratings.bayesianAverage, '0.00', 'Corrected for small numbers of reviews.');
    metric('New reviews per month', flow.perMonth, '0.0');

    section('Sentiment');
    metric('Overall', sentiment.overallLabel);
    metric('Positive reviews', sentiment.positiveCount);
    metric('Mixed reviews', sentiment.mixedCount);
    metric('Neutral reviews', sentiment.neutralCount);
    metric('Negative reviews', sentiment.negativeCount);
    metric('Text agrees with stars', sentiment.ratingTextAlignment, '0"%"');
    metric('Text contradicts stars', sentiment.sarcasmSuspectCount);

    section('Owner replies');
    metric('Replies', responses.totalResponses, undefined, replyBasis);
    metric('Response rate, 1-2★ reviews', responses.responseRateNegative, PERCENT);
    metric('Response rate, 4-5★ reviews', responses.responseRatePositive, PERCENT);
    metric('Response time', responses.averageResponseTime);
    metric('Average reply length (characters)', responses.averageResponseLength);
    metric('Replies built from repeated sentences', responses.templateDetectionRate, PERCENT);
    metric('Replies that name the reviewer', responses.personalizedRate, PERCENT);
    metric('Empathy in replies to criticism', responses.empathyScore, '0"%"');

    section('Authenticity');
    metric('Trust score', legitimacy.overallTrustScore, OF_100);
    metric('Reviews to check', legitimacy.totalSuspicious);
    metric('Accounts with a single review', legitimacy.oneReviewPercentage, PERCENT);
    metric('Stars without text', legitimacy.ratingOnlyPercentage, PERCENT);
    metric('Texts posted by several reviewers', legitimacy.duplicateContentCount);

    section('Activity');
    metric('Busiest month', flow.busiestMonth);
    metric('Volume trend', temporal.recentTrend);
    metric('Freshness of the newest reviews', flow.freshness, OF_100);
    if (temporal.seasonalPattern) metric('Season', temporal.seasonalPattern);
}

/** Google did not show the age of a kept review in this run; the one on it is calculated. */
const shownAge = (r: ReportReview) => r.carriedOver ? null : r.publishedDate;

function lastReadDay(review: ReportReview, report: ReviewReport): string {
    const readAt = lastReadAt(review, report.capturedAt);
    return readAt ? isoDay(new Date(readAt)) : 'Unknown';
}

function addReviewsSheet(workbook: Workbook, report: ReviewReport) {
    const sheet = workbook.addWorksheet('All Reviews', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
        { header: 'Reviewer', key: 'name', width: 24 },
        { header: 'Rating', key: 'rating', width: 8 },
        { header: 'Review Text', key: 'text', width: 70 },
        { header: 'Date', key: 'date', width: 12, style: { numFmt: 'yyyy-mm-dd' } },
        { header: 'Date Precision', key: 'precision', width: 14 },
        { header: 'Shown on Google', key: 'published', width: 18 },
        { header: 'Read in This Run', key: 'readNow', width: 16 },
        { header: 'Last Read', key: 'lastRead', width: 12 },
        { header: 'Sentiment', key: 'sentiment', width: 12 },
        { header: 'Sentiment Score', key: 'sentimentScore', width: 15 },
        { header: 'Suspicion Score', key: 'fakeScore', width: 15 },
        { header: 'Flagged', key: 'flagged', width: 9 },
        { header: 'Owner Reply', key: 'response', width: 60 },
        { header: 'Reply Date', key: 'responseDate', width: 16 },
        { header: 'Reviewer Reviews', key: 'reviewCount', width: 16 },
        { header: 'Reviewer Photos', key: 'photoCount', width: 16 },
        { header: 'Reviewer Profile', key: 'url', width: 40 },
    ];
    styleHeader(sheet, VIOLET);

    newestFirst(report.reviews, report.capturedAt).forEach(r => {
        const dated = reviewDate(r, report.capturedAt);
        const row = sheet.addRow({
            name: excelText(r.reviewerName), rating: r.rating, text: excelText(r.text),
            date: dated?.date ?? null, precision: dated?.precision ?? '', published: shownAge(r) ?? '',
            readNow: r.carriedOver ? 'No' : 'Yes', lastRead: lastReadDay(r, report),
            sentiment: r.sentimentLabel, sentimentScore: r.sentimentScore,
            fakeScore: r.fakeScore, flagged: r.isLikelyFake ? 'Yes' : 'No',
            response: excelText(r.responseText), responseDate: r.responseDate ?? '',
            reviewCount: r.reviewCount ?? null, photoCount: r.photoCount ?? null, url: excelText(r.reviewerUrl),
        });
        row.alignment = { vertical: 'top' };
        row.getCell('text').alignment = row.getCell('response').alignment = { vertical: 'top', wrapText: true };
        row.getCell('rating').font = { bold: true, color: { argb: r.rating >= 4 ? 'FF059669' : r.rating <= 2 ? 'FFDC2626' : 'FFB45309' } };
        if (r.isLikelyFake) row.getCell('flagged').font = { bold: true, color: { argb: 'FFDC2626' } };
    });
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
}

function addInsightsSheet(workbook: Workbook, { analysis, topics }: ReviewReport) {
    const { overview, content, sentiment } = analysis;
    const sheet = workbook.addWorksheet('Insights', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
        { header: 'Category', key: 'category', width: 22 },
        { header: 'Item', key: 'item', width: 60 },
        { header: 'Reviews', key: 'count', width: 10 },
        { header: 'Detail', key: 'detail', width: 80 },
    ];
    styleHeader(sheet, 'FF059669');
    const add = (category: string, item: string, count?: number, detail?: string) => {
        sheet.addRow({ category, item: excelText(item), count, detail: excelText(detail) }).alignment = { vertical: 'top', wrapText: true };
    };

    overview.strengthsSummary.forEach(s => add('Strength', s));
    overview.weaknessesSummary.forEach(s => add('Weakness', s));
    overview.riskAlerts.forEach(s => add('Risk', s));
    content.praiseThemes.forEach(t => add('Praise', t.theme, t.count, t.examples[0]));
    content.complaintThemes.forEach(t => add('Complaint', t.theme, t.count, t.examples[0]));
    sentiment.aspectSentiments.forEach(a => add('Aspect', a.aspect, a.positive + a.negative + a.neutral, `${a.positive} positive, ${a.negative} negative, ${a.neutral} neutral`));
    content.staffMentions?.forEach(s => add('Person mentioned', s.name, s.count, `Average ${s.avgRating}★`));
    content.servicesMentioned.forEach(s => add('Service', s.service, s.count, s.sentiment));
    topics.forEach(t => add('Topic listed by Google', t.label, t.count));
    content.topKeywords.forEach(k => add('Keyword', k.word, k.count, k.sentiment));
    content.topPhrases.forEach(p => add('Phrase', p.phrase, p.count));
}

function addActionsSheet(workbook: Workbook, { analysis: { actions } }: ReviewReport) {
    const sheet = workbook.addWorksheet('Action Items', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
        { header: 'Priority', key: 'severity', width: 14 },
        { header: 'Issue', key: 'issue', width: 45 },
        { header: 'Evidence', key: 'evidence', width: 55 },
        { header: 'Suggestion', key: 'suggestion', width: 80 },
    ];
    styleHeader(sheet, 'FFDC2626');
    const add = (severity: string, issue: string, evidence = '', suggestion = '') => {
        sheet.addRow({ severity, issue: excelText(issue), evidence: excelText(evidence), suggestion: excelText(suggestion) }).alignment = { vertical: 'top', wrapText: true };
    };

    actions.priorityIssues.forEach(i => add(i.severity, i.issue, i.evidence, i.suggestion));
    actions.recommendedActions.forEach(a => add(a.priority, a.action, '', a.impact));
    actions.quickWins.forEach(w => add('Quick win', w));
    actions.longTermStrategies.forEach(s => add('Long term', s));
    actions.suggestedResponses.forEach(s => add('Reply draft', `Reply to ${s.reviewerName} (${s.rating}★)`, s.reviewText, s.suggestedResponse));
}

function addFlaggedSheet(workbook: Workbook, report: ReviewReport) {
    const flagged = report.reviews.filter(r => r.isLikelyFake).sort((a, b) => b.fakeScore - a.fakeScore);
    if (!flagged.length) return;
    const sheet = workbook.addWorksheet('Flagged Reviews', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
        { header: 'Reviewer', key: 'name', width: 24 },
        { header: 'Rating', key: 'rating', width: 8 },
        { header: 'Review Text', key: 'text', width: 60 },
        { header: 'Suspicion Score', key: 'score', width: 15 },
        { header: 'Signals', key: 'reasons', width: 70 },
        { header: 'Reviewer Profile', key: 'url', width: 40 },
    ];
    styleHeader(sheet, 'FFB45309');
    flagged.forEach(r => {
        sheet.addRow({
            name: excelText(r.reviewerName), rating: r.rating, text: excelText(r.text) || '(no text)', score: r.fakeScore,
            reasons: r.fakeReasons.join('; '), url: excelText(r.reviewerUrl),
        }).alignment = { vertical: 'top', wrapText: true };
    });
}

function addTrendsSheet(workbook: Workbook, { analysis: { temporal } }: ReviewReport) {
    if (!temporal.reviewsPerMonth.length && !temporal.reviewsPerYear?.length) return;
    const sheet = workbook.addWorksheet('Monthly Trends', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
        { header: 'Period', key: 'period', width: 18 },
        { header: 'Reviews', key: 'count', width: 10 },
        { header: 'Average Rating', key: 'rating', width: 15, style: { numFmt: '0.00' } },
        { header: 'Note', key: 'note', width: 60 },
    ];
    styleHeader(sheet, 'FF4F46E5');
    temporal.reviewsPerMonth.forEach(m => sheet.addRow({ period: m.month, count: m.count, rating: m.avgRating ?? null, note: m.incomplete ? 'Incomplete: the collected reviews end in this month' : '' }));
    sheet.addRow({});
    temporal.reviewsPerYear?.forEach(y => sheet.addRow({ period: y.period, count: y.count, rating: y.avgRating }));
}

function styleHeader(sheet: Worksheet, color: string) {
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
}

// ============================================================
// CSV & JSON
// ============================================================

export function buildReviewCsv(report: ReviewReport): string {
    const columns: [string, (r: ReportReview) => string | number | null | undefined][] = [
        ['Reviewer', r => r.reviewerName],
        ['Rating', r => r.rating],
        ['Review Text', r => r.text],
        ['Date', r => reviewDate(r, report.capturedAt)?.date.toISOString().slice(0, 10)],
        ['Date Precision', r => reviewDate(r, report.capturedAt)?.precision],
        ['Shown on Google', shownAge],
        ['Read in This Run', r => r.carriedOver ? 'No' : 'Yes'],
        ['Last Read', r => lastReadDay(r, report)],
        ['Sentiment', r => r.sentimentLabel],
        ['Sentiment Score', r => r.sentimentScore],
        ['Suspicion Score', r => r.fakeScore],
        ['Flagged', r => r.isLikelyFake ? 'Yes' : 'No'],
        ['Signals', r => r.fakeReasons.join('; ')],
        ['Owner Reply', r => r.responseText],
        ['Reply Date', r => r.responseDate],
        ['Reviewer Reviews', r => r.reviewCount],
        ['Reviewer Photos', r => r.photoCount],
        ['Reviewer Profile', r => r.reviewerUrl],
    ];
    const lines = [columns.map(([header]) => header).join(',')];
    newestFirst(report.reviews, report.capturedAt).forEach(r => lines.push(columns.map(([, value]) => csvCell(value(r))).join(',')));
    // The byte order mark makes Excel read the file as UTF-8
    return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildReviewJson(report: ReviewReport) {
    const { coverage, ...metrics } = report.analysis;
    const { now, kept } = readingCounts(report);
    return {
        metadata: {
            businessName: report.businessName,
            businessUrl: report.businessUrl,
            totalReviews: report.googleTotal,
            averageRating: report.googleRating,
            reviewsReadInThisRun: now,
            reviewsKeptFromEarlierRuns: kept,
            replyBasis: describeReplyBasis(report),
            analysisDate: report.capturedAt,
            exportDate: new Date().toISOString(),
            generatedBy: 'GBP Rank Tracker',
        },
        coverage,
        profileChange: report.change,
        metrics,
        googleTopics: report.topics,
        reviews: newestFirst(report.reviews, report.capturedAt).map(r => {
            const dated = reviewDate(r, report.capturedAt);
            return {
                reviewerName: r.reviewerName,
                reviewerUrl: r.reviewerUrl ?? null,
                reviewImage: r.reviewImage ?? null,
                rating: r.rating,
                text: r.text ?? null,
                publishedDate: r.publishedDate ?? null,
                date: dated?.date.toISOString() ?? null,
                datePrecision: dated?.precision ?? null,
                readInThisRun: !r.carriedOver,
                lastReadAt: lastReadAt(r, report.capturedAt),
                responseText: r.responseText ?? null,
                responseDate: r.responseDate ?? null,
                sentimentLabel: r.sentimentLabel,
                sentimentScore: r.sentimentScore,
                isLikelyFake: r.isLikelyFake,
                fakeScore: r.fakeScore,
                fakeReasons: r.fakeReasons,
                reviewCount: r.reviewCount ?? null,
                photoCount: r.photoCount ?? null,
            };
        }),
    };
}

// ============================================================
// SAVING
// ============================================================

/** Keeps letters of every script, so a Japanese or Arabic name stays recognisable. */
export function reportFileName(report: ReviewReport, extension: string): string {
    const name = report.businessName.replace(/[^\p{L}\p{M}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 80).toWellFormed() || 'reviews';
    return `${name}_reviews_${isoDay(new Date(report.capturedAt))}.${extension}`;
}

export async function exportReviewsToXLSX(report: ReviewReport) {
    const buffer = await (await buildReviewWorkbook(report)).xlsx.writeBuffer();
    save(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), reportFileName(report, 'xlsx'));
}

export function exportReviewsToCSV(report: ReviewReport) {
    save(new Blob([buildReviewCsv(report)], { type: 'text/csv;charset=utf-8' }), reportFileName(report, 'csv'));
}

export function exportReviewsToJSON(report: ReviewReport) {
    save(new Blob([JSON.stringify(buildReviewJson(report), null, 2)], { type: 'application/json' }), reportFileName(report, 'json'));
}

/**
 * The PDF is printed by the browser engine of the app, which knows every script and
 * emoji the system has fonts for. If that engine is not available the print dialog of
 * this window takes over ("Save as PDF").
 */
export async function exportReviewsToPDF(report: ReviewReport, runId?: string | null) {
    const query = runId ? `?runId=${encodeURIComponent(runId)}` : '';
    const response = await fetch(`/api/reviews/${report.id}/report${query}`).catch(() => null);
    if (response?.ok) return save(await response.blob(), reportFileName(report, 'pdf'));

    const [{ buildReviewReportHtml }, branding] = await Promise.all([import('./reviewReportHtml'), loadBranding()]);
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
    frame.srcdoc = buildReviewReportHtml(report, branding);
    await new Promise(resolve => { frame.onload = resolve; document.body.appendChild(frame); });
    frame.contentWindow!.onafterprint = () => frame.remove();
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
}

function save(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

