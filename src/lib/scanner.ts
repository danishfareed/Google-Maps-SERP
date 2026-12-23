import { prisma } from './prisma';
import { pointsForScan, type GridPoint } from './grid';
import { scrapeGMB, type ScrapeResult } from './scraper';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright-core';
import { launchChromium, getElectronLaunchDefaults, desktopUserAgent } from './browser';
import { logger } from './logger';
import { dispatchWebhook } from './webhookDispatcher';
import { checkProxy } from './proxy-tester';
import { classifyScrapeError, describeError, explainScrapeError } from './scrapeErrors';
import { markOldFailedPins } from './oldFailedPins';
import { identifyByName, listingIds, matchTarget } from './rankMatch';
import { createRunId, runStartedAt } from './runId';
import { compareRuns, pointKey, summarizeRun, type RunComparison, type RunSummary } from './runStats';
import type { Prisma, Proxy, Scan } from '@prisma/client';

/** Pacing of a scan. Kept together so tests can run without waiting. */
export const scanTiming = {
    /** Random pause between two grid points. */
    pointDelayMs: [2000, 5000] as [number, number],
    /** First retry pause of a point, doubled for each further attempt. */
    retryDelayMs: 2000,
    /** Pause after several points failed in a row. */
    cooldownMs: 60_000,
    /** Upper limit for a single attempt, in case the page hangs. */
    attemptTimeoutMs: 180_000,
};

const MAX_ATTEMPTS = 3;
/** Points failing in a row before a cooldown, and cooldowns in a row before giving up. */
const FAILURES_BEFORE_COOLDOWN = 5;
const MAX_COOLDOWNS = 2;
/** Problems a proxy may cause before it is tested and possibly retired. */
const PROXY_STRIKES = 2;
/** Average movement, in positions, worth telling the user about. */
const ALERT_THRESHOLD = 0.5;
/** Share of unreadable points from which the user is told that a finished scan is incomplete. */
const INCOMPLETE_ALERT_SHARE = 0.25;

export type RunOutcome = 'completed' | 'failed' | 'stopped' | 'skipped';

interface PointCapture {
    results: ScrapeResult[];
    /** Why the point could not be read; null when it was. */
    error: string | null;
}

/**
 * Derives regional settings based on coordinates.
 * Ensures English language preference while matching local region markers.
 */
function getRegionalSettings(lat: number, lng: number) {
    // Default to US English
    let locale = 'en-US';
    let timezoneId = 'UTC';

    // Logic to detect major regions by coordinate bounds
    if (lat > 24 && lat < 50 && lng > -125 && lng < -66) {
        // USA
        locale = 'en-US';
        if (lng > -85) timezoneId = 'America/New_York';
        else if (lng > -95) timezoneId = 'America/Chicago';
        else if (lng > -107) timezoneId = 'America/Denver';
        else timezoneId = 'America/Los_Angeles';
    } else if (lat > 49 && lat < 61 && lng > -11 && lng < 2) {
        // United Kingdom
        locale = 'en-GB';
        timezoneId = 'Europe/London';
    } else if (lat > 35 && lat < 72 && lng > -10 && lng < 40) {
        // Europe (using en- variants to keep language English)
        locale = 'en-FR';
        timezoneId = 'Europe/Paris';
        if (lng > 20) timezoneId = 'Europe/Berlin';
    } else if (lat > -48 && lat < -10 && lng > 110 && lng < 155) {
        // Australia
        locale = 'en-AU';
        timezoneId = 'Australia/Sydney';
    } else if (lat > 8 && lat < 37 && lng > 68 && lng < 98) {
        // India
        locale = 'en-IN';
        timezoneId = 'Asia/Kolkata';
    } else if (lat > 12 && lat < 35 && lng > 34 && lng < 60) {
        // Middle East
        locale = 'en-AE';
        timezoneId = 'Asia/Dubai';
    } else if (lat > 42 && lat < 83 && lng > -141 && lng < -52) {
        // Canada
        locale = 'en-CA';
        timezoneId = 'America/Toronto';
        if (lng < -110) timezoneId = 'America/Vancouver';
    }

    return { locale, timezoneId };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        if (signal?.aborted) return resolve();
        const done = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', done);
            resolve();
        };
        const timer = setTimeout(done, ms);
        signal?.addEventListener('abort', done, { once: true });
    });
}

/**
 * Picks proxies for a run and keeps track of how they behave. A proxy is only
 * marked DEAD after a separate connection test confirms it, because a slow page,
 * a captcha or a lost Wi-Fi connection is not the proxy's fault.
 */
class ProxyRotation {
    private strikes = new Map<string, number>();
    private benched = new Set<string>();
    private warnedDirect = false;

    constructor(readonly enabled: boolean) { }

    static async load(): Promise<ProxyRotation> {
        const setting = await prisma.globalSetting.findUnique({ where: { key: 'useSystemProxy' } });
        return new ProxyRotation(setting?.value === 'false');
    }

    async pick(): Promise<Proxy | null> {
        if (!this.enabled) return null;

        const healthy = await prisma.proxy.findMany({ where: { enabled: true, status: { in: ['ACTIVE', 'UNTESTED'] } } });
        const available = healthy.filter(p => !this.benched.has(p.id));
        const active = available.filter(p => p.status === 'ACTIVE');
        const pool = active.length > 0 ? active : available;
        if (pool.length > 0) return pool[Math.floor(Math.random() * pool.length)];

        if (!this.warnedDirect) {
            this.warnedDirect = true;
            await logger.warn('[Proxy] No usable proxy left in the pool. Continuing with this computer\'s own connection.', 'SCANNER');
        }
        return null;
    }

    async succeeded(proxy: Proxy): Promise<void> {
        this.strikes.delete(proxy.id);
        if (proxy.status !== 'ACTIVE') {
            await prisma.proxy.updateMany({ where: { id: proxy.id }, data: { status: 'ACTIVE', lastTestedAt: new Date() } });
        }
    }

    async failed(proxy: Proxy, kind: ReturnType<typeof classifyScrapeError>): Promise<void> {
        if (kind === 'blocked') {
            // Google refuses this address for now; the proxy itself works
            this.benched.add(proxy.id);
            return;
        }
        if (kind !== 'proxy' && kind !== 'timeout') return;

        const strikes = (this.strikes.get(proxy.id) ?? 0) + 1;
        this.strikes.set(proxy.id, strikes);
        if (kind !== 'proxy' && strikes < PROXY_STRIKES) return;

        const test = await checkProxy(proxy.host, proxy.port, proxy.username, proxy.password);
        if (test.localFault) return;
        if (test.success) {
            if (strikes >= PROXY_STRIKES) this.benched.add(proxy.id);
            return;
        }
        await prisma.proxy.updateMany({ where: { id: proxy.id }, data: { status: 'DEAD', lastTestedAt: new Date() } });
        await logger.warn(`[Proxy] ${proxy.host}:${proxy.port} marked DEAD: ${test.error}`, 'SCANNER');
    }
}

/** Everything one execution of a scan needs. Lives from start to finish of a run. */
class ScanRun {
    private browser: Browser | null = null;
    private proxies!: ProxyRotation;

    constructor(
        private scan: Scan,
        private runId: string,
        private signal?: AbortSignal,
    ) { }

    /**
     * Whether this run still owns the scan. It does not after the user stopped or
     * deleted it, or after a rerun gave the scan a new run id.
     */
    private async isCurrent(): Promise<boolean> {
        if (this.signal?.aborted) return false;
        const row = await prisma.scan.findUnique({
            where: { id: this.scan.id },
            select: { status: true, currentRunId: true },
        });
        return row?.status === 'RUNNING' && row.currentRunId === this.runId;
    }

    async execute(): Promise<RunOutcome> {
        const closeBrowser = () => { void this.browser?.close().catch(() => { }); };
        // Closing the browser makes the page being read fail at once, so a stop takes effect immediately
        this.signal?.addEventListener('abort', closeBrowser, { once: true });
        try {
            return await this.capturePoints() ? await this.finish() : this.leave();
        } catch (error) {
            if (!(await this.isCurrent().catch(() => true))) return this.leave();
            return await this.fail(error);
        } finally {
            this.signal?.removeEventListener('abort', closeBrowser);
            await this.browser?.close().catch(() => { });
        }
    }

    private async leave(): Promise<RunOutcome> {
        await logger.info(`Scan of "${this.scan.keyword}" stopped. Points captured so far are kept.`, 'SCANNER', { scanId: this.scan.id, runId: this.runId });
        return 'stopped';
    }

    // ── Capturing ───────────────────────────────────────────────────────────

    /** Visit every open point. Returns false when the run lost ownership of the scan. */
    private async capturePoints(): Promise<boolean> {
        const { scan, runId } = this;
        const points = pointsForScan(scan);
        // An empty list stored from here on means that Google has no results
        await markOldFailedPins();

        // Points captured before an interruption are kept, failed ones get another chance
        await prisma.result.deleteMany({ where: { scanId: scan.id, runId, error: { not: null } } });
        const existing = await prisma.result.findMany({
            where: { scanId: scan.id, runId },
            select: { lat: true, lng: true, runAt: true },
        });
        const captured = new Set(existing.map(r => pointKey(r.lat, r.lng)));
        const open = points.filter(p => !captured.has(pointKey(p.lat, p.lng)));
        const runAt = existing.length > 0 ? existing[0].runAt : new Date();

        await logger.info(
            existing.length > 0
                ? `Continuing scan of "${scan.keyword}": ${open.length} of ${points.length} points left`
                : `Scanning "${scan.keyword}" from ${points.length} points`,
            'SCANNER', { scanId: scan.id, runId });
        if (open.length === 0) return true;

        this.proxies = await ProxyRotation.load();

        let failuresInRow = 0;
        let cooldowns = 0;
        for (const [index, point] of open.entries()) {
            if (!(await this.isCurrent())) return false;

            const capture = await this.capturePoint(point);
            if (!(await this.isCurrent())) return false;
            await this.savePoint(point, runAt, capture);

            if (!capture.error) {
                failuresInRow = 0;
                cooldowns = 0;
            } else {
                failuresInRow++;
            }

            const rest = open.slice(index + 1);
            if (rest.length === 0) break;

            if (failuresInRow >= FAILURES_BEFORE_COOLDOWN) {
                if (cooldowns >= MAX_COOLDOWNS) {
                    await logger.warn(`Giving up on the remaining ${rest.length} points of "${scan.keyword}": ${capture.error}`, 'SCANNER', { scanId: scan.id, runId });
                    await prisma.result.createMany({
                        data: rest.map(p => ({
                            scanId: scan.id, runId, runAt, lat: p.lat, lng: p.lng, topResults: '[]',
                            error: `Not attempted because the points before it failed: ${capture.error}`,
                        })),
                    });
                    break;
                }
                cooldowns++;
                failuresInRow = 0;
                await logger.warn(`${FAILURES_BEFORE_COOLDOWN} points failed in a row (${capture.error}). Pausing ${Math.round(scanTiming.cooldownMs / 1000)}s.`, 'SCANNER', { scanId: scan.id });
                await sleep(scanTiming.cooldownMs, this.signal);
                continue;
            }

            const [min, max] = scanTiming.pointDelayMs;
            await sleep(min + Math.random() * (max - min), this.signal);
        }
        return this.isCurrent();
    }

    /** Read Google's results at one point, with retries. Only fails for good after the last attempt. */
    private async capturePoint(point: GridPoint): Promise<PointCapture> {
        let reason = 'Unknown error';
        let retryDelayMs = scanTiming.retryDelayMs;
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            if (this.signal?.aborted) break;
            const browser = await this.getBrowser();
            const proxy = await this.proxies.pick();
            let context: BrowserContext | null = null;
            try {
                const fresh = await this.createFreshContext(browser, point, proxy);
                context = fresh.context;
                const results = await this.withinTimeLimit(scrapeGMB(fresh.page, this.scan.keyword, point.lat, point.lng));
                if (proxy) await this.proxies.succeeded(proxy);
                return { results, error: null };
            } catch (error) {
                if (this.signal?.aborted) break;
                const kind = classifyScrapeError(error, !!proxy);
                reason = explainScrapeError(error, !!proxy);
                await logger.warn(`Attempt ${attempt} of ${MAX_ATTEMPTS} failed at ${point.lat},${point.lng}: ${describeError(error)}`, 'SCANNER', { scanId: this.scan.id, kind });
                if (proxy) await this.proxies.failed(proxy, kind);
                // Give a computer that just woke up time to find its network again
                if (kind === 'offline') retryDelayMs = scanTiming.retryDelayMs * 5;
                // Asking again from the same address straight after a block only prolongs it
                if (kind === 'blocked' && !proxy) break;
            } finally {
                await context?.close().catch(() => { });
            }
            if (attempt < MAX_ATTEMPTS) {
                await sleep(retryDelayMs * 2 ** (attempt - 1), this.signal);
            }
        }
        return { results: [], error: reason };
    }

    private async withinTimeLimit<T>(work: Promise<T>): Promise<T> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const limit = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Timeout: the page stopped responding')), scanTiming.attemptTimeoutMs);
        });
        try {
            return await Promise.race([work, limit]);
        } finally {
            clearTimeout(timer);
            work.catch(() => { }); // the loser of the race rejects once its page is closed
        }
    }

    private async getBrowser(): Promise<Browser> {
        if (!this.browser?.isConnected()) {
            this.browser = await launchChromium({
                headless: true,
                ...getElectronLaunchDefaults(),
                // Chromium never sends its HTTP/2 request to Google through a proxy that asks
                // for a password: every page would time out. Over HTTP/1.1 it works.
                ...(this.proxies.enabled ? { args: ['--disable-http2'] } : {}),
            });
            // Stopped while Chromium was starting: the abort handler had nothing to close yet
            if (this.signal?.aborted) await this.browser.close().catch(() => { });
        }
        return this.browser;
    }

    /**
     * Create a completely fresh, isolated browser context for a single grid point.
     * This is CRITICAL for accuracy: it prevents Google from personalizing results
     * based on cookies/history from previous grid points.
     */
    private async createFreshContext(browser: Browser, point: GridPoint, proxy: Proxy | null): Promise<{ context: BrowserContext; page: Page }> {
        const { locale, timezoneId } = getRegionalSettings(this.scan.centerLat, this.scan.centerLng);

        // Randomize viewport slightly to reduce fingerprinting
        const widthJitter = Math.floor(Math.random() * 100) - 50;
        const heightJitter = Math.floor(Math.random() * 100) - 50;

        const options: BrowserContextOptions = {
            viewport: { width: 1366 + widthJitter, height: 768 + heightJitter },
            userAgent: desktopUserAgent(browser),
            locale,
            timezoneId,
            // Start with zero state — no cookies, no storage
            storageState: { cookies: [], origins: [] },
            extraHTTPHeaders: {
                'Accept-Language': 'en-US,en;q=0.9',
                'DNT': '1',           // Do Not Track
                'Sec-GPC': '1',       // Global Privacy Control
                'Upgrade-Insecure-Requests': '1',
            },
            // Disable service workers to prevent caching
            serviceWorkers: 'block',
            // Permissions: Geolocation is critical
            permissions: ['geolocation'],
            geolocation: { latitude: point.lat, longitude: point.lng },
        };
        if (proxy) {
            options.proxy = {
                server: `http://${proxy.host}:${proxy.port}`,
                username: proxy.username || undefined,
                password: proxy.password || undefined,
            };
        }

        const context = await browser.newContext(options);
        return { context, page: await context.newPage() };
    }

    private async savePoint(point: GridPoint, runAt: Date, capture: PointCapture): Promise<void> {
        const { scan, runId } = this;
        const base = { scanId: scan.id, runId, runAt, lat: point.lat, lng: point.lng };

        if (capture.error) {
            await prisma.result.create({ data: { ...base, rank: null, topResults: '[]', error: capture.error } });
            return;
        }

        const match = matchTarget(scan, capture.results);
        await prisma.result.create({
            data: { ...base, topResults: JSON.stringify(capture.results), ...matchColumns(match?.listing) },
        });
        await logger.debug(
            `Captured ${point.lat},${point.lng}: ${capture.results.length} results, target ${match ? `#${match.listing.rank} "${match.listing.name}" by ${match.method}` : 'not listed'}`,
            'SCANNER');

        // Scans started from an id alone get their display name from the first match
        if (match && !scan.businessName) {
            scan.businessName = match.listing.name;
            await prisma.scan.updateMany({ where: { id: scan.id, businessName: null }, data: { businessName: match.listing.name } });
        }
    }

    // ── Finishing ───────────────────────────────────────────────────────────

    private async finish(): Promise<RunOutcome> {
        const { scan, runId } = this;
        if (scan.businessName && !scan.placeId) await this.settleIdentity(scan.businessName);

        const rows = await prisma.result.findMany({ where: { scanId: scan.id, runId }, select: POINT_COLUMNS });
        const summary = summarizeRun(rows);

        if (summary.captured === 0) {
            const reasons = rows.map(r => r.error).filter(Boolean);
            return this.fail(new Error(`None of the ${summary.total} grid points could be read. ${mostCommon(reasons) ?? ''}`.trim()));
        }

        const comparison = scan.businessName || scan.placeId ? await this.compareWithPreviousRun(rows) : null;
        const movement = comparison && describeMovement(scan, comparison);
        const alerts: { type: string; message: string }[] = [];
        if (movement) alerts.push({ type: movement.type, message: movement.message });
        if (summary.failed / summary.total >= INCOMPLETE_ALERT_SHARE) {
            alerts.push({
                type: 'SCAN_ERROR',
                message: `Scan for "${scan.keyword}" is incomplete: ${summary.failed} of ${summary.total} points could not be read (${mostCommon(rows.map(r => r.error).filter(Boolean))}). They are left out of the averages.`,
            });
        }
        if (!(await this.close('COMPLETED', alerts))) return this.leave();

        await logger.info(`Scan of "${scan.keyword}" completed: ${describeSummary(summary)}`, 'SCANNER', { scanId: scan.id, runId, ...summary });

        // Webhooks never hold up or fail a scan
        if (movement && comparison) {
            void dispatchWebhook('RANK_CHANGE', {
                scanId: scan.id, keyword: scan.keyword, businessName: scan.businessName,
                direction: movement.direction, change: Math.abs(comparison.change).toFixed(1), message: movement.message, runId,
                previousAvgPosition: round1(comparison.previousAvg), currentAvgPosition: round1(comparison.currentAvg),
                comparedPoints: comparison.points,
            }).catch(() => { });
        }
        void dispatchWebhook('SCAN_COMPLETE', {
            scanId: scan.id, keyword: scan.keyword, businessName: scan.businessName,
            avgRank: summary.avgRank, totalPoints: summary.total, runId,
            capturedPoints: summary.captured, failedPoints: summary.failed,
            rankedPoints: summary.ranked, top3Points: summary.top3, visibility: summary.visibility,
        }).catch(() => { });
        return 'completed';
    }

    private async fail(error: unknown): Promise<RunOutcome> {
        const { scan, runId } = this;
        const reason = describeError(error);
        await logger.error(`Scan of "${scan.keyword}" failed: ${reason}`, 'SCANNER', {
            scanId: scan.id, runId, stack: error instanceof Error ? error.stack : undefined,
        });
        if (!(await this.close('FAILED', [{ type: 'SCAN_ERROR', message: `Scan failed for "${scan.keyword}": ${reason}` }]))) return this.leave();

        void dispatchWebhook('SCAN_FAILED', {
            scanId: scan.id, keyword: scan.keyword, businessName: scan.businessName, error: reason, runId,
        }).catch(() => { });
        return 'failed';
    }

    /**
     * Write the final status together with its alerts, but only while the run still
     * owns the scan. A stop, delete or rerun that got in first is left untouched.
     */
    private async close(status: 'COMPLETED' | 'FAILED', alerts: { type: string; message: string }[]): Promise<boolean> {
        const { scan, runId } = this;
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const updated = await tx.scan.updateMany({
                where: { id: scan.id, currentRunId: runId, status: 'RUNNING' },
                data: { status },
            });
            if (updated.count === 0) return false;
            // Errors of earlier runs are settled. Rank alerts since this run began can only stem
            // from an earlier finish of the same run, before it was resumed: replace them.
            const since = runStartedAt(runId);
            await tx.alert.deleteMany({
                where: { scanId: scan.id, OR: [{ type: 'SCAN_ERROR' }, ...(since ? [{ createdAt: { gte: since } }] : [])] },
            });
            for (const alert of alerts) await tx.alert.create({ data: { ...alert, scanId: scan.id } });
            return true;
        });
    }

    /**
     * A scan that only knows a name may have matched different listings at different
     * points. Once the whole grid is in, check whether the name belongs to a single
     * listing. If so, track that listing by id from now on and correct points where a
     * merely similar name was picked. Similar names of several businesses are discarded.
     */
    private async settleIdentity(businessName: string): Promise<void> {
        const { scan, runId } = this;
        const rows = await prisma.result.findMany({
            where: { scanId: scan.id, runId, error: null },
            select: { id: true, rank: true, cid: true, topResults: true },
        });
        const points = rows.map(row => ({ row, listings: JSON.parse(row.topResults) as ScrapeResult[] }));
        const verdict = identifyByName(businessName, points.map(p => p.listings));

        if (verdict.listings > 1) {
            await logger.warn(
                `[Matching] ${verdict.listings} different listings are called "${businessName}". Each point shows the best ranked one. Pick the exact business from the search to track a single location.`,
                'SCANNER', { scanId: scan.id, runId });
        }
        const nameless = verdict.listings === 0 && verdict.similar > 1;
        if (nameless) {
            await logger.warn(
                `[Matching] No listing is called "${businessName}", only ${verdict.similar} similar names were found. None of them is counted as yours. Pick the exact business from the search.`,
                'SCANNER', { scanId: scan.id, runId });
        }
        if (!verdict.id && !nameless) return;

        for (const { row, listings } of points) {
            const match = verdict.id ? matchTarget({ businessName, placeId: verdict.id }, listings) : null;
            const columns = matchColumns(match?.listing);
            if (columns.rank !== row.rank || columns.cid !== row.cid) {
                await prisma.result.update({ where: { id: row.id }, data: columns });
            }
        }
        if (!verdict.id) return;

        const saved = await prisma.scan.updateMany({
            where: { id: scan.id, currentRunId: runId, placeId: null },
            data: { placeId: verdict.id },
        });
        if (saved.count > 0) {
            scan.placeId = verdict.id;
            await logger.info(`[Matching] "${businessName}" is a single listing on Google Maps (id ${verdict.id}); tracking it by id from now on.`, 'SCANNER', { scanId: scan.id });
        }
    }

    /** Compare with the latest earlier run of this scan that covered at least half of the same points. */
    private async compareWithPreviousRun(rows: PointColumns[]): Promise<RunComparison | null> {
        const { scan, runId } = this;
        const runs = await prisma.result.groupBy({
            by: ['runId'],
            where: { scanId: scan.id, OR: [{ runId: null }, { runId: { not: runId } }] },
            _max: { capturedAt: true },
            orderBy: { _max: { capturedAt: 'desc' } },
            take: 5,
        });
        for (const run of runs) {
            const previous = await prisma.result.findMany({
                where: { scanId: scan.id, runId: run.runId, error: null },
                select: POINT_COLUMNS,
            });
            const comparison = compareRuns(previous, rows);
            if (comparison && comparison.points * 2 >= rows.length) return comparison;
        }
        return null;
    }
}

const POINT_COLUMNS = { lat: true, lng: true, rank: true, error: true, capturedAt: true } as const;
type PointColumns = Prisma.ResultGetPayload<{ select: typeof POINT_COLUMNS }>;

const round1 = (value: number) => Math.round(value * 10) / 10;

function mostCommon(values: (string | null)[]): string | null {
    const counts = new Map<string, number>();
    for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function matchColumns(listing: ScrapeResult | undefined) {
    if (!listing) return { rank: null, targetName: null, placeId: null, cid: null };
    const ids = listingIds(listing);
    return { rank: listing.rank, targetName: listing.name, placeId: ids.placeId ?? null, cid: ids.cid ?? null };
}

function describeSummary(summary: RunSummary): string {
    const parts = [`${summary.captured} of ${summary.total} points captured`];
    if (summary.ranked > 0) parts.push(`listed at ${summary.ranked}, average position ${summary.avgRank}`);
    return parts.join(', ');
}

/** Turn a comparison into an alert, or null when the change is too small to matter. */
function describeMovement(scan: Scan, c: RunComparison) {
    if (Math.abs(c.change) < ALERT_THRESHOLD) return null;
    const improved = c.change > 0;
    const who = scan.businessName || 'Your business';
    const visible = `Listed at ${c.currentRanked} of ${c.points} points (before: ${c.previousRanked}).`;

    let message = `${who} rank ${improved ? 'improved' : 'dropped'} by ${Math.abs(c.change).toFixed(1)} positions on average for "${scan.keyword}". ${visible}`;
    if (c.currentRanked === 0) message = `${who} no longer appears in the top results for "${scan.keyword}" at any of ${c.points} points (before: ${c.previousRanked}).`;
    else if (c.previousRanked === 0) message = `${who} now appears in the results for "${scan.keyword}" at ${c.currentRanked} of ${c.points} points (before: none).`;

    return { type: improved ? 'RANK_UP' : 'RANK_DOWN', direction: improved ? 'improved' : 'dropped', message };
}

/**
 * Run a scan that is waiting (status PENDING). If its current run already has
 * points, only the missing and failed ones are searched. Aborting the signal
 * interrupts the run at once; the caller sets the status that explains why.
 */
export async function runScan(scanId: string, signal?: AbortSignal): Promise<RunOutcome> {
    const scan = await prisma.scan.findUnique({ where: { id: scanId } });
    if (!scan || scan.status !== 'PENDING') return 'skipped';

    const runId = scan.currentRunId || createRunId();
    const claimed = await prisma.scan.updateMany({
        where: { id: scanId, status: 'PENDING', currentRunId: scan.currentRunId },
        data: { status: 'RUNNING', currentRunId: runId },
    });
    if (claimed.count === 0) return 'skipped';

    return new ScanRun({ ...scan, status: 'RUNNING', currentRunId: runId }, runId, signal).execute();
}
