import { chromium, type Browser, type BrowserContext } from 'playwright-core';
import { describe, expect, it, vi } from 'vitest';

/**
 * Runs the real scraper in a real browser against a stand-in for Google Maps.
 * Every request is answered here; nothing reaches the network.
 */

const launched: Browser[] = [];

vi.mock('../src/lib/logger', () => ({ logger: { info() { }, warn() { }, error() { }, debug() { } } }));
vi.mock('../src/lib/browser', async (original) => ({
    ...await original<typeof import('../src/lib/browser')>(),
    launchChromium: async () => {
        const browser = await chromium.launch({ headless: true });
        launched.push(browser);
        const newContext = browser.newContext.bind(browser);
        browser.newContext = async (options) => {
            const context = await newContext(options);
            await context.route('**/*', serveMaps(context));
            return context;
        };
        return browser;
    },
}));

import { previewGoogleBusiness, scrapeGoogleReviews } from '../src/lib/reviewScraper';

interface Scenario {
    total: number;
    /** Reviews the server hands out, ten per request. */
    served: number;
    limited?: boolean;
    unreadableNetwork?: boolean;
}

const SCENARIOS: Record<string, Scenario> = {
    full: { total: 47, served: 47 },
    short: { total: 60, served: 23 },
    limited: { total: 613, served: 5, limited: true },
    layout: { total: 8, served: 8, unreadableNetwork: true },
    empty: { total: 0, served: 0 },
};

const reviewId = (n: number) => `ChZDSUhNMG9nS0VJQ0FnSURB${String(n).padStart(4, '0')}EAE`;

function batch(from: number, to: number): string {
    const reviews = [];
    for (let n = from; n < to; n++) {
        const micros = 1_790_000_000_000_000 - n * 86_400_000_000;
        reviews.push([[
            reviewId(n),
            ['0x0:0x2', null, micros, micros, [null, null, null, null, null, [`Person ${n}`, null, [`https://www.google.com/maps/contrib/${1000 + n}?hl=en`], String(1000 + n), null, n, 0]], null, 'a month ago'],
            [[1 + n % 5], null, null, null, null, null, null, null, null, null, null, null, null, null, ['en'], [[`Full text of review ${n}`, null, [0, 10]]]],
        ]]);
    }
    const chunk = JSON.stringify([['wrb.fr', 'qv9Egd', JSON.stringify([null, null, reviews, null, null, true]), null, null, null, 'generic']]);
    return `)]}'\n\n${chunk.length}\n${chunk}\n25\n[["e",4,null,null,999]]\n`;
}

function placePage(name: string, s: Scenario): string {
    const perStar = Math.floor(s.total / 5);
    const rows = [5, 4, 3, 2, 1].map((star, i) => `<tr class="BHOKXe" aria-label="${star} stars, ${i === 0 ? s.total - perStar * 4 : perStar} reviews"></tr>`).join('');
    return `<!doctype html><title>${name} - Google Maps</title>
<h1 class="DUwDvf">${name}</h1>
${s.total ? `<div class="F7nice"><span aria-hidden="true">4.2</span><span aria-label="${s.total} reviews">(${s.total})</span></div>
<button role="tab" aria-label="Reviews for ${name}" onclick="openTab()">Reviews</button>` : ''}
<div id="panel" style="height:300px;overflow-y:auto"></div>
<script>
let shown = 0, busy = false, opened = false;
const served = ${s.served}, panel = document.getElementById('panel');
async function more() {
    if (busy || shown >= served) return;
    busy = true;
    const from = shown, to = Math.min(served, from + 10);
    await fetch('/maps/_/MapsWizUi/data/batchexecute?rpcids=qv9Egd&from=' + from + '&to=' + to, { method: 'POST' });
    for (let n = from; n < to; n++) {
        const id = 'ChZDSUhNMG9nS0VJQ0FnSURB' + String(n).padStart(4, '0') + 'EAE';
        const el = document.createElement('div');
        el.setAttribute('data-review-id', id);
        el.setAttribute('aria-label', 'Person ' + n);
        el.style.height = '120px';
        el.innerHTML = '<button data-href="https://www.google.com/maps/contrib/' + (1000 + n) + '/reviews"></button><div class="d4r55">Person ' + n + '</div><div class="RfnDt">Local Guide · 1,2' + (10 + n) + ' reviews · 12,518 photos</div>'
            + '<span class="kvMYJc" aria-label="' + (1 + n % 5) + ' stars"></span><span class="rsqaWe">a month ago</span><span class="wiI7pd">Cut … </span><button class="w8nwRe" aria-label="See more" aria-expanded="false">More</button><div data-review-id="' + id + '"></div>';
        el.querySelector('.w8nwRe').onclick = () => { el.querySelector('.wiI7pd').textContent = 'Full text of review ' + n; };
        panel.append(el);
    }
    shown = to; busy = false;
    ${s.limited ? `if (!document.getElementById('notice')) setTimeout(() => panel.insertAdjacentHTML('beforeend', '<button aria-label="See more reviews (608)">See more reviews (608)</button><p id="notice">You\\'re seeing a limited view of Google Maps.</p>'), 600);` : ''}
}
function openTab() {
    if (opened) return;
    opened = true;
    panel.innerHTML = '<table>${rows}</table><div role="radiogroup"><button role="radio" aria-label="All reviews"></button><button role="radio" aria-label="parking, mentioned in 7 reviews"></button></div>';
    more();
    panel.onscroll = () => { if (panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 50) more(); };
}
</script>`;
}

function serveMaps(context: BrowserContext): Parameters<BrowserContext['route']>[1] {
    return async (route) => {
        const url = new URL(route.request().url());
        const referer = route.request().frame().url();
        const name = (s: string) => s.match(/\/maps\/place\/(\w+)/)?.[1] ?? '';
        if (url.pathname.endsWith('/batchexecute')) {
            const body = SCENARIOS[name(referer)].unreadableNetwork ? ")]}'\n[[\"changed\"]]" : batch(Number(url.searchParams.get('from')), Number(url.searchParams.get('to')));
            return route.fulfill({ contentType: 'application/json; charset=utf-8', body });
        }
        if (url.pathname.startsWith('/sorry')) return route.fulfill({ status: 429, contentType: 'text/html', body: 'unusual traffic' });
        if (name(url.pathname) === 'blocked') return route.fulfill({ contentType: 'text/html', body: '<script>location.href = "/sorry/index"</script>' });
        if (name(url.pathname) === 'hang') return;
        if (name(url.pathname) === 'offline') return route.abort('internetdisconnected');
        if (url.pathname.startsWith('/maps/search')) return route.fulfill({ contentType: 'text/html', body: '<title>coffee - Google Maps</title><div role="feed"><a href="https://www.google.com/maps/place/a">A</a><a href="https://www.google.com/maps/place/b">B</a></div>' });
        // A removed business: Google rewrites the link to a map view with an empty panel
        if (name(url.pathname) === 'removed') return route.fulfill({ contentType: 'text/html', body: '<h1 class="DUwDvf"></h1><script>history.replaceState(null, "", "/maps/place//@37.0625,-95.677068,4z?hl=en")</script>' });
        // A valid link without a name: the empty panel fills a moment later
        if (url.pathname.startsWith('/maps/place//data=')) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: placePage('full', SCENARIOS.full).replace('>full</h1>', '></h1><script>setTimeout(() => { document.querySelector("h1").textContent = "full"; }, 1200)</script>').replace('role="tab"', 'role="none"') });
        const scenario = SCENARIOS[name(url.pathname)];
        if (scenario) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: placePage(name(url.pathname), scenario) });
        return route.fulfill({ status: 204 });
    };
}

// The headless shell can be installed without the full browser, so launching is the only sure check
const browserAvailable = await chromium.launch({ headless: true }).then((b) => b.close()).then(() => true, () => false);

const link = (name: string) => `https://www.google.com/maps/place/${name}/data=!4m2!3m1!1s0x1:0x2`;

describe('scrapeGoogleReviews in a browser', { concurrent: true, skip: !browserAvailable, timeout: 60_000 }, () => {
    it('pages through an unrestricted list to the end', async () => {
        const progress: string[] = [];
        const { business, reviews, collection } = await scrapeGoogleReviews(link('full'), (m) => progress.push(m));
        expect(reviews).toHaveLength(47);
        expect(new Set(reviews.map(r => r.reviewId)).size).toBe(47);
        expect(collection).toMatchObject({ collected: 47, total: 47, complete: true, limited: false, reason: 'COMPLETE' });
        expect(business).toMatchObject({ name: 'full', averageRating: 4.2, totalReviews: 47, topics: [{ label: 'parking', count: 7 }] });
        expect(business.ratingDistribution).toEqual({ 5: 11, 4: 9, 3: 9, 2: 9, 1: 9 });
        expect(reviews[12]).toMatchObject({ reviewerName: 'Person 12', text: 'Full text of review 12', rating: 3 });
        expect(progress.at(-1)).toBe('Collected all 47 reviews.');
    });

    it('stops by itself when the list ends before the advertised count', async () => {
        const { reviews, collection } = await scrapeGoogleReviews(link('short'));
        expect(reviews).toHaveLength(23);
        expect(collection).toMatchObject({ complete: false, limited: false, reason: 'NO_MORE_SERVED', message: 'Collected 23 of 60 reviews. Google Maps stopped returning more.' });
    });

    it('recognizes the signed-out view at once and says so', async () => {
        const started = Date.now();
        const { reviews, collection } = await scrapeGoogleReviews(link('limited'));
        expect(reviews).toHaveLength(5);
        expect(collection).toMatchObject({ collected: 5, total: 613, limited: true, reason: 'SIGN_IN_REQUIRED' });
        expect(collection.message).toBe('Collected 5 of 613 reviews. Google Maps shows the rest only to signed-in visitors.');
        expect(Date.now() - started).toBeLessThan(15_000);
    });

    it('reads the page itself when the response format is unknown', async () => {
        const { reviews } = await scrapeGoogleReviews(link('layout'));
        expect(reviews).toHaveLength(8);
        expect(reviews[3]).toMatchObject({
            reviewId: reviewId(3), reviewerName: 'Person 3', rating: 4, text: 'Full text of review 3',
            reviewCount: 1213, photoCount: 12518, publishedDate: 'a month ago',
        });
    });

    it.each([
        [link('empty'), /has no Google reviews yet/],
        ['https://www.google.com/maps/search/coffee', /list of results, not one business/],
        [link('blocked'), /verify it is human/],
        [link('offline'), /Check your internet connection/],
    ])('explains why %s cannot be analyzed', async (url, message) => {
        await expect(scrapeGoogleReviews(url)).rejects.toThrow(message);
    });

    it('notices at once that a business was removed from Google Maps', async () => {
        const started = Date.now();
        await expect(scrapeGoogleReviews(link('removed'))).rejects.toThrow('Google Maps could not find a business at this link.');
        expect(Date.now() - started).toBeLessThan(15_000);
    });

    it('does not give up on a valid link without a name', async () => {
        expect(await previewGoogleBusiness('https://www.google.com/maps/place//data=!4m2!3m1!1s0x1:0x2')).toMatchObject({ name: 'full', totalReviews: 47 });
    });

    it('stops promptly when cancelled', async () => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 1500);
        const started = Date.now();
        await expect(scrapeGoogleReviews(link('hang'), undefined, { signal: controller.signal })).rejects.toThrow('cancelled');
        expect(Date.now() - started).toBeLessThan(8000);
    });

    it('previews without opening the reviews', async () => {
        expect(await previewGoogleBusiness(link('full'))).toMatchObject({ name: 'full', averageRating: 4.2, totalReviews: 47, limited: false });
    });
});

describe('browser clean-up', () => {
    it('closes every browser, whatever the outcome', () => {
        expect(launched.filter(b => b.isConnected())).toHaveLength(0);
    });
});
