/**
 * Opens a Google Maps page and hands back the data Google sent to fill it.
 * Shared by the rank scraper and the business lookup.
 */

import type { Page, Response } from 'playwright-core';
import { parseMapsPayload, type ListCard, type MapsPayload } from './apiParser';

const NAVIGATION_TIMEOUT = 30_000;
const PAYLOAD_TIMEOUT = 20_000;
const POLL_INTERVAL = 400;
const ANSWER_GRACE = 5000;
const CARD_GRACE = 2000;
const CARD = 'div[role="article"]';

export interface MapsSession {
    /** The first result set, or null when the page loaded but sent nothing readable. */
    payload: MapsPayload | null;
    /** The next result set to arrive (after scrolling), or null when none comes. */
    nextPayload(timeoutMs: number): Promise<MapsPayload | null>;
    close(): void;
}

/** Google refused to answer. The wording is what the scanner looks for before it changes proxy. */
function blockedError(detail: string): Error {
    return new Error(`Google blocked this request (unusual traffic / captcha page, ${detail}). Wait a while, or use a different proxy.`);
}

/** Collect result payloads as they arrive. Must start before navigation: the first one is requested immediately. */
function watchPayloads(page: Page) {
    const queue: MapsPayload[] = [];
    let blocked: Error | null = null;
    let answeredAt = 0;
    let notify = () => { };

    const onResponse = async (response: Response) => {
        let url: URL;
        try {
            url = new URL(response.url());
        } catch {
            return;
        }
        if (!isGoogleHost(url.hostname)) return;

        const isSearch = url.pathname === '/search' && url.searchParams.get('tbm') === 'map';
        const isPlace = url.pathname === '/maps/preview/place';
        const status = response.status();
        if (url.pathname.startsWith('/sorry') || ((isSearch || isPlace) && (status === 429 || status === 403))) {
            blocked = blockedError(`HTTP ${status}`);
            notify();
            return;
        }
        if ((!isSearch && !isPlace) || status !== 200) return;

        // Some bodies are encoded in a way only the page can undo; the caller then reads the page's copy.
        const payload = await response.text().then(parseMapsPayload, () => null);
        if (payload) queue.push(payload);
        answeredAt = Date.now();
        notify();
    };
    page.on('response', onResponse);

    return {
        async next(timeoutMs: number): Promise<MapsPayload | null> {
            if (!blocked && queue.length === 0) {
                await new Promise<void>(resolve => {
                    const timer = setTimeout(resolve, timeoutMs);
                    notify = () => { clearTimeout(timer); resolve(); };
                });
                notify = () => { };
            }
            if (blocked) throw blocked;
            return queue.shift() || null;
        },
        /** How long ago Google last answered, or 0 if it has not. */
        sinceAnswer: () => (answeredAt ? Date.now() - answeredAt : 0),
        close() {
            page.off('response', onResponse);
        },
    };
}

export async function openMapsPage(page: Page, url: string): Promise<MapsSession> {
    const watcher = watchPayloads(page);
    try {
        const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT });
        assertNotBlocked(page, response?.status());

        const start = Date.now();
        let cardsSince = 0;
        let payload: MapsPayload | null = null;
        while (!payload && Date.now() - start < PAYLOAD_TIMEOUT) {
            payload = await watcher.next(POLL_INTERVAL) || await readInitialState(page);
            if (payload || await acceptConsent(page)) continue;
            // The list can be on screen even when its data cannot be read. The page's own copy may trail it slightly.
            if (!cardsSince && await page.locator(CARD).count().catch(() => 0) > 0) cardsSince = Date.now();
            if (cardsSince && Date.now() - cardsSince > CARD_GRACE) break;
            // Google answered, but with nothing that can be shown, e.g. for an id that does not exist.
            if (watcher.sinceAnswer() > ANSWER_GRACE) break;
            // A link that ended somewhere other than Maps, allowing for a redirect by script.
            if (!new URL(page.url()).pathname.startsWith('/maps') && Date.now() - start > 4000) break;
        }
        assertNotBlocked(page);
        return { payload, nextPayload: timeoutMs => watcher.next(timeoutMs), close: watcher.close };
    } catch (error) {
        watcher.close();
        throw error;
    }
}

function assertNotBlocked(page: Page, status?: number) {
    const { pathname } = new URL(page.url());
    if (pathname.startsWith('/sorry') || status === 429 || status === 403) throw blockedError(`HTTP ${status ?? 429}`);
    if (status && status >= 500) throw new Error(`Google Maps is unavailable right now (HTTP ${status}).`);
}

/** Pass the cookie consent page shown in the EU. Returns whether there was one. */
async function acceptConsent(page: Page): Promise<boolean> {
    const onConsentPage = () => new URL(page.url()).hostname.startsWith('consent.');
    if (!onConsentPage()) return false;

    // Two forms, "Reject all" then "Accept all"; the label follows the visitor's language.
    const labelled = page.locator('button[aria-label="Accept all"]').first();
    const button = await labelled.count() ? labelled : page.locator('form[action*="/save"] button, form[action*="consent"] button').last();
    try {
        await button.click({ timeout: 5000 });
        await page.waitForURL(target => !target.hostname.startsWith('consent.'), { waitUntil: 'domcontentloaded', timeout: 15_000 });
    } catch {
        throw new Error('Google is asking for cookie consent and the page could not be dismissed.');
    }
    return true;
}

/**
 * Google Maps keeps a decoded copy of its first response in a page global. The
 * holder is an object whose property names change with every Google release, so
 * it is read through its own JSON form rather than by property.
 */
async function readInitialState(page: Page): Promise<MapsPayload | null> {
    const candidates: string[] = await page.evaluate(() => {
        const holder = (window as any).APP_INITIALIZATION_STATE?.[3];
        const responses = holder ? JSON.parse(JSON.stringify(holder)) : [];
        return [responses[2], responses[6]].filter(value => typeof value === 'string');
    }).catch(() => []);
    for (const candidate of candidates) {
        const payload = parseMapsPayload(candidate);
        if (payload) return payload;
    }
    return null;
}

/** Read the result cards currently on screen, ads included. */
export async function readListCards(page: Page): Promise<ListCard[]> {
    return page.locator(CARD).evaluateAll(cards => cards.map(card => {
        const link = card.querySelector('a[href*="/maps/place/"]') as HTMLAnchorElement | null;
        const leafTexts = Array.from(card.querySelectorAll('span, div, h1'))
            .filter(node => node.childElementCount === 0)
            .map(node => (node.textContent || '').trim());
        const website = card.querySelector('a[data-value="Website"], a[aria-label*="website" i]') as HTMLAnchorElement | null;
        return {
            name: (card.querySelector('.qBF1Pd, .fontHeadlineSmall')?.textContent
                || card.getAttribute('aria-label')
                || link?.getAttribute('aria-label')
                || '').trim(),
            href: link?.href || '',
            lines: (card as HTMLElement).innerText.split('\n'),
            ratingLabel: card.querySelector('[role="img"][aria-label*="star"]')?.getAttribute('aria-label') || '',
            website: website?.href || '',
            sponsored: leafTexts.some(text => /^sponsored$/i.test(text))
                || !!card.querySelector('a[href*="/aclk?"], a[href*="googleadservices.com"]'),
        };
    })).then(cards => cards.filter(card => card.name));
}

/** Google's own domains, including country domains and its link shorteners. */
export function isGoogleHost(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/\.$/, '');
    return /^(?:[a-z0-9-]+\.)*google\.(?:com|cat|[a-z]{2}|com?\.[a-z]{2})$/.test(host)
        || /^(?:[a-z0-9-]+\.)*(?:goo\.gl|g\.co|g\.page)$/.test(host)
        || host === 'share.google';
}
