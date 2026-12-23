/**
 * Deciding which listing in a Google Maps result is the tracked business.
 *
 * Everything here is pure: no database, no logging, no Node-only APIs, so the
 * same rules can be used by the scanner, by reports and in the browser.
 *
 * Order of trust: CID / Place ID first, business name only when no id is known.
 */

export interface BusinessIds {
    /** Google customer id, always as a decimal string. */
    cid?: string;
    /** Clean "ChIJ..." Place ID. */
    placeId?: string;
}

export interface MatchableListing {
    name: string;
    rank: number;
    cid?: string | null;
    placeId?: string | null;
    lat?: number | null;
    lng?: number | null;
    sponsored?: boolean;
}

export interface MatchTarget {
    businessName?: string | null;
    /** Whatever the scan stored: a Place ID, a decimal CID or a hex "0x..:0x.." id. */
    placeId?: string | null;
    /** Location of the business itself, when known. Used to tell branches apart. */
    lat?: number | null;
    lng?: number | null;
}

export type MatchMethod = 'CID' | 'PLACE_ID' | 'NAME';

export interface TargetMatch<T extends MatchableListing = MatchableListing> {
    listing: T;
    method: MatchMethod;
    /** How well the name fits, see compareBusinessNames. */
    nameStrength: NameStrength;
    /** Number of different listings that fitted equally well. Above 1 the choice is a guess. */
    candidates: number;
}

// ── Identifiers ─────────────────────────────────────────────────────────────

const PLACE_ID_PATTERN = /ChIJ[A-Za-z0-9_-]{10,}/;
const HEX_ID_PATTERN = /0x[0-9a-f]+:0x([0-9a-f]+)/i;

/**
 * A "ChIJ" Place ID is a base64url encoded record holding two 64-bit numbers,
 * the second of which is the CID. Decoding it lets a scan saved with a Place ID
 * match a result that only carries a CID, and the other way round.
 */
export function cidFromPlaceId(placeId: string): string | null {
    const id = placeId.match(PLACE_ID_PATTERN)?.[0];
    if (!id) return null;

    let bytes: string;
    try {
        bytes = atob(id.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(id.length / 4) * 4, '='));
    } catch {
        return null;
    }
    // 0a 12 | 09 <8 bytes cell id> | 11 <8 bytes cid, little endian>
    if (bytes.length !== 20 || bytes.charCodeAt(2) !== 0x09 || bytes.charCodeAt(11) !== 0x11) return null;

    let cid = BigInt(0);
    for (let i = 19; i >= 12; i--) cid = (cid << BigInt(8)) | BigInt(bytes.charCodeAt(i));
    return cid > BigInt(0) ? cid.toString() : null;
}

/**
 * Read the ids out of any form they have been stored in: a clean or polluted
 * Place ID ("ChIJabc?authuser=0&hl=en"), a decimal CID, a hex "0x..:0x.." pair
 * or a Google Maps URL containing one of those.
 */
export function parseBusinessIds(raw: string | null | undefined): BusinessIds {
    const value = (raw ?? '').trim();
    if (!value) return {};

    const ids: BusinessIds = {};

    const placeId = value.match(PLACE_ID_PATTERN)?.[0];
    if (placeId) ids.placeId = placeId;

    const decimal = value.match(/^\d{4,20}$/)?.[0] ?? value.match(/[?&]cid=(\d{4,20})/)?.[1];
    const hex = value.match(HEX_ID_PATTERN)?.[1];
    if (decimal) ids.cid = BigInt(decimal).toString();
    else if (hex) {
        const cid = BigInt(`0x${hex}`);
        if (cid > BigInt(0)) ids.cid = cid.toString();
    }

    if (!ids.cid && ids.placeId) ids.cid = cidFromPlaceId(ids.placeId) ?? undefined;
    return ids;
}

/** The form an id should be saved in, or null when it is not an id we can match on. */
export function cleanBusinessId(raw: string | null | undefined): string | null {
    const { placeId, cid } = parseBusinessIds(raw);
    return placeId ?? cid ?? null;
}

export function listingIds(listing: Pick<MatchableListing, 'cid' | 'placeId'>): BusinessIds {
    const fromCid = parseBusinessIds(listing.cid);
    const fromPlaceId = parseBusinessIds(listing.placeId);
    return {
        cid: fromCid.cid ?? fromPlaceId.cid,
        placeId: fromPlaceId.placeId ?? fromCid.placeId,
    };
}

/** true = same business, false = a different one, null = the ids cannot be compared. */
function compareIds(a: BusinessIds, b: BusinessIds): boolean | null {
    if (a.cid && b.cid) return a.cid === b.cid;
    if (a.placeId && b.placeId) return a.placeId === b.placeId;
    return null;
}

// ── Names ───────────────────────────────────────────────────────────────────

/** Letters that Unicode does not decompose into a base letter plus an accent. */
const LETTER_FOLDS: Record<string, string> = {
    'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'ł': 'l', 'þ': 'th', 'ı': 'i',
    'ى': 'ي', 'ة': 'ه', 'ی': 'ي', 'ک': 'ك',
};
const LETTER_FOLD_PATTERN = new RegExp(`[${Object.keys(LETTER_FOLDS).join('')}]`, 'g');

/**
 * Accents (Latin, Greek, Cyrillic), Hebrew points, Arabic short vowels and tatweel.
 * Vowel signs of Indic scripts and Thai are part of the word and must stay.
 */
const OPTIONAL_MARKS = /[\u0300-\u036f\u0591-\u05c7\u0640\u064b-\u065f\u0670]/g;

const FILLER_WORDS = new Set(['the', 'and', 'of', 'und', 'et', 'y', 'co', 'company']);
/** Legal forms and what they are short for. Optional in a name, but "X LLC" and "X Inc" are two companies. */
const LEGAL_FORMS: Record<string, string> = {
    llc: 'llc', inc: 'inc', incorporated: 'inc', corp: 'corp', corporation: 'corp', ltd: 'ltd', limited: 'ltd',
    pllc: 'pllc', plc: 'plc', llp: 'llp', gmbh: 'gmbh', pty: 'pty',
};

/** Scripts written without spaces, where a few characters already make a full name. */
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

function foldName(name: string): string {
    return name
        .toLowerCase()
        .normalize('NFKD')
        .replace(OPTIONAL_MARKS, '')
        .normalize('NFC')
        .replace(LETTER_FOLD_PATTERN, letter => LETTER_FOLDS[letter]);
}

function wordsOf(name: string): string[] {
    return foldName(name)
        .replace(/['\u2018\u2019\u201b`\u00b4]/g, '')
        // Initials: "J.B. Auto" and "JB Auto", "L.L.C." and "LLC"
        .replace(/(?<![\p{L}\p{N}])(?:\p{L}\.)+\p{L}?(?![\p{L}\p{N}])/gu, initials => initials.replace(/\./g, ''))
        .split(/[^\p{L}\p{N}\p{M}]+/u)
        .filter(Boolean);
}

/**
 * Reduce a business name to the part that identifies it: case, accents,
 * punctuation, "&"/"and" and legal suffixes no longer matter. Works for any script.
 */
export function normalizeBusinessName(name: string): string {
    const words = wordsOf(name);
    const distinctive = words.filter(word => !FILLER_WORDS.has(word) && !Object.hasOwn(LEGAL_FORMS, word));
    // "The Company" must not normalise to an empty string and match nothing
    return (distinctive.length > 0 ? distinctive : words).join(' ');
}

function legalForms(name: string): string[] {
    return wordsOf(name).filter(word => Object.hasOwn(LEGAL_FORMS, word)).map(word => LEGAL_FORMS[word]);
}

export type NameStrength = 0 | 1 | 2 | 3 | 4;

const MIN_PARTIAL_LENGTH = 10;
const MIN_PARTIAL_LENGTH_UNSPACED = 4;

/** "Zara - Oxford Street", "KFC | Downtown" and "星巴克(南京路店)" without the branch label. */
function withoutBranchLabel(name: string): string {
    return name.normalize('NFKC').split(/\s+[-\u2013\u2014~@]\s*|\s*[|:\u2022\u00b7()[\]\u3010\u3011]\s*/u).find(part => part.trim()) ?? name;
}

/**
 * How well a listing's name fits the tracked name.
 *   4  the same name
 *   3  the same name, but only one of them states a legal form ("Zara" / "Zara Inc")
 *   2  the same name followed by a branch label ("Zara" / "Zara - Oxford Street")
 *   1  one name contains the other, long enough not to be a coincidence
 *   0  different businesses ("Cash" / "Cash For Cars", "Zara LLC" / "Zara Inc")
 */
export function compareBusinessNames(trackedName: string, listingName: string): NameStrength {
    const tracked = normalizeBusinessName(trackedName);
    const listing = normalizeBusinessName(listingName);
    if (!tracked || !listing) return 0;

    const trackedForms = legalForms(trackedName);
    const listingForms = legalForms(listingName);
    const bothStated = trackedForms.length > 0 && listingForms.length > 0;
    if (bothStated && !trackedForms.some(form => listingForms.includes(form))) return 0;

    if (tracked === listing || tracked.replace(/ /g, '') === listing.replace(/ /g, '')) {
        return bothStated || trackedForms.length === listingForms.length ? 4 : 3;
    }
    if (normalizeBusinessName(withoutBranchLabel(listingName)) === tracked) return 2;

    const [shorter, longer] = tracked.length < listing.length ? [tracked, listing] : [listing, tracked];
    if (UNSPACED_SCRIPT.test(shorter)) {
        return shorter.length >= MIN_PARTIAL_LENGTH_UNSPACED && longer.includes(shorter) ? 1 : 0;
    }
    return shorter.length >= MIN_PARTIAL_LENGTH && ` ${longer}`.includes(` ${shorter}`) ? 1 : 0;
}

export function businessNamesMatch(trackedName: string, listingName: string): boolean {
    return compareBusinessNames(trackedName, listingName) > 0;
}

// ── Picking the target ──────────────────────────────────────────────────────

function hasPosition(p: { lat?: number | null; lng?: number | null }): p is { lat: number; lng: number } {
    return typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng);
}

function squaredDistance(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    const x = (a.lng - b.lng) * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
    const y = a.lat - b.lat;
    return x * x + y * y;
}

function countDistinct(listings: MatchableListing[]): number {
    return new Set(listings.map((l, i) => {
        const ids = listingIds(l);
        return ids.cid ?? ids.placeId ?? `#${i}`;
    })).size;
}

/**
 * Find the tracked business in one grid point's results.
 *
 * With a known id, a listing with a different id is never the target, however
 * similar its name is: another branch ranking here does not mean this one does.
 * The name is then only consulted for listings that carry no usable id.
 */
export function matchTarget<T extends MatchableListing>(target: MatchTarget, listings: T[]): TargetMatch<T> | null {
    const organic = listings.filter(l => !l.sponsored).sort((a, b) => a.rank - b.rank);
    const targetIds = parseBusinessIds(target.placeId);
    const name = target.businessName?.trim();
    const strengthOf = (l: T): NameStrength => (name ? compareBusinessNames(name, l.name) : 0);

    let nameCandidates = organic;
    if (targetIds.cid || targetIds.placeId) {
        const byId = organic.find(l => compareIds(targetIds, listingIds(l)) === true);
        if (byId) {
            const viaCid = !!targetIds.cid && listingIds(byId).cid === targetIds.cid;
            return {
                listing: byId,
                method: viaCid && !targetIds.placeId ? 'CID' : 'PLACE_ID',
                nameStrength: strengthOf(byId),
                candidates: 1,
            };
        }
        nameCandidates = organic.filter(l => compareIds(targetIds, listingIds(l)) === null);
    }
    if (!name) return null;

    const scored = nameCandidates
        .map(listing => ({ listing, strength: strengthOf(listing) }))
        .filter(c => c.strength > 0);
    if (scored.length === 0) return null;

    const best = Math.max(...scored.map(c => c.strength)) as NameStrength;
    // An id was given but could not be compared: a merely similar name is not enough
    if ((targetIds.cid || targetIds.placeId) && best < 3) return null;

    const finalists = scored.filter(c => c.strength === best).map(c => c.listing);
    const candidates = countDistinct(finalists);
    // Several listings containing a name like "Cash For Junk Cars" are strangers, not branches
    if (best === 1 && candidates > 1) return null;

    let chosen = finalists[0];
    if (hasPosition(target) && finalists.length > 1) {
        const position = { lat: target.lat, lng: target.lng };
        const located = finalists.filter(l => hasPosition(l));
        if (located.length > 0) {
            chosen = located.reduce((nearest, l) =>
                squaredDistance(position, l as { lat: number; lng: number }) < squaredDistance(position, nearest as { lat: number; lng: number }) ? l : nearest);
        }
    }
    return { listing: chosen, method: 'NAME', nameStrength: best, candidates };
}

export interface IdentityVerdict {
    /** The id to track from now on, when the whole run points at one listing. */
    id: string | null;
    /** How many different listings carried the tracked name. */
    listings: number;
    /** When none did: how many different listings merely resemble it. */
    similar: number;
}

/**
 * Decide, from all points of a run, whether a name-only scan identified exactly
 * one listing. Only then is it safe to remember its id: with several branches of
 * a brand on the map, saving the first one seen would silently track the wrong one.
 */
export function identifyByName(businessName: string, points: MatchableListing[][]): IdentityVerdict {
    const byStrength: Record<number, Set<string>> = { 1: new Set(), 2: new Set(), 3: new Set(), 4: new Set() };
    for (const listings of points) {
        for (const listing of listings) {
            if (listing.sponsored) continue;
            const strength = compareBusinessNames(businessName, listing.name);
            if (strength === 0) continue;
            const ids = listingIds(listing);
            const id = ids.cid ?? ids.placeId;
            if (id) byStrength[strength].add(id);
        }
    }
    const pool = [byStrength[4], byStrength[3], byStrength[2]].find(ids => ids.size > 0) ?? new Set<string>();
    return {
        id: pool.size === 1 ? [...pool][0] : null,
        listings: pool.size,
        similar: pool.size === 0 ? byStrength[1].size : 0,
    };
}
