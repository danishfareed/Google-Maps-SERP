/**
 * Identity of a Google Maps business. Safe to import in the browser and on the server.
 *
 * Two listings with the same name are not the same business (branches of a chain), and the same
 * listing can reach us as a CID, a "ChIJ..." place id, a "0x..:0x.." feature id or a Maps URL.
 * All of those carry the CID, so the CID is the identity whenever one of them is known; the name
 * is only used when nothing else is.
 */

export interface BusinessIds {
    name?: string | null;
    cid?: string | null;
    placeId?: string | null;
    url?: string | null;
}

// A place id starting with "ChIJ" is the base64url form of these 20 bytes:
// 0A 12 09 <8 bytes: S2 cell, little endian> 11 <8 bytes: CID, little endian>
const PLACE_ID_HEADER = [0x0a, 0x12, 0x09];
const PLACE_ID_CID_TAG = 0x11;

const HEX_FEATURE_ID = /0x([0-9a-f]{1,16}):0x([0-9a-f]{1,16})/i;

/** Reduces a stored place id to the bare "ChIJ..." id. Null when the value is not a place id. */
export function cleanPlaceId(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const match = String(raw).trim().match(/^(ChIJ[\w-]{10,})/);
    return match ? match[1] : null;
}

/** Reads the decimal CID that is encoded in a "ChIJ..." place id. */
export function cidFromPlaceId(raw: string | null | undefined): string | null {
    const placeId = cleanPlaceId(raw);
    if (!placeId) return null;

    let bytes: string;
    try {
        bytes = atob(placeId.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(placeId.length / 4) * 4, '='));
    } catch {
        return null;
    }
    if (bytes.length !== 20 || bytes.charCodeAt(11) !== PLACE_ID_CID_TAG) return null;
    if (PLACE_ID_HEADER.some((byte, i) => bytes.charCodeAt(i) !== byte)) return null;

    let cid = BigInt(0);
    for (let i = 19; i >= 12; i--) {
        cid = cid * BigInt(256) + BigInt(bytes.charCodeAt(i));
    }
    return cid > BigInt(0) ? cid.toString() : null;
}

/** Reads the decimal CID from a "0x<cell>:0x<cid>" feature id, alone or inside a URL. */
export function cidFromFeatureId(raw: string | null | undefined): string | null {
    const match = raw ? String(raw).match(HEX_FEATURE_ID) : null;
    if (!match) return null;
    const cid = BigInt('0x' + match[2]);
    return cid > BigInt(0) ? cid.toString() : null;
}

/** Builds the "ChIJ..." place id that belongs to a "0x<cell>:0x<cid>" feature id. */
export function placeIdFromFeatureId(raw: string | null | undefined): string | null {
    const match = raw ? String(raw).match(HEX_FEATURE_ID) : null;
    if (!match) return null;

    const littleEndian = (hex: string) => hex.padStart(16, '0').match(/../g)!.reverse().map(h => parseInt(h, 16));
    const bytes = [...PLACE_ID_HEADER, ...littleEndian(match[1]), PLACE_ID_CID_TAG, ...littleEndian(match[2])];
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The CID of a business, taken from whichever identifier is available. */
export function resolveCid(biz: BusinessIds): string | null {
    const cid = biz.cid ? String(biz.cid).trim() : '';
    if (/^\d+$/.test(cid) && cid !== '0') return cid;

    const placeId = biz.placeId ? String(biz.placeId).trim() : '';
    if (/^\d{4,}$/.test(placeId)) return placeId;

    return cidFromFeatureId(cid)
        ?? cidFromPlaceId(placeId)
        ?? cidFromFeatureId(placeId)
        ?? cidFromFeatureId(biz.url);
}

/** Lower-cased name without invisible direction marks and repeated whitespace. */
export function normalizeName(name: string | null | undefined): string {
    return (name ?? '')
        .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

/** Key that is equal for two sightings of the same business and different for two branches. */
export function businessKey(biz: BusinessIds): string {
    const cid = resolveCid(biz);
    if (cid) return `cid:${cid}`;
    const placeId = cleanPlaceId(biz.placeId);
    if (placeId) return `pid:${placeId}`;
    return `name:${normalizeName(biz.name)}`;
}
