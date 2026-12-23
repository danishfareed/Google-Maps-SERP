'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
    MapPin,
    Search,
    Grid,
    Calendar,
    ArrowRight,
    Loader2,
    Check,
    Target,
    Clock,
    Navigation,
    Store,
    Maximize2,
    Plus,
    Info
} from 'lucide-react';
import { Card, Button, Input, Select, Badge } from '@/components/ui';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/Dialog';
import { CityGridForm } from '@/components/scans/CityGridForm';
import { GridPresets, type GridPreset } from '@/components/scans/GridPresets';
import { Notice, type NoticeContent } from '@/components/scans/Notice';
import { gridLabel } from '@/components/scans/reportData';
import {
    buildGrid, buildPinnedGrid, changeGeometry, isCityShape, removedPins, replaceGrid, startHistory,
    type GridHistory, type GridPin,
} from '@/components/scans/gridHistory';
import { generateGrid, type GridShape } from '@/lib/grid';
import { cleanPlaceId, resolveCid } from '@/lib/businessIdentity';

const MapPlaceholder = () => (
    <div className="h-full w-full bg-gray-100 animate-pulse flex items-center justify-center text-sm text-gray-500">Loading map...</div>
);

// Dynamically import the maps to avoid SSR issues
const LeafletMap = dynamic(() => import('@/components/ui/Map'), { ssr: false, loading: MapPlaceholder });
const GridEditor = dynamic(() => import('@/components/scans/GridEditor'), { ssr: false, loading: MapPlaceholder });

const steps = [
    { id: 1, title: 'Keywords', icon: Search },
    { id: 2, title: 'Configuration', icon: Grid },
    { id: 3, title: 'Schedule', icon: Calendar },
];

const GRID_SIZES = [3, 5, 7, 9, 11, 13, 15];

const FREQUENCIES = [
    { id: 'ONCE', title: 'Once', text: 'Run immediately one time' },
    { id: 'DAILY', title: 'Daily', text: 'Runs now, then every 24 hours' },
    { id: 'WEEKLY', title: 'Weekly', text: 'Runs now, then every 7 days' },
];

const DEFAULT_CENTER = { lat: 40.7128, lng: -74.0060 };

interface BusinessMatch {
    name: string;
    address?: string;
    url?: string;
    placeId?: string;
    cid?: string;
    lat?: number | null;
    lng?: number | null;
}

/** A failed lookup that the API explains to the user: the browser is missing, or the link is wrong. */
class LookupRefused extends Error { }

/** The id to track a business by: a place id when there is one, otherwise its CID. */
function trackingId(biz: BusinessMatch): string | undefined {
    return cleanPlaceId(biz.placeId) ?? resolveCid(biz) ?? undefined;
}

const STEP_HEADING = 'text-xl font-bold text-gray-900 mb-1 scroll-mt-20 focus:outline-none';

function segmentClass(active: boolean) {
    return `flex-1 whitespace-nowrap px-3 py-1.5 text-xs font-bold rounded-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${active ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`;
}

/** `pace` is the measured number of seconds per pin on this computer, if it has scanned recently. */
function formatDuration(pins: number, pace: number | null): string {
    // Without a measurement: 7 to 20 seconds, depending on the connection and how fast Google answers.
    const [low, high] = [pace ?? 7, pace ?? 20].map(seconds => Math.max(1, Math.round((pins * seconds) / 60)));
    return `about ${low === high ? low : `${low} to ${high}`} min${pace ? ', going by your recent scans' : ''}`;
}

export default function NewScanClient({ copyFromScanId }: { copyFromScanId?: string }) {
    const router = useRouter();
    const [currentStep, setCurrentStep] = useState(1);
    const [submitting, setSubmitting] = useState(false);
    const [notice, setNotice] = useState<NoticeContent | null>(null);
    const [fieldErrors, setFieldErrors] = useState<{ keyword?: string; business?: string; address?: string }>({});

    const [scanMode, setScanMode] = useState<'QUICK' | 'BUSINESS'>('QUICK');
    const [keyword, setKeyword] = useState('');
    const [frequency, setFrequency] = useState('ONCE');

    // Business lookup
    const [businessName, setBusinessName] = useState('');
    const [businessId, setBusinessId] = useState<string | undefined>();
    const [lookupResults, setLookupResults] = useState<BusinessMatch[]>([]);
    const [lookupMessage, setLookupMessage] = useState('');
    const [lookingUp, setLookingUp] = useState(false);
    const [lookupUrl, setLookupUrl] = useState('');
    const [isUrlImport, setIsUrlImport] = useState(false);
    const [typedName, setTypedName] = useState('');
    const lookupRequest = useRef<AbortController | null>(null);
    const lookupRef = useRef<HTMLDivElement>(null);

    // Location: the scan runs around `location`; `resolvedAddress` is the text it was found with.
    const [address, setAddress] = useState('');
    const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);
    const [location, setLocation] = useState<{ lat: number; lng: number; label: string } | null>(null);
    const [geocoding, setGeocoding] = useState(false);

    const [gridStrategy, setGridStrategy] = useState<'GEOMETRIC' | 'CITY'>('GEOMETRIC');
    const [history, setHistory] = useState<GridHistory>(() => startHistory(buildGrid({
        centerLat: DEFAULT_CENTER.lat, centerLng: DEFAULT_CENTER.lng, radius: 5, gridSize: 3, shape: 'SQUARE',
    })));
    const grid = history.present;
    const pinCount = grid.pins.length;
    const removedCount = removedPins(grid).length;
    const [copying, setCopying] = useState(Boolean(copyFromScanId));
    const [pace, setPace] = useState<number | null>(null);

    useEffect(() => {
        let cancelled = false;
        fetch('/api/scans/estimate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
            .then(res => res.json())
            .then(({ breakdown }) => {
                const seconds = parseFloat(breakdown?.avgTimePerPoint);
                if (!cancelled && breakdown?.basedOn === 'recent scans' && seconds > 0) setPace(seconds);
            })
            .catch(() => { /* the general range is shown instead */ });
        return () => { cancelled = true; };
    }, []);

    /** Puts the scan somewhere else. A generated grid follows; a city grid belongs to its city. */
    const placeScan = useCallback((lat: number, lng: number, label: string) => {
        setLocation({ lat, lng, label });
        setFieldErrors(prev => ({ ...prev, address: undefined }));
        setGridStrategy('GEOMETRIC');
        setHistory(h => {
            const { present } = h;
            if (present.centerLat === lat && present.centerLng === lng) return h;
            const shape: GridShape = isCityShape(present.shape) ? 'SQUARE' : present.shape;
            return replaceGrid(h, buildGrid({ ...present, centerLat: lat, centerLng: lng, shape }), 'location');
        });
    }, []);

    // "Duplicate" on a report opens this page with the settings and pins of that scan.
    useEffect(() => {
        if (!copyFromScanId) return;
        let cancelled = false;
        fetch(`/api/scans/${encodeURIComponent(copyFromScanId)}`)
            .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
            .then(({ scan }) => {
                if (cancelled) return;
                const geometry = {
                    centerLat: scan.centerLat, centerLng: scan.centerLng,
                    radius: scan.radius, gridSize: scan.gridSize, shape: (scan.shape || 'SQUARE') as GridShape,
                };
                const points = scan.customPoints ? JSON.parse(scan.customPoints) : null;
                setHistory(startHistory(Array.isArray(points) && points.length > 0 ? buildPinnedGrid(geometry, points) : buildGrid(geometry)));
                setGridStrategy(isCityShape(geometry.shape) ? 'CITY' : 'GEOMETRIC');
                setLocation({ lat: scan.centerLat, lng: scan.centerLng, label: 'Location of the copied scan' });
                setResolvedAddress('');
                setKeyword(scan.keyword);
                if (scan.businessName || scan.placeId) {
                    setScanMode('BUSINESS');
                    setBusinessName(scan.businessName || '');
                    setBusinessId(cleanPlaceId(scan.placeId) ?? resolveCid(scan) ?? undefined);
                }
                setNotice({ tone: 'info', text: `Settings copied from "${scan.keyword}". Change what you need; the original report stays as it is.` });
            })
            .catch(() => { if (!cancelled) setNotice({ tone: 'error', text: 'The scan to copy could not be loaded. You can set up a new one below.' }); })
            .finally(() => { if (!cancelled) setCopying(false); });
        return () => { cancelled = true; };
    }, [copyFromScanId]);

    // ── Business lookup ──

    const requestLookup = async (body: { query: string } | { url: string }) => {
        lookupRequest.current?.abort();
        const controller = new AbortController();
        lookupRequest.current = controller;
        setLookingUp(true);
        setLookupMessage('');
        try {
            const res = await fetch('/api/scans/lookup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                signal: controller.signal,
            });
            const data = await res.json();
            if (res.status === 400 || data.code === 'BROWSER_MISSING') throw new LookupRefused(data.error);
            if (!res.ok) throw new Error(data.details || data.error || `HTTP ${res.status}`);
            return data;
        } finally {
            if (lookupRequest.current === controller) {
                lookupRequest.current = null;
                setLookingUp(false);
            }
        }
    };
    useEffect(() => () => lookupRequest.current?.abort(), []);

    const searchByName = async (name: string) => {
        setLookupResults([]);
        try {
            const data = await requestLookup({ query: name });
            const results: BusinessMatch[] = data.results || [];
            setLookupResults(results);
            if (results.length === 0) setLookupMessage('No business found on Google Maps with this name. Add the city, or import it by link.');
        } catch (err) {
            if ((err as Error).name === 'AbortError') return;
            setLookupMessage(err instanceof LookupRefused
                ? err.message
                : 'Google Maps could not be searched right now. Try again, or import the business by link.');
        }
    };

    // Search shortly after the user stops typing a name
    useEffect(() => {
        const name = typedName.trim();
        if (name.length <= 3) return;
        const timer = setTimeout(() => searchByName(name), 900);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [typedName]);

    // Dismiss the results on a click outside
    useEffect(() => {
        if (lookupResults.length === 0) return;
        const handleClickOutside = (e: MouseEvent) => {
            if (!lookupRef.current?.contains(e.target as Node)) setLookupResults([]);
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [lookupResults.length]);

    const typeBusinessName = (name: string) => {
        lookupRequest.current?.abort();
        setBusinessName(name);
        setTypedName(name);
        setBusinessId(undefined); // the id belongs to the business picked before
        setLookupResults([]);
        setLookupMessage('');
        setFieldErrors(prev => ({ ...prev, business: undefined }));
    };

    const applyBusiness = (biz: BusinessMatch) => {
        setTypedName('');
        setLookupResults([]);
        setBusinessName(biz.name);
        setBusinessId(trackingId(biz));
        setFieldErrors(prev => ({ ...prev, business: undefined }));
        if (biz.address) setAddress(biz.address);
        if (typeof biz.lat === 'number' && typeof biz.lng === 'number') {
            setResolvedAddress(biz.address || address);
            placeScan(biz.lat, biz.lng, biz.address || biz.name);
            return true;
        }
        return false;
    };

    const importByUrl = async (url: string, known?: BusinessMatch) => {
        try {
            const { business } = await requestLookup({ url });
            if (!business?.name) throw new Error('No business found behind this link');
            const located = applyBusiness({
                ...business,
                name: business.name || known?.name,
                address: business.address || known?.address,
                placeId: business.placeId || known?.placeId,
                cid: business.cid || known?.cid,
            });
            if (!known) {
                setLookupUrl('');
                setIsUrlImport(false);
            }
            if (!located) setLookupMessage('Business selected, but its map position could not be read. Enter the location to scan around.');
        } catch (err) {
            if ((err as Error).name === 'AbortError') return;
            setLookupMessage(known
                ? 'Business selected, but its map position could not be read. Enter the location to scan around.'
                : err instanceof LookupRefused
                    ? err.message
                    : 'This link could not be imported. Use the link of a single business from Google Maps.');
        }
    };

    const selectBusiness = (biz: BusinessMatch) => {
        // Search results carry no coordinates; the business page does.
        if (!applyBusiness(biz) && biz.url) importByUrl(biz.url, biz);
    };

    // ── Location ──

    const geocode = async (): Promise<boolean> => {
        const query = address.trim();
        if (!query) {
            setFieldErrors(prev => ({ ...prev, address: 'Enter an address or city, or click the map.' }));
            return false;
        }
        setGeocoding(true);
        try {
            const res = await fetch(`/api/geocode?address=${encodeURIComponent(query)}`);
            const data = await res.json();
            if (res.status === 404) {
                setFieldErrors(prev => ({ ...prev, address: 'This location was not found. Check the spelling, or click the map instead.' }));
                return false;
            }
            if (!res.ok || typeof data.lat !== 'number' || typeof data.lng !== 'number') throw new Error(data.error);
            setResolvedAddress(address);
            placeScan(data.lat, data.lng, data.display_name || query);
            return true;
        } catch {
            setFieldErrors(prev => ({ ...prev, address: 'The location service did not answer. Try again, or click the map instead.' }));
            return false;
        } finally {
            setGeocoding(false);
        }
    };

    const pickOnMap = (lat: number, lng: number) => {
        setResolvedAddress(address);
        placeScan(lat, lng, 'Position chosen on the map');
    };

    // ── Grid ──

    const applyCityGrid = (points: GridPin[], center: { lat: number; lng: number }, shape: 'ZIP' | 'SMART') => {
        setHistory(h => replaceGrid(h, buildPinnedGrid(
            { centerLat: center.lat, centerLng: center.lng, gridSize: h.present.gridSize, shape }, points
        )));
    };

    const useGeometricGrid = () => {
        setGridStrategy('GEOMETRIC');
        if (!isCityShape(grid.shape)) return;
        const center = location ?? { lat: grid.centerLat, lng: grid.centerLng };
        setHistory(h => replaceGrid(h, buildGrid({
            centerLat: center.lat, centerLng: center.lng, radius: 5, gridSize: h.present.gridSize, shape: 'SQUARE',
        })));
    };

    const applyPreset = (preset: GridPreset) => {
        const geometry = {
            centerLat: preset.centerLat, centerLng: preset.centerLng,
            radius: preset.radius, gridSize: preset.gridSize, shape: (preset.shape || 'SQUARE') as GridShape,
        };
        let points: unknown = null;
        try { points = preset.customPoints ? JSON.parse(preset.customPoints) : null; } catch { /* use the settings */ }
        setHistory(h => replaceGrid(h, Array.isArray(points) && points.length > 0 ? buildPinnedGrid(geometry, points) : buildGrid(geometry)));
        setGridStrategy(isCityShape(geometry.shape) ? 'CITY' : 'GEOMETRIC');
        setLocation({ lat: preset.centerLat, lng: preset.centerLng, label: preset.locationName || preset.name });
        setResolvedAddress(address);
    };

    // ── Steps ──

    const stepHeading = useRef<HTMLHeadingElement>(null);
    const shownStep = useRef(currentStep);
    // On a phone, the button that ends a step is far below the start of the next one.
    useEffect(() => {
        if (shownStep.current === currentStep) return;
        shownStep.current = currentStep;
        stepHeading.current?.focus({ preventScroll: true });
        stepHeading.current?.scrollIntoView({ block: 'nearest' });
    }, [currentStep]);

    const noticeRef = useRef<HTMLDivElement>(null);
    useEffect(() => { noticeRef.current?.scrollIntoView({ block: 'nearest' }); }, [notice]);

    // Go to the first field that needs attention; on a phone it is out of view
    const [refusals, setRefusals] = useState(0);
    useEffect(() => {
        if (refusals === 0) return;
        const field = document.querySelector<HTMLElement>('[aria-invalid="true"]');
        field?.focus({ preventScroll: true });
        field?.scrollIntoView({ block: 'center' });
    }, [refusals]);

    const goToStep = (step: number) => {
        setNotice(null);
        setCurrentStep(step);
    };

    const nextStep = async () => {
        setNotice(null);
        if (currentStep === 1) {
            const errors = {
                keyword: keyword.trim() ? undefined : 'Enter the term customers search for.',
                business: scanMode === 'BUSINESS' && !businessName.trim() ? 'Enter or import the business to track.' : undefined,
            };
            setFieldErrors(prev => ({ ...prev, ...errors }));
            // An address that was typed but never looked up would scan the previous location.
            const located = location !== null && address === (resolvedAddress ?? address);
            const ready = (located && (resolvedAddress !== null || !address.trim())) || await geocode();
            if (errors.keyword || errors.business || !ready) {
                setRefusals(n => n + 1);
                return;
            }
        }
        setCurrentStep(s => Math.min(s + 1, 3));
    };

    const handleSubmit = async () => {
        setSubmitting(true);
        setNotice(null);
        try {
            const res = await fetch('/api/scans', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    keyword: keyword.trim(),
                    lat: grid.centerLat,
                    lng: grid.centerLng,
                    radius: grid.radius,
                    gridSize: grid.gridSize,
                    shape: grid.shape,
                    customPoints: grid.pins,
                    frequency,
                    ...(scanMode === 'BUSINESS' && { businessName: businessName.trim(), placeId: businessId }),
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.details || data.error || 'Failed to create scan');
            router.push(`/scans/${data.id}`);
        } catch (error) {
            setNotice({ tone: 'error', text: `The scan was not created: ${error instanceof Error ? error.message : 'unknown error'}` });
            setSubmitting(false);
        }
    };

    if (copying) {
        return (
            <div className="flex items-center justify-center gap-3 min-h-[60vh] text-sm text-gray-600" role="status">
                <Loader2 className="animate-spin" size={18} /> Copying scan settings...
            </div>
        );
    }

    const updateGeometry = (patch: Parameters<typeof changeGeometry>[1]) => setHistory(h => changeGeometry(h, patch));

    return (
        <div className="max-w-6xl mx-auto py-4 md:py-10">
            <header className="mb-8 md:mb-12">
                <div className="flex items-center gap-3 mb-2">
                    <div className="w-10 h-10 shrink-0 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-lg shadow-blue-500/20">
                        <Plus size={20} />
                    </div>
                    <h1 className="text-2xl font-black text-gray-900 uppercase tracking-tight">New Ranking Report</h1>
                </div>
                <p className="text-xs text-gray-500 font-bold ml-1 uppercase tracking-widest">Check a keyword from every pin on a grid</p>
            </header>

            {/* Stepper */}
            <nav aria-label="Steps" className="mb-8 md:mb-12">
                <ol className="flex items-center justify-between max-w-xl mx-auto relative isolate">
                    <li aria-hidden className="absolute left-0 top-7 w-full h-0.5 bg-gray-200 -z-10" />
                    {steps.map((step) => (
                        <li key={step.id}>
                            <button
                                type="button"
                                disabled={step.id >= currentStep}
                                onClick={() => goToStep(step.id)}
                                aria-current={step.id === currentStep ? 'step' : undefined}
                                className="flex flex-col items-center bg-slate-50 pt-2 px-1 sm:px-2 rounded-lg enabled:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                                <span
                                    className={`w-10 h-10 rounded-full flex items-center justify-center border-2 transition-colors ${currentStep >= step.id
                                        ? 'bg-blue-600 border-blue-600 text-white'
                                        : 'bg-white border-gray-300 text-gray-400'
                                        }`}
                                >
                                    {currentStep > step.id ? <Check size={18} /> : <step.icon size={18} />}
                                </span>
                                <span className={`mt-2 text-[10px] sm:text-xs font-bold uppercase tracking-wide ${currentStep >= step.id ? 'text-blue-700' : 'text-gray-500'}`}>
                                    {step.title}
                                </span>
                            </button>
                        </li>
                    ))}
                </ol>
            </nav>

            {notice && (
                <div ref={noticeRef} className="mb-6 scroll-mt-20">
                    <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                {/* Main Form Area */}
                <div className="lg:col-span-8 min-w-0">
                    <Card noPadding className="p-4 sm:p-6 min-h-[500px] flex flex-col justify-between">
                        {currentStep === 1 && (
                            <div className="space-y-6">
                                <div className="flex flex-wrap justify-between items-start gap-3">
                                    <div>
                                        <h2 ref={stepHeading} tabIndex={-1} className={STEP_HEADING}>Search Parameters</h2>
                                        <p className="text-gray-500 text-sm">Enter the search term and the location to scan around.</p>
                                    </div>
                                    <div role="group" aria-label="Scan mode" className="flex bg-gray-100 p-1 rounded-lg">
                                        <button type="button" aria-pressed={scanMode === 'QUICK'} onClick={() => setScanMode('QUICK')} className={segmentClass(scanMode === 'QUICK')}>
                                            Quick Scan
                                        </button>
                                        <button type="button" aria-pressed={scanMode === 'BUSINESS'} onClick={() => setScanMode('BUSINESS')} className={segmentClass(scanMode === 'BUSINESS')}>
                                            My Business
                                        </button>
                                    </div>
                                </div>
                                <p className="text-xs text-gray-600 -mt-3">
                                    {scanMode === 'QUICK'
                                        ? 'Lists who ranks at every pin. No business is tracked, but you can pick any listing on the finished map.'
                                        : 'Tracks where one business ranks at every pin.'}
                                </p>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div className="space-y-4 min-w-0">
                                        {scanMode === 'BUSINESS' && (
                                            <div>
                                                <div className="flex justify-between items-end mb-1">
                                                    <label htmlFor={isUrlImport ? 'business-url' : 'business-name'} className="block text-sm font-medium text-gray-700">
                                                        {isUrlImport ? 'Google Maps Link' : 'Business Name'}
                                                    </label>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setIsUrlImport(!isUrlImport); setLookupMessage(''); }}
                                                        className="text-xs font-bold text-blue-600 hover:underline"
                                                    >
                                                        {isUrlImport ? 'Search by name' : 'Import from link'}
                                                    </button>
                                                </div>

                                                {isUrlImport ? (
                                                    <div className="space-y-3">
                                                        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (lookupUrl.trim()) importByUrl(lookupUrl.trim()); }}>
                                                            <div className="flex-1 min-w-0">
                                                                <Input
                                                                    id="business-url"
                                                                    placeholder="Paste Google Maps link..."
                                                                    icon={<Navigation size={16} />}
                                                                    value={lookupUrl}
                                                                    onChange={(e) => setLookupUrl(e.target.value)}
                                                                />
                                                            </div>
                                                            <Button type="submit" isLoading={lookingUp} disabled={!lookupUrl.trim()} variant="secondary">
                                                                Import
                                                            </Button>
                                                        </form>
                                                        <div className="bg-blue-50 border border-blue-100 p-3 rounded-lg flex items-start gap-3">
                                                            <Info size={16} className="text-blue-600 mt-0.5 shrink-0" />
                                                            <div className="text-xs text-blue-900 leading-relaxed">
                                                                Open the business on{' '}
                                                                <a href="https://www.google.com/maps" target="_blank" rel="noopener noreferrer" className="underline font-bold">Google Maps</a>
                                                                , click <strong>Share</strong> and <strong>Copy link</strong>. The address from the browser bar works too.
                                                            </div>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="relative" ref={lookupRef}>
                                                        <Input
                                                            id="business-name"
                                                            placeholder="e.g. Joe's Pizza Brooklyn"
                                                            icon={<Store size={16} />}
                                                            value={businessName}
                                                            autoComplete="off"
                                                            aria-invalid={Boolean(fieldErrors.business)}
                                                            aria-describedby="business-hint"
                                                            className="pr-9"
                                                            onChange={(e) => typeBusinessName(e.target.value)}
                                                            onKeyDown={(e) => { if (e.key === 'Escape') setLookupResults([]); }}
                                                        />
                                                        {lookingUp && (
                                                            <Loader2 size={16} className="absolute right-3 top-3 animate-spin text-blue-500" />
                                                        )}
                                                        {lookupResults.length > 0 && (
                                                            <ul aria-label="Businesses found" className="absolute top-full left-0 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl z-50 max-h-60 overflow-y-auto">
                                                                {lookupResults.map((biz, i) => (
                                                                    <li key={`${trackingId(biz) ?? biz.name}-${i}`} className="border-b last:border-0">
                                                                        <button
                                                                            type="button"
                                                                            className="w-full text-left p-3 hover:bg-blue-50 focus-visible:bg-blue-50 focus-visible:outline-none"
                                                                            onClick={() => selectBusiness(biz)}
                                                                        >
                                                                            <span className="block text-xs font-bold text-gray-900">{biz.name}</span>
                                                                            {biz.address && <span className="block text-xs text-gray-500 truncate">{biz.address}</span>}
                                                                        </button>
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        )}
                                                    </div>
                                                )}
                                                <p id="business-hint" role="status" className={`text-xs mt-1 ${fieldErrors.business ? 'text-red-700' : lookupMessage ? 'text-amber-800' : 'text-gray-500'}`}>
                                                    {fieldErrors.business
                                                        || lookupMessage
                                                        || (lookingUp ? 'Searching Google Maps...'
                                                            : businessId ? 'Selected on Google Maps. It is tracked by its Google ID.'
                                                                : businessName ? 'Tracked by its exact name. Pick it from the list or import it by link for a reliable match.'
                                                                    : 'Type the name as it appears on Google Maps.')}
                                                </p>
                                            </div>
                                        )}
                                        <div>
                                            <label htmlFor="keyword" className="block text-sm font-medium text-gray-700 mb-1">Search Term</label>
                                            <Input
                                                id="keyword"
                                                placeholder="e.g. Divorce Lawyer"
                                                icon={<Search size={16} />}
                                                value={keyword}
                                                maxLength={200}
                                                aria-invalid={Boolean(fieldErrors.keyword)}
                                                aria-describedby={fieldErrors.keyword ? 'keyword-error' : undefined}
                                                onChange={(e) => { setKeyword(e.target.value); setFieldErrors(prev => ({ ...prev, keyword: undefined })); }}
                                            />
                                            {fieldErrors.keyword && <p id="keyword-error" role="alert" className="text-xs text-red-700 mt-1">{fieldErrors.keyword}</p>}
                                        </div>
                                        <div>
                                            <label htmlFor="address" className="block text-sm font-medium text-gray-700 mb-1">Location Address</label>
                                            <div className="flex gap-2">
                                                <div className="flex-1 min-w-0">
                                                    <Input
                                                        id="address"
                                                        placeholder="e.g. Times Square, NY"
                                                        icon={<MapPin size={16} />}
                                                        value={address}
                                                        aria-invalid={Boolean(fieldErrors.address)}
                                                        aria-describedby="address-hint"
                                                        onChange={(e) => { setAddress(e.target.value); setFieldErrors(prev => ({ ...prev, address: undefined })); }}
                                                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); geocode(); } }}
                                                    />
                                                </div>
                                                <Button
                                                    variant="secondary"
                                                    onClick={geocode}
                                                    isLoading={geocoding}
                                                    className="px-3"
                                                    aria-label="Find on map"
                                                    title="Find on map"
                                                >
                                                    {!geocoding && <Navigation size={16} />}
                                                </Button>
                                            </div>
                                            <p id="address-hint" role="status" className={`text-xs mt-1 ${fieldErrors.address ? 'text-red-700' : 'text-gray-500'}`}>
                                                {fieldErrors.address
                                                    || (location && address === (resolvedAddress ?? address)
                                                        ? `Scan center: ${location.label}`
                                                        : 'Type an address or city, or click the map.')}
                                            </p>
                                        </div>
                                    </div>

                                    {/* Map Preview */}
                                    <div className="h-[280px] rounded-lg overflow-hidden border border-gray-200 relative isolate">
                                        <LeafletMap
                                            center={[grid.centerLat, grid.centerLng]}
                                            onCenterChange={pickOnMap}
                                            radius={grid.radius}
                                        />
                                        <div className="absolute top-2 right-2 z-[1000]">
                                            <Dialog>
                                                <DialogTrigger asChild>
                                                    <Button variant="secondary" size="sm" className="h-8 shadow-sm">
                                                        <Maximize2 size={14} /> Maximize
                                                    </Button>
                                                </DialogTrigger>
                                                <DialogContent className="flex flex-col gap-0 max-w-[95vw] w-[1200px] h-[85vh] p-0 overflow-hidden border-none shadow-2xl">
                                                    <div className="p-4 border-b border-gray-100 bg-white">
                                                        <DialogTitle className="font-bold text-gray-900">Set the scan center</DialogTitle>
                                                        <DialogDescription className="mt-1">Click the map or drag the marker.</DialogDescription>
                                                    </div>
                                                    <div className="flex-1 min-h-0">
                                                        <LeafletMap
                                                            center={[grid.centerLat, grid.centerLng]}
                                                            onCenterChange={pickOnMap}
                                                            radius={grid.radius}
                                                        />
                                                    </div>
                                                </DialogContent>
                                            </Dialog>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                        {currentStep === 2 && (
                            <div className="space-y-6">
                                <div className="flex flex-wrap justify-between items-center gap-3">
                                    <div>
                                        <h2 ref={stepHeading} tabIndex={-1} className={STEP_HEADING}>Grid Configuration</h2>
                                        <p className="text-gray-500 text-sm">Define the area and the pins to search from.</p>
                                    </div>
                                    <div role="group" aria-label="Grid type" className="flex bg-gray-100 p-1 rounded-lg">
                                        <button type="button" aria-pressed={gridStrategy === 'GEOMETRIC'} onClick={useGeometricGrid} className={segmentClass(gridStrategy === 'GEOMETRIC')}>
                                            Geometric Grid
                                        </button>
                                        <button type="button" aria-pressed={gridStrategy === 'CITY'} onClick={() => setGridStrategy('CITY')} className={segmentClass(gridStrategy === 'CITY')}>
                                            Smart City Grid
                                        </button>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-5 gap-6">
                                    <div className="md:col-span-2 space-y-6 min-w-0">
                                        {gridStrategy === 'GEOMETRIC' ? (
                                            <>
                                                <div>
                                                    <span id="shape-label" className="block text-sm font-medium text-gray-700 mb-2">Shape</span>
                                                    <div role="group" aria-labelledby="shape-label" className="flex gap-2">
                                                        {(['SQUARE', 'CIRCLE'] as const).map(shape => (
                                                            <button
                                                                key={shape}
                                                                type="button"
                                                                aria-pressed={grid.shape === shape}
                                                                onClick={() => { if (grid.shape !== shape) updateGeometry({ shape }); }}
                                                                className={`px-3 py-1.5 text-xs font-bold rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${grid.shape === shape ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                                                            >
                                                                {shape === 'SQUARE' ? 'Square' : 'Circle'}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                                <div>
                                                    <label htmlFor="radius" className="block text-sm font-medium text-gray-700 mb-1">
                                                        Scan Radius: <span className="text-blue-600 font-bold">{grid.radius} km</span>{' '}
                                                        <span className="text-gray-500">({(grid.radius * 0.621371).toFixed(1)} mi)</span>
                                                    </label>
                                                    <input
                                                        id="radius"
                                                        type="range"
                                                        min="0.5" max="50" step="0.5"
                                                        className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
                                                        value={grid.radius}
                                                        aria-valuetext={`${grid.radius} kilometers`}
                                                        onChange={(e) => updateGeometry({ radius: parseFloat(e.target.value) })}
                                                    />
                                                </div>
                                                <div>
                                                    <label htmlFor="density" className="block text-sm font-medium text-gray-700 mb-1">Grid Density</label>
                                                    <Select
                                                        id="density"
                                                        value={grid.gridSize}
                                                        onChange={(e) => updateGeometry({ gridSize: parseInt(e.target.value) })}
                                                        icon={<Grid size={16} />}
                                                    >
                                                        {GRID_SIZES.map(size => (
                                                            <option key={size} value={size}>
                                                                {size}x{size} ({generateGrid(0, 0, 1, size, grid.shape === 'CIRCLE' ? 'CIRCLE' : 'SQUARE').length} pins)
                                                            </option>
                                                        ))}
                                                    </Select>
                                                    {(removedCount > 0 || history.past.length > 0) && (
                                                        <p className="mt-2 text-xs text-gray-500">Changing shape, radius or density lays out a new grid and resets pin edits. Undo brings them back.</p>
                                                    )}
                                                </div>
                                            </>
                                        ) : (
                                            <CityGridForm
                                                onPoints={applyCityGrid}
                                                generated={isCityShape(grid.shape) ? grid.original.length : 0}
                                            />
                                        )}
                                        <GridPresets
                                            grid={grid}
                                            locationName={location?.label}
                                            onApply={applyPreset}
                                        />
                                    </div>

                                    <div className="md:col-span-3 h-[460px] rounded-lg overflow-hidden border border-gray-200 relative isolate min-w-0 flex flex-col">
                                        <GridEditor history={history} onChange={setHistory} className="flex-1" />
                                        <div className="border-t border-gray-200 bg-white p-2 flex justify-end">
                                            <Dialog>
                                                <DialogTrigger asChild>
                                                    <Button variant="secondary" size="sm" className="h-8">
                                                        <Maximize2 size={14} /> Edit Grid Full Screen
                                                    </Button>
                                                </DialogTrigger>
                                                <DialogContent className="flex flex-col gap-0 max-w-[95vw] w-[1200px] h-[90vh] p-0 overflow-hidden border-none shadow-2xl">
                                                    <div className="p-4 pr-12 border-b border-gray-100 bg-white">
                                                        <DialogTitle className="font-bold text-gray-900">Edit Grid</DialogTitle>
                                                        <DialogDescription className="mt-1">Move pins, remove pins nobody searches from, or move the whole grid.</DialogDescription>
                                                    </div>
                                                    <GridEditor history={history} onChange={setHistory} className="flex-1" />
                                                </DialogContent>
                                            </Dialog>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                        {currentStep === 3 && (
                            <div className="space-y-6">
                                <div>
                                    <h2 ref={stepHeading} tabIndex={-1} className={STEP_HEADING}>Schedule Settings</h2>
                                    <p className="text-gray-500 text-sm">How often should this report run?</p>
                                </div>
                                <fieldset className="space-y-3 max-w-md mx-auto">
                                    <legend className="sr-only">Schedule</legend>
                                    {FREQUENCIES.map((freq) => (
                                        <label
                                            key={freq.id}
                                            className={`flex items-center gap-3 p-4 rounded-lg border cursor-pointer transition-all has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500 ${frequency === freq.id
                                                ? 'border-blue-500 bg-blue-50'
                                                : 'border-gray-200 hover:border-gray-300'
                                                }`}
                                        >
                                            <input
                                                type="radio"
                                                name="frequency"
                                                value={freq.id}
                                                checked={frequency === freq.id}
                                                onChange={() => setFrequency(freq.id)}
                                                className="w-5 h-5 accent-blue-600 focus:outline-none"
                                            />
                                            <span>
                                                <span className="block font-semibold text-gray-900">{freq.title}</span>
                                                <span className="block text-xs text-gray-500">{freq.text}</span>
                                            </span>
                                        </label>
                                    ))}
                                    {frequency !== 'ONCE' && (
                                        <p className="pt-1 text-xs text-gray-600">Scheduled scans run while the app is open. A missed one starts the next time you open it. Every run uses {pinCount === 1 ? 'the same pin' : `the same ${pinCount} pins`}.</p>
                                    )}
                                </fieldset>
                            </div>
                        )}

                        <div className="flex justify-between mt-8 pt-6 border-t border-gray-100">
                            {currentStep > 1 ? (
                                <Button variant="outline" onClick={() => goToStep(currentStep - 1)}>Back</Button>
                            ) : (
                                <div />
                            )}

                            {currentStep < 3 ? (
                                <Button onClick={nextStep} isLoading={geocoding}>
                                    Continue <ArrowRight className="w-4 h-4" />
                                </Button>
                            ) : (
                                <Button onClick={handleSubmit} isLoading={submitting} size="lg">
                                    {!submitting && <Target />}
                                    Run Scan
                                </Button>
                            )}
                        </div>
                    </Card>
                </div>

                {/* Summary Sidebar */}
                <div className="lg:col-span-4 min-w-0">
                    <div className="sticky top-6 space-y-6">
                        <Card className="border-dashed">
                            <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider mb-4 border-b border-gray-200 pb-2">
                                Scan Summary
                            </h3>
                            <dl className="space-y-4 text-sm">
                                <SummaryRow label="Mode">
                                    <Badge variant={scanMode === 'QUICK' ? 'blue' : 'default'}>{scanMode === 'QUICK' ? 'Quick Scan' : 'Tracker'}</Badge>
                                </SummaryRow>
                                {scanMode === 'BUSINESS' && (
                                    <SummaryRow label="Business">{businessName || '-'}</SummaryRow>
                                )}
                                <SummaryRow label="Keyword">{keyword || '-'}</SummaryRow>
                                <SummaryRow label="Grid">{gridLabel(grid)}{grid.shape === 'CIRCLE' && `, ${grid.gridSize}x${grid.gridSize}`}</SummaryRow>
                                <SummaryRow label="Pins">
                                    {pinCount}{removedCount > 0 && <span className="font-normal text-gray-600"> ({removedCount} removed)</span>}
                                </SummaryRow>
                                <SummaryRow label="Radius">{grid.radius} km</SummaryRow>
                                <SummaryRow label="Center">
                                    {location || isCityShape(grid.shape)
                                        ? <span className="font-mono text-xs">{grid.centerLat.toFixed(4)}, {grid.centerLng.toFixed(4)}</span>
                                        : <span className="font-normal text-gray-500">Not set yet</span>}
                                </SummaryRow>
                                <SummaryRow label="Schedule">
                                    <Badge variant="blue">{FREQUENCIES.find(f => f.id === frequency)?.title}</Badge>
                                </SummaryRow>
                            </dl>
                        </Card>

                        <div className="flex items-start gap-3 p-4 bg-blue-50 text-blue-900 rounded-lg text-xs leading-relaxed border border-blue-100">
                            <Clock className="shrink-0 w-4 h-4 mt-0.5" />
                            <p>
                                This scan runs <strong>{pinCount}</strong> Google Maps {pinCount === 1 ? 'search' : 'searches'}, one per pin. Expect {formatDuration(pinCount, pace)}.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="flex justify-between items-center gap-4">
            <dt className="text-gray-500">{label}</dt>
            <dd className="min-w-0 break-words text-right font-bold text-gray-900">{children}</dd>
        </div>
    );
}
