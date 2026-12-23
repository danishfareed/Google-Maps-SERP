import { NextResponse } from 'next/server';
import { BrowserMissingError } from '@/lib/browser';
import { logger } from '@/lib/logger';
import { InvalidBusinessUrlError } from '@/lib/reviewParse';
import { previewGoogleBusiness, ReviewScrapeError } from '@/lib/reviewScraper';

/**
 * Name, rating and review count for the confirmation step, before any
 * reviews are collected.
 */
export async function POST(req: Request) {
    try {
        const body = await req.json().catch(() => null);
        return NextResponse.json(await previewGoogleBusiness(body?.url, req.signal));
    } catch (error: any) {
        if (error instanceof InvalidBusinessUrlError) {
            return NextResponse.json({ error: error.message }, { status: 400 });
        }
        if (error instanceof ReviewScrapeError) {
            const status = error.code === 'BLOCKED' || error.code === 'OFFLINE' ? 503 : error.code === 'TIMEOUT' ? 504 : 422;
            return NextResponse.json({ error: error.message }, { status });
        }
        if (error instanceof BrowserMissingError) {
            return NextResponse.json({ error: error.message, code: 'BROWSER_MISSING' }, { status: 503 });
        }
        logger.error(`Business preview failed: ${error.message}`, 'REVIEWS');
        return NextResponse.json(
            { error: 'Failed to preview business. Please check the URL and try again.', details: error.message },
            { status: 500 }
        );
    }
}
