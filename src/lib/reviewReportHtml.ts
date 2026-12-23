/**
 * reviewReportHtml.ts
 *
 * The printable review report as one self-contained HTML document: no scripts, no
 * remote resources, and every value that comes from Google escaped.
 */

import { DEFAULT_BRANDING, inkColor, textColorOn, type Branding } from './branding';
import {
    countReviews, describeBasis, describeChange, describeReading, describeReplyBasis, formatPercent, formatSigned, longDate, newestFirst,
    readingCounts, reviewFlow, stars, type ReportReview, type ReviewReport
} from './reviewReport';

const LISTED_REVIEWS = 100;
const MAX_TEXT = 1200;

export const escapeHtml = (value: unknown): string => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const esc = escapeHtml;
const shorten = (text: string, max = MAX_TEXT) => text.length > max ? `${text.slice(0, max).trimEnd().toWellFormed()}...` : text;
const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

export function buildReviewReportHtml(report: ReviewReport, branding: Branding = DEFAULT_BRANDING): string {
    const { analysis, reviews } = report;
    const { overview, sentiment, ratings, responses, legitimacy, content, temporal, actions, competitive, coverage } = analysis;
    const flow = reviewFlow(report);
    const { now, kept } = readingCounts(report);
    const replyBasis = describeReplyBasis(report);
    const unanswered = newestFirst(reviews.filter(r => r.rating <= 2 && !r.responseText && !r.carriedOver), report.capturedAt);
    const flagged = reviews.filter(r => r.isLikelyFake).sort((a, b) => b.fakeScore - a.fakeScore);
    const listed = newestFirst(reviews, report.capturedAt).slice(0, LISTED_REVIEWS);

    const body = [
        header(report, branding),
        section('Key figures', tiles([
            ['Health score', `${overview.healthScore}/100`, overview.gradeLabel],
            ['Average rating', overview.averageRating.toFixed(2), report.googleRating ? `${report.googleRating.toFixed(1)} shown on Google` : ''],
            ['Replies', formatPercent(overview.responseRate), kept ? `of the ${countReviews(now)} read in this run` : `${formatPercent(responses.responseRateNegative)} of 1-2★ reviews`],
            ['Sentiment', sentiment.overallLabel, `${formatSigned(overview.sentimentScore)} on a scale of -1 to +1`],
            ['Promoter score', formatSigned(overview.netPromoterScore), 'NPS estimate from the stars'],
            ['Momentum', overview.reputationMomentum, 'last three months'],
            ['New reviews', flow.perMonth === null ? 'N/A' : `${flow.perMonth}/month`, flow.freshness === null ? 'only a selection was shown' : `freshness ${flow.freshness}/100`],
            ['Reviews to check', String(legitimacy.totalSuspicious), `trust score ${legitimacy.overallTrustScore}/100`],
        ]), true),
        section('What to do next', `<p class="lead">${esc(actions.overallRecommendation)}</p>${actions.priorityIssues.map(issue => `
            <div class="card issue"><div class="row"><strong>${esc(issue.issue)}</strong><span class="severity ${esc(issue.severity.toLowerCase())}">${esc(issue.severity)}</span></div>
            <p class="muted">${esc(issue.evidence)}</p><p>${esc(issue.suggestion)}</p></div>`).join('')}
            ${list('Quick wins', actions.quickWins)}${list('Long term', actions.longTermStrategies)}`),
        `<div class="columns">${list('Strengths', overview.strengthsSummary, 'good')}${list('Weaknesses', overview.weaknessesSummary, 'bad')}${list('Risks', overview.riskAlerts, 'warn')}</div>`,
        section('Star ratings', `${[...ratings.distribution].reverse().map(d => bar(`${d.rating} ★`, d.percentage, `${d.count.toLocaleString('en-US')} (${d.percentage}%)`, d.rating >= 4 ? 'good' : d.rating === 3 ? 'warn' : 'bad')).join('')}
            <p class="muted">${coverage?.ratingSource === 'google' ? "Google's own counts for all reviews." : `Counted from the ${reviews.length.toLocaleString('en-US')} collected reviews.`}
            ${flow.weightedRating === null ? '' : `Weighted towards recent reviews the rating is ${flow.weightedRating}. `}Trend: ${esc(ratings.improvingOrDeclining.toLowerCase())}.</p>`, true),
        reviewsOverTime(report),
        section('What customers talk about', topics(report) || '<p>Not enough written reviews to find topics.</p>'),
        section('Owner replies', (responses.totalResponses === 0 ? `<p>The owner has not replied to any of ${kept ? `the ${countReviews(now)} read in this run` : 'these reviews'}.</p>` : tiles([
            ['Replies', responses.totalResponses.toLocaleString('en-US'), `${formatPercent(responses.responseRate)} of ${kept ? `the ${countReviews(now)} read in this run` : 'reviews'}`],
            ['Response time', responses.averageResponseTime.replace(/\s*\(.*\)$/, ''), responses.averageResponseTime.match(/\((.*)\)$/)?.[1] ?? ''],
            ['Names the reviewer', formatPercent(responses.personalizedRate), 'of replies'],
            ['Repeated text', formatPercent(responses.templateDetectionRate), 'of replies reuse sentences'],
        ])) + (replyBasis ? `<p class="muted">${esc(replyBasis)}</p>` : ''), true),
        competitive.industryBenchmark.length && section('Recommended targets', `<table><thead><tr><th>Figure</th><th>This profile</th><th>Target</th><th></th></tr></thead><tbody>${competitive.industryBenchmark.map(b =>
            `<tr><td>${esc(b.metric)}</td><td>${b.yours}</td><td>${b.benchmark}</td><td class="${b.yours >= b.benchmark ? 'good' : 'bad'}">${esc(b.verdict)}</td></tr>`).join('')}</tbody></table>
            <p class="muted">Rules of thumb for a healthy profile, not measured industry averages.</p>`, true),
        flagged.length && section(`Reviews to check (${flagged.length})`, `<p class="muted">Several signals speak against these reviews. They are hints for a manual check, not proof.</p>${flagged.slice(0, 15).map(r => reviewCard(r, r.fakeReasons.join('; '))).join('')}`),
        unanswered.length && section(`Negative reviews without a reply (${unanswered.length})`, `${unanswered.slice(0, 30).map(r => reviewCard(r)).join('')}${unanswered.length > 30 ? `<p class="muted">The 30 newest are shown.</p>` : ''}`),
        listed.length && section(reviews.length > listed.length ? `Newest ${listed.length} of ${reviews.length.toLocaleString('en-US')} reviews` : `All ${many(reviews.length, 'review')}`,
            `${listed.map(r => reviewCard(r)).join('')}${reviews.length > listed.length ? '<p class="muted">The XLSX and CSV exports contain every review.</p>' : ''}`),
    ];

    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(report.businessName)} - Review report</title><style>${brandStyles(branding)}${STYLES}</style></head>
<body>${body.filter(Boolean).join('\n')}
${sender(branding)}</body></html>`;
}

const brandStyles = ({ color }: Branding) =>
    `:root { --brand: ${color}; --on-brand: rgb(${textColorOn(color)}); --brand-ink: rgb(${inkColor(color)}); }`;

const sender = ({ companyName, supportEmail }: Branding) =>
    `<p class="muted sender">${[`Report by ${companyName}`, supportEmail].filter(Boolean).map(esc).join(' · ')}</p>`;

function header(report: ReviewReport, { companyName, logo }: Branding): string {
    const { coverage } = report.analysis;
    return `<header>${logo ? `<img src="${esc(logo)}" alt="${esc(companyName)}">` : ''}<p class="kicker">${esc(companyName)} · Google review report</p><h1 dir="auto">${esc(report.businessName)}</h1>
        <p>${esc(describeBasis(report))}${readingCounts(report).kept ? ':' : ','} ${esc(describeReading(report))}</p>
        ${report.change ? `<p>Since ${esc(longDate(report.change.since))}: ${esc(describeChange(report.change))}</p>` : ''}
        ${coverage?.isPartial ? '<p class="notice">Only part of the reviews could be collected. Treat topics, sentiment and trends as a sample.</p>' : ''}
        ${coverage?.kept ? '<p class="notice">Reviews kept from earlier runs may have been edited, answered or removed since they were last read. They are marked below.</p>' : ''}
        ${coverage?.confidence === 'LOW' ? '<p class="notice">Fewer than ten reviews: the figures are a first impression only.</p>' : ''}</header>`;
}

const section = (title: string, content: string, keep = false) => `<section${keep ? ' class="keep"' : ''}><h2>${esc(title)}</h2>${content}</section>`;

const tiles = (items: [string, string, string][]) =>
    `<div class="tiles">${items.map(([label, value, note]) => `<div class="tile"><span>${esc(label)}</span><strong>${esc(value)}</strong><em>${esc(note)}</em></div>`).join('')}</div>`;

const list = (title: string, items: string[], tone = '') =>
    items.length ? `<div class="card ${tone}"><h3>${esc(title)}</h3><ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>` : '';

const bar = (label: string, percentage: number, value: string, tone = '') =>
    `<div class="bar"><span>${esc(label)}</span><i><b class="${tone}" style="width:${Math.max(0, Math.min(100, percentage)).toFixed(1)}%"></b></i><span>${esc(value)}</span></div>`;

const themes = (title: string, items: { theme: string; count: number; examples: string[] }[], tone: string) =>
    items.length ? `<div class="card ${tone}"><h3>${esc(title)}</h3>${items.slice(0, 6).map(t => `<p><strong>${esc(t.theme)}</strong> (${t.count})${t.examples[0] ? `<br><q dir="auto">${esc(t.examples[0])}</q>` : ''}</p>`).join('')}</div>` : '';

const chips = (title: string, items: [string, string][]) =>
    items.length ? `<h3>${esc(title)}</h3><p class="chips">${items.map(([text, tone]) => `<span class="${tone === 'positive' ? 'good' : tone === 'negative' ? 'bad' : ''}">${esc(text)}</span>`).join(' ')}</p>` : '';

function topics({ analysis: { content, sentiment }, topics: listed }: ReviewReport): string {
    const found = themes('Praise', content.praiseThemes, 'good') + themes('Criticism', content.complaintThemes, 'bad');
    return [
        found && `<div class="columns">${found}</div>`,
        sentiment.aspectSentiments.length > 0 && `<table><thead><tr><th>Aspect</th><th>Positive</th><th>Negative</th><th>Neutral</th></tr></thead><tbody>${sentiment.aspectSentiments.map(a =>
            `<tr><td>${esc(a.aspect)}</td><td>${a.positive}</td><td>${a.negative}</td><td>${a.neutral}</td></tr>`).join('')}</tbody></table>`,
        chips('Keywords', content.topKeywords.slice(0, 24).map(k => [`${k.word} ${k.count}`, k.sentiment])),
        chips('People mentioned', (content.staffMentions ?? []).map(s => [`${s.name}: ${many(s.count, 'review')}, ${s.avgRating}★`, 'neutral'])),
        chips('Topics listed by Google', listed.slice(0, 12).map(t => [`${t.label} ${t.count}`, 'neutral'])),
    ].filter(Boolean).join('');
}

function reviewsOverTime({ analysis: { temporal, coverage } }: ReviewReport): string {
    const months = temporal.reviewsPerMonth;
    const years = temporal.reviewsPerYear ?? [];
    if (!months.length && !years.length) return '';
    const row = (max: number) => (period: string, count: number, rating?: number | null, note = '') =>
        bar(period, max ? (count / max) * 100 : 0, `${count}${rating != null ? `, ${rating.toFixed(1)}★` : ''}${note}`);
    const monthRow = row(Math.max(...months.map(m => m.count), 1));
    const yearRow = row(Math.max(...years.map(y => y.count), 1));
    return section('Reviews over time', `<div class="columns">
        ${months.length ? `<div><h3>By month</h3>${months.map(m => monthRow(m.month, m.count, m.avgRating, m.incomplete ? ' *' : '')).join('')}</div>` : ''}
        ${years.length > 1 ? `<div><h3>By year</h3>${years.map(y => yearRow(y.period, y.count, y.avgRating)).join('')}</div>` : ''}</div>
        <p class="muted">${months.some(m => m.incomplete) ? '* The collected reviews end in this month, so its count is a minimum. ' : ''}${coverage?.isSelection ? 'Google showed only a selection of the reviews, so the counts say nothing about the real volume.' : ''}</p>`, true);
}

function reviewCard(review: ReportReview, note = ''): string {
    return `<article class="card"><div class="row"><strong dir="auto">${esc(review.reviewerName)}</strong><span><span class="stars">${stars(review.rating)}</span> ${esc(review.publishedDate ?? '')}</span></div>
        ${review.text ? `<p dir="auto">${esc(shorten(review.text))}</p>` : '<p class="muted">Stars only, no text</p>'}
        ${note ? `<p class="muted">${esc(note)}</p>` : ''}
        ${review.carriedOver ? `<p class="muted">Kept from an earlier run${review.readAt ? `, last read ${esc(longDate(review.readAt))}` : ''}${review.responseText ? '' : '. No owner reply at that time.'}</p>` : ''}
        ${review.responseText ? `<blockquote dir="auto"><strong>Owner reply:</strong> ${esc(shorten(review.responseText))}</blockquote>` : ''}</article>`;
}

const STYLES = `
@page { size: A4; margin: 14mm 13mm 16mm; }
* { box-sizing: border-box; margin: 0; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font: 10.5px/1.5 -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", "Noto Sans Arabic", "Noto Sans CJK SC", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif; color: #1f2937; }
p, li, q, td, strong, span, blockquote { overflow-wrap: anywhere; }
header { background: var(--brand); color: var(--on-brand); padding: 20px 22px; border-radius: 10px; margin-bottom: 18px; }
header::after { content: ""; display: block; clear: both; }
header img { float: right; max-width: 190px; max-height: 60px; margin: 0 0 8px 16px; padding: 6px 9px; background: #fff; border-radius: 6px; }
.sender { margin-top: 14px; text-align: center; }
h1 { font-size: 24px; line-height: 1.25; margin: 2px 0 4px; }
.kicker { text-transform: uppercase; letter-spacing: .08em; font-size: 9px; opacity: .8; }
.notice { margin-top: 8px; padding: 6px 10px; background: rgba(255,255,255,.16); border-radius: 6px; }
section { margin-bottom: 18px; }
.keep { break-inside: avoid; }
h2 { font-size: 14px; color: var(--brand-ink); border-bottom: 1.5px solid color-mix(in srgb, var(--brand) 25%, white); padding-bottom: 4px; margin-bottom: 9px; break-after: avoid; }
h3 { font-size: 11px; margin: 8px 0 4px; break-after: avoid; }
.lead { font-weight: 600; margin-bottom: 8px; }
.muted { color: #6b7280; }
.tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.tiles + .muted { margin-top: 6px; }
.tile { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 10px; break-inside: avoid; }
.tile span, .tile em { display: block; font-size: 9px; color: #6b7280; font-style: normal; }
.tile strong { display: block; font-size: 15px; line-height: 1.35; }
.columns { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 10px; margin-bottom: 12px; }
.card { border: 1px solid #e5e7eb; border-radius: 8px; padding: 9px 11px; margin-bottom: 7px; break-inside: avoid; }
.card h3 { margin-top: 0; }
.card.good { background: #ecfdf5; border-color: #a7f3d0; }
.card.bad { background: #fef2f2; border-color: #fecaca; }
.card.warn { background: #fffbeb; border-color: #fde68a; }
.card q { color: #4b5563; font-size: 9.5px; }
.card p + p { margin-top: 3px; }
ul { padding-left: 15px; }
.row { display: flex; justify-content: space-between; gap: 10px; }
.row > :last-child { flex-shrink: 0; color: #6b7280; }
.stars { color: #d97706; letter-spacing: 1px; }
.severity { font-size: 8.5px; font-weight: 700; padding: 2px 7px; border-radius: 9px; background: #e5e7eb; height: fit-content; }
.row > .severity.critical, .row > .severity.urgent, .row > .severity.high { background: #fee2e2; color: #991b1b; }
.row > .severity.medium { background: #fef3c7; color: #92400e; }
.bar { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; break-inside: avoid; }
.bar > span:first-child { width: 74px; flex-shrink: 0; }
.bar > span:last-child { width: 86px; flex-shrink: 0; text-align: right; }
.bar i { flex: 1; height: 9px; background: #f3f4f6; border-radius: 5px; overflow: hidden; }
.bar b { display: block; height: 100%; background: var(--brand-ink); }
.bar b.good { background: #10b981; } .bar b.warn { background: #f59e0b; } .bar b.bad { background: #ef4444; }
table { width: 100%; border-collapse: collapse; margin: 6px 0; }
th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #e5e7eb; }
th { color: #6b7280; font-size: 9px; }
tr { break-inside: avoid; }
td.good { color: #047857; } td.bad { color: #b91c1c; }
.chips span { display: inline-block; padding: 1px 8px; margin: 0 2px 4px 0; border-radius: 9px; background: #f3f4f6; }
.chips span.good { background: #d1fae5; color: #065f46; } .chips span.bad { background: #fee2e2; color: #991b1b; }
blockquote { margin-top: 5px; padding: 5px 9px; background: #f9fafb; border-inline-start: 3px solid var(--brand); border-radius: 4px; }
`;
