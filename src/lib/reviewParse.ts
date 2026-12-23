/**
 * Pure helpers for review collection: link validation, decoding of Google's
 * review payloads, identity/de-duplication and relative dates. No browser and
 * no database, so everything here is unit-testable.
 */

import { cleanPlaceId, placeIdFromFeatureId } from './businessIdentity';
import { isGoogleHost } from './mapsPage';
import { parseReviewAge } from './reviewDates';

export interface ScrapedReview {
    reviewId?: string;
    reviewerName: string;
    reviewerUrl?: string;
    reviewImage?: string;
    reviewCount?: number;
    /** Photos the reviewer has ever contributed (account level). */
    photoCount?: number;
    rating: number;
    text?: string;
    /** Relative date as Google displays it, e.g. "Edited 2 months ago". */
    publishedDate?: string;
    responseText?: string;
    responseDate?: string;
    /** Exact timestamps (ISO 8601), when Google provides them. */
    publishedAt?: string;
    editedAt?: string;
    responseAt?: string;
    /** True when publishedAt was derived from a relative date. */
    publishedAtEstimated?: boolean;
    /** Language the review was written in; `text` is Google's English translation when it is not English. */
    language?: string;
    originalText?: string;
    originalResponse?: string;
    /** Photos attached to this review. */
    attachedPhotos?: number;
    /** Collected by an earlier run and kept because this run could not see it. */
    carriedOver?: boolean;
    /** When a kept review was last read from Google. Text and owner reply are as of then. */
    readAt?: string;
}

export type RatingDistribution = Record<1 | 2 | 3 | 4 | 5, number>;

export interface ReviewTopic {
    label: string;
    count: number;
}

// ─── Links ───────────────────────────────────────────────────────────────

export class InvalidBusinessUrlError extends Error { }

function isShortLink(url: URL): boolean {
    const host = url.hostname.toLowerCase();
    if (host === 'maps.app.goo.gl' || host === 'g.page' || host === 'share.google') return url.pathname.length > 1;
    if (host === 'goo.gl') return url.pathname.startsWith('/maps/');
    if (host === 'g.co') return url.pathname.startsWith('/kgs/');
    return false;
}

export interface BusinessUrl {
    url: string;
    /** Short links must be expanded before the place can be opened. */
    needsExpansion: boolean;
}

/**
 * Validate a pasted link and rewrite it to an English Google Maps URL.
 * The data path (`!9m1!1b1` etc.) is left alone: Google's nested counters
 * break when parts of it are removed.
 */
export function parseBusinessUrl(input: unknown): BusinessUrl {
    if (typeof input !== 'string' || !input.trim()) {
        throw new InvalidBusinessUrlError('A Google Maps business link is required.');
    }
    const trimmed = input.trim();
    let url: URL;
    try {
        url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`);
    } catch {
        throw new InvalidBusinessUrlError('That is not a valid link. Open the business in Google Maps and copy its link.');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new InvalidBusinessUrlError('Only http(s) Google Maps links are supported.');
    }
    if (url.port || url.username || url.password) {
        throw new InvalidBusinessUrlError('That is not a Google Maps link.');
    }
    url.protocol = 'https:';

    if (isShortLink(url)) return { url: url.toString(), needsExpansion: true };

    if (!isGoogleHost(url.hostname) || !/(?:^|\.)google\./i.test(url.hostname)) {
        throw new InvalidBusinessUrlError('Only Google Maps links are supported. Open the business in Google Maps and copy its link.');
    }

    const placeId = url.searchParams.get('placeid') || url.searchParams.get('place_id');
    if (url.pathname.startsWith('/local/') && placeId) {
        return { url: withEnglish(new URL(`https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(placeId)}`)), needsExpansion: false };
    }
    if (url.pathname === '/search' && url.searchParams.get('q')) {
        const search = new URL('https://www.google.com/maps/search/');
        search.searchParams.set('api', '1');
        search.searchParams.set('query', url.searchParams.get('q')!);
        return { url: withEnglish(search), needsExpansion: false };
    }

    const isMaps = /^maps\./i.test(url.hostname) || url.pathname === '/maps' || url.pathname.startsWith('/maps/');
    if (!isMaps) {
        throw new InvalidBusinessUrlError('That Google link does not point to a business on Google Maps.');
    }
    return { url: withEnglish(url), needsExpansion: false };
}

function withEnglish(url: URL): string {
    url.searchParams.set('hl', 'en');
    url.searchParams.set('gl', 'us');
    for (const p of ['entry', 'g_ep', 'authuser', 'rclk']) url.searchParams.delete(p);
    return url.toString();
}

/** Business name as written in a /maps/place/<name>/ link, if any. */
export function businessNameFromUrl(input: string): string | undefined {
    const m = input.match(/\/maps\/place\/([^/@?]+)/);
    if (!m) return undefined;
    try {
        const name = decodeURIComponent(m[1].replace(/\+/g, ' ')).trim();
        return name && !name.startsWith('data=') ? name : undefined;
    } catch {
        return undefined;
    }
}

// ─── Place identifiers ───────────────────────────────────────────────────

export function featureIdFromUrl(url: string): string | undefined {
    return decodeSafe(url).match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i)?.[1];
}

export function placeIdFromUrl(url: string): string | undefined {
    const written = decodeSafe(url).match(/(?:!1s|!19s|place_id:)(ChIJ[\w-]+)/)?.[1];
    if (written) return cleanPlaceId(written) ?? undefined;
    const featureId = featureIdFromUrl(url);
    // "0x0:0x…" names the business but not its map cell, so no place ID follows from it
    if (!featureId || /^0x0+:|:0x0+$/i.test(featureId)) return undefined;
    return placeIdFromFeatureId(featureId) ?? undefined;
}

function decodeSafe(value: string): string {
    try { return decodeURIComponent(value); } catch { return value; }
}

// ─── Payload decoding ────────────────────────────────────────────────────

/** Requests that carry reviews. `qv9Egd` is the current batchexecute RPC. */
export function isReviewResponseUrl(url: string): boolean {
    return /[?&]rpcids=[^&]*qv9Egd/.test(url)
        || /\/maps\/(?:rpc|preview)\/(?:listugcposts|review\/listentitiesreviews)/.test(url)
        || /\/maps\/preview\/place\?/.test(url);
}

/**
 * Google wraps responses in an anti-JSON prefix and, for batchexecute, in
 * length-prefixed chunks. Pull out every complete top-level array.
 */
export function extractJsonArrays(body: string): unknown[] {
    const found: unknown[] = [];
    let i = body.indexOf('[');
    while (i !== -1) {
        let depth = 0;
        let inString = false;
        let end = -1;
        for (let j = i; j < body.length; j++) {
            const c = body.charCodeAt(j);
            if (inString) {
                if (c === 92) j++;
                else if (c === 34) inString = false;
            } else if (c === 34) inString = true;
            else if (c === 91) depth++;
            else if (c === 93 && --depth === 0) { end = j; break; }
        }
        if (end === -1) break;
        try { found.push(JSON.parse(body.slice(i, end + 1))); } catch { /* not a JSON chunk */ }
        i = body.indexOf('[', end + 1);
    }
    return found;
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

function isoFromMicros(value: unknown): string | undefined {
    const micros = Number(value);
    if (!Number.isFinite(micros) || micros < 1e15 || micros > 4e15) return undefined;
    return new Date(micros / 1000).toISOString();
}

function isReviewNode(node: any[]): boolean {
    return isStr(node[0]) && node[0].length >= 16
        && Array.isArray(node[1]) && Array.isArray(node[1][4])
        && Array.isArray(node[2]) && Array.isArray(node[2][0])
        && Number.isInteger(node[2][0][0]) && node[2][0][0] >= 1 && node[2][0][0] <= 5;
}

/** Text blocks hold the original first and Google's translation, if any, second. */
function readText(blocks: any): { text?: string; original?: string } {
    const original = isStr(blocks?.[0]?.[0]) ? blocks[0][0].trim() : undefined;
    const translated = isStr(blocks?.[1]?.[0]) ? blocks[1][0].trim() : undefined;
    return translated ? { text: translated, original } : { text: original || undefined };
}

function parseReviewNode(node: any[]): ScrapedReview {
    const [reviewId, meta, content, reply] = node;
    const author = Array.isArray(meta[4][5]) ? meta[4][5] : [];
    const written = readText(content[15]);
    const response = Array.isArray(reply) ? readText(reply[14]) : {};
    const publishedAt = isoFromMicros(meta[2]);
    const editedAt = isoFromMicros(meta[3]);

    return {
        reviewId,
        reviewerName: isStr(author[0]) ? author[0] : 'Anonymous',
        reviewerUrl: isStr(author[2]?.[0]) ? author[2][0] : (isStr(meta[4][2]?.[0]) ? meta[4][2][0] : undefined),
        reviewImage: isStr(author[1]) ? author[1] : undefined,
        reviewCount: typeof author[5] === 'number' ? author[5] : undefined,
        photoCount: typeof author[6] === 'number' ? author[6] : undefined,
        rating: content[0][0],
        text: written.text,
        originalText: written.original,
        publishedDate: isStr(meta[6]) ? meta[6] : undefined,
        responseText: response.text,
        originalResponse: response.original,
        responseDate: response.text && isStr(reply[3]) ? reply[3] : undefined,
        publishedAt,
        editedAt: editedAt && editedAt !== publishedAt ? editedAt : undefined,
        responseAt: response.text ? isoFromMicros(reply[1]) : undefined,
        language: isStr(content[14]?.[0]) ? content[14][0] : undefined,
        attachedPhotos: Array.isArray(content[2]) ? content[2].length : 0,
    };
}

/**
 * Decode every review in a Maps response. With `featureId` given, reviews that
 * belong to a different place are ignored.
 */
export function parseReviewsPayload(body: string, featureId?: string): ScrapedReview[] {
    const wantedCid = featureId?.split(':')[1]?.toLowerCase();
    const reviews: ScrapedReview[] = [];

    const visit = (value: unknown) => {
        if (!Array.isArray(value)) return;
        if (value[0] === 'wrb.fr' && isStr(value[2])) {
            try { visit(JSON.parse(value[2])); } catch { /* unrelated RPC */ }
            return;
        }
        if (isReviewNode(value)) {
            const owner = isStr(value[1][0]) ? value[1][0].split(':')[1]?.toLowerCase() : undefined;
            if (!wantedCid || !owner || owner === wantedCid) reviews.push(parseReviewNode(value));
            return;
        }
        for (const item of value) visit(item);
    };

    for (const chunk of extractJsonArrays(body)) visit(chunk);
    return dedupeReviews(reviews);
}

export function parseRatingRows(labels: string[]): RatingDistribution | undefined {
    const dist: RatingDistribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let rows = 0;
    for (const label of labels) {
        const m = label.match(/([1-5])\s*stars?,\s*([\d.,\s]+?)\s*reviews?/i);
        if (!m) continue;
        dist[Number(m[1]) as 1 | 2 | 3 | 4 | 5] = parseInt(m[2].replace(/\D/g, ''), 10) || 0;
        rows++;
    }
    return rows === 5 && distributionTotal(dist) > 0 ? dist : undefined;
}

export function distributionTotal(dist: RatingDistribution): number {
    return dist[1] + dist[2] + dist[3] + dist[4] + dist[5];
}

export function parseTopicLabels(labels: string[]): ReviewTopic[] {
    const topics: ReviewTopic[] = [];
    for (const label of labels) {
        const m = label.match(/^(.+?),\s*mentioned in\s*([\d.,]+)\s*reviews?/i);
        if (m) topics.push({ label: m[1].trim(), count: parseInt(m[2].replace(/\D/g, ''), 10) });
    }
    return topics.sort((a, b) => b.count - a.count);
}

// ─── Identity ────────────────────────────────────────────────────────────

/** Google allows one review per account per place, so the author identifies it. */
export function contributorId(reviewerUrl?: string | null): string | undefined {
    return reviewerUrl?.match(/\/contrib\/(\d+)/)?.[1];
}

function identityKeys(r: ScrapedReview): string[] {
    const keys: string[] = [];
    if (r.reviewId) keys.push(`id:${r.reviewId}`);
    const author = contributorId(r.reviewerUrl);
    if (author) keys.push(`by:${author}`);
    if (keys.length === 0) {
        keys.push(`fp:${r.reviewerName.toLowerCase().trim()}|${r.rating}|${(r.text || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 50)}`);
    }
    return keys;
}

/** Keep the first copy, filling its gaps (and a truncated text) from later ones. */
export function dedupeReviews(reviews: ScrapedReview[]): ScrapedReview[] {
    const byKey = new Map<string, ScrapedReview>();
    const unique: ScrapedReview[] = [];
    for (const review of reviews) {
        const keys = identityKeys(review);
        const existing = keys.map(k => byKey.get(k)).find(Boolean);
        if (!existing) {
            const copy = { ...review };
            unique.push(copy);
            keys.forEach(k => byKey.set(k, copy));
            continue;
        }
        for (const [field, value] of Object.entries(review) as [keyof ScrapedReview, any][]) {
            if (existing[field] === undefined || existing[field] === null || existing[field] === '') {
                (existing as any)[field] = value;
            }
        }
        if (isTruncationOf(existing.text, review.text)) existing.text = review.text;
        if (isTruncationOf(existing.responseText, review.responseText)) existing.responseText = review.responseText;
        keys.forEach(k => byKey.set(k, existing));
    }
    return unique;
}

function isTruncationOf(short?: string, full?: string): boolean {
    if (!short || !full || full.length <= short.length) return false;
    const stem = short.replace(/\s*(?:…|\.\.\.)?\s*(?:More)?\s*$/, '');
    return stem.length > 0 && full.startsWith(stem);
}

/**
 * Fresh reviews first, then every known review this run did not return.
 * `known` must already carry `publishedAt` and `responseAt` so the relative
 * dates can be brought up to date.
 */
export function carryForward(fresh: ScrapedReview[], known: ScrapedReview[], now = new Date()): ScrapedReview[] {
    const seen = new Set(fresh.flatMap(identityKeys));
    const kept = dedupeReviews(known)
        .filter(r => !identityKeys(r).some(k => seen.has(k)))
        .map(r => ({
            ...r,
            carriedOver: true,
            publishedDate: refreshRelativeDate(r.publishedDate, r.editedAt || r.publishedAt, now),
            responseDate: refreshRelativeDate(r.responseDate, r.responseAt, now),
        }));
    return [...fresh, ...kept];
}

// ─── Relative dates ──────────────────────────────────────────────────────

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Date a relative phrase stood for when it was read; undefined if unreadable. */
export function dateFromRelative(relative: string | null | undefined, readAt: Date): Date | undefined {
    return parseReviewAge(relative, readAt)?.estimated;
}

export function toRelativeDate(date: Date, now: Date): string {
    const elapsed = Math.max(0, now.getTime() - date.getTime());
    const days = Math.floor(elapsed / DAY_MS);
    let months = (now.getFullYear() - date.getFullYear()) * 12 + now.getMonth() - date.getMonth();
    if (now.getDate() < date.getDate()) months--;

    const say = (n: number, unit: string) => n === 1 ? `${unit === 'hour' ? 'an' : 'a'} ${unit} ago` : `${n} ${unit}s ago`;
    if (months >= 12) return say(Math.floor(months / 12), 'year');
    if (months >= 1) return say(months, 'month');
    if (days >= 7) return say(Math.floor(days / 7), 'week');
    if (days >= 1) return say(days, 'day');
    return say(Math.max(1, Math.floor(elapsed / HOUR_MS)), 'hour');
}

function refreshRelativeDate(relative: string | undefined, date: string | undefined, now: Date): string | undefined {
    if (!date) return relative;
    return (/^edited/i.test(relative || '') ? 'Edited ' : '') + toRelativeDate(new Date(date), now);
}
