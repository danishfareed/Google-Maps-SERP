/**
 * Google Maps payload parser.
 *
 * Google Maps fills its result list from one JSON response
 * (`/search?tbm=map&...`), and a business panel from another
 * (`/maps/preview/place?...`). Both describe a business with the same
 * positional array, so one reader serves scans and lookups alike.
 *
 * Everything here is pure and runs in Node and in the browser.
 */

import type { ScrapeResult } from './scraper';

// ── Identifiers ──────────────────────────────────────────────────────────

/**
 * A business has three interchangeable identifiers:
 *  - feature id  "0x89c25853c46c584d:0x2be347662f0035e" (map cell : customer id)
 *  - CID         "197653116721562462" (the customer id, in decimal)
 *  - Place ID    "ChIJTVhsxFNYwokRXgPwYnY0vgI" (both halves, base64 encoded)
 */
const FEATURE_ID = /0x([0-9a-f]{1,16}):0x([0-9a-f]{1,16})/i;
const PLACE_ID = /ChIJ[A-Za-z0-9_-]+/;
const FULL_PLACE_ID = /^ChIJ[A-Za-z0-9_-]{23}$/;

function hexToDecimal(hex: string): string {
    return BigInt('0x' + hex).toString();
}

/** Split a complete Place ID into its cell and customer id, both in hex. */
function decodePlaceId(placeId: string): { cell: string; customer: string } | null {
    if (!FULL_PLACE_ID.test(placeId)) return null;
    const binary = atob(placeId.replace(/-/g, '+').replace(/_/g, '/') + '=');
    const bytes = Array.from(binary, char => char.charCodeAt(0));
    if (bytes.length !== 20 || bytes[11] !== 0x11) return null;
    const littleEndianHex = (start: number) => bytes
        .slice(start, start + 8)
        .reverse()
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('');
    return { cell: littleEndianHex(3), customer: littleEndianHex(12) };
}

/** Convert "0x...:0x..." to its "ChIJ..." Place ID, or '' when the cell half is missing. */
export function featureIdToPlaceId(featureId: string): string {
    const match = FEATURE_ID.exec(featureId || '');
    if (!match || /^0+$/.test(match[1])) return '';
    const littleEndianBytes = (hex: string) => (hex.padStart(16, '0').match(/../g) as string[])
        .reverse()
        .map(pair => parseInt(pair, 16));
    const bytes = [0x0a, 0x12, 0x09, ...littleEndianBytes(match[1]), 0x11, ...littleEndianBytes(match[2])];
    return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

/**
 * Reduce any stored or scraped Place ID to a clean "ChIJ..." id.
 * Accepts ids with a query string attached ("ChIJabc?authuser=0&hl=en"), ids
 * embedded in a URL, and hex feature ids. Returns '' when there is none, which
 * includes a bare CID: that holds only half of a Place ID.
 */
export function normalizePlaceId(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    return PLACE_ID.exec(raw)?.[0] || featureIdToPlaceId(raw);
}

/**
 * Reduce any identifier (CID, hex feature id, Place ID, polluted or not) to the
 * decimal CID, or '' when it holds none. Two identifiers name the same business
 * exactly when their CIDs are equal, so this is the value to compare.
 */
export function normalizeCid(raw: unknown): string {
    if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'bigint') return '';
    const text = String(raw).trim();
    if (/^\d+$/.test(text)) return text;

    const feature = FEATURE_ID.exec(text);
    if (feature) return hexToDecimal(feature[2]);

    const placeId = PLACE_ID.exec(text)?.[0];
    const decoded = placeId ? decodePlaceId(placeId) : null;
    return decoded ? hexToDecimal(decoded.customer) : '';
}

// ── Payloads ─────────────────────────────────────────────────────────────

export interface MapsPayload {
    /** list: several results; place: Google went straight to one business; empty: no matches. */
    kind: 'list' | 'place' | 'empty';
    /** Organic results in on-screen order, without ads or duplicates, ranked from 1. */
    results: ScrapeResult[];
    /** How many organic entries Google sent, before duplicates were removed. */
    listed: number;
    /** CIDs of the paid placements sent alongside the results. */
    adCids: string[];
}

/** Positions inside the array that describes one business. */
const FIELD = {
    addressParts: 2,
    rating: 4,
    website: 7,
    coordinates: 9,
    featureId: 10,
    name: 11,
    categories: 13,
    nameAndAddress: 18,
    photos: 37,
    address: 39,
    hidesAddress: 40,
    placeId: 78,
    serviceAreaOnly: 170,
    phone: 178,
    profile: 181,
    hours: 203,
} as const;

/** Positions inside the response itself. */
const RESPONSE = { query: 0, ads: 2, place: 6, listings: 64 } as const;

/** A response describing real results is hundreds of KB; an empty one is about 2 KB. */
const MAX_EMPTY_RESPONSE = 50_000;

const AD_LINK = /https?:\/\/(?:www\.)?google(?:adservices)?\.[a-z.]+\/(?:pagead\/)?aclk\?/i;

function get(source: unknown, ...path: (string | number)[]): any {
    let current: any = source;
    for (const key of path) {
        if (current === null || typeof current !== 'object') return undefined;
        current = current[key];
    }
    return current;
}

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const asNumber = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/** Undo Google's anti-JSON prefix, and the envelope used for later pages. */
function decodeResponse(raw: string): unknown {
    const text = raw.trimStart().replace(/^\)\]\}'\s*/, '').replace(/\/\*""\*\/\s*$/, '');
    try {
        const data = JSON.parse(text);
        return data && typeof data.d === 'string' ? decodeResponse(data.d) : data;
    } catch {
        return null;
    }
}

function isBusiness(value: unknown): value is unknown[] {
    return Array.isArray(value)
        && asText(value[FIELD.name]).length > 0
        && (FEATURE_ID.test(asText(value[FIELD.featureId])) || PLACE_ID.test(asText(value[FIELD.placeId])));
}

/** Find the largest list of businesses anywhere outside the ad section. */
function searchForListings(data: unknown[]): unknown[][] {
    let best: unknown[][] = [];
    const visit = (node: unknown, depth: number) => {
        if (depth > 8 || !Array.isArray(node)) return;
        const businesses = node
            .map(item => (isBusiness(item) ? item : Array.isArray(item) ? item.find(isBusiness) : undefined))
            .filter(Boolean) as unknown[][];
        if (businesses.length > Math.max(1, best.length)) best = businesses;
        for (const item of node) visit(item, depth + 1);
    };
    data.forEach((section, index) => { if (index !== RESPONSE.ads) visit(section, 1); });
    return best;
}

/**
 * Read a Google Maps response. Returns null when it is not one we understand,
 * which is different from an empty result list (`kind: 'empty'`).
 */
export function parseMapsPayload(raw: string): MapsPayload | null {
    if (!raw) return null;
    const data = decodeResponse(raw);
    if (!Array.isArray(data)) return null;

    const listings = get(data, RESPONSE.listings);
    const hasListings = Array.isArray(listings) && listings.length > 0;
    let businesses: unknown[][] = [];
    let kind: MapsPayload['kind'] = 'list';

    if (hasListings) {
        businesses = listings
            .filter((entry: unknown) => !AD_LINK.test(JSON.stringify(entry)))
            .map((entry: unknown) => get(entry, 1))
            .filter(isBusiness);
    }
    if (businesses.length === 0) {
        const direct = get(data, RESPONSE.query, 1);
        businesses = (Array.isArray(direct) ? direct : []).map((entry: unknown) => get(entry, 14)).filter(isBusiness);
        if (businesses.length === 0 && isBusiness(get(data, RESPONSE.place))) businesses = [get(data, RESPONSE.place)];
        if (businesses.length === 1) kind = 'place';
    }
    if (businesses.length === 0) businesses = searchForListings(data);

    if (businesses.length === 0) {
        const answersQuery = typeof get(data, RESPONSE.query, 0) === 'string' && Array.isArray(get(data, RESPONSE.query, 1));
        if (!answersQuery || hasListings || raw.length > MAX_EMPTY_RESPONSE) return null;
        return { kind: 'empty', results: [], listed: 0, adCids: [] };
    }

    return {
        kind,
        results: rankResults(businesses.map(toScrapeResult)),
        listed: businesses.length,
        adCids: readAdCids(get(data, RESPONSE.ads)),
    };
}

function readAdCids(section: unknown): string[] {
    const cids = new Set<string>();
    const visit = (node: unknown, depth: number) => {
        if (depth > 6 || !Array.isArray(node)) return;
        if (typeof node[0] === 'string' && FEATURE_ID.test(node[0])) cids.add(normalizeCid(node[0]));
        for (const item of node) visit(item, depth + 1);
    };
    visit(section, 0);
    return [...cids];
}

const identityOf = (result: ScrapeResult): string =>
    result.cid || result.placeId || `${result.name}|${result.address || ''}`.toLowerCase();

/** Drop repeats of the same business and number what remains from 1. */
export function rankResults(results: ScrapeResult[]): ScrapeResult[] {
    const seen = new Set<string>();
    return results
        .filter(result => {
            const identity = identityOf(result);
            if (seen.has(identity)) return false;
            seen.add(identity);
            return true;
        })
        .map((result, index) => ({ ...result, rank: index + 1 }));
}

/** Convert one positional business array. The caller assigns the rank. */
function toScrapeResult(business: unknown[]): ScrapeResult {
    const name = asText(business[FIELD.name]);
    const featureId = asText(business[FIELD.featureId]);
    const placeId = normalizePlaceId(business[FIELD.placeId]) || normalizePlaceId(featureId);
    const cid = normalizeCid(featureId) || normalizeCid(placeId);
    const address = readAddress(business, name);
    const categories = (Array.isArray(business[FIELD.categories]) ? business[FIELD.categories] as unknown[] : [])
        .map(category => asText(Array.isArray(category) ? category[0] : category))
        .filter(Boolean);
    const isSAB = business[FIELD.hidesAddress] === 1 || business[FIELD.serviceAreaOnly] === 1 || !address;
    const profileId = String(get(business, FIELD.profile, 5) || '');
    const status = asText(get(business, FIELD.hours, 1, 4, 0));

    const result: ScrapeResult = {
        name,
        rating: asNumber(get(business, FIELD.rating, 7)),
        reviews: asNumber(get(business, FIELD.rating, 8)) || 0,
        address,
        url: cid ? `https://www.google.com/maps?cid=${cid}` : '',
        rank: 0,
        category: categories[0] || '',
        isSAB,
        phone: asText(get(business, FIELD.phone, 0, 0)) || asText(get(business, FIELD.phone, 0, 3)) || undefined,
        website: readWebsite(get(business, FIELD.website, 0)),
        priceLevel: asText(get(business, FIELD.rating, 2)) || undefined,
        cid: cid || undefined,
        placeId: placeId || undefined,
        businessProfileId: /^\d{10,20}$/.test(profileId) ? profileId : undefined,
        allCategories: categories.length > 0 ? categories : undefined,
        photosCount: asNumber(get(business, FIELD.photos, 1)),
        openNow: status ? isOpenStatus(status) : undefined,
        lat: asNumber(get(business, FIELD.coordinates, 2)),
        lng: asNumber(get(business, FIELD.coordinates, 3)),
    };
    return { ...result, profileCompleteness: scoreCompleteness(result) };
}

function readAddress(business: unknown[], name: string): string {
    const address = asText(business[FIELD.address]);
    if (address) return address;
    const parts = business[FIELD.addressParts];
    if (Array.isArray(parts) && parts.length > 0) return parts.map(asText).filter(Boolean).join(', ');
    const full = asText(business[FIELD.nameAndAddress]);
    return full.startsWith(`${name}, `) ? full.slice(name.length + 2) : '';
}

function readWebsite(value: unknown): string | undefined {
    let url = asText(value);
    if (url.startsWith('/url?')) url = new URLSearchParams(url.slice(5)).get('q') || '';
    return /^https?:\/\//i.test(url) ? url : undefined;
}

/** "Open 24 hours", "Open · Closes 9 PM", "Closes soon · 8 PM" are open; "Opens 9 AM", "Closed" are not. */
function isOpenStatus(status: string): boolean {
    return /^(open\b|closes soon)/i.test(status);
}

/** The 0-100 score documented on the Help page. */
function scoreCompleteness(business: ScrapeResult): number {
    const categories = business.allCategories?.length || 0;
    let score = 0;
    if (business.name) score += 15;
    if (business.address) score += 15;
    if (business.rating) score += 10;
    if (business.reviews) score += 10;
    if (business.phone) score += 10;
    if (business.website) score += 10;
    if (categories > 0) score += 10;
    if (categories > 1) score += 5;
    if (business.priceLevel) score += 5;
    if (!business.isSAB) score += 5;
    if (business.yearsInBusiness) score += 5;
    return score;
}

// ── Result cards ─────────────────────────────────────────────────────────

/** What a result card shows on screen, read from the page. */
export interface ListCard {
    name: string;
    href: string;
    /** Visible text, one entry per line. */
    lines: string[];
    /** Accessible label of the star rating, e.g. "4.7 stars 74 Reviews". */
    ratingLabel: string;
    website: string;
    sponsored: boolean;
}

const PHONE = /^\+?[\d\s().-]{7,}$/;
const ICON_GLYPHS = /[\uE000-\uF8FF]/g;

/**
 * Read a result from its on-screen card. Cards abbreviate the address and show
 * only the primary category, so this backs up the payload rather than replacing it.
 */
export function parseListCard(card: ListCard): ScrapeResult {
    const segments = (line: string) => line.replace(ICON_GLYPHS, '').split('·').map(part => part.trim()).filter(Boolean);
    const lines = card.lines.map(line => line.trim()).filter(line => line && line !== card.name);
    const cid = normalizeCid(card.href);
    const coordinates = readCoordinates(card.href);

    // "Plumber · 166 W Washington St" sits between the rating and the opening hours.
    const isStatus = (line: string) => /^(open|opens|closed|closes|temporarily|permanently)\b/i.test(line);
    const isRating = (line: string) => /^(\d([.,]\d)?|\([\d,.]+\).*|no reviews)$/i.test(line);
    const summary = lines.find(line => !isRating(line) && !isStatus(line) && !/^sponsored$/i.test(line));
    const [category = '', ...details] = summary ? segments(summary) : [];
    const address = details.filter(part => !PHONE.test(part) && !/^[$€£₹]/.test(part)).pop() || '';
    const phone = lines.flatMap(segments).find(part => PHONE.test(part) && part.replace(/\D/g, '').length >= 7);
    const status = lines.find(isStatus);
    const years = lines.join(' ').match(/(\d+)\+?\s+years?\s+in\s+business/i);

    const rating = card.ratingLabel.match(/^([\d.]+)\s+stars?/i);
    const reviews = card.ratingLabel.match(/([\d,]+)\s+reviews?/i);

    const result: ScrapeResult = {
        name: card.name,
        rating: rating ? parseFloat(rating[1]) : undefined,
        reviews: reviews ? parseInt(reviews[1].replace(/,/g, ''), 10) : 0,
        address,
        url: cid ? `https://www.google.com/maps?cid=${cid}` : card.href,
        rank: 0,
        category,
        // Hotel cards leave out the address, the hours and the phone alike; there it means nothing.
        isSAB: !address && !!(phone || status),
        phone,
        website: /^https?:\/\//i.test(card.website) ? card.website : undefined,
        cid: cid || undefined,
        placeId: normalizePlaceId(card.href) || undefined,
        allCategories: category ? [category] : undefined,
        openNow: status ? isOpenStatus(status) : undefined,
        yearsInBusiness: years ? parseInt(years[1], 10) : undefined,
        lat: coordinates?.lat,
        lng: coordinates?.lng,
    };
    return { ...result, profileCompleteness: scoreCompleteness(result) };
}

/** The business location in a Maps link (`!3d<lat>!4d<lng>`), not the map viewport. */
export function readCoordinates(url: string): { lat: number; lng: number } | null {
    const match = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(url);
    return match ? { lat: parseFloat(match[1]), lng: parseFloat(match[2]) } : null;
}

/**
 * Put the results in the order shown on screen. The payload normally already
 * matches; this settles any difference in favour of what a searcher sees, and
 * fills in a card the payload did not describe.
 */
export function alignWithScreen(results: ScrapeResult[], cards: ListCard[], adCids: string[] = []): ScrapeResult[] {
    const known = new Map(results.map(result => [result.cid, result]));
    const shown = cards
        .filter(card => !card.sponsored)
        .map(parseListCard)
        .filter(card => card.cid && (known.has(card.cid) || !adCids.includes(card.cid)))
        .map(card => known.get(card.cid) || card);
    return rankResults([...shown, ...results]);
}
