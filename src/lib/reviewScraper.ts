import type { Browser, BrowserContext, Page } from 'playwright-core';
import { launchChromium, getElectronLaunchDefaults, desktopUserAgent } from './browser';
import { logger } from './logger';
import { isGoogleHost } from './mapsPage';
import {
    dedupeReviews, distributionTotal, featureIdFromUrl, isReviewResponseUrl, parseBusinessUrl,
    parseRatingRows, parseReviewsPayload, parseTopicLabels, placeIdFromUrl,
    type RatingDistribution, type ReviewTopic, type ScrapedReview,
} from './reviewParse';

export type { RatingDistribution, ReviewTopic, ScrapedReview } from './reviewParse';

export interface ScrapedBusinessInfo {
    name: string;
    averageRating: number;
    totalReviews: number;
    placeId?: string;
    address?: string;
    category?: string;
    /** Star counts over every review on Google, not only the collected ones. */
    ratingDistribution?: RatingDistribution;
    /** Phrases Google extracts from all reviews, with how many mention each. */
    topics?: ReviewTopic[];
}

export type CollectionStop =
    | 'COMPLETE'          // everything Google counts was collected
    | 'SIGN_IN_REQUIRED'  // Google shows the rest only to signed-in visitors
    | 'NO_MORE_SERVED'    // the list ended or stopped loading before the count
    | 'TIME_LIMIT'
    | 'INTERRUPTED';      // the browser died after some reviews were collected

export interface ReviewCollection {
    collected: number;
    /** Review count shown by Google, 0 when it could not be read. */
    total: number;
    complete: boolean;
    limited: boolean;
    reason: CollectionStop;
    message: string;
    capturedAt: string;
    ratingDistribution?: RatingDistribution;
    topics?: ReviewTopic[];
}

export interface ReviewScrapeResult {
    business: ScrapedBusinessInfo;
    reviews: ScrapedReview[];
    collection: ReviewCollection;
}

export interface ReviewScrapeOptions {
    signal?: AbortSignal;
    timeLimitMs?: number;
}

/** A failure the user can act on; retrying the same page would not help. */
export class ReviewScrapeError extends Error {
    constructor(message: string, readonly code: 'NOT_A_BUSINESS' | 'NOT_FOUND' | 'NO_REVIEWS' | 'BLOCKED' | 'OFFLINE' | 'ABORTED' | 'TIMEOUT') {
        super(message);
    }
}

const PLACE_TIMEOUT_MS = 25_000;
const NO_PROGRESS_MS = 15_000;
const MAX_COLLECT_MS = 20 * 60_000;
const REVIEWS_TAB = 'button[role="tab"][aria-label*="Reviews" i], button[data-tab-id="reviews"]';

type Log = (msg: string) => void;

// ─── Public entry points ─────────────────────────────────────────────────

/** Collect the reviews of the business behind a Google Maps link. */
export async function scrapeGoogleReviews(
    businessUrl: string,
    onProgress?: (msg: string) => void,
    options: ReviewScrapeOptions = {},
): Promise<ReviewScrapeResult> {
    const log: Log = (msg) => {
        onProgress?.(msg);
        logger.debug(msg, 'REVIEW_SCRAPER');
    };
    const target = parseBusinessUrl(businessUrl);

    log('Launching browser...');
    return withBrowser(options.signal, (options.timeLimitMs ?? MAX_COLLECT_MS) + 3 * 60_000, async (context) => {
        const url = target.needsExpansion ? await expandShortLink(context, target.url) : target.url;

        for (let attempt = 1; ; attempt++) {
            const page = await context.newPage();
            try {
                return await collectFromPage(page, url, log, options);
            } catch (err: any) {
                if (options.signal?.aborted || err instanceof ReviewScrapeError || attempt >= 2) throw err;
                log(`Attempt ${attempt} failed (${firstLine(err)}). Retrying...`);
            } finally {
                await page.close().catch(() => { });
            }
        }
    });
}

/** Read name, rating and review count without collecting any reviews. */
export async function previewGoogleBusiness(
    businessUrl: string,
    signal?: AbortSignal,
): Promise<ScrapedBusinessInfo & { limited: boolean }> {
    const target = parseBusinessUrl(businessUrl);
    return withBrowser(signal, 90_000, async (context) => {
        const url = target.needsExpansion ? await expandShortLink(context, target.url) : target.url;
        const page = await context.newPage();
        await openBusiness(page, url, () => { });
        await page.waitForSelector('tr.BHOKXe, div.F7nice span[aria-label]', { timeout: 5000 }).catch(() => { });
        await waitForPlaceUrl(page);
        return { ...await readBusinessInfo(page), limited: await isLimitedView(page) };
    });
}

// ─── Browser lifecycle ───────────────────────────────────────────────────

/**
 * Run `work` in a fresh browser that is closed no matter how it ends: return,
 * error, cancellation, or a renderer that hangs past `hardLimitMs`.
 */
async function withBrowser<T>(signal: AbortSignal | undefined, hardLimitMs: number, work: (context: BrowserContext) => Promise<T>): Promise<T> {
    const throwIfAborted = () => {
        if (signal?.aborted) throw new ReviewScrapeError('The review analysis was cancelled.', 'ABORTED');
    };
    throwIfAborted();

    const browser: Browser = await launchChromium({ headless: true, ...getElectronLaunchDefaults() });
    const closeOnAbort = () => { browser.close().catch(() => { }); };
    signal?.addEventListener('abort', closeOnAbort, { once: true });
    let timedOut = false;
    const watchdog = setTimeout(() => { timedOut = true; closeOnAbort(); }, hardLimitMs);
    try {
        throwIfAborted();
        const context = await browser.newContext({
            viewport: { width: 1400, height: 900 },
            userAgent: desktopUserAgent(browser),
            locale: 'en-US',
            extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' },
            serviceWorkers: 'block',
        });
        // Answer the cookie-consent interstitial up front
        await context.addCookies([
            { name: 'CONSENT', value: 'PENDING+987', domain: '.google.com', path: '/' },
            { name: 'SOCS', value: 'CAISHAgBEhJnd3NfMjAyMzA4MTUtMF9SQzIaAmVuIAEaBgiA_bSmBg', domain: '.google.com', path: '/' },
        ]);
        return await work(context);
    } catch (err) {
        throwIfAborted();
        if (timedOut) throw new ReviewScrapeError('Google Maps took too long to respond. Try again in a moment.', 'TIMEOUT');
        throw err;
    } finally {
        clearTimeout(watchdog);
        signal?.removeEventListener('abort', closeOnAbort);
        await browser.close().catch(() => { });
    }
}

/** Follow a share link hop by hop, never leaving Google. */
async function expandShortLink(context: BrowserContext, shortUrl: string): Promise<string> {
    let current = shortUrl;
    for (let hop = 0; hop < 6; hop++) {
        const response = await context.request.get(current, { maxRedirects: 0, timeout: 15_000 }).catch((err) => { throw offlineOr(err); });
        const location = response.headers()['location'];
        await response.dispose();
        if (!location) break;
        const next = parseBusinessUrl(consentTarget(new URL(location, current).toString()));
        if (!next.needsExpansion) return next.url;
        current = next.url;
    }
    throw new ReviewScrapeError('This short link could not be opened. Open it in your browser and copy the full Google Maps link.', 'NOT_FOUND');
}

function consentTarget(url: string): string {
    const parsed = new URL(url);
    return parsed.hostname.startsWith('consent.') && isGoogleHost(parsed.hostname)
        ? parsed.searchParams.get('continue') || url
        : url;
}

// ─── Opening the business ────────────────────────────────────────────────

async function openBusiness(page: Page, url: string, log: Log): Promise<void> {
    log('Opening the business on Google Maps...');
    // Maps keeps loading forever, so only wait for the response and then for content
    await page.goto(url, { waitUntil: 'commit', timeout: 30_000 }).catch((err) => { throw offlineOr(err); });

    let state = await waitForPlace(page);
    if (state === 'consent') {
        await page.locator('button[aria-label="Reject all"], button[aria-label="Accept all"], form[action*="consent"] button').first().click({ timeout: 5000 });
        state = await waitForPlace(page);
    }
    if (state === 'list') {
        // The place panel can open beside a results list a moment later
        const opened = await page.waitForSelector(`h1.DUwDvf, ${REVIEWS_TAB}`, { timeout: 4000 }).then(() => true, () => false);
        if (opened) state = 'place';
    }
    switch (state) {
        case 'place': return;
        case 'list': throw new ReviewScrapeError('This link opens a list of results, not one business. Click the business in Google Maps and copy its link.', 'NOT_A_BUSINESS');
        case 'none': throw new ReviewScrapeError('Google Maps could not find a business at this link.', 'NOT_FOUND');
        case 'blocked': throw new ReviewScrapeError('Google is asking this network to verify it is human, so reviews cannot be read right now. Wait a while and try again.', 'BLOCKED');
        case 'consent': throw new ReviewScrapeError('Google\'s cookie consent page could not be passed. Try again in a moment.', 'BLOCKED');
        default: throw new Error('Google Maps did not show a business within 25 seconds');
    }
}

async function waitForPlace(page: Page): Promise<string> {
    return page.waitForFunction((reviewsTab) => {
        if (location.pathname.startsWith('/sorry')) return 'blocked';
        if (location.hostname.startsWith('consent.')) return 'consent';
        if (document.querySelector('h1.DUwDvf')?.textContent?.trim() || document.querySelector(reviewsTab)) return 'place';
        if (document.querySelector('div[role="feed"] a[href*="/maps/place/"]')) return 'list';
        if (/Google Maps can.t find/i.test(document.body?.innerText || '')) return 'none';
        // A removed business turns into an empty panel over a map view. Links that carry a place ID can also lack the name, but not the data part
        if (/^\/maps\/place\/\/@[^/]*\/?$/.test(location.pathname) && document.querySelector('h1.DUwDvf')) return 'none';
        return false;
    }, REVIEWS_TAB, { timeout: PLACE_TIMEOUT_MS, polling: 200 })
        .then(async (handle) => String(await handle.jsonValue()))
        .catch((err) => {
            if (/Timeout/i.test(String(err?.message))) return 'timeout';
            throw err;
        });
}

/** Search and CID links turn into the place's own URL, which holds its ID, once it has loaded. */
async function waitForPlaceUrl(page: Page): Promise<void> {
    await waitUntil(async () => !!placeIdFromUrl(page.url()), 3000);
}

async function readBusinessInfo(page: Page): Promise<ScrapedBusinessInfo> {
    const raw = await page.evaluate(() => {
        const text = (selector: string) => document.querySelector(selector)?.textContent?.trim() || '';
        return {
            name: text('h1.DUwDvf') || document.title.replace(/\s*[-–]\s*Google Maps\s*$/, '').trim(),
            rating: text('div.F7nice span[aria-hidden="true"]') || text('div.fontDisplayLarge'),
            count: document.querySelector('div.F7nice span[aria-label*="review" i]')?.getAttribute('aria-label') || text('div.F7nice').replace(/^[^(]*/, ''),
            rows: Array.from(document.querySelectorAll('tr.BHOKXe[aria-label]'), (el) => el.getAttribute('aria-label') || ''),
            topics: Array.from(document.querySelectorAll('[role="radio"][aria-label]'), (el) => el.getAttribute('aria-label') || ''),
            address: text('button[data-item-id="address"] div.fontBodyMedium'),
            category: text('button.DkEaL'),
        };
    });
    const ratingDistribution = parseRatingRows(raw.rows);
    const topics = parseTopicLabels(raw.topics);
    return {
        name: raw.name && raw.name !== 'Google Maps' ? raw.name : 'Unknown Business',
        averageRating: parseFloat(raw.rating.replace(',', '.')) || 0,
        totalReviews: ratingDistribution ? distributionTotal(ratingDistribution) : parseInt(raw.count.replace(/\D/g, ''), 10) || 0,
        placeId: placeIdFromUrl(page.url()),
        address: raw.address || undefined,
        category: raw.category || undefined,
        ratingDistribution,
        topics: topics.length > 0 ? topics : undefined,
    };
}

// ─── Collecting ──────────────────────────────────────────────────────────

async function collectFromPage(page: Page, url: string, log: Log, options: ReviewScrapeOptions): Promise<ReviewScrapeResult> {
    const captured: ScrapedReview[] = [];
    const ids = new Set<string>();
    const pending = new Set<Promise<void>>();

    // Attached before navigation: the first batch often arrives with the page
    page.on('response', (response) => {
        if (response.status() !== 200 || !isReviewResponseUrl(response.url())) return;
        const job = response.text().then((body) => {
            for (const review of parseReviewsPayload(body, featureIdFromUrl(page.url()))) {
                if (!ids.has(review.reviewId!)) {
                    ids.add(review.reviewId!);
                    captured.push(review);
                }
            }
        }).catch(() => { /* body discarded by a navigation */ });
        pending.add(job);
        job.finally(() => pending.delete(job));
    });

    await openBusiness(page, url, log);
    await page.waitForSelector('div.F7nice, tr.BHOKXe, div.fontDisplayLarge', { timeout: 5000 }).catch(() => { });
    const overview = await readBusinessInfo(page);
    log(`Found "${overview.name}": ${overview.averageRating || 'no'} stars, ${overview.totalReviews.toLocaleString('en-US')} reviews on Google.`);

    const tab = page.locator(REVIEWS_TAB).first();
    if (await tab.count() === 0 && overview.totalReviews === 0) {
        throw new ReviewScrapeError(`"${overview.name}" has no Google reviews yet, so there is nothing to analyze.`, 'NO_REVIEWS');
    }

    log('Opening the Reviews tab...');
    await tab.click({ timeout: 8000 }).catch(() => { /* already open, or reviews are on the overview */ });
    const appeared = await waitUntil(async () => ids.size > 0 || await countVisible(page) > 0, 15_000);
    if (!appeared) throw new Error('Google Maps did not load any reviews');
    await page.waitForSelector('tr.BHOKXe', { timeout: 3000 }).catch(() => { });
    await waitForPlaceUrl(page);

    const detail = await readBusinessInfo(page);
    const business: ScrapedBusinessInfo = {
        name: overview.name !== 'Unknown Business' ? overview.name : detail.name,
        averageRating: overview.averageRating || detail.averageRating,
        totalReviews: detail.totalReviews || overview.totalReviews,
        placeId: detail.placeId || overview.placeId,
        address: overview.address || detail.address,
        category: overview.category || detail.category,
        ratingDistribution: detail.ratingDistribution || overview.ratingDistribution,
        topics: detail.topics || overview.topics,
    };

    let reason: CollectionStop;
    try {
        reason = await loadAllReviews(page, business.totalReviews, () => ids.size, log, options);
    } catch (err) {
        if (options.signal?.aborted || captured.length === 0) throw err;
        log(`The browser stopped responding (${firstLine(err)}). Keeping what was collected.`);
        reason = 'INTERRUPTED';
    }

    await Promise.all(pending);
    const visible = await readVisibleReviews(page, Array.from(ids)).catch(() => []);
    const reviews = dedupeReviews([...captured, ...visible]);
    if (reviews.length === 0) {
        throw new Error('Reviews are on the page but none could be read; Google may have changed its layout');
    }
    if (business.totalReviews > 0 && reviews.length >= business.totalReviews) reason = 'COMPLETE';

    const collection: ReviewCollection = {
        collected: reviews.length,
        total: business.totalReviews,
        complete: reason === 'COMPLETE',
        limited: reason === 'SIGN_IN_REQUIRED',
        reason,
        message: describeCollection(reason, reviews.length, business.totalReviews),
        capturedAt: new Date().toISOString(),
        ratingDistribution: business.ratingDistribution,
        topics: business.topics,
    };
    log(collection.message);
    logger.info(`${business.name}: ${collection.message}`, 'REVIEW_SCRAPER');
    return { business, reviews, collection };
}

export function describeCollection(reason: CollectionStop, collected: number, total: number): string {
    const n = collected.toLocaleString('en-US');
    const of = total > 0 ? `${n} of ${total.toLocaleString('en-US')} reviews` : `${n} reviews`;
    switch (reason) {
        case 'COMPLETE': return `Collected all ${n} reviews.`;
        case 'SIGN_IN_REQUIRED': return `Collected ${of}. Google Maps shows the rest only to signed-in visitors.`;
        case 'NO_MORE_SERVED': return `Collected ${of}. Google Maps stopped returning more.`;
        case 'TIME_LIMIT': return `Collected ${of} before the time limit was reached.`;
        case 'INTERRUPTED': return `Collected ${of} before the browser stopped responding.`;
    }
}

/**
 * Page through the review list until it ends. Google decides how much it
 * serves: signed-out visitors usually get a fixed handful plus a sign-in
 * prompt, and that prompt is where collection stops.
 */
async function loadAllReviews(page: Page, total: number, capturedCount: () => number, log: Log, options: ReviewScrapeOptions): Promise<CollectionStop> {
    const count = async () => Math.max(capturedCount(), await countVisible(page));

    let have = await count();
    if (total > 0 && have >= total) return 'COMPLETE';
    // The notice renders below the list, shortly after the reviews themselves
    if (await waitUntil(() => isLimitedView(page), 2500)) return 'SIGN_IN_REQUIRED';

    await sortByNewest(page);
    await showAllLanguages(page);

    const started = Date.now();
    const limit = options.timeLimitMs ?? Math.min(MAX_COLLECT_MS, 2 * 60_000 + total * 1000);
    let lastGrowth = Date.now();
    let lastLog = 0;
    let idleRounds = 0;
    log(`Loading ${total > 0 ? total.toLocaleString('en-US') : 'all'} reviews...`);

    while (true) {
        const before = have;
        await scrollReviewList(page, idleRounds > 0);
        await waitUntil(async () => (have = await count()) > before, 2500);

        const now = Date.now();
        if (have > before) {
            lastGrowth = now;
            idleRounds = 0;
        } else {
            idleRounds++;
        }
        if (now - lastLog > 4000) {
            log(`Loaded ${have.toLocaleString('en-US')}${total > 0 ? ` of ${total.toLocaleString('en-US')}` : ''} reviews (${Math.round((now - started) / 1000)}s)...`);
            lastLog = now;
        }

        if (total > 0 && have >= total) return 'COMPLETE';
        if (now - started > limit) return 'TIME_LIMIT';
        if (idleRounds >= 2) {
            if (await isLimitedView(page)) return 'SIGN_IN_REQUIRED';
            const more = page.locator('button[aria-label^="See more reviews" i], button[aria-label^="More reviews" i]').first();
            if (await more.isVisible().catch(() => false)) {
                await more.click({ timeout: 2000 }).catch(() => { });
                await page.waitForTimeout(800);
                if (await isLimitedView(page)) return 'SIGN_IN_REQUIRED';
            }
        }
        if (now - lastGrowth > NO_PROGRESS_MS) return 'NO_MORE_SERVED';
    }
}

async function isLimitedView(page: Page): Promise<boolean> {
    return page.evaluate(() => {
        if (/seeing a limited view of Google Maps/i.test(document.body?.innerText || '')) return true;
        return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'))
            .some((dialog) => /sign[\s-]?in to/i.test(dialog.innerText || ''));
    });
}

async function countVisible(page: Page): Promise<number> {
    return page.evaluate(() => new Set(Array.from(document.querySelectorAll('div[data-review-id]'), (el) => el.getAttribute('data-review-id'))).size);
}

/** Scroll whatever element actually scrolls the reviews, not a guessed class. */
async function scrollReviewList(page: Page, nudge: boolean): Promise<void> {
    await page.evaluate((backUp) => {
        const all = document.querySelectorAll('div[data-review-id]');
        let el = all[all.length - 1]?.parentElement;
        while (el && !(el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
        if (!el) return;
        // Lazy loading triggers on movement, so step back before trying again
        if (backUp) el.scrollTop = Math.max(0, el.scrollTop - 800);
        const target = el;
        requestAnimationFrame(() => { target.scrollTop = target.scrollHeight; });
    }, nudge);
}

async function sortByNewest(page: Page): Promise<void> {
    try {
        await page.locator('button[aria-label="Sort reviews"], button[data-value="Sort"]').first().click({ timeout: 3000 });
        await page.locator('[role="menuitemradio"]', { hasText: 'Newest' }).first().click({ timeout: 3000 });
        await page.waitForTimeout(1500);
    } catch {
        // Relevance order still lists every review
        await page.keyboard.press('Escape').catch(() => { });
    }
}

/** The review count covers all languages, but the list may be filtered to one. */
async function showAllLanguages(page: Page): Promise<void> {
    const filter = page.locator('button[aria-label*="language" i]').first();
    if (!await filter.isVisible().catch(() => false)) return;
    try {
        await filter.click({ timeout: 2000 });
        await page.locator('[role="menuitemradio"], [role="option"]', { hasText: /^\s*All languages/i }).first().click({ timeout: 2000 });
        await page.waitForTimeout(1500);
    } catch {
        await page.keyboard.press('Escape').catch(() => { });
    }
}

/**
 * Reviews as rendered. Only needed for those the network capture missed, so
 * truncated texts are expanded for those alone.
 */
async function readVisibleReviews(page: Page, capturedIds: string[]): Promise<ScrapedReview[]> {
    const missing = await page.evaluate((known) => {
        const have = new Set(known);
        let expanded = 0;
        document.querySelectorAll('div[data-review-id]').forEach((el) => {
            if (have.has(el.getAttribute('data-review-id') || '')) return;
            expanded++;
            el.querySelectorAll<HTMLElement>('button.w8nwRe[aria-expanded="false"], button.w8nwRe[aria-label="See more"]').forEach((b) => b.click());
        });
        return expanded;
    }, capturedIds);
    if (missing === 0) return [];
    await page.waitForTimeout(400);

    const rows = await page.evaluate((known) => {
        const have = new Set(known);
        const seen = new Set<string>();
        const out: any[] = [];
        document.querySelectorAll('div[data-review-id]').forEach((el) => {
            const id = el.getAttribute('data-review-id') || '';
            if (!id || have.has(id) || seen.has(id) || el.parentElement?.closest('div[data-review-id]')) return;
            const stars = (el.querySelector('span.kvMYJc, span[role="img"][aria-label*="star"]')?.getAttribute('aria-label') || '').match(/(\d)/);
            if (!stars) return;
            seen.add(id);
            const account = el.querySelector('div.RfnDt')?.textContent || '';
            const reply = el.querySelector('div.CDe7pd');
            out.push({
                reviewId: id,
                reviewerName: el.querySelector('div.d4r55')?.textContent?.trim() || el.getAttribute('aria-label') || 'Anonymous',
                reviewerUrl: el.querySelector('button[data-href*="/contrib/"]')?.getAttribute('data-href') || undefined,
                reviewImage: el.querySelector('img.NBa7we')?.getAttribute('src') || undefined,
                reviews: account.match(/([\d,.]+)\s*reviews?/i)?.[1],
                photos: account.match(/([\d,.]+)\s*photos?/i)?.[1],
                rating: Number(stars[1]),
                text: Array.from(el.querySelectorAll('span.wiI7pd')).find((t) => !reply?.contains(t))?.textContent?.trim() || undefined,
                publishedDate: el.querySelector('span.rsqaWe')?.textContent?.trim() || undefined,
                responseText: reply?.querySelector('.wiI7pd')?.textContent?.trim() || undefined,
                responseDate: reply?.querySelector('span.DZSIDd')?.textContent?.trim() || undefined,
            });
        });
        return out;
    }, capturedIds);

    return rows.map(({ reviews, photos, ...row }) => ({
        ...row,
        reviewCount: reviews ? parseInt(reviews.replace(/\D/g, ''), 10) : undefined,
        photoCount: photos ? parseInt(photos.replace(/\D/g, ''), 10) : undefined,
    }));
}

// ─── Small helpers ───────────────────────────────────────────────────────

async function waitUntil(done: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (true) {
        if (await done()) return true;
        if (Date.now() >= deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
}

function firstLine(err: any): string {
    return String(err?.message || err).split('\n')[0];
}

function offlineOr(err: any): Error {
    if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ENOTFOUND|EAI_AGAIN|ENETUNREACH/.test(String(err?.message))) {
        return new ReviewScrapeError('Google Maps could not be reached. Check your internet connection and try again.', 'OFFLINE');
    }
    return err;
}
