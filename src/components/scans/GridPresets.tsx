'use client';

import { useEffect, useState } from 'react';
import { Bookmark, Trash2 } from 'lucide-react';
import { Button, Input, Select } from '@/components/ui';
import type { GridState } from './gridHistory';

export interface GridPreset {
    id: string;
    name: string;
    centerLat: number;
    centerLng: number;
    radius: number;
    gridSize: number;
    shape: string;
    customPoints?: string | null;
    locationName?: string | null;
}

interface GridPresetsProps {
    grid: GridState;
    locationName?: string;
    onApply: (preset: GridPreset) => void;
}

function pinCount(preset: GridPreset): string {
    try {
        const points = JSON.parse(preset.customPoints || 'null');
        return Array.isArray(points) ? `, ${points.length} pins` : '';
    } catch {
        return '';
    }
}

/** Saves the current pins under a name, including moved and removed ones, for use in other scans. */
export function GridPresets({ grid, locationName, onApply }: GridPresetsProps) {
    const [presets, setPresets] = useState<GridPreset[]>([]);
    const [selected, setSelected] = useState('');
    const [name, setName] = useState('');
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

    useEffect(() => {
        let cancelled = false;
        fetch('/api/presets')
            .then(res => res.json())
            .then(data => { if (!cancelled) setPresets(data.presets || []); })
            .catch(() => { if (!cancelled) setMessage({ error: true, text: 'Saved grids could not be loaded.' }); });
        return () => { cancelled = true; };
    }, []);

    const apply = (id: string) => {
        setSelected(id);
        const preset = presets.find(p => p.id === id);
        if (!preset) return;
        onApply(preset);
        setMessage({ error: false, text: `"${preset.name}" is on the map.` });
    };

    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setMessage(null);
        try {
            const res = await fetch('/api/presets', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: name.trim(),
                    centerLat: grid.centerLat,
                    centerLng: grid.centerLng,
                    radius: grid.radius,
                    gridSize: grid.gridSize,
                    shape: grid.shape,
                    customPoints: grid.pins,
                    locationName,
                }),
            });
            const data = await res.json();
            if (!res.ok || !data.preset) throw new Error(data.error || `HTTP ${res.status}`);
            setPresets(prev => [data.preset, ...prev]);
            setSelected(data.preset.id);
            setName('');
            setMessage({ error: false, text: `Saved "${data.preset.name}".` });
        } catch (err) {
            setMessage({ error: true, text: `The grid was not saved: ${(err as Error).message}` });
        } finally {
            setSaving(false);
        }
    };

    const remove = async () => {
        const preset = presets.find(p => p.id === selected);
        if (!preset || !confirm(`Delete the saved grid "${preset.name}"?`)) return;
        try {
            const res = await fetch(`/api/presets?id=${encodeURIComponent(preset.id)}`, { method: 'DELETE' });
            if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
            setPresets(prev => prev.filter(p => p.id !== preset.id));
            setSelected('');
            setMessage({ error: false, text: `Deleted "${preset.name}".` });
        } catch {
            setMessage({ error: true, text: 'The saved grid could not be deleted.' });
        }
    };

    return (
        <div className="space-y-3 rounded-lg border border-gray-200 p-4">
            <p className="flex items-center gap-2 text-sm font-medium text-gray-700">
                <Bookmark size={14} className="text-blue-600" /> Saved Grids
            </p>
            {presets.length > 0 && (
                <div className="flex gap-2">
                    <div className="flex-1 min-w-0">
                        <Select value={selected} onChange={(e) => apply(e.target.value)} aria-label="Load a saved grid">
                            <option value="" disabled>Load a saved grid...</option>
                            {presets.map(p => <option key={p.id} value={p.id}>{p.name}{pinCount(p)}</option>)}
                        </Select>
                    </div>
                    <Button variant="outline" size="icon" onClick={remove} disabled={!selected} aria-label="Delete this saved grid" title="Delete this saved grid">
                        <Trash2 size={15} />
                    </Button>
                </div>
            )}
            <form onSubmit={save} className="flex gap-2">
                <div className="flex-1 min-w-0">
                    <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this grid" aria-label="Name for the current grid" maxLength={80} />
                </div>
                <Button type="submit" variant="secondary" isLoading={saving} disabled={!name.trim()}>Save</Button>
            </form>
            <p role="status" className={`text-xs ${message?.error ? 'text-red-700' : 'text-gray-600'}`}>
                {message?.text ?? 'Keeps the pins as they are now, so you can reuse them for other keywords.'}
            </p>
        </div>
    );
}
