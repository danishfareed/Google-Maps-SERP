'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui';
import { AddressResolver } from './AddressResolver';
import { BusinessCard } from './BusinessCard';
import { parseListings, pointTitle, type MapPoint } from './reportData';

const MiniMap = dynamic(() => import('./MiniMap').then(m => m.MiniMap), {
    ssr: false,
    loading: () => <div className="w-24 h-24 bg-gray-100 rounded-lg animate-pulse" />
});

interface PointListProps {
    points: MapPoint[];
    /** The stored search result by point id. */
    topResults: Map<string, string>;
    onEnlarge: (point: MapPoint) => void;
}

function RankBadge({ point }: { point: MapPoint }) {
    const variant = point.state !== 'ranked' ? 'default'
        : point.rank! <= 3 ? 'success' : point.rank! <= 10 ? 'warning' : 'destructive';
    return (
        <Badge variant={variant} className={point.state === 'no_data' ? 'bg-purple-50 text-purple-800 border-purple-200' : undefined}>
            {pointTitle(point)}
        </Badge>
    );
}

export function PointList({ points, topResults, onEnlarge }: PointListProps) {
    const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

    const toggle = (id: string) => setExpanded(prev => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
    });

    return (
        <div className="h-full bg-white overflow-y-auto custom-scrollbar">
            <ul className="divide-y divide-gray-100">
                {points.map(point => {
                    const open = expanded.has(point.id);
                    const listings = parseListings(topResults.get(point.id));
                    return (
                        <li key={point.id}>
                            {/* The whole row reacts to the mouse; the button inside does the same for the keyboard. */}
                            <div
                                onClick={listings.length > 0 ? () => toggle(point.id) : undefined}
                                className={`p-3 sm:p-4 flex items-center gap-3 sm:gap-6 ${listings.length > 0 ? 'cursor-pointer hover:bg-gray-50' : ''} ${open ? 'bg-blue-50/40' : ''}`}
                            >
                                <div className="shrink-0">
                                    <MiniMap lat={point.lat} lng={point.lng} rank={point.rank} state={point.state} onEnlarge={() => onEnlarge(point)} />
                                </div>
                                <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6">
                                    <div className="flex-1 min-w-0 space-y-1">
                                        <p className="text-xs font-mono text-gray-700">{point.lat.toFixed(5)}, {point.lng.toFixed(5)}</p>
                                        <AddressResolver lat={point.lat} lng={point.lng} />
                                        {point.state === 'no_data' && <p className="text-xs text-purple-800">{point.reason}</p>}
                                    </div>
                                    <div className="flex items-center gap-3 sm:w-52 sm:justify-between">
                                        <RankBadge point={point} />
                                        <span className="text-xs text-gray-600">{listings.length} listings</span>
                                    </div>
                                </div>
                                {listings.length > 0 && (
                                    <button
                                        type="button"
                                        aria-expanded={open}
                                        aria-label={`${open ? 'Hide' : 'Show'} the listings at this pin`}
                                        className="shrink-0 p-1.5 rounded-full bg-gray-100 text-gray-600 hover:bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                                    >
                                        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                    </button>
                                )}
                            </div>
                            {open && (
                                <div className="bg-gray-50 px-3 sm:px-5 py-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 items-start">
                                    {listings.map((biz, i) => (
                                        <BusinessCard
                                            key={`${biz.name}-${biz.rank}-${i}`}
                                            biz={biz}
                                            highlighted={point.state === 'ranked' && !biz.sponsored && biz.rank === point.rank}
                                        />
                                    ))}
                                </div>
                            )}
                        </li>
                    );
                })}
            </ul>
            <p className="p-3 text-xs text-gray-600">
                Map thumbnails &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">OpenStreetMap</a> contributors
            </p>
        </div>
    );
}
