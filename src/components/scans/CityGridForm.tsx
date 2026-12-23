'use client';

import { useEffect, useState } from 'react';
import { Button, Input } from '@/components/ui';
import { Combobox } from '@/components/ui/Combobox';
import { normalizePins, type GridPin } from './gridHistory';

interface Option {
    label: string;
    value: string;
    emoji?: string;
}

interface CityGridFormProps {
    onPoints: (points: GridPin[], center: { lat: number; lng: number }, shape: 'ZIP' | 'SMART') => void;
    /** Number of pins of the city grid in use, 0 when there is none. */
    generated: number;
}

/** Options of one level of the location list. Null while loading, so "none exist" can be told apart. */
function useLocations(query: string | null): Option[] | null {
    const [loaded, setLoaded] = useState<{ query: string; options: Option[] } | null>(null);
    useEffect(() => {
        if (!query) return;
        let cancelled = false;
        fetch(`/api/locations/autocomplete?${query}`)
            .then(res => res.json())
            .then(data => { if (!cancelled) setLoaded({ query, options: Array.isArray(data) ? data : [] }); })
            .catch(() => { if (!cancelled) setLoaded({ query, options: [] }); });
        return () => { cancelled = true; };
    }, [query]);
    return loaded?.query === query ? loaded!.options : null;
}

export function CityGridForm({ onPoints, generated }: CityGridFormProps) {
    const [country, setCountry] = useState('US');
    const [state, setState] = useState('');
    const [city, setCity] = useState('');
    const [type, setType] = useState<'zip' | 'neighborhood'>('zip');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    const countries = useLocations('type=country');
    const states = useLocations(country ? `type=state&countryCode=${encodeURIComponent(country)}` : null);
    const cities = useLocations(country && state ? `type=city&countryCode=${encodeURIComponent(country)}&stateCode=${encodeURIComponent(state)}` : null);

    const noStates = states?.length === 0;
    // Some countries have no states and some states no cities in the offline list.
    const typeCity = noStates || (Boolean(state) && cities?.length === 0);

    const generate = async () => {
        setLoading(true);
        setError('');
        setNotice('');
        try {
            const params = new URLSearchParams({
                city: city.trim(),
                state: states?.find(s => s.value === state)?.label ?? '',
                country: countries?.find(c => c.value === country)?.label ?? '',
                type,
            });
            const res = await fetch(`/api/geocode/city?${params}`);
            const data = await res.json();
            const points = normalizePins(Array.isArray(data.points) ? data.points : []);
            if (!res.ok || points.length === 0) {
                setError(data.error || 'No pins found for this city. Try a larger city nearby.');
                return;
            }
            setNotice(data.notice ?? '');
            const average = (pick: (p: GridPin) => number) => points.reduce((sum, p) => sum + pick(p), 0) / points.length;
            onPoints(points, {
                lat: data.cityMeta?.lat ?? average(p => p.lat),
                lng: data.cityMeta?.lng ?? average(p => p.lng),
            }, data.source === 'zip' ? 'ZIP' : 'SMART');
        } catch {
            setError('The city could not be loaded. Check your connection and try again.');
        } finally {
            setLoading(false);
        }
    };

    const labelClass = 'block text-xs font-bold text-blue-900 uppercase mb-1';

    return (
        <div className="space-y-4 bg-blue-50 p-4 rounded-lg border border-blue-100">
            <div className="space-y-3">
                <div>
                    <label htmlFor="city-country" className={labelClass}>Country</label>
                    <Combobox
                        id="city-country"
                        options={countries ?? []}
                        isLoading={!countries}
                        value={country}
                        onChange={(value) => { setCountry(value); setState(''); setCity(''); }}
                        placeholder="Select country"
                        searchPlaceholder="Search country..."
                    />
                </div>
                {!noStates && (
                    <div>
                        <label htmlFor="city-state" className={labelClass}>State / Province</label>
                        <Combobox
                            id="city-state"
                            options={states ?? []}
                            isLoading={Boolean(country) && !states}
                            value={state}
                            onChange={(value) => { setState(value); setCity(''); }}
                            placeholder="Select state"
                            searchPlaceholder="Search state..."
                            disabled={!country}
                        />
                    </div>
                )}
                <div>
                    <label htmlFor="city-name" className={labelClass}>City</label>
                    {typeCity ? (
                        <Input id="city-name" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Type the city name" />
                    ) : (
                        <Combobox
                            id="city-name"
                            options={cities ?? []}
                            isLoading={Boolean(state) && !cities}
                            value={city}
                            onChange={setCity}
                            placeholder="Select city"
                            searchPlaceholder="Search city..."
                            disabled={!state}
                        />
                    )}
                </div>
            </div>
            <div>
                <span id="city-type" className={labelClass}>One pin per</span>
                <div role="group" aria-labelledby="city-type" className="flex gap-2">
                    {([['zip', 'Postal code'], ['neighborhood', 'Neighborhood']] as const).map(([id, label]) => (
                        <button
                            key={id}
                            type="button"
                            aria-pressed={type === id}
                            onClick={() => setType(id)}
                            className={`flex-1 py-2 text-xs font-bold rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${type === id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-200'}`}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>
            <Button onClick={generate} isLoading={loading} disabled={!city.trim()} className="w-full">
                {loading ? 'Loading city...' : 'Generate Smart Grid'}
            </Button>
            <p role="status" className={`text-xs text-center ${error ? 'text-red-700' : 'text-green-800 font-bold'}`}>
                {error || (generated > 0 && !loading ? `City grid with ${generated} pins is on the map.` : '')}
            </p>
            {notice && !error && !loading && <p className="text-xs text-center text-blue-900">{notice}</p>}
        </div>
    );
}
