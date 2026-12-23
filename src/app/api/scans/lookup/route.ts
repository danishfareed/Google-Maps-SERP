import { NextResponse } from 'next/server';
import { Browser } from 'playwright-core';
import { BrowserMissingError, launchChromium, getElectronLaunchDefaults, desktopUserAgent } from '@/lib/browser';
import { classifyLookup, lookupBusiness, searchBusinesses, LookupInputError } from '@/lib/mapsLookup';
import { logger } from '@/lib/logger';

const NOT_FOUND = 'No business was found. Check the link or name, or add the city to the search.';

/**
 * Find a business on Google Maps.
 *
 * { url }   a Maps link, short link, Place ID or CID, or plain text → { business, results }
 * { query } a business name → { results }
 *
 * Optional lat/lng centre a search; without them Google uses this machine's location.
 */
export async function POST(request: Request) {
    const body = await request.json().catch(() => null);
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    const query = typeof body?.query === 'string' ? body.query.trim() : '';
    if (!url && !query) {
        return NextResponse.json({ error: 'Query or URL is required' }, { status: 400 });
    }

    const near = isCoordinate(body.lat, 90) && isCoordinate(body.lng, 180) ? { lat: body.lat, lng: body.lng } : undefined;
    // A link or id pasted into the name field is looked up as what it is.
    const target = classifyLookup(url || query);
    if (target.kind === 'invalid') {
        return NextResponse.json({ error: target.reason }, { status: 400 });
    }
    if (target.kind === 'search') target.near ||= near;

    let browser: Browser | null = null;
    // The form drops a search when the user keeps typing; do not leave its browser running.
    const abandon = () => { browser?.close().catch(() => { }); };
    request.signal.addEventListener('abort', abandon);
    try {
        browser = await launchChromium({ headless: true, ...getElectronLaunchDefaults() });
        request.signal.throwIfAborted();
        const context = await browser.newContext({
            viewport: { width: 1280, height: 800 },
            userAgent: desktopUserAgent(browser),
            locale: 'en-US',
            extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' }
        });
        const page = await context.newPage();

        if (target.kind === 'search' && !url) {
            await logger.info(`Searching for business: ${target.text}`, 'API');
            return NextResponse.json({ results: await searchBusinesses(page, target.text, target.near) });
        }

        await logger.info(`Looking up business: ${url || query}`, 'API');
        const { business, results } = await lookupBusiness(page, target);
        if (!url) {
            return NextResponse.json({ results: business ? [business] : results });
        }
        if (!business) {
            return NextResponse.json({ error: NOT_FOUND, results }, { status: 404 });
        }
        await logger.debug(`Lookup result: ${business.name} at ${business.lat},${business.lng}`, 'API');
        return NextResponse.json({ business, results });
    } catch (error: any) {
        if (error instanceof LookupInputError) {
            return NextResponse.json({ error: error.message }, { status: 400 });
        }
        if (error instanceof BrowserMissingError) {
            return NextResponse.json({ error: error.message, code: 'BROWSER_MISSING' }, { status: 503 });
        }
        if (request.signal.aborted) return new NextResponse(null, { status: 499 });
        await logger.error(`Business lookup failed: ${error.message}`, 'API');
        return NextResponse.json({ error: 'Google Maps could not be searched right now. Please try again.', details: error.message }, { status: 500 });
    } finally {
        request.signal.removeEventListener('abort', abandon);
        if (browser) await browser.close().catch(() => { });
    }
}

function isCoordinate(value: unknown, limit: number): value is number {
    return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
}
