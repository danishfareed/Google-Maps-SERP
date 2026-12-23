import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page, Route } from 'playwright-core';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { desktopUserAgent, getElectronLaunchDefaults, launchChromium } from '@/lib/browser';
import { lookupBusiness } from '@/lib/mapsLookup';
import { scrapeGMB } from '@/lib/scraper';
import type { ListCard } from '@/lib/apiParser';

vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

/**
 * Runs the scraper in a real browser against a stand-in for Google Maps. Every
 * request is answered here, so nothing reaches the network. Skipped on machines
 * without the Playwright browser.
 */
const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, 'fixtures/extraction', name), 'utf8');
const cards: Record<string, ListCard[]> = JSON.parse(fixture('cards.json'));
const LIST = fixture('search-service-areas.txt');
const NAMES: string[] = JSON.parse(LIST.slice(5))[64].map((entry: any) => entry[1][11]);

vi.setConfig({ testTimeout: 30_000 });

const browser = await launchChromium({ headless: true, ...getElectronLaunchDefaults() }).catch(() => null);
afterAll(() => browser?.close());

const cardHtml = (card: ListCard, sponsored = false) => `
    <div role="article"><a class="hfpxzc" aria-label="${card.name}" href="${card.href}"></a>
    <div class="qBF1Pd">${card.name}</div>${sponsored ? '<span>Sponsored</span>' : ''}
    <span role="img" aria-label="${card.ratingLabel}"></span>
    ${card.lines.slice(2).map(line => `<div>${line}</div>`).join('')}</div>`;

const mapsPage = (body: string, script = '') =>
    `<!doctype html><title>Google Maps</title><body>${body}<script>${script}</script></body>`;
const FEED = `<div role="feed">${cards.plumber.map(card => cardHtml(card)).join('')}</div>`;
const REQUEST_RESULTS = 'fetch("/search?tbm=map&hl=en&q=x")';

interface FakeGoogle {
    page: (url: URL, route: Route) => string | { redirect: string } | { status: number; body: string };
    results?: { status?: number; body: string };
}

async function withGoogle<T>(google: FakeGoogle, run: (page: Page) => Promise<T>): Promise<T> {
    const context = await browser!.newContext();
    const page = await context.newPage();
    await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/search' && url.searchParams.get('tbm') === 'map') {
            return google.results
                ? route.fulfill({ status: google.results.status ?? 200, contentType: 'application/json; charset=utf-8', body: google.results.body })
                : route.abort();
        }
        const answer = google.page(url, route);
        if (typeof answer === 'string') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: answer });
        if ('redirect' in answer) {
            // Playwright cannot redirect a page load to a mocked address, so the page does it.
            return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(answer.redirect)})</script>` });
        }
        return route.fulfill({ status: answer.status, contentType: 'text/html', body: answer.body });
    });
    try {
        return await run(page);
    } finally {
        await context.close();
    }
}

const scan = (google: FakeGoogle) => withGoogle(google, page => scrapeGMB(page, 'emergency plumber', 41.8781, -87.6298));

describe.skipIf(!browser)('scrapeGMB', () => {
    it('returns the results behind the list, ignoring an ad on screen', async () => {
        const ad = { ...cards.london[0], name: 'Paid Placement' };
        const results = await scan({
            page: () => mapsPage(`<div role="feed">${cardHtml(ad, true)}${cards.plumber.map(card => cardHtml(card)).join('')}</div>`, REQUEST_RESULTS),
            results: { body: LIST },
        });
        expect(results.map(r => r.name)).toEqual(NAMES);
        expect(results.map(r => r.rank)).toEqual(NAMES.map((_, i) => i + 1));
        expect(results[1]).toMatchObject({ address: '166 W Washington St Ste 375, Chicago, IL 60602, United States', phone: '+1 312-379-2926' });
    });

    it('asks for the country being scanned', async () => {
        let requested = '';
        await scan({
            page: url => { requested = url.href; return mapsPage(FEED, REQUEST_RESULTS); },
            results: { body: LIST },
        });
        expect(requested).toBe('https://www.google.com/maps/search/emergency%20plumber/@41.8781,-87.6298,15z/?hl=en&gl=us');
    });

    it('uses the decoded copy in the page when the response itself is unreadable', async () => {
        // Google wraps the copy in an object with a generated property name.
        const holder = `window.APP_INITIALIZATION_STATE = [null, null, null, { zz: null, toJSON() { return this.zz } }];
            ${REQUEST_RESULTS}.then(() => setTimeout(() => { APP_INITIALIZATION_STATE[3].zz = [null, null, ${JSON.stringify(LIST)}] }, 100))`;
        const results = await scan({ page: () => mapsPage(FEED, holder), results: { body: '\u0001\u0002\u0003' } });
        expect(results.map(r => r.name)).toEqual(NAMES);
    });

    it('reads the cards when there is no data at all, scrolling for more', async () => {
        const [first, ...rest] = [...cards.plumber, ...cards.london];
        const feed = `<div role="feed" style="height:200px;overflow:auto">${cardHtml(cards.movers[0], true)}${cardHtml(first)}<div style="height:900px"></div></div>`;
        const script = `const more = ${JSON.stringify(rest.map(card => cardHtml(card)))}; const feed = document.querySelector('[role=feed]');
            feed.onscroll = () => { feed.insertAdjacentHTML('beforeend', more.splice(0, 4).join('')) }`;
        const results = await scan({ page: () => mapsPage(feed, script) });
        expect(results.map(r => r.name)).toEqual([first, ...rest].map(card => card.name));
        expect(results[1]).toMatchObject({ rank: 2, address: '166 W Washington St Ste 375', phone: '+1 312-379-2926' });
    });

    it('returns the one business a precise search opens', async () => {
        const results = await scan({
            page: () => mapsPage('<div role="main"><h1 class="DUwDvf">Bird</h1></div>', REQUEST_RESULTS),
            results: { body: fixture('search-one-place.txt') },
        });
        expect(results).toHaveLength(1);
        expect(results[0]).toMatchObject({ rank: 1, name: 'Bird & Branch Coffee Roasters' });
    });

    it('returns nothing only when Google found nothing', async () => {
        const results = await scan({
            page: () => mapsPage('<div>Google Maps can\'t find emergency plumber</div>', REQUEST_RESULTS),
            results: { body: fixture('search-empty.txt') },
        });
        expect(results).toEqual([]);
    });

    it('throws when Google blocks the page or its data', async () => {
        await expect(scan({ page: () => ({ status: 429, body: 'Our systems have detected unusual traffic' }) })).rejects.toThrow(/unusual traffic/);
        await expect(scan({
            page: url => url.pathname.startsWith('/sorry') ? 'Our systems have detected unusual traffic' : { redirect: 'https://www.google.com/sorry/index?continue=x' },
        })).rejects.toThrow(/unusual traffic/);
        await expect(scan({ page: () => mapsPage('', REQUEST_RESULTS), results: { status: 429, body: '' } })).rejects.toThrow(/unusual traffic/);
    });

    it('throws when the page cannot be read', async () => {
        await expect(scan({ page: () => mapsPage('<p>A new design</p>', REQUEST_RESULTS), results: { body: '{"new":"format"}' } }))
            .rejects.toThrow(/could not be read/);
    });

    it('passes the cookie consent page, in any language', async () => {
        const results = await scan({
            page: url => {
                if (url.hostname === 'consent.google.com') {
                    return url.pathname === '/save' ? { redirect: 'https://www.google.com/maps/search/x/?hl=en&ok=1' } : `
                        <form action="https://consent.google.com/save"><button name="set" value="no">Alle ablehnen</button></form>
                        <form action="https://consent.google.com/save"><button name="set" value="yes">Alle akzeptieren</button></form>`;
                }
                return url.searchParams.has('ok')
                    ? mapsPage(FEED, REQUEST_RESULTS)
                    : { redirect: 'https://consent.google.com/m?continue=x' };
            },
            results: { body: LIST },
        });
        expect(results.map(r => r.name)).toEqual(NAMES);
    });

    it('throws when consent cannot be given', async () => {
        await expect(scan({
            page: url => url.hostname === 'consent.google.com' ? '<p>Before you continue</p>' : { redirect: 'https://consent.google.com/m?continue=x' },
        })).rejects.toThrow(/consent/);
    });
});

describe.skipIf(!browser)('lookupBusiness', () => {
    const google: FakeGoogle = { page: () => mapsPage('', REQUEST_RESULTS), results: { body: fixture('search-one-place.txt') } };

    it('returns the business location and ids', async () => {
        const { business } = await withGoogle(google, page => lookupBusiness(page, { kind: 'place', cid: '197653116721562462' }));
        expect(business).toMatchObject({
            name: 'Bird & Branch Coffee Roasters',
            address: '359 W 45th St, New York, NY 10036, United States',
            lat: 40.7602998, lng: -73.9907758,
            cid: '197653116721562462', placeId: 'ChIJTVhsxFNYwokRXgPwYnY0vgI',
        });
    });

    it('offers the alternatives when text was typed', async () => {
        const { business, results } = await withGoogle({ ...google, results: { body: LIST } }, page => lookupBusiness(page, { kind: 'search', text: 'plumber' }));
        expect(business!.name).toBe(NAMES[0]);
        expect(results.map(r => r.name)).toEqual(NAMES.slice(0, 10));
    });
});

describe.skipIf(!browser)('desktopUserAgent', () => {
    it('carries the version of the running browser', () => {
        const major = browser!.version().split('.')[0];
        expect(desktopUserAgent(browser!)).toMatch(new RegExp(` Chrome/${major}\\.0\\.0\\.0 Safari/537\\.36$`));
        expect(desktopUserAgent(browser!)).not.toContain('Headless');
    });
});
