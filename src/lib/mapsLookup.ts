/**
 * Finds a business from whatever a user pastes: a Maps link of any kind, a
 * short link, an id, or plain text.
 */

import type { Page } from 'playwright-core';
import { normalizeCid, readCoordinates, type MapsPayload } from './apiParser';
import { isGoogleHost, openMapsPage } from './mapsPage';
import { scrapePlacePanel, type ScrapeResult } from './scraper';

export interface LookupBusiness {
    name: string;
    address: string;
    lat: number | null;
    lng: number | null;
    url: string;
    placeId: string;
    cid: string;
    category: string;
    rating: number | null;
    reviews: number;
    phone: string;
    website: string;
}

export type LookupTarget =
    /** One known business. `name` and `near` come from the link and help if the id no longer resolves. */
    | { kind: 'place'; cid: string; name?: string; near?: Coordinates }
    | { kind: 'search'; text: string; near?: Coordinates }
    /** A Google link that has to be opened to learn where it leads. */
    | { kind: 'link'; url: string }
    | { kind: 'invalid'; reason: string };

interface Coordinates { lat: number; lng: number }

const MAX_INPUT = 4096;
const MAX_RESULTS = 10;

/** Work out what the input refers to, without touching the network. */
export function classifyLookup(input: string): LookupTarget {
    const text = input.trim();
    if (!text) return { kind: 'invalid', reason: 'Enter a business name or a Google Maps link.' };
    if (text.length > MAX_INPUT) return { kind: 'invalid', reason: 'That is too long to be a business name or a link.' };

    // A bare id. Shorter numbers are left alone: they could be phone numbers.
    if (/^(?:\d{16,20}|ChIJ[\w-]{23}|0x[0-9a-f]+:0x[0-9a-f]+)$/i.test(text)) {
        const cid = normalizeCid(text);
        if (cid) return { kind: 'place', cid };
    }

    // Sharing from a phone puts the business name in front of the link.
    const link = /https?:\/\/\S+/i.exec(text)?.[0] || withScheme(text);
    if (!link) {
        if (/^(?:[a-z][a-z0-9+.-]*:\/\/|(?:javascript|data|file|blob|about|vbscript):)/i.test(text)) {
            return { kind: 'invalid', reason: 'Only Google Maps links are supported.' };
        }
        return { kind: 'search', text };
    }
    return classifyLink(link);
}

/** Links are often copied without "https://". Anything that is not a Google address stays plain text. */
function withScheme(text: string): string | null {
    const host = /^([a-z0-9.-]+)\/\S*$/i.exec(text)?.[1];
    return host && isGoogleHost(host) ? `https://${text}` : null;
}

function classifyLink(link: string): LookupTarget {
    let url: URL;
    try {
        url = new URL(link);
    } catch {
        return { kind: 'invalid', reason: 'That link is incomplete. Copy it again from Google Maps.' };
    }
    if (!isGoogleHost(url.hostname)) {
        return { kind: 'invalid', reason: 'Only Google Maps links are supported. Paste a link from Google Maps, or type the business name.' };
    }

    // Google wraps links in redirects of its own; look at what is inside.
    const params = url.searchParams;
    const wrapped = url.hostname.startsWith('consent.') ? params.get('continue')
        : url.pathname === '/url' ? params.get('q') || params.get('url')
            : null;
    if (wrapped && /^https?:\/\//i.test(wrapped)) return classifyLink(wrapped);

    const path = safeDecode(url.pathname);
    const place = readCoordinates(path);
    const viewport = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(path);
    const near = place || (viewport ? { lat: parseFloat(viewport[1]), lng: parseFloat(viewport[2]) } : undefined);
    const name = pathSegment(path, 'place');

    const cid = readCid(url, path);
    if (cid) return { kind: 'place', cid, name, near };

    const query = (params.get('query') || params.get('q') || pathSegment(path, 'search') || name || '').trim();
    if (query) return { kind: 'search', text: query, near };

    return { kind: 'link', url: `https://${url.hostname}${url.pathname}${url.search}` };
}

/** Find the business id in any of the places Google puts one. */
function readCid(url: URL, path: string): string {
    const params = url.searchParams;
    for (const key of ['cid', 'ludocid']) {
        const value = params.get(key);
        if (value && /^\d{4,20}$/.test(value)) return value;
    }
    for (const key of ['placeid', 'place_id', 'query_place_id', 'ftid', 'q', 'query']) {
        const value = params.get(key);
        if (value && /^(?:place_id:)?\s*(?:ChIJ|0x)/i.test(value)) {
            const cid = normalizeCid(value);
            if (cid) return cid;
        }
    }
    // Directions name every stop; the last one is the destination.
    const ids = path.match(/!1s(?:0x[0-9a-f]+:0x[0-9a-f]+|ChIJ[\w-]{23})/gi) || [];
    const inPath = path.startsWith('/maps/dir/') ? ids[ids.length - 1] : ids[0];
    return normalizeCid(inPath) || normalizeCid(/lrd=(0x[0-9a-f]+:0x[0-9a-f]+)/i.exec(safeDecode(url.hash))?.[1]);
}

function pathSegment(path: string, section: 'place' | 'search'): string | undefined {
    const segment = new RegExp(`/maps/${section}/([^/]+)`).exec(path)?.[1];
    if (!segment || segment.startsWith('@') || segment.startsWith('data=')) return undefined;
    return segment.replace(/\+/g, ' ').trim() || undefined;
}

function safeDecode(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

/**
 * Follow a short link one hop at a time. Each hop is checked before it is
 * requested, so a link cannot lead the server to an address outside Google.
 */
export async function resolveLink(start: string, fetchPage: typeof fetch = fetch): Promise<LookupTarget> {
    let target: LookupTarget = { kind: 'link', url: start };
    for (let hop = 0; hop < 6 && target.kind === 'link'; hop++) {
        const response = await fetchPage(target.url, {
            redirect: 'manual',
            headers: { 'Accept-Language': 'en-US,en;q=0.9' },
            signal: AbortSignal.timeout(10_000),
        }).catch(() => {
            throw new Error('The short link could not be opened. Open it in a browser and paste the full address it leads to.');
        });
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) break;
        target = classifyLink(new URL(location, target.url).toString());
    }
    return target;
}

const placeUrl = (cid: string) => `https://www.google.com/maps?cid=${cid}&hl=en`;

function searchUrl(text: string, near?: Coordinates): string {
    const viewport = near ? `@${near.lat},${near.lng},14z/` : '';
    return `https://www.google.com/maps/search/${encodeURIComponent(text)}/${viewport}?hl=en`;
}

/** Search for businesses by name. The best match comes first; [] when Google finds nothing. */
export async function searchBusinesses(page: Page, text: string, near?: Coordinates): Promise<LookupBusiness[]> {
    return (await readBusinesses(page, searchUrl(text, near))).slice(0, MAX_RESULTS);
}

/** Look up a link or typed text. `results` holds the alternatives when the input was a search. */
export async function lookupBusiness(page: Page, target: LookupTarget): Promise<{ business: LookupBusiness | null; results: LookupBusiness[] }> {
    let resolved = target.kind === 'link' ? await resolveLink(target.url) : target;
    if (resolved.kind === 'link') {
        // No redirect to follow: the page itself decides where to go.
        const results = await readBusinesses(page, resolved.url, true);
        if (results.length > 0) return { business: results[0], results };
        resolved = classifyLink(page.url());
        if (resolved.kind === 'link') return { business: null, results: [] };
    }
    if (resolved.kind === 'invalid') throw new LookupInputError(resolved.reason);

    if (resolved.kind === 'search') {
        const results = await searchBusinesses(page, resolved.text, resolved.near);
        return { business: results[0] || null, results };
    }

    const { cid, name, near } = resolved;
    const [business] = await readBusinesses(page, placeUrl(cid), true);
    if (business) return { business, results: [] };
    // The id can stop resolving after Google merges two listings; its name may still be found.
    const results = name ? await searchBusinesses(page, name, near) : [];
    return { business: results.find(result => result.cid === cid) || null, results };
}

/** The input can never work, as opposed to Google failing to answer. */
export class LookupInputError extends Error { }

async function readBusinesses(page: Page, url: string, optional = false): Promise<LookupBusiness[]> {
    const session = await openMapsPage(page, url);
    session.close();
    const results = resultsOf(session.payload) || await fromPanel(page);
    if (results) return results.map(toLookupBusiness);
    if (optional) return [];
    throw new Error('Google Maps did not return a readable answer. Please try again.');
}

const resultsOf = (payload: MapsPayload | null): ScrapeResult[] | null => (payload ? payload.results : null);

async function fromPanel(page: Page): Promise<ScrapeResult[] | null> {
    if (!isGoogleHost(new URL(page.url()).hostname)) return null;
    const place = await scrapePlacePanel(page);
    return place ? [place] : null;
}

function toLookupBusiness(result: ScrapeResult): LookupBusiness {
    return {
        name: result.name,
        address: result.address || '',
        lat: result.lat ?? null,
        lng: result.lng ?? null,
        url: result.url || '',
        placeId: result.placeId || '',
        cid: result.cid || '',
        category: result.category || '',
        rating: result.rating ?? null,
        reviews: result.reviews || 0,
        phone: result.phone || '',
        website: result.website || '',
    };
}
