import { Page } from 'playwright-core';
import { alignWithScreen, parseListCard, rankResults, type ListCard, type MapsPayload } from './apiParser';
import { countryAt } from './countryAt';
import { openMapsPage, readListCards, type MapsSession } from './mapsPage';
import { logger } from './logger';

export interface ScrapeResult {
    name: string;
    rating?: number;
    reviews?: number;
    address?: string;
    url?: string;
    /** Organic position, from 1. */
    rank: number;
    // Enhanced fields
    category?: string;
    isSAB?: boolean; // Service Area Business
    phone?: string;
    website?: string;
    priceLevel?: string; // $, $$, $$$, $$$$, or a range such as "$20–30"

    // Deep GBP extraction fields
    cid?: string;              // Google Customer ID (decimal)
    placeId?: string;          // Google Place ID (clean "ChIJ..." form)
    allCategories?: string[];  // All categories (primary + secondary)
    attributes?: string[];     // Business attributes (wheelchair, wifi, etc.)
    hours?: string;            // Business hours (JSON string)
    photosCount?: number;      // Number of photos
    yearsInBusiness?: number;  // Years operating
    openNow?: boolean;         // Currently open
    profileCompleteness?: number; // 0-100 score
    businessProfileId?: string;   // Google Business Profile ID (up to 20 digits)

    /** Location of the business. For a service area business, the centre of its area. */
    lat?: number;
    lng?: number;
    /** A paid placement. Ads hold no organic position, so scrapeGMB leaves them out. */
    sponsored?: boolean;
}

/** Google sends results in pages of 20, which is also how deep a rank is tracked. */
const RESULT_LIMIT = 20;

/**
 * Search Google Maps from a location and return the organic results in order.
 *
 * Resolves to [] only when Google has no results for the keyword. A block, an
 * undismissable consent page or an unreadable page throws, so that a failed
 * capture is never mistaken for a business that does not rank.
 */
export async function scrapeGMB(page: Page, keyword: string, lat: number, lng: number): Promise<ScrapeResult[]> {
    await logger.debug(`[Scraper] Searching Google Maps for "${keyword}" at ${lat},${lng}`, 'SCANNER');

    const country = await countryAt(lat, lng).catch(() => null);
    const url = `https://www.google.com/maps/search/${encodeURIComponent(keyword)}/@${lat},${lng},15z/?hl=en${country ? `&gl=${country}` : ''}`;
    const session = await openMapsPage(page, url);
    try {
        const { payload } = session;
        if (payload?.kind === 'place') return payload.results;

        const cards = await waitForCards(page, payload);
        if (payload?.kind === 'list') {
            const results = alignWithScreen(await completeFirstPage(page, session, payload), cards, payload.adCids);
            await logger.debug(`[Scraper] ${results.length} results at ${lat},${lng}`, 'SCANNER');
            return results.slice(0, RESULT_LIMIT);
        }
        if (cards.length > 0) {
            await logger.warn(`[Scraper] Result data unavailable at ${lat},${lng}; reading the results from the page.`, 'SCANNER');
            return await scrapeCards(page, cards);
        }
        if (payload?.kind === 'empty' || await showsNoResults(page)) return [];

        const place = await scrapePlacePanel(page);
        if (place) return [place];
        await logger.warn(`[Scraper] Unreadable page for "${keyword}" at ${lat},${lng}: "${await page.title()}"`, 'SCANNER');
        throw new Error('Google Maps opened, but its results could not be read.');
    } finally {
        session.close();
    }
}

/** Fetch the next page when removing repeats left the first one short. */
async function completeFirstPage(page: Page, session: MapsSession, first: MapsPayload): Promise<ScrapeResult[]> {
    if (first.listed < RESULT_LIMIT || first.results.length >= RESULT_LIMIT) return first.results;
    await scrollFeed(page);
    const next = await session.nextPayload(5000);
    return rankResults([...first.results, ...(next?.results || [])]);
}

/** Result cards appear together with the data, so this only waits on a slow machine. */
async function waitForCards(page: Page, payload: MapsPayload | null): Promise<ListCard[]> {
    await page.waitForFunction(() =>
        !!document.querySelector('div[role="article"], h1.DUwDvf')
        || /Google Maps can.t find|No results found/i.test(document.body.innerText),
        undefined, { timeout: payload ? 3000 : 5000 }).catch(() => { });
    return readListCards(page);
}

async function showsNoResults(page: Page): Promise<boolean> {
    const text = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '');
    return /Google Maps can.t find|No results found/i.test(text);
}

async function scrollFeed(page: Page) {
    await page.evaluate(() => {
        const feed = document.querySelector('[role="feed"]');
        if (feed) feed.scrollTop = feed.scrollHeight;
    });
}

/** Fallback for when the data behind the list could not be read. Cards load as the list scrolls. */
async function scrapeCards(page: Page, initial: ListCard[]): Promise<ScrapeResult[]> {
    let cards = initial;
    const organic = () => rankResults(cards.filter(card => !card.sponsored).map(parseListCard));

    for (let idle = 0, steps = 0; organic().length < RESULT_LIMIT && idle < 4 && steps < 15; steps++) {
        await scrollFeed(page);
        await page.waitForTimeout(700);
        const next = await readListCards(page);
        idle = next.length > cards.length ? 0 : idle + 1;
        cards = next;
    }
    return organic().slice(0, RESULT_LIMIT);
}

/** Fallback for a search that opened a single business. */
export async function scrapePlacePanel(page: Page): Promise<ScrapeResult | null> {
    const panel = await page.evaluate(() => {
        const text = (selector: string) => document.querySelector(selector)?.textContent?.trim() || '';
        return {
            name: text('h1.DUwDvf') || text('[role="main"] h1'),
            href: window.location.href,
            category: text('button[jsaction*="category"]'),
            address: text('button[data-item-id="address"] .Io6YTe'),
            phone: text('button[data-item-id^="phone:tel:"] .Io6YTe'),
            website: (document.querySelector('a[data-item-id="authority"]') as HTMLAnchorElement | null)?.href || '',
            // Two labels here, "4.6 stars" and "992 reviews", where a result card has one.
            ratingLabel: Array.from(document.querySelectorAll('.F7nice [role="img"]'))
                .map(node => node.getAttribute('aria-label')?.trim())
                .join(' '),
        };
    });
    if (!panel.name) return null;
    const card = parseListCard({ ...panel, lines: [[panel.category, panel.address].join(' · '), panel.phone], sponsored: false });
    return { ...card, address: panel.address, isSAB: !panel.address, rank: 1 };
}
