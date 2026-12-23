import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { build, type Plugin, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Shows single screens in a real browser. The API is played by the test, so nothing reaches the
 * network. Skipped on machines without the Playwright browser.
 */

const SCREENS = `
    import '@/app/globals.css';
    import { createElement, StrictMode } from 'react';
    import { createRoot } from 'react-dom/client';
    import NewScanClient from '@/app/scans/new/NewScanClient';
    import ToolsPage from '@/app/tools/page';
    import { TrendChart } from '@/components/scans/TrendChart';
    const screens = { NewScanClient, ToolsPage, TrendChart };
    window.show = (name, props) => createRoot(document.getElementById('root'))
        .render(createElement(StrictMode, null, createElement(screens[name], props)));`;

/** The parts of Next.js the screens use. */
const NEXT: Record<string, string> = {
    'next/navigation': 'export const useRouter = () => ({ push() { } });',
    'next/dynamic': `
        import { createElement, lazy, Suspense } from 'react';
        export default (load, { loading }) => {
            const Loaded = lazy(load);
            return props => createElement(Suspense, { fallback: createElement(loading) }, createElement(Loaded, props));
        };`,
};

const modules: Plugin = {
    name: 'screens',
    enforce: 'pre',
    resolveId: (id) => (id === 'screens' || id in NEXT ? `\0${id}` : undefined),
    load: (id) => (id === '\0screens' ? SCREENS : NEXT[id.slice(1)]),
};

const files: Record<string, { contentType: string; body: string }> = {};
const browser: Browser | null = await chromium.launch({ headless: true }).catch(() => null);
afterAll(() => browser?.close(), 60_000);

beforeAll(async () => {
    if (!browser) return;
    const root = path.resolve(import.meta.dirname, '..');
    const { output } = await build({
        root,
        configFile: false,
        publicDir: false,
        logLevel: 'error',
        plugins: [modules],
        resolve: { alias: { '@': path.join(root, 'src') } },
        define: { 'process.env.NODE_ENV': '"development"' },
        build: { write: false, minify: false, rolldownOptions: { input: 'screens', output: { codeSplitting: false } } },
    }) as Rolldown.RolldownOutput;
    files['/screens.js'] = { contentType: 'text/javascript', body: output.find(file => file.type === 'chunk')!.code };
    files['/screens.css'] = {
        contentType: 'text/css',
        body: output.map(file => (file.type === 'asset' && file.fileName.endsWith('.css') ? file.source : '')).join(''),
    };
    files['/'] = {
        contentType: 'text/html',
        // The padding stands for the bar above every screen on a phone and the footer below it.
        body: '<!doctype html><link rel="stylesheet" href="/screens.css"><div id="root" style="padding: 72px 16px 200px"></div>' +
            '<script type="module" src="/screens.js"></script>',
    };
}, 60_000);

type Answer = { status?: number; body: unknown };

const BROWSER_TEXT = 'The browser is missing, says the API.';
const NO_BROWSER: Answer = { status: 503, body: { error: BROWSER_TEXT, code: 'BROWSER_MISSING' } };
const FAILED: Answer = { status: 500, body: { error: 'Lookup failed', details: 'net::ERR_TIMED_OUT at https://www.google.com' } };

async function open(
    screen: string, api: Record<string, Answer>, props: object = {}, viewport = { width: 1280, height: 900 },
): Promise<{ page: Page; errors: string[] }> {
    const page = await browser!.newPage({ viewport });
    page.setDefaultTimeout(30_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
        const { pathname } = new URL(route.request().url());
        if (files[pathname]) return route.fulfill(files[pathname]);
        const answer = api[pathname] ?? { body: {} };
        return pathname.startsWith('/api/')
            ? route.fulfill({ status: answer.status ?? 200, json: answer.body })
            : route.abort();
    });
    await page.goto('http://app.test/');
    await page.evaluate(([name, values]) => (window as any).show(name, values), [screen, props] as const);
    return { page, errors };
}

describe.skipIf(!browser)('screens', { concurrent: true, timeout: 90_000 }, () => {
    describe('a business lookup that fails', () => {
        const searchInWizard = async (answer: Answer) => {
            const { page } = await open('NewScanClient', { '/api/scans/lookup': answer });
            await page.getByRole('button', { name: 'My Business' }).click();
            await page.getByLabel('Business Name').fill('Joe Plumbing');
            return page;
        };
        const importInWizard = async (answer: Answer) => {
            const { page } = await open('NewScanClient', { '/api/scans/lookup': answer });
            await page.getByRole('button', { name: 'My Business' }).click();
            await page.getByRole('button', { name: 'Import from link' }).click();
            await page.getByLabel('Google Maps Link').fill('https://maps.app.goo.gl/abc');
            await page.getByRole('button', { name: 'Import', exact: true }).click();
            return page;
        };
        const findInTools = async (answer: Answer, input: string) => {
            const { page } = await open('ToolsPage', { '/api/scans/lookup': answer });
            await page.getByLabel('Which business?').fill(input);
            await page.getByRole('button', { name: 'Find' }).click();
            return page;
        };

        it('says in the wizard that the browser is missing', async () => {
            const [search, link] = await Promise.all([searchInWizard(NO_BROWSER), importInWizard(NO_BROWSER)]);
            await search.getByText(BROWSER_TEXT).waitFor();
            await link.getByText(BROWSER_TEXT).waitFor();
        });

        it('keeps technical details out of the wizard', async () => {
            const [search, link] = await Promise.all([searchInWizard(FAILED), importInWizard(FAILED)]);
            await search.getByText('Google Maps could not be searched right now.').waitFor();
            await link.getByText('This link could not be imported.').waitFor();
        });

        it('says why a link was refused', async () => {
            const reason = 'Only Google Maps links are supported.';
            const page = await importInWizard({ status: 400, body: { error: reason } });
            await page.getByText(reason).waitFor();
        });

        it('says in Tools that the browser is missing, even when the CID is known', async () => {
            const [byName, byCid] = await Promise.all([
                findInTools(NO_BROWSER, 'Joe Plumbing Dallas'), findInTools(NO_BROWSER, '1234567890123456789'),
            ]);
            await byName.getByRole('alert').getByText(BROWSER_TEXT).waitFor();
            await byCid.getByRole('alert').getByText(BROWSER_TEXT).waitFor();
            await byCid.getByText('1234567890123456789', { exact: true }).waitFor();
            expect(await byCid.getByText(/Google did not/).count()).toBe(0);
        });
    });

    describe('the trend card', () => {
        const trend = async (ranks: Array<number | null>) => {
            const history = ranks.map((avgRank, i) => ({ date: `2026-12-0${i + 1}T10:00:00.000Z`, avgRank, scanId: 's' }));
            const { page } = await open('TrendChart', { '/api/scans/history': { body: { history } } },
                { scanId: 's', keyword: 'plumber', businessName: 'Joe Plumbing', refreshKey: '' });
            return page;
        };

        it('waits for a second run', async () => {
            await (await trend([4])).getByText('appears once this scan has two finished runs with results.').waitFor();
        });

        it('says that the business was not found when there are enough runs', async () => {
            await (await trend([null, 4])).getByText('The business was found in fewer than two runs, so there is no trend to draw yet.').waitFor();
        });

        it('says which runs it covers', async () => {
            await (await trend([6, 4])).getByText('all runs of this scan').waitFor();
        });
    });

    describe('the new scan wizard', () => {
        const toGrid = async (page: Page) => {
            await page.getByLabel('Search Term').fill('plumber');
            await page.getByLabel('Location Address').fill('Boise');
            await page.getByRole('button', { name: 'Continue' }).click();
            await page.getByRole('heading', { name: 'Grid Configuration' }).waitFor();
        };
        const GEOCODE = { '/api/geocode': { body: { lat: 43.615, lng: -116.2, display_name: 'Boise' } } };

        it.each([
            ['zip', 'Postal codes'],
            ['grid', 'Smart city'],
        ])('names a city grid made from "%s" "%s"', async (source, label) => {
            const points = [0, 1, 2].map(i => ({ id: `p${i}`, lat: 43.6 + i / 100, lng: -116.2 }));
            const { page } = await open('NewScanClient', {
                ...GEOCODE,
                '/api/locations/autocomplete': { body: [] },
                '/api/geocode/city': { body: { points, source, cityMeta: { lat: 43.61, lng: -116.2 } } },
            });
            await toGrid(page);
            await page.getByRole('button', { name: 'Smart City Grid' }).click();
            await page.getByLabel('City', { exact: true }).fill('Boise');
            await page.getByRole('button', { name: 'Generate Smart Grid' }).click();
            await page.getByText('City grid with 3 pins is on the map.').waitFor();
            expect(await page.locator('dt', { hasText: 'Grid' }).locator('xpath=following-sibling::dd').textContent()).toBe(label);
        });

        it('can switch the editing tool and then focus a pin without an error', async () => {
            const { page, errors } = await open('NewScanClient', GEOCODE);
            await toGrid(page);
            await page.locator('.grid-pin-move').first().waitFor();
            await page.getByRole('button', { name: 'Remove pins' }).click();
            await page.locator('.grid-pin-remove').nth(4).press('Enter');
            expect(await page.evaluate(() => document.activeElement!.classList.contains('grid-pin-remove'))).toBe(true);
            await page.getByRole('button', { name: 'Move pins', exact: true }).click();
            await page.locator('.grid-pin-move').first().click();
            await page.locator('.leaflet-popup').getByRole('button', { name: 'Remove pin' }).waitFor();
            expect(await page.locator('.grid-pin-move').count()).toBe(8);
            expect(errors).toEqual([]);
        });

        const BAR = 56; // the height of the bar on a phone, which covers what is scrolled below it

        it('starts every step at its heading on a phone and shows why a scan was not created', async ({ expect }) => {
            const { page } = await open('NewScanClient', {
                ...GEOCODE, '/api/scans': { status: 500, body: { error: 'The disk is full' } },
            }, {}, { width: 390, height: 844 });
            const focused = () => page.evaluate((bar) => {
                const { top, bottom } = document.activeElement!.getBoundingClientRect();
                return { text: document.activeElement!.textContent, visible: top >= bar && bottom <= window.innerHeight };
            }, BAR);
            await page.getByLabel('Search Term').waitFor();
            expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

            // Continue goes to the field that is missing
            const missing = () => page.evaluate((bar) => {
                const { top, bottom } = document.activeElement!.getBoundingClientRect();
                return { id: document.activeElement!.id, visible: top >= bar && bottom <= window.innerHeight };
            }, BAR);
            await page.getByRole('button', { name: 'Continue' }).click();
            await expect.poll(missing).toEqual({ id: 'keyword', visible: true });
            await page.getByLabel('Search Term').fill('plumber');
            await page.getByRole('button', { name: 'Continue' }).click();
            await expect.poll(missing).toEqual({ id: 'address', visible: true });

            await toGrid(page);
            await expect.poll(focused).toEqual({ text: 'Grid Configuration', visible: true });
            await page.getByRole('button', { name: 'Continue' }).click();
            await page.getByRole('heading', { name: 'Schedule Settings' }).waitFor();
            await expect.poll(focused).toEqual({ text: 'Schedule Settings', visible: true });

            await page.getByRole('button', { name: 'Run Scan' }).click();
            const alert = page.getByRole('alert').filter({ hasText: 'The disk is full' });
            await alert.waitFor();
            await page.waitForTimeout(300); // the browser moves the page when text appears above the view
            expect((await alert.boundingBox())!.y).toBeGreaterThanOrEqual(BAR);
        });
    });
});
