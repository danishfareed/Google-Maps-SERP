'use client';

import { useEffect, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { Maximize2 } from 'lucide-react';
import { TILE_URL, TILE_MAX_ZOOM } from '@/lib/mapTiles';
import { pinIcon } from './pinIcon';
import type { PinState } from './reportData';

interface MiniMapProps {
    lat: number;
    lng: number;
    rank: number | null;
    state: PinState;
    onEnlarge: () => void;
}

export function MiniMap({ lat, lng, rank, state, onEnlarge }: MiniMapProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [inView, setInView] = useState(false);

    // One thumbnail renders per result row, so a 49-point scan would otherwise
    // mount 49 Leaflet instances and burst a few hundred tile requests on tab
    // open — more than OSM's tile usage policy allows from one client. Mount
    // each map only once its row is actually near the viewport.
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        if (typeof IntersectionObserver === 'undefined') {
            setInView(true); // no observer support: just render
            return;
        }

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((e) => e.isIntersecting)) {
                    setInView(true);
                    observer.disconnect();
                }
            },
            { rootMargin: '200px' } // start loading just before it scrolls in
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    return (
        <div
            ref={containerRef}
            className="relative isolate w-24 h-24 rounded-lg overflow-hidden border border-gray-200 shadow-sm group bg-gray-100"
        >
            {inView && (
                <MapContainer
                    center={[lat, lng]}
                    zoom={14}
                    zoomControl={false}
                    dragging={false}
                    scrollWheelZoom={false}
                    doubleClickZoom={false}
                    touchZoom={false}
                    boxZoom={false}
                    keyboard={false}
                    attributionControl={false}
                    className="w-full h-full z-0"
                >
                    <TileLayer url={TILE_URL} maxZoom={TILE_MAX_ZOOM} />
                    <Marker position={[lat, lng]} icon={pinIcon(state, rank, 24)} interactive={false} keyboard={false} />
                </MapContainer>
            )}

            <button
                type="button"
                aria-label="Enlarge map"
                className="absolute inset-0 z-10 bg-black/5 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 rounded-lg transition-opacity cursor-pointer"
                onClick={(e) => {
                    e.stopPropagation(); // prevent row expansion
                    onEnlarge();
                }}
            >
                <span className="bg-white/90 p-1.5 rounded-full shadow-lg text-gray-800">
                    <Maximize2 size={16} />
                </span>
            </button>
        </div>
    );
}
