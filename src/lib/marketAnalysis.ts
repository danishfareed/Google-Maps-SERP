/**
 * Turns the grid points of ONE run into a picture of the market: who appears where, how often and
 * how high. Safe to import in the browser and on the server. The figures follow the definitions in
 * rankMetrics.ts and the identities in businessIdentity.ts.
 */

import { businessKey, cleanPlaceId, normalizeName, resolveCid } from './businessIdentity';
import {
    ctrForRank, herfindahlIndex, isRank, median, NOT_FOUND_RANK, pointStatus, standardDeviation,
    summarizeRanks, type PointStatus, type RankSummary,
} from './rankMetrics';

/** One entry of `Result.topResults`. Everything but the name may be missing in older rows. */
export interface TopResult {
    name: string;
    rank: number;
    rating?: number;
    reviews?: number;
    address?: string;
    url?: string;
    category?: string;
    allCategories?: string[];
    phone?: string;
    website?: string;
    isSAB?: boolean;
    cid?: string;
    placeId?: string;
    photosCount?: number;
    yearsInBusiness?: number;
    profileCompleteness?: number;
    businessProfileId?: string;
    sponsored?: boolean;
}

/** A stored grid point. Rows straight from the database or the scan API fit. */
export interface MarketPoint {
    lat: number;
    lng: number;
    rank?: number | null;
    error?: string | null;
    topResults: unknown;
    targetName?: string | null;
    cid?: string | null;
    placeId?: string | null;
}

export interface TargetRef {
    businessName?: string | null;
    /** `Scan.placeId`: a "ChIJ..." id or a CID. */
    placeId?: string | null;
}

export interface MarketBusiness {
    key: string;
    name: string;
    /** The name, plus the address or a number when several businesses share it. */
    label: string;
    cid: string | null;
    placeId: string | null;
    isTarget: boolean;
    /** Captured points where the business is in the results. */
    appearances: number;
    /** % of captured points where the business is in the results. */
    coverage: number;
    ranks: number[];
    /** Mean over the points where it appears. */
    avgRank: number;
    /** Mean over all captured points, "not in the results" counted as 21. */
    atgr: number;
    bestRank: number;
    worstRank: number;
    stdDev: number;
    firstPlaces: number;
    top3Points: number;
    top10Points: number;
    /** % of captured points in the top 3. */
    solv: number;
    /** % of all modelled clicks in this market. The shares of all businesses add up to 100. */
    shareOfVoice: number;
    /** Click-weighted visibility, 0-100. */
    visibility: number;
    rating?: number;
    /** Undefined when unknown; 0 only when the listing really shows no reviews. */
    reviews?: number;
    address?: string;
    url?: string;
    category?: string;
    categories: string[];
    phone?: string;
    website?: string;
    isSAB?: boolean;
    photosCount?: number;
    yearsInBusiness?: number;
    profileCompleteness?: number;
    businessProfileId?: string;
}

export interface MarketGridPoint {
    lat: number;
    lng: number;
    status: PointStatus;
    /** Position of the tracked business, null when it was not found or the point failed. */
    targetRank: number | null;
    entries: Array<{ business: MarketBusiness; rank: number }>;
}

export interface Market {
    summary: RankSummary;
    capturedPoints: number;
    /** Every business seen, highest share of voice first. */
    businesses: MarketBusiness[];
    /** `businesses` without the tracked one. */
    competitors: MarketBusiness[];
    target: MarketBusiness | null;
    /** Herfindahl-Hirschman index over the #1 positions. */
    hhi: number;
    points: MarketGridPoint[];
}

/** Reads `Result.topResults` whatever its age: always a list, always with names and positions. */
export function parseTopResults(raw: unknown): TopResult[] {
    let list: unknown = raw;
    if (typeof raw === 'string') {
        try {
            list = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(list)) return [];

    const entries: TopResult[] = [];
    list.forEach((item, index) => {
        if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name.trim()) return;
        // Ads are not part of the organic order.
        if (item.sponsored) return;
        entries.push({ ...item, rank: isRank(item.rank) ? item.rank : index + 1 });
    });
    return entries;
}

// Older versions stored the opening-hours line of a listing as a category.
const NOT_A_CATEGORY = /^(open|closed)$|^open (24|now|until|·)|^(opens|closes|closing|near)\b|^(temporarily|permanently) closed|\d\s*(am|pm)\b|\d{3,}/i;

export function cleanCategories(biz: Pick<TopResult, 'category' | 'allCategories'>): string[] {
    const all = Array.isArray(biz.allCategories) && biz.allCategories.length > 0 ? biz.allCategories : [biz.category];
    const seen = new Set<string>();
    return all.filter((cat): cat is string => {
        if (typeof cat !== 'string' || !cat.trim() || NOT_A_CATEGORY.test(cat.replace(/\s+/g, ' ').trim())) return false;
        const key = cat.trim().toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }).map(cat => cat.trim());
}

/** The address of an entry. A quoted line is a review snippet that older versions stored instead. */
export function cleanAddress(address: string | undefined): string | undefined {
    const text = address?.trim();
    return text && !/^["“]/.test(text) ? text : undefined;
}

interface Sighting {
    entry: TopResult;
    key: string;
}

/**
 * Gives every entry its identity. An entry that was stored without any id is matched by name to
 * the only identified business with that name; with several candidates it stays on its own.
 */
function identifyEntries(lists: TopResult[][]): Sighting[][] {
    const keysByName = new Map<string, Set<string>>();
    const sightings = lists.map(list => list.map(entry => {
        const key = businessKey(entry);
        if (!key.startsWith('name:')) {
            const name = normalizeName(entry.name);
            const keys = keysByName.get(name);
            if (keys) keys.add(key);
            else keysByName.set(name, new Set([key]));
        }
        return { entry, key };
    }));

    for (const list of sightings) {
        for (const sighting of list) {
            if (!sighting.key.startsWith('name:')) continue;
            const candidates = keysByName.get(normalizeName(sighting.entry.name));
            if (candidates?.size === 1) sighting.key = candidates.values().next().value!;
        }
    }
    return sightings;
}

/**
 * Keys of the tracked business. The scanner's own match (`rank` and the ids stored with it) is
 * authoritative; the name decides only when no id is known, so that other branches of a chain
 * remain competitors.
 */
function findTargetKeys(points: MarketPoint[], sightings: Sighting[][], target: TargetRef): Set<string> {
    const keys = new Set<string>();

    if (target.placeId) {
        const key = businessKey({ placeId: target.placeId });
        if (key !== 'name:') keys.add(key);
    }
    points.forEach((point, i) => {
        if (!isRank(point.rank) || point.error) return;
        const matched = sightings[i].find(s => s.entry.rank === point.rank);
        if (matched) keys.add(matched.key);
        else if (point.cid || point.placeId) keys.add(businessKey({ cid: point.cid, placeId: point.placeId }));
    });

    const name = normalizeName(target.businessName);
    if (keys.size === 0 && name) {
        for (const list of sightings) {
            for (const { entry, key } of list) {
                if (normalizeName(entry.name) === name) keys.add(key);
            }
        }
    }
    return keys;
}

function assignLabels(businesses: MarketBusiness[]) {
    const byName = new Map<string, MarketBusiness[]>();
    for (const biz of businesses) {
        const name = normalizeName(biz.name);
        byName.set(name, [...(byName.get(name) ?? []), biz]);
    }
    for (const group of byName.values()) {
        if (group.length === 1) continue;
        const used = new Set<string>();
        group.forEach((biz, i) => {
            const byAddress = biz.address ? `${biz.name} (${biz.address})` : '';
            biz.label = byAddress && !used.has(byAddress) ? byAddress : i === 0 ? biz.name : `${biz.name} (${i + 1})`;
            used.add(biz.label);
        });
    }
}

export function analyzeMarket(points: MarketPoint[], target: TargetRef = {}): Market {
    const lists = points.map(p => (p.error ? [] : parseTopResults(p.topResults)));
    const sightings = identifyEntries(lists);
    const targetKeys = findTargetKeys(points, sightings, target);

    const byKey = new Map<string, MarketBusiness>();
    const targetKey = targetKeys.values().next().value;

    const gridPoints: MarketGridPoint[] = points.map((point, i) => {
        // One position per business and point: the best one if a listing was captured twice.
        const best = new Map<string, Sighting>();
        for (const sighting of sightings[i]) {
            const key = targetKeys.has(sighting.key) ? targetKey! : sighting.key;
            const current = best.get(key);
            if (!current || sighting.entry.rank < current.entry.rank) best.set(key, sighting);
        }

        const entries: MarketGridPoint['entries'] = [];
        for (const [key, { entry }] of best) {
            let biz = byKey.get(key);
            if (!biz) {
                biz = createBusiness(key, entry, targetKeys.has(key));
                byKey.set(key, biz);
            }
            biz.ranks.push(entry.rank);
            updateDetails(biz, entry);
            entries.push({ business: biz, rank: entry.rank });
        }

        const inResults = point.rank === undefined ? entries.find(e => e.business.isTarget)?.rank ?? null : null;
        const rank = isRank(point.rank) ? point.rank : inResults;
        const status = pointStatus({ rank, error: point.error });
        return { lat: point.lat, lng: point.lng, status, targetRank: status === 'ranked' ? rank : null, entries };
    });

    const summary = summarizeRanks(gridPoints.map(p => ({ rank: p.targetRank, captured: p.status !== 'not_captured' })));
    const captured = summary.capturedPoints;
    const businesses = [...byKey.values()];

    // Older versions stored 0 when they could not read the review count.
    const reviewsWereCaptured = businesses.some(b => (b.reviews ?? 0) > 0);
    // They also stored no addresses and concluded that nobody has a storefront.
    const addressesWereCaptured = businesses.some(b => b.address);
    const totalCtr = businesses.reduce((sum, b) => sum + sumCtr(b.ranks), 0);

    for (const biz of businesses) {
        const seen = summarizeRanks([
            ...biz.ranks.map(rank => ({ rank })),
            ...Array.from({ length: Math.max(0, captured - biz.ranks.length) }, () => ({ rank: null, captured: true })),
        ]);
        biz.appearances = seen.foundPoints;
        biz.coverage = seen.coverage;
        biz.avgRank = seen.avgRank ?? NOT_FOUND_RANK;
        biz.atgr = seen.atgr ?? NOT_FOUND_RANK;
        biz.bestRank = biz.ranks.reduce((a, b) => Math.min(a, b), Infinity);
        biz.worstRank = biz.ranks.reduce((a, b) => Math.max(a, b), 0);
        biz.stdDev = standardDeviation(biz.ranks);
        biz.firstPlaces = biz.ranks.filter(r => r === 1).length;
        biz.top3Points = seen.top3Points;
        biz.top10Points = seen.top10Points;
        biz.solv = seen.solv;
        biz.visibility = seen.visibility;
        biz.shareOfVoice = totalCtr > 0 ? (sumCtr(biz.ranks) / totalCtr) * 100 : 0;
        if (!reviewsWereCaptured || (biz.reviews === 0 && biz.rating !== undefined)) biz.reviews = undefined;
        if (!addressesWereCaptured) biz.isSAB = undefined;
    }

    businesses.sort((a, b) => b.shareOfVoice - a.shareOfVoice || a.atgr - b.atgr || a.name.localeCompare(b.name));
    assignLabels(businesses);

    return {
        summary,
        capturedPoints: captured,
        businesses,
        competitors: businesses.filter(b => !b.isTarget),
        target: businesses.find(b => b.isTarget) ?? null,
        hhi: herfindahlIndex(businesses.map(b => b.firstPlaces)),
        points: gridPoints,
    };
}

function sumCtr(ranks: number[]): number {
    return ranks.reduce((sum, rank) => sum + ctrForRank(rank), 0);
}

function createBusiness(key: string, entry: TopResult, isTarget: boolean): MarketBusiness {
    const name = entry.name.trim();
    return {
        key, name, label: name, isTarget,
        cid: resolveCid(entry),
        placeId: cleanPlaceId(entry.placeId),
        ranks: [], categories: [],
        appearances: 0, coverage: 0, avgRank: 0, atgr: 0, bestRank: 0, worstRank: 0, stdDev: 0,
        firstPlaces: 0, top3Points: 0, top10Points: 0, solv: 0, shareOfVoice: 0, visibility: 0,
    };
}

/** Later sightings win, but never replace a known detail with a missing one. */
function updateDetails(biz: MarketBusiness, entry: TopResult) {
    if (typeof entry.rating === 'number' && entry.rating > 0) biz.rating = entry.rating;
    if (typeof entry.reviews === 'number' && (entry.reviews > 0 || biz.reviews === undefined)) biz.reviews = entry.reviews;
    biz.address = cleanAddress(entry.address) ?? biz.address;
    if (entry.url) biz.url = entry.url;
    if (entry.phone) biz.phone = entry.phone;
    if (entry.website) biz.website = entry.website;
    if (typeof entry.isSAB === 'boolean') biz.isSAB = entry.isSAB;
    if (entry.photosCount) biz.photosCount = Math.max(biz.photosCount ?? 0, entry.photosCount);
    if (entry.yearsInBusiness) biz.yearsInBusiness = entry.yearsInBusiness;
    if (typeof entry.profileCompleteness === 'number') biz.profileCompleteness = entry.profileCompleteness;
    if (entry.businessProfileId) biz.businessProfileId = entry.businessProfileId;
    biz.cid ??= resolveCid(entry);
    biz.placeId ??= cleanPlaceId(entry.placeId);

    const categories = cleanCategories(entry);
    if (categories.length >= biz.categories.length && categories.length > 0) {
        biz.categories = categories;
        biz.category = categories[0];
    }
}

/**
 * The listings whose ranks a scan reports, when they are not simply the business it tracks.
 * Without a Google ID a scan goes by name, and older versions accepted names that only looked alike.
 */
export function doubtfulMatches(points: Array<Pick<MarketPoint, 'rank' | 'targetName'>>, target: TargetRef): Array<{ name: string; count: number }> {
    if (target.placeId?.trim() || !target.businessName?.trim()) return [];
    const countByName = new Map<string, number>();
    for (const { rank, targetName } of points) {
        if (isRank(rank) && targetName) countByName.set(targetName, (countByName.get(targetName) ?? 0) + 1);
    }
    const tracked = normalizeName(target.businessName);
    if ([...countByName.keys()].every(name => normalizeName(name) === tracked)) return [];
    return [...countByName].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

const MAX_NAMED_MATCHES = 4;

/** The warning about doubtful matches for the report and its exports, or null when there are none. */
export function doubtfulMatchNote(
    points: Parameters<typeof doubtfulMatches>[0], target: TargetRef, unit: 'pin' | 'point',
): string | null {
    const matches = doubtfulMatches(points, target);
    if (matches.length === 0) return null;
    const names = matches.slice(0, MAX_NAMED_MATCHES).map(({ name, count }) => `"${name}" (${count} ${unit}${count === 1 ? '' : 's'})`);
    const others = matches.length - names.length;
    if (others > 0) names.push(`${others} other${others === 1 ? '' : 's'}`);
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    return `This scan tracks "${target.businessName!.trim()}" by name only. The ranks belong to ${list}.`;
}

/** Reviews and ratings of the businesses that reach the top 3 or top 10, unknown values left out. */
export function reviewStats(businesses: MarketBusiness[]) {
    const reviews = businesses.map(b => b.reviews).filter((n): n is number => n !== undefined);
    const ratings = businesses.map(b => b.rating).filter((n): n is number => n !== undefined);
    const avg = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
    return {
        businesses: businesses.length,
        withReviewData: reviews.length,
        avgReviews: avg(reviews),
        medianReviews: median(reviews),
        minReviews: reviews.length ? reviews.reduce((a, b) => Math.min(a, b)) : null,
        maxReviews: reviews.length ? reviews.reduce((a, b) => Math.max(a, b)) : null,
        avgRating: avg(ratings),
        medianRating: median(ratings),
    };
}
