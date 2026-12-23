'use client';

import { useId, useState } from 'react';
import {
    ExternalLink,
    MapPin,
    Tag,
    Compass,
    ChevronDown,
    ChevronUp,
    Phone,
    Globe,
    Clock,
    Star,
} from 'lucide-react';
import { cleanPlaceId, resolveCid } from '@/lib/businessIdentity';
import { cidToMapsUrl, generateReviewLink } from '@/lib/analysis';
import { cleanCategories, type TopResult } from '@/lib/marketAnalysis';
import { CopyButton } from './CopyButton';

interface BusinessCardProps {
    biz: TopResult;
    /** The business this report looks at. */
    highlighted?: boolean;
}

const scoreColor = (score: number) => (score >= 70 ? 'bg-green-600' : score >= 40 ? 'bg-amber-500' : 'bg-red-600');

/** One entry of a search result, with contact details and ids on demand. */
export function BusinessCard({ biz, highlighted = false }: BusinessCardProps) {
    const [expanded, setExpanded] = useState(false);
    const detailsId = useId();
    const cid = resolveCid(biz);
    const placeId = cleanPlaceId(biz.placeId);
    const categories = cleanCategories(biz);
    const mapsUrl = biz.url || (cid ? cidToMapsUrl(cid) : undefined);

    return (
        <div className={`bg-white rounded-xl p-3 transition-shadow hover:shadow-md ${highlighted ? 'ring-2 ring-blue-600' : 'ring-1 ring-gray-200'}`}>
            <button
                type="button"
                aria-expanded={expanded}
                aria-controls={detailsId}
                onClick={() => setExpanded(!expanded)}
                className="block w-full text-left rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
                <span className="flex items-start gap-2.5">
                    {biz.sponsored ? (
                        <span className="shrink-0 rounded-md bg-gray-100 border border-gray-300 px-1.5 py-0.5 text-xs font-bold text-gray-700" title="Paid listing, not part of the ranking">Ad</span>
                    ) : (
                        <span className={`shrink-0 min-w-[2rem] rounded-md px-1.5 py-0.5 text-center text-xs font-bold ${biz.rank <= 3 ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-700'}`}>
                            #{biz.rank}
                        </span>
                    )}
                    <span className="flex-1 min-w-0">
                        <span className="block text-sm font-bold text-gray-900 leading-snug break-words">{biz.name}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-gray-600">
                            {biz.rating ? (
                                <span className="flex items-center gap-1">
                                    <Star size={11} className="text-amber-500 fill-amber-500" />
                                    {biz.rating}{biz.reviews ? ` (${biz.reviews.toLocaleString()})` : ''}
                                </span>
                            ) : <span>No rating shown</span>}
                            {highlighted && <span className="font-bold text-blue-700">Selected business</span>}
                        </span>
                        {(biz.address || biz.isSAB) && (
                            <span className="mt-1 flex items-start gap-1 text-xs text-gray-600">
                                {biz.isSAB ? <Compass size={11} className="mt-0.5 shrink-0 text-amber-600" /> : <MapPin size={11} className="mt-0.5 shrink-0 text-blue-500" />}
                                <span className="break-words min-w-0">{biz.address || 'Service area business'}</span>
                            </span>
                        )}
                    </span>
                    {expanded ? <ChevronUp size={14} className="shrink-0 mt-1 text-gray-500" /> : <ChevronDown size={14} className="shrink-0 mt-1 text-gray-500" />}
                </span>
            </button>

            {expanded && (
                <div id={detailsId} className="mt-3 pt-3 border-t border-gray-100 space-y-3 text-xs">
                    {biz.profileCompleteness !== undefined && (
                        <div>
                            <div className="flex justify-between mb-1 text-gray-600">
                                <span>Profile score</span>
                                <span className="font-bold text-gray-900">{biz.profileCompleteness}%</span>
                            </div>
                            <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
                                <div className={`h-full rounded-full ${scoreColor(biz.profileCompleteness)}`} style={{ width: `${biz.profileCompleteness}%` }} />
                            </div>
                        </div>
                    )}

                    {(biz.phone || biz.website || biz.yearsInBusiness) && (
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-gray-700">
                            {biz.phone && <span className="flex items-center gap-1.5"><Phone size={12} className="text-gray-400" />{biz.phone}</span>}
                            {biz.website && (
                                <a href={biz.website} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-blue-700 hover:underline">
                                    <Globe size={12} /> Website
                                </a>
                            )}
                            {biz.yearsInBusiness && <span className="flex items-center gap-1.5"><Clock size={12} className="text-gray-400" />{biz.yearsInBusiness}+ years in business</span>}
                        </div>
                    )}

                    {categories.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                            <Tag size={12} className="text-gray-400 mr-0.5" />
                            {categories.map(cat => <span key={cat} className="bg-gray-100 text-gray-700 px-2 py-0.5 rounded">{cat}</span>)}
                        </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                        {cid && <CopyButton text={cid}>CID</CopyButton>}
                        {placeId && <CopyButton text={placeId}>Place ID</CopyButton>}
                        {placeId && <CopyButton text={generateReviewLink(placeId)}>Review link</CopyButton>}
                    </div>

                    {mapsUrl && (
                        <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-center gap-2 w-full py-2 bg-blue-600 text-white font-bold rounded-lg hover:bg-blue-700 transition-colors"
                        >
                            Open in Google Maps
                            <ExternalLink size={12} />
                        </a>
                    )}
                </div>
            )}
        </div>
    );
}
