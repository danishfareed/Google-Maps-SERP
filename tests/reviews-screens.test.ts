import path from 'node:path';
import { chromium, type Browser } from 'playwright-core';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Shows the review pages in a real browser. The API is played by the test, so nothing reaches
 * the network. Skipped on machines without the Playwright browser.
 */

const MODULES: Record<string, string> = {
    'screens': `
        import { createElement } from 'react';
        import { createRoot } from 'react-dom/client';
        import ReviewsPage from '@/app/reviews/page';
        import ReviewResultsPage from '@/app/reviews/[id]/page';
        const screens = { ReviewsPage, ReviewResultsPage };
        window.show = name => createRoot(document.getElementById('root')).render(createElement(screens[name]));`,
    'next/navigation': `const params = { id: 'a1' }; export const useParams = () => params;`,
    'next/link': `import { createElement } from 'react'; export default props => createElement('a', props);`,
};

const browser: Browser | null = await chromium.launch({ headless: true }).catch(() => null);
afterAll(() => browser?.close(), 30_000);

let script = '';
beforeAll(async () => {
    if (!browser) return;
    const root = path.resolve(import.meta.dirname, '..');
    const { output } = await build({
        root, configFile: false, publicDir: false, logLevel: 'error',
        plugins: [{
            name: 'screens', enforce: 'pre',
            resolveId: id => (id in MODULES ? `\0${id}` : undefined),
            load: id => MODULES[id.slice(1)],
        }],
        resolve: { alias: { '@': path.join(root, 'src') } },
        define: { 'process.env.NODE_ENV': '"development"' },
        build: { write: false, minify: false, rolldownOptions: { input: 'screens', output: { codeSplitting: false } } },
    }) as Rolldown.RolldownOutput;
    script = output.find(file => file.type === 'chunk')!.code;
}, 60_000);

/** Opens a page. `answer` returns status and body for a path of the API. */
async function open(screen: string, answer: (url: URL) => [number, unknown]) {
    const page = await browser!.newPage();
    page.setDefaultTimeout(30_000);
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div><script type="module" src="/screens.js"></script>' });
        if (url.pathname === '/screens.js') return route.fulfill({ contentType: 'text/javascript', body: script });
        if (!url.pathname.startsWith('/api/')) return route.abort();
        const [status, body] = answer(url);
        return route.fulfill({ status, json: body });
    });
    await page.goto('http://app.test/');
    await page.evaluate(name => (window as any).show(name), screen);
    return page;
}

const review = (n: number, extra = {}) => ({ id: `r${n}`, reviewerName: `Person ${n}`, reviewerUrl: `https://www.google.com/maps/contrib/${1000 + n}`, rating: 1, text: `Text ${n}`, publishedDate: '3 months ago', ...extra });
const RUNS = [
    { runId: 'a1-legacy', runAt: '2026-02-16T18:00:00.000Z', reviewCount: 3, label: 'Run 1' },
    { runId: 'a1-run1', runAt: '2026-12-22T20:00:00.000Z', reviewCount: 4, label: 'Run 2' },
];
const detail = {
    id: 'a1', businessName: 'Test Cafe', businessUrl: 'https://www.google.com/maps/place/x', totalReviews: 306, averageRating: 4.6, status: 'COMPLETED',
    createdAt: '2026-02-16T18:00:00.000Z', runs: RUNS, currentRunId: 'a1-run1', snapshots: [],
};
const LATEST = {
    ...detail, activeRunId: 'a1-run1',
    collection: { collected: 1, total: 306, limited: true, carriedOver: 3, message: 'Collected 1 of 306 reviews. Google Maps shows the rest only to signed-in visitors.' },
    reviews: [review(9, { responseText: 'Sorry to hear that.' }), ...[1, 2, 3].map(n => review(n, { carriedOver: true, readAt: '2026-02-16T18:00:00.000Z' }))],
};
const OLDER = { ...detail, activeRunId: 'a1-legacy', collection: null, reviews: [1, 2, 3].map(n => review(n)) };

describe.skipIf(!browser)('the review pages', { concurrent: true, timeout: 60_000 }, () => {
    it('tells which reviews were read now and which are older', async () => {
        const page = await open('ReviewResultsPage', () => [200, LATEST]);
        const reading = '1 read on December 22, 2026, 3 kept from earlier runs (last read February 16, 2026)';
        await page.getByText(reading, { exact: true }).waitFor();
        const text = await page.locator('#root').innerText();
        expect(text).toContain(`${reading}. The kept ones may have been edited, answered or removed since then.`);
        expect(text).toContain('Based on the 1 review read on December 22, 2026. The other 3 were last read February 16, 2026, and the owner may have replied since. 3 negative reviews among them had no reply at that time.');
        expect(text).toContain('100% of 1');
        expect(text.match(/Kept from an earlier run, last read February 16, 2026\. No owner reply at that time\./g)).toHaveLength(3);

        await page.getByLabel('Filter by state').selectOption({ label: 'Read in this run' });
        await page.getByText('1 of 4 reviews match').waitFor();
    });

    it("shows an older run without today's Google figures", async () => {
        const page = await open('ReviewResultsPage', url => [200, url.searchParams.get('runId') === 'a1-legacy' ? OLDER : LATEST]);
        await page.getByText('4.6 on Google').waitFor();
        const run = page.getByRole('button', { name: '3 reviews' });
        await run.click();
        await page.getByText("3 reviews (Google's total was not recorded)").waitFor();
        const text = await page.locator('#root').innerText();
        expect(text).not.toMatch(/on Google\b(?! since)|306/);
        expect(text).toContain('Read on February 16, 2026');
        expect(await run.innerText()).toContain('3 reviews');
    });

    it('announces how few reviews Google shows before an analysis starts', async () => {
        const page = await open('ReviewsPage', url => [200, url.pathname.endsWith('/preview') ? { name: 'Test Cafe', averageRating: 4.6, totalReviews: 83 } : []]);
        await page.getByLabel('Analyze a business').fill('https://www.google.com/maps/place/Test');
        await page.getByRole('button', { name: 'Look Up' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByText('Google currently shows only about 5 reviews to visitors who are not signed in').waitFor();
        expect(await dialog.innerText()).not.toContain('several hundred');
    });

    it('gives the reason of the API when a look-up fails', async () => {
        const page = await open('ReviewsPage', url => url.pathname.endsWith('/preview') ? [503, { error: 'The browser is missing.', code: 'BROWSER_MISSING' }] : [200, []]);
        await page.getByLabel('Analyze a business').fill('https://www.google.com/maps/place/Test');
        await page.getByRole('button', { name: 'Look Up' }).click();
        expect(await page.getByRole('alert').innerText()).toBe('The browser is missing.');
    });

    it('lists how many reviews the last run read', async () => {
        const page = await open('ReviewsPage', () => [200, [{ ...detail, lastRunAt: RUNS[1].runAt, collectedReviews: 269, runCount: 2, error: null, placeId: null, collection: { carriedOver: 264 } }]]);
        await page.getByText('269 of 306 reviews collected').waitFor();
        await page.getByText('5 read in the last run').waitFor();
    });
});
