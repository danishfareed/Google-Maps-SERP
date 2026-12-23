import L from 'leaflet';
import type { PinState } from './reportData';

interface PinStyle {
    label: string;
    background: string;
    border: string;
    text: string;
    dashed?: boolean;
}

/** One look per state, shared by the report map, its legend and the thumbnails. */
export function pinStyle(state: PinState, rank: number | null): PinStyle {
    if (state === 'ranked' && rank) {
        if (rank <= 3) return { label: String(rank), background: '#16a34a', border: '#14532d', text: '#ffffff' };
        if (rank <= 10) return { label: String(rank), background: '#fbbf24', border: '#b45309', text: '#422006' };
        return { label: String(rank), background: '#dc2626', border: '#7f1d1d', text: '#ffffff' };
    }
    if (state === 'pending') return { label: '', background: '#e5e7eb', border: '#9ca3af', text: '#4b5563' };
    if (state === 'no_target') return { label: '?', background: '#f9fafb', border: '#6b7280', text: '#4b5563', dashed: true };
    if (state === 'no_data') {
        return {
            label: '!',
            background: 'repeating-linear-gradient(45deg, #ffffff 0 4px, #e9d5ff 4px 8px)',
            border: '#7e22ce',
            text: '#581c87',
            dashed: true,
        };
    }
    return { label: '✕', background: '#4b5563', border: '#111827', text: '#ffffff' };
}

export function pinCss(style: PinStyle, size: number): Record<string, string> {
    return {
        width: `${size}px`,
        height: `${size}px`,
        'box-sizing': 'border-box',
        'border-radius': '50%',
        background: style.background,
        border: `2px ${style.dashed ? 'dashed' : 'solid'} ${style.border}`,
        color: style.text,
        'font-size': `${Math.round(size * (style.label.length > 1 ? 0.38 : 0.45))}px`,
        'font-weight': '700',
        display: 'flex',
        'align-items': 'center',
        'justify-content': 'center',
        'line-height': '1',
    };
}

const iconCache = new Map<string, L.DivIcon>();

/** Icons are reused so that an unrelated re-render does not rebuild every pin on the map. */
export function pinIcon(state: PinState, rank: number | null, size = 30, selected = false): L.DivIcon {
    const key = `${state}:${state === 'ranked' ? rank : ''}:${size}:${selected}`;
    let icon = iconCache.get(key);
    if (!icon) {
        const css = {
            ...pinCss(pinStyle(state, rank), size),
            'box-shadow': selected ? '0 0 0 4px rgba(37,99,235,0.75), 0 2px 6px rgba(0,0,0,0.35)' : '0 2px 6px rgba(0,0,0,0.35)',
            'user-select': 'none',
        };
        const inline = Object.entries(css).map(([k, v]) => `${k}:${v}`).join(';');
        icon = L.divIcon({
            className: 'rank-pin rounded-full',
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
            popupAnchor: [0, -size / 2],
            tooltipAnchor: [0, -size / 2],
            html: `<div style="${inline}">${pinStyle(state, rank).label}</div>`,
        });
        iconCache.set(key, icon);
    }
    return icon;
}
