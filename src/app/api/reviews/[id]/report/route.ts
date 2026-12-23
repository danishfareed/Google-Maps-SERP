import { NextResponse } from 'next/server';
import { toBranding, type Branding } from '@/lib/branding';
import { BrowserMissingError, getElectronLaunchDefaults, launchChromium } from '@/lib/browser';
import { logger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import { reportFileName } from '@/lib/reviewExport';
import { buildReviewReport } from '@/lib/reviewReport';
import { buildReviewReportHtml, escapeHtml } from '@/lib/reviewReportHtml';
import { GET as getAnalysis } from '../route';

export const maxDuration = 120;

/** The review report of a run (?runId=, latest by default) as a PDF file. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
    try {
        const response = await getAnalysis(new Request(new URL(`?${runQuery(req)}`, req.url)), context);
        if (!response.ok) return response;
        const detail = await response.json();
        if (!detail.reviews?.length) {
            return NextResponse.json({ error: 'There are no reviews to report on yet' }, { status: 409 });
        }

        const report = buildReviewReport(detail);
        const branding = await readBranding();
        const pdf = await printToPdf(buildReviewReportHtml(report, branding), report.businessName, branding);
        return new Response(new Uint8Array(pdf), {
            headers: {
                'Content-Type': 'application/pdf',
                'Content-Disposition': `attachment; filename="reviews.pdf"; filename*=UTF-8''${encodeURIComponent(reportFileName(report, 'pdf'))}`,
            },
        });
    } catch (error: any) {
        if (error instanceof BrowserMissingError) {
            return NextResponse.json({ error: error.message, code: 'BROWSER_MISSING' }, { status: 503 });
        }
        logger.error('Review report PDF error', 'REVIEWS', { error: error.message });
        return NextResponse.json({ error: 'Failed to create the PDF', details: error.message }, { status: 500 });
    }
}

/** Only the run is taken over: a page of the reviews would make a wrong report. */
function runQuery(req: Request): string {
    const runId = new URL(req.url).searchParams.get('runId');
    return runId ? new URLSearchParams({ runId }).toString() : '';
}

async function readBranding(): Promise<Branding> {
    const rows = await prisma.globalSetting.findMany({ where: { key: { startsWith: 'wl_' } } });
    return toBranding(Object.fromEntries(rows.map(row => [row.key, row.value])));
}

/** The document contains text written by strangers, so it runs no scripts and has no network. */
async function printToPdf(html: string, title: string, { companyName, supportEmail }: Branding): Promise<Buffer> {
    const browser = await launchChromium({ headless: true, ...getElectronLaunchDefaults() });
    try {
        const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
        const page = await context.newPage();
        await page.setContent(html, { waitUntil: 'load', timeout: 30_000 });
        return await page.pdf({
            preferCSSPageSize: true,
            printBackground: true,
            displayHeaderFooter: true,
            headerTemplate: '<span></span>',
            footerTemplate: `<div style="width:100%;padding:0 13mm;font:8px Arial,sans-serif;color:#9ca3af;display:flex;justify-content:space-between">
                <span>${escapeHtml(title)}</span><span>${[companyName, supportEmail].filter(Boolean).map(escapeHtml).join(' · ')}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
        });
    } finally {
        await browser.close();
    }
}
