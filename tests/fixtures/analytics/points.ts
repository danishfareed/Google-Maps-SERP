export interface Listing { name: string; cid?: string; placeId?: string; [detail: string]: unknown }

export const ACME = { name: 'Acme Plumbing', cid: '1001', rating: 4.8, reviews: 120, category: 'Plumber' };
export const BOLT = { name: 'Bolt Plumbing', cid: '1002', rating: 4.1, reviews: 40, category: 'Plumber' };
/** Two branches of one chain: same name, different businesses. */
export const CHAIN_NORTH = { name: 'Pipe & Co', cid: '2001', address: '1 North St', rating: 4.5, reviews: 300, category: 'Plumber' };
export const CHAIN_SOUTH = { name: 'Pipe & Co', cid: '2002', address: '9 South St', rating: 3.9, reviews: 80, category: 'Plumber' };

/** Results of one grid point in the order given: the first listing is #1. */
export function serp(...listings: Listing[]): string {
    return JSON.stringify(listings.map((listing, i) => ({ ...listing, rank: i + 1 })));
}

/** A stored grid point; the tracked business is found by its cid, as the scanner does. */
export function point(index: number, topResults: string, targetCid?: string, extra: object = {}) {
    const hit = JSON.parse(topResults).find((l: { cid?: string }) => targetCid && l.cid === targetCid);
    return {
        lat: 40 + Math.floor(index / 3) * 0.01, lng: -80 + (index % 3) * 0.01,
        rank: (hit?.rank ?? null) as number | null, targetName: hit?.name ?? null, cid: hit?.cid ?? null,
        topResults, error: null as string | null, ...extra,
    };
}
