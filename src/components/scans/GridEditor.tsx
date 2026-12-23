'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Marker, Popup, Tooltip } from 'react-leaflet';
import { MapPin, Move, Redo2, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import LeafletMap from '@/components/ui/Map';
import { Button } from '@/components/ui';
import {
    MIN_PINS, isCityShape, moveGrid, movePin, nudgePin, redo, removePin, removedPins, restoreRemoved, undo,
    type GridHistory, type GridPin,
} from './gridHistory';

type Tool = 'move' | 'remove' | 'grid';

const TOOLS: Array<{ id: Tool; label: string; icon: typeof Move; help: string }> = [
    { id: 'move', label: 'Move pins', icon: MapPin, help: 'Drag a pin to move it. Click it to see details or remove it.' },
    { id: 'remove', label: 'Remove pins', icon: Trash2, help: 'Click every pin you do not want to scan, for example over water.' },
    { id: 'grid', label: 'Move grid', icon: Move, help: 'Drag the blue marker to move the whole grid. Your pin changes stay.' },
];

const ARROWS: Record<string, [north: number, east: number]> = {
    ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1],
};

const icons = new Map<string, L.DivIcon>();

function editIcon(tool: Tool): L.DivIcon {
    let icon = icons.get(tool);
    if (!icon) {
        const look = {
            move: 'background:#2563eb;color:#fff;border:2px solid #fff;',
            remove: 'background:#fff;color:#b91c1c;border:2px solid #dc2626;',
            grid: 'background:#93c5fd;color:#fff;border:2px solid #fff;',
        }[tool];
        // The clickable box is larger than the dot, so pins are easy to hit on a touch screen.
        icon = L.divIcon({
            className: `grid-pin grid-pin-${tool}`,
            iconSize: [26, 26],
            iconAnchor: [13, 13],
            popupAnchor: [0, -10],
            tooltipAnchor: [0, -10],
            html: `<div style="width:18px;height:18px;margin:4px;box-sizing:border-box;border-radius:50%;${look}
                display:flex;align-items:center;justify-content:center;font:700 12px/1 sans-serif;
                box-shadow:0 1px 4px rgba(0,0,0,0.5)">${tool === 'remove' ? '×' : ''}</div>`,
        });
        icons.set(tool, icon);
    }
    return icon;
}

interface EditorPinProps {
    pin: GridPin;
    index: number;
    tool: Tool;
    canRemove: boolean;
    register: (id: string, marker: L.Marker | null) => void;
    onMove: (id: string, lat: number, lng: number) => void;
    onNudge: (id: string, north: number, east: number) => void;
    onRemove: (id: string, viaKeyboard: boolean) => void;
}

const EditorPin = memo(function EditorPin({ pin, index, tool, canRemove, register, onMove, onNudge, onRemove }: EditorPinProps) {
    const markerRef = useRef<L.Marker | null>(null);
    const title = pin.name || `Pin ${index + 1}`;
    const label = `${title}, ${pin.lat.toFixed(4)}, ${pin.lng.toFixed(4)}. ${tool === 'remove' ? 'Press Enter to remove.' : 'Press Delete to remove, arrow keys to move.'}`;

    useEffect(() => {
        markerRef.current?.getElement()?.setAttribute('aria-label', label);
    }, [label, tool]);

    return (
        <Marker
            ref={(marker) => { markerRef.current = marker; register(pin.id, marker); }}
            position={[pin.lat, pin.lng]}
            icon={editIcon(tool)}
            draggable={tool === 'move'}
            keyboard={tool !== 'grid'}
            eventHandlers={{
                click: () => { if (tool === 'remove') onRemove(pin.id, false); },
                dragend: (e) => {
                    const position = e.target.getLatLng().wrap();
                    onMove(pin.id, position.lat, position.lng);
                },
                keydown: (e) => {
                    const event = (e as L.LeafletKeyboardEvent).originalEvent;
                    const arrow = ARROWS[event.key];
                    if (event.key === 'Delete' || event.key === 'Backspace' || (tool === 'remove' && (event.key === 'Enter' || event.key === ' '))) {
                        L.DomEvent.stop(event);
                        onRemove(pin.id, true);
                    } else if (arrow && tool === 'move') {
                        L.DomEvent.stop(event);
                        const step = event.shiftKey ? 5 : 1;
                        onNudge(pin.id, arrow[0] * step, arrow[1] * step);
                    }
                },
            }}
        >
            {tool === 'move' && (
                <Popup autoPan={false}>
                    <div className="space-y-2 font-sans text-center">
                        <p className="!m-0 font-bold text-sm text-gray-900">{title}</p>
                        <p className="!m-0 text-xs text-gray-600">{pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}</p>
                        <button
                            type="button"
                            disabled={!canRemove}
                            onClick={(e) => onRemove(pin.id, e.detail === 0)}
                            className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                        >
                            <Trash2 size={12} /> Remove pin
                        </button>
                    </div>
                </Popup>
            )}
            {tool === 'remove' && <Tooltip direction="top">Remove {title}</Tooltip>}
        </Marker>
    );
});

interface GridEditorProps {
    history: GridHistory;
    onChange: (update: (history: GridHistory) => GridHistory) => void;
    className?: string;
}

/** The map on which the user moves and removes the pins of a new scan. */
export default function GridEditor({ history, onChange, className = '' }: GridEditorProps) {
    const { present } = history;
    const { pins, original, centerLat, centerLng, radius, gridSize, shape } = present;
    const [tool, setTool] = useState<Tool>('move');
    const [refusal, setRefusal] = useState('');
    const markers = useRef(new Map<string, L.Marker>());
    const focusAfterRemoval = useRef<number | null>(null);
    const pinsRef = useRef(pins);
    useEffect(() => { pinsRef.current = pins; }, [pins]);

    const removedCount = removedPins(present).length;
    const canRemove = pins.length > MIN_PINS;
    // The grid can also change from outside the editor, which makes an earlier refusal obsolete.
    const message = canRemove ? '' : refusal;
    const nudgeKm = radius / 50;

    const register = useCallback((id: string, marker: L.Marker | null) => {
        if (marker) markers.current.set(id, marker);
        else markers.current.delete(id);
    }, []);

    const handleMove = useCallback((id: string, lat: number, lng: number) => onChange(h => movePin(h, id, lat, lng)), [onChange]);
    const handleNudge = useCallback((id: string, north: number, east: number) => {
        onChange(h => nudgePin(h, id, north * nudgeKm, east * nudgeKm));
    }, [onChange, nudgeKm]);
    const handleRemove = useCallback((id: string, viaKeyboard: boolean) => {
        const index = pinsRef.current.findIndex(p => p.id === id);
        if (pinsRef.current.length <= MIN_PINS) {
            setRefusal('A scan needs at least one pin.');
            return;
        }
        if (viaKeyboard) focusAfterRemoval.current = index;
        setRefusal('');
        onChange(h => removePin(h, id));
    }, [onChange]);

    // Without this, removing the focused pin would throw keyboard users back to the top of the page.
    useEffect(() => {
        if (focusAfterRemoval.current === null) return;
        const next = pins[Math.min(focusAfterRemoval.current, pins.length - 1)];
        focusAfterRemoval.current = null;
        if (next) markers.current.get(next.id)?.getElement()?.focus();
    }, [pins]);

    const run = (update: (h: GridHistory) => GridHistory) => {
        setRefusal('');
        onChange(update);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
        e.preventDefault();
        run(e.shiftKey ? redo : undo);
    };

    // Fit to the area as it was laid out: the view must not jump when a pin is moved or removed.
    const area = useMemo(
        () => (original.length > 1 ? original : undefined),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [centerLat, centerLng, radius, gridSize, shape, original.length]
    );

    const activeTool = TOOLS.find(t => t.id === tool)!;

    return (
        <div className={`flex flex-col min-h-0 ${className}`} onKeyDown={handleKeyDown}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-200 bg-white p-2">
                <div role="group" aria-label="Editing tool" className="flex flex-wrap rounded-lg bg-gray-100 p-1">
                    {TOOLS.map(({ id, label, icon: Icon }) => (
                        <button
                            key={id}
                            type="button"
                            aria-pressed={tool === id}
                            onClick={() => { setTool(id); setRefusal(''); }}
                            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${tool === id
                                ? id === 'remove' ? 'bg-red-600 text-white' : 'bg-white text-blue-700 shadow-sm'
                                : 'text-gray-600 hover:text-gray-900'
                                }`}
                        >
                            <Icon size={13} /> {label}
                        </button>
                    ))}
                </div>
                <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => run(undo)} disabled={history.past.length === 0} aria-label="Undo" title="Undo (Ctrl+Z)">
                        <Undo2 size={15} />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => run(redo)} disabled={history.future.length === 0} aria-label="Redo" title="Redo (Ctrl+Shift+Z)">
                        <Redo2 size={15} />
                    </Button>
                    {removedCount > 0 && (
                        <Button variant="ghost" size="sm" className="h-8 px-2" onClick={() => run(restoreRemoved)}>
                            <RotateCcw size={13} /> Restore removed
                        </Button>
                    )}
                </div>
                <p className="ml-auto text-xs font-bold text-gray-900" role="status">
                    {pins.length} {pins.length === 1 ? 'pin' : 'pins'}
                    {removedCount > 0 && <span className="font-medium text-gray-600"> ({removedCount} removed)</span>}
                </p>
            </div>
            <p className={`px-3 py-1.5 text-xs ${message ? 'bg-amber-50 text-amber-800 font-bold' : 'bg-gray-50 text-gray-600'}`} role={message ? 'alert' : undefined}>
                {message || activeTool.help}
            </p>
            <div className="flex-1 min-h-0">
                <LeafletMap
                    center={[centerLat, centerLng]}
                    fitTo={area}
                    radius={isCityShape(shape) ? undefined : radius}
                >
                    {pins.map((pin, index) => (
                        <EditorPin
                            // A new marker per tool: Leaflet keeps focus listeners of a tooltip that is gone.
                            key={`${tool}:${pin.id}`}
                            pin={pin}
                            index={index}
                            tool={tool}
                            canRemove={canRemove}
                            register={register}
                            onMove={handleMove}
                            onNudge={handleNudge}
                            onRemove={handleRemove}
                        />
                    ))}
                    {tool === 'grid' && (
                        <Marker
                            position={[centerLat, centerLng]}
                            draggable
                            zIndexOffset={2000}
                            title="Drag to move the whole grid"
                            eventHandlers={{
                                dragend: (e) => {
                                    const position = e.target.getLatLng().wrap();
                                    run(h => moveGrid(h, position.lat, position.lng));
                                },
                            }}
                        />
                    )}
                </LeafletMap>
            </div>
        </div>
    );
}
