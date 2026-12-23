'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
    MapContainer,
    TileLayer,
    Tooltip,
    useMap,
    ZoomControl,
    useMapEvents,
    Circle,
    Marker
} from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { TILE_URL, TILE_ATTRIBUTION, TILE_MAX_ZOOM, assetUrl } from '@/lib/mapTiles';
import { pinCss, pinIcon, pinStyle } from '@/components/scans/pinIcon';
import { pointTitle, type MapPoint, type PinState } from '@/components/scans/reportData';

// Default marker images ship with the leaflet package; bundling them keeps the
// app working offline and needs no CDN origin in the Electron CSP.
// @ts-ignore
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
    iconRetinaUrl: assetUrl(markerIcon2x),
    iconUrl: assetUrl(markerIcon),
    shadowUrl: assetUrl(markerShadow),
});

interface MapProps {
    center: [number, number];
    zoom?: number;
    /** Locations to fit into view. Without them the view follows `center` and `radius`. */
    fitTo?: Array<{ lat: number; lng: number }>;
    points?: MapPoint[];
    selectedPointId?: string | null;
    onPointClick?: (point: MapPoint) => void;
    /** Lets the user set the centre by clicking the map or dragging its marker. */
    onCenterChange?: (lat: number, lng: number) => void;
    radius?: number; // In KM
    showHeatmap?: boolean;
    children?: React.ReactNode;
}

/** Bounds of a circle on the ground, without needing a map to measure on. */
function circleBounds([lat, lng]: [number, number], radiusKm: number): L.LatLngBounds {
    return L.latLng(lat, lng).toBounds(radiusKm * 2000);
}

/**
 * Keeps the view on its subject. It moves only when the subject changes, so a poll or a click
 * never undoes the user's own panning and zooming.
 */
function ViewController({ bounds, center, zoom }: { bounds: L.LatLngBounds | null; center: [number, number]; zoom?: number }) {
    const map = useMap();
    const [lat, lng] = center;
    const key = bounds ? bounds.toBBoxString() : `${lat},${lng},${zoom}`;

    useEffect(() => {
        const container = map.getContainer();
        let touched = false;
        const show = () => {
            if (bounds) map.fitBounds(bounds, { padding: [28, 28], maxZoom: 16, animate: false });
            else map.setView([lat, lng], zoom ?? map.getZoom(), { animate: false });
        };
        const markTouched = () => { touched = true; };

        map.invalidateSize({ animate: false });
        show();

        // Dialogs and the sidebar change the size of the map after it was created.
        const observer = new ResizeObserver(() => {
            map.invalidateSize({ animate: false });
            if (!touched) show();
        });
        observer.observe(container);
        container.addEventListener('pointerdown', markTouched);
        container.addEventListener('wheel', markTouched, { passive: true });
        container.addEventListener('keydown', markTouched);
        return () => {
            observer.disconnect();
            container.removeEventListener('pointerdown', markTouched);
            container.removeEventListener('wheel', markTouched);
            container.removeEventListener('keydown', markTouched);
        };
        // `key` stands for the bounds or the centre and zoom.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, key]);
    return null;
}

function ClickHandler({ onClick }: { onClick: (lat: number, lng: number) => void }) {
    useMapEvents({
        click(e) {
            const { lat, lng } = e.latlng.wrap();
            onClick(lat, lng);
        },
    });
    return null;
}

const RankMarker = memo(function RankMarker({
    point,
    size,
    selected,
    onClick,
}: {
    point: MapPoint;
    size: number;
    selected: boolean;
    onClick?: (point: MapPoint) => void;
}) {
    const markerRef = useRef<L.Marker>(null);
    const title = pointTitle(point);
    const label = `${title} at ${point.lat.toFixed(4)}, ${point.lng.toFixed(4)}`;

    useEffect(() => {
        const element = markerRef.current?.getElement();
        element?.setAttribute('aria-label', label);
        element?.setAttribute('aria-pressed', String(selected));
    }, [label, selected]);

    return (
        <Marker
            ref={markerRef}
            position={[point.lat, point.lng]}
            icon={pinIcon(point.state, point.rank, size, selected)}
            keyboard={Boolean(onClick)}
            zIndexOffset={selected ? 2000 : point.state === 'ranked' ? 1000 - 10 * point.rank! : 0}
            riseOnHover
            eventHandlers={{
                click: () => onClick?.(point),
                keydown: (e) => {
                    const { key } = (e as L.LeafletKeyboardEvent).originalEvent;
                    if (key !== 'Enter' && key !== ' ') return;
                    L.DomEvent.preventDefault((e as L.LeafletKeyboardEvent).originalEvent);
                    onClick?.(point);
                },
            }}
        >
            <Tooltip direction="top" opacity={1}>
                <div className="w-max max-w-[220px] whitespace-normal font-sans">
                    <p className="font-bold text-gray-900">{title}</p>
                    {point.state === 'no_data' && <p className="text-xs text-purple-800">{point.reason}</p>}
                    {point.state === 'no_target' && <p className="text-xs text-gray-600">This scan does not track a business.</p>}
                    <p className="text-xs text-gray-500">{point.lat.toFixed(4)}, {point.lng.toFixed(4)}</p>
                </div>
            </Tooltip>
        </Marker>
    );
});

/** Half the usual gap between neighbouring points, so the coloured areas meet without piling up. */
function heatRadius(points: MapPoint[]): number {
    const gaps = points.map(p => {
        let nearest = Infinity;
        const from = L.latLng(p.lat, p.lng);
        for (const other of points) {
            if (other === p) continue;
            nearest = Math.min(nearest, from.distanceTo([other.lat, other.lng]));
        }
        return nearest;
    }).filter(Number.isFinite).sort((a, b) => a - b);
    const gap = gaps[Math.floor(gaps.length / 2)] ?? 1600;
    return Math.min(8000, Math.max(100, gap * 0.6));
}

function Heatmap({ points }: { points: MapPoint[] }) {
    const measured = useMemo(() => points.filter(p => p.state === 'ranked' || p.state === 'not_found'), [points]);
    const radius = useMemo(() => heatRadius(points), [points]);
    return measured.map(point => (
        <Circle
            key={`heat-${point.id}-${point.rank}`}
            center={[point.lat, point.lng]}
            radius={radius}
            interactive={false}
            pathOptions={{ stroke: false, fillColor: pinStyle(point.state, point.rank).background, fillOpacity: 0.35 }}
        />
    ));
}

const LEGEND: Array<{ state: PinState; rank: number | null; text: string }> = [
    { state: 'ranked', rank: 1, text: 'Top 3' },
    { state: 'ranked', rank: 5, text: '4 - 10' },
    { state: 'ranked', rank: 15, text: '11 or lower' },
    { state: 'not_found', rank: null, text: 'Not found' },
    { state: 'no_target', rank: null, text: 'No target set' },
    { state: 'no_data', rank: null, text: 'No data' },
    { state: 'pending', rank: null, text: 'Not scanned' },
];

function Legend({ points }: { points: MapPoint[] }) {
    const [open, setOpen] = useState(() => window.innerWidth >= 768);
    const states = new Set(points.map(p => p.state));
    const entries = LEGEND.filter(e =>
        e.state === 'ranked' || e.state === 'not_found' ? !states.has('no_target') : states.has(e.state)
    );
    return (
        <div className="absolute top-3 right-3 bg-white/95 border border-gray-200 rounded-lg shadow-lg z-[1000] text-xs font-medium">
            <button
                type="button"
                onClick={() => setOpen(!open)}
                aria-expanded={open}
                className="flex w-full items-center justify-between gap-3 px-3 py-2 font-bold text-gray-900 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
                Rank legend
                {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {open && (
                <ul className="space-y-2 px-3 pb-3">
                    {entries.map(e => (
                        <li key={e.text} className="flex items-center gap-2 text-gray-700">
                            <span aria-hidden style={toReactStyle(pinCss(pinStyle(e.state, e.rank), 20))}>
                                {pinStyle(e.state, e.rank).label}
                            </span>
                            {e.text}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function toReactStyle(css: Record<string, string>): React.CSSProperties {
    return Object.fromEntries(
        Object.entries(css).map(([k, v]) => [k.replace(/-(\w)/g, (_, c) => c.toUpperCase()), v])
    );
}

export default function LeafletMap({
    center,
    zoom,
    fitTo,
    points = [],
    selectedPointId = null,
    onPointClick,
    onCenterChange,
    radius,
    showHeatmap = false,
    children
}: MapProps) {
    const [lat, lng] = center;
    const bounds = useMemo(() => {
        if (fitTo && fitTo.length > 1) return L.latLngBounds(fitTo.map(p => [p.lat, p.lng] as [number, number]));
        return radius ? circleBounds([lat, lng], radius) : null;
    }, [fitTo, lat, lng, radius]);

    // Large grids would hide half of their pins under each other
    const pinSize = points.length > 120 ? 22 : points.length > 60 ? 26 : 30;

    return (
        <div className="h-full w-full relative isolate z-0 bg-gray-100">
            <MapContainer
                center={center}
                zoom={zoom ?? 13}
                style={{ height: '100%', width: '100%', filter: 'contrast(1.05) saturate(1.1)' }}
                scrollWheelZoom={true}
                zoomControl={false}
                className="z-0"
            >
                <ZoomControl position="bottomright" />
                <TileLayer
                    attribution={TILE_ATTRIBUTION}
                    url={TILE_URL}
                    maxZoom={TILE_MAX_ZOOM}
                />
                <ViewController bounds={bounds} center={center} zoom={zoom} />

                {onCenterChange && (
                    <>
                        <ClickHandler onClick={onCenterChange} />
                        <Marker
                            position={center}
                            draggable
                            title="Scan center. Drag to move."
                            eventHandlers={{
                                dragend: (e) => {
                                    const position = e.target.getLatLng().wrap();
                                    onCenterChange(position.lat, position.lng);
                                },
                            }}
                        />
                    </>
                )}
                {radius !== undefined && (
                    <Circle
                        center={center}
                        radius={radius * 1000}
                        interactive={false}
                        pathOptions={{ color: '#2563eb', fillColor: '#2563eb', fillOpacity: 0.08, weight: 1, dashArray: '5, 5' }}
                    />
                )}

                {showHeatmap && <Heatmap points={points} />}

                {points.map(point => (
                    <RankMarker
                        key={point.id}
                        point={point}
                        size={pinSize}
                        selected={point.id === selectedPointId}
                        onClick={onPointClick}
                    />
                ))}
                {children}
            </MapContainer>

            {points.length > 0 && <Legend points={points} />}
        </div>
    );
}
