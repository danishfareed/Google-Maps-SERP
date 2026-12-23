/**
 * Analysis module for competitor intelligence and GBP insights
 * Provides algorithms for analyzing scan results and generating actionable insights
 */

import { cidFromFeatureId, cidFromPlaceId, cleanPlaceId, placeIdFromFeatureId } from './businessIdentity';
import { analyzeMarket, type MarketBusiness, type MarketPoint } from './marketAnalysis';
import { mean } from './rankMetrics';

export interface CategoryAnalysis {
    category: string;
    count: number; // Businesses with this category
    percentage: number; // Share of the businesses with known categories
    avgRating: number;
    avgReviews: number;
}

export interface CompetitorProfile {
    name: string;
    appearances: number;
    avgRank: number;
    bestRank: number;
    worstRank: number;
    /** % of captured grid points where the business is in the results. */
    coverage?: number;
    /** Average position over all captured points, "not in the results" counted as 21. */
    atgr?: number;
    /** % of captured grid points where the business is in the top 3. */
    solv?: number;
    rating?: number;
    /** Undefined when the review count is unknown. */
    reviews?: number;
    category?: string;
    allCategories?: string[];
    profileCompleteness?: number;
    cid?: string;
    placeId?: string;
    address?: string;
    phone?: string;
    website?: string;
    isSAB?: boolean;
    businessProfileId?: string;
    photosCount?: number;
    yearsInBusiness?: number;
}


export interface ReviewMetrics {
    avgRating: number;
    avgReviews: number;
    totalReviews: number;
    maxReviews: number;
    minReviews: number;
    withoutReviews: number;
    /** Businesses whose review count is known; the other figures are based on these. */
    businessesWithReviewData?: number;
    ratingDistribution: { [key: string]: number };
}

export interface CategoryMetrics {
    totalCategories: number;
    avgCategoriesPerBusiness: number;
    maxCategories: number;
    topCategories: CategoryAnalysis[];
    categoryGaps: string[]; // Categories used by competitors but not by the target; empty when the target's are unknown
}

export interface ProfileMetrics {
    avgCompleteness: number;
    withPhone: number;
    withWebsite: number;
    withAddress: number;
    serviceAreaBusinesses: number;
    physicalLocations: number;
}

export interface CompetitorIntelligence {
    competitors: CompetitorProfile[];
    categoryMetrics: CategoryMetrics;
    reviewMetrics: ReviewMetrics;
    profileMetrics: ProfileMetrics;
}

/**
 * Analyze the results of one scan run to generate competitor intelligence.
 *
 * Pass the stored points unchanged: `rank`, `cid`, `placeId` and `error` tell the tracked business
 * apart from other branches with the same name, and failed points from empty results.
 */
export function analyzeCompetitors(
    results: Array<Omit<MarketPoint, 'topResults'> & { topResults: string }>,
    targetBusinessName?: string,
    targetPlaceId?: string | null
): CompetitorIntelligence {
    const market = analyzeMarket(results, { businessName: targetBusinessName, placeId: targetPlaceId });
    const businesses = market.competitors;

    const competitors: CompetitorProfile[] = businesses
        .map(b => ({
            name: b.label,
            appearances: b.appearances,
            avgRank: b.avgRank,
            bestRank: b.bestRank,
            worstRank: b.worstRank,
            coverage: b.coverage,
            atgr: b.atgr,
            solv: b.solv,
            rating: b.rating,
            reviews: b.reviews,
            category: b.category,
            allCategories: b.categories.length > 0 ? b.categories : undefined,
            profileCompleteness: b.profileCompleteness,
            cid: b.cid ?? undefined,
            placeId: b.placeId ?? undefined,
            address: b.address,
            phone: b.phone,
            website: b.website,
            isSAB: b.isSAB,
            businessProfileId: b.businessProfileId,
            photosCount: b.photosCount,
            yearsInBusiness: b.yearsInBusiness,
        }))
        .sort((a, b) => b.appearances - a.appearances || a.avgRank - b.avgRank);

    const withCategories = businesses.filter(b => b.categories.length > 0);
    const byCategory = new Map<string, MarketBusiness[]>();
    for (const biz of withCategories) {
        for (const category of biz.categories) {
            const list = byCategory.get(category);
            if (list) list.push(biz);
            else byCategory.set(category, [biz]);
        }
    }

    const topCategories: CategoryAnalysis[] = [...byCategory.entries()]
        .map(([category, members]) => ({
            category,
            count: members.length,
            percentage: (members.length / withCategories.length) * 100,
            avgRating: average(members.map(b => b.rating)),
            avgReviews: average(members.map(b => b.reviews)),
        }))
        .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));

    const targetCategories = new Set((market.target?.categories ?? []).map(c => c.toLowerCase()));

    const categoryMetrics: CategoryMetrics = {
        totalCategories: byCategory.size,
        avgCategoriesPerBusiness: average(withCategories.map(b => b.categories.length)),
        maxCategories: Math.max(0, ...withCategories.map(b => b.categories.length)),
        topCategories,
        categoryGaps: targetCategories.size > 0
            ? topCategories.map(c => c.category).filter(c => !targetCategories.has(c.toLowerCase()))
            : [],
    };

    const ratingDistribution: { [key: string]: number } = {
        '5': 0, '4': 0, '3': 0, '2': 0, '1': 0, 'none': 0
    };
    for (const biz of businesses) {
        const bucket = biz.rating === undefined ? 'none' : Math.floor(biz.rating).toString();
        if (ratingDistribution[bucket] !== undefined) ratingDistribution[bucket]++;
    }
    const reviewCounts = businesses.map(b => b.reviews).filter((n): n is number => n !== undefined);

    const reviewMetrics: ReviewMetrics = {
        avgRating: average(businesses.map(b => b.rating)),
        avgReviews: average(reviewCounts),
        totalReviews: reviewCounts.reduce((sum, n) => sum + n, 0),
        maxReviews: Math.max(0, ...reviewCounts),
        minReviews: reviewCounts.length > 0 ? Math.min(...reviewCounts) : 0,
        withoutReviews: reviewCounts.filter(n => n === 0).length,
        businessesWithReviewData: reviewCounts.length,
        ratingDistribution
    };

    const profileMetrics: ProfileMetrics = {
        avgCompleteness: average(businesses.map(b => b.profileCompleteness)),
        withPhone: businesses.filter(b => b.phone).length,
        withWebsite: businesses.filter(b => b.website).length,
        withAddress: businesses.filter(b => b.address).length,
        serviceAreaBusinesses: businesses.filter(b => b.isSAB === true).length,
        physicalLocations: businesses.filter(b => b.isSAB === false).length
    };

    return {
        competitors,
        categoryMetrics,
        reviewMetrics,
        profileMetrics
    };
}

/** Mean of the known values; 0 when nothing is known. */
function average(values: Array<number | undefined>): number {
    return mean(values.filter((v): v is number => v !== undefined)) ?? 0;
}

/**
 * Generate review link for a business. Accepts a Place ID or anything a Place ID can be read from.
 */
export function generateReviewLink(placeId: string): string {
    const id = cleanPlaceId(placeId) ?? extractPlaceIdFromUrl(placeId) ?? placeId.trim();
    return `https://search.google.com/local/writereview?placeid=${encodeURIComponent(id)}`;
}

/**
 * Convert CID to Place ID format URL
 */
export function cidToMapsUrl(cid: string): string {
    return `https://maps.google.com/?cid=${encodeURIComponent(cid)}`;
}

function decodeUrl(url: string): string {
    try {
        return decodeURIComponent(url);
    } catch {
        return url;
    }
}

/**
 * Extract the CID (decimal) from various Google URL formats
 */
export function extractCidFromUrl(url: string): string | null {
    const decoded = decodeUrl(url);

    // ?cid=123456789, or ludocid=123456789 in Search URLs
    const cidParam = decoded.match(/[?&#](?:cid|ludocid)=(\d+)/);
    if (cidParam) return cidParam[1];

    // 0x...:0x(hex), or a Place ID, which contains the CID as well
    return cidFromFeatureId(decoded) ?? cidFromPlaceId(extractPlaceIdFromUrl(url));
}

/**
 * Extract the Place ID ("ChIJ...") from various Google URL formats
 */
export function extractPlaceIdFromUrl(url: string): string | null {
    const decoded = decodeUrl(url);

    // place_id=, placeid=, query_place_id=, destination_place_id=, place_id:, or !19s in Maps URLs
    const direct = decoded.match(/(?:place_?id[=:]|!19s)(ChIJ[\w-]+)/i) ?? decoded.match(/^\s*(ChIJ[\w-]+)\s*$/);
    if (direct) return cleanPlaceId(direct[1]);

    // ftid=0x...:0x... or !1s0x...:0x... name the same place in another notation
    return placeIdFromFeatureId(decoded);
}
