'use client';

import { useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Eye, Layers, Loader2, MapPin, RefreshCw, Search, Target, Trophy } from 'lucide-react';
import { Card, Button, Input, Progress, Select } from '@/components/ui';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/Dialog';
import { AddressResolver } from '@/components/scans/AddressResolver';
import { AllListingsTable } from '@/components/scans/AllListingsTable';
import { CompetitorIntelligenceDashboard } from '@/components/scans/CompetitorIntelligence';
import { Notice, type NoticeContent } from '@/components/scans/Notice';
import { PinInspectionSidebar } from '@/components/scans/PinInspectionSidebar';
import { PointList } from '@/components/scans/PointList';
import { ScanHeader } from '@/components/scans/ScanHeader';
import { TimelineBar } from '@/components/scans/TimelineBar';
import { TrendChart } from '@/components/scans/TrendChart';
import {
    doubtfulMatches, hasTarget, isActive, latestPerLocation, noDataReason, parseListings, pinState, plannedPoints, pointTitle, ranksOf,
    type MapPoint,
} from '@/components/scans/reportData';
import { useScanReport } from '@/components/scans/useScanReport';
import { analyzeMarket } from '@/lib/marketAnalysis';
import { coordKey, summarizeRanks } from '@/lib/rankMetrics';

// Leaflet needs the browser, so the map is never rendered on the server
const MapComponent = dynamic(() => import('@/components/ui/Map'), {
    ssr: false,
    loading: () => <div className="h-full w-full bg-gray-100 animate-pulse flex items-center justify-center text-sm text-gray-500">Loading map...</div>
});

const TABS = [
    { id: 'map', title: 'Map' },
    { id: 'list', title: 'Pins' },
    { id: 'listings', title: 'All Listings' },
    { id: 'intelligence', title: 'Intelligence' },
] as const;

const FILTERS = {
    all: { title: 'All pins', matches: () => true },
    top3: { title: 'Top 3', matches: (p: MapPoint) => p.state === 'ranked' && p.rank! <= 3 },
    top10: { title: 'Top 10', matches: (p: MapPoint) => p.state === 'ranked' && p.rank! <= 10 },
    below10: { title: '11 or lower', matches: (p: MapPoint) => p.state === 'ranked' && p.rank! > 10 },
    not_found: { title: 'Not found', matches: (p: MapPoint) => p.state === 'not_found' },
    no_data: { title: 'No data', matches: (p: MapPoint) => p.state === 'no_data' || p.state === 'pending' },
};
type FilterId = keyof typeof FILTERS;

export function ScanReport({ scanId }: { scanId: string }) {
    const { data, problem, switching, reload, showRun } = useScanReport(scanId);

    if (!data) {
        if (!problem) {
            return (
                <div className="flex items-center justify-center gap-3 min-h-[60vh] text-sm text-gray-600" role="status">
                    <Loader2 className="animate-spin" size={18} /> Loading report...
                </div>
            );
        }
        const missing = problem === 'not_found';
        return (
            <div className="flex flex-col items-center justify-center min-h-[60vh] text-center p-6">
                <AlertTriangle size={36} className="text-gray-400 mb-4" />
                <h1 className="text-xl font-bold text-gray-900">{missing ? 'Report not found' : 'The report could not be loaded'}</h1>
                <p className="mt-1 mb-6 text-sm text-gray-600">{missing ? 'It may have been deleted.' : 'The app did not answer. Your data is not affected.'}</p>
                <div className="flex gap-2">
                    {!missing && <Button onClick={reload}><RefreshCw size={14} /> Try again</Button>}
                    <Button asChild variant="secondary"><Link href="/scans">All scans</Link></Button>
                </div>
            </div>
        );
    }
    return <Report {...{ data, problem, switching, reload, showRun }} />;
}

type ReportProps = Omit<ReturnType<typeof useScanReport>, 'data'> & { data: NonNullable<ReturnType<typeof useScanReport>['data']> };

function Report({ data, problem, switching, reload, showRun }: ReportProps) {
    const router = useRouter();
    const { scan, runs, activeRunId } = data;
    const active = isActive(scan.status);
    const targetSet = hasTarget(scan);

    const [activeTab, setActiveTab] = useState<(typeof TABS)[number]['id']>('map');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [enlarged, setEnlarged] = useState<MapPoint | null>(null);
    const [filter, setFilter] = useState<FilterId>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [showHeatmap, setShowHeatmap] = useState(false);
    const [notice, setNotice] = useState<NoticeContent | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    /** Another business to show the ranks of, null for the one the scan tracks. */
    const [focus, setFocus] = useState<{ key: string; label: string } | null>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const sidebarRef = useRef<HTMLDivElement>(null);

    const results = useMemo(() => latestPerLocation(scan.results), [scan.results]);
    const market = useMemo(
        () => analyzeMarket(results, { businessName: scan.businessName, placeId: scan.placeId }),
        [results, scan.businessName, scan.placeId]
    );
    const topResults = useMemo(() => new Map(results.map(r => [coordKey(r.lat, r.lng), r.topResults])), [results]);

    const isCurrentRun = !scan.currentRunId || !activeRunId || activeRunId === scan.currentRunId;
    const planned = useMemo(
        () => plannedPoints(scan),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [scan.customPoints, scan.centerLat, scan.centerLng, scan.radius, scan.gridSize, scan.shape]
    );

    const captured = useMemo((): MapPoint[] => {
        const focusRanks = focus ? ranksOf(market, focus.key) : null;
        return results.map((result, i) => {
            const rank = focusRanks ? focusRanks[i] : result.rank;
            const state = pinState({ ...result, rank }, targetSet || focus !== null);
            return {
                id: coordKey(result.lat, result.lng),
                lat: result.lat,
                lng: result.lng,
                rank: state === 'ranked' ? rank : null,
                state,
                ...(state === 'no_data' && { reason: noDataReason(result) }),
            };
        });
    }, [results, market, focus, targetSet]);

    // Pins the current run still has to visit, or never reached because it was stopped
    const pending = useMemo((): MapPoint[] => {
        if (!isCurrentRun || scan.status === 'COMPLETED') return [];
        const visited = new Set(captured.map(p => p.id));
        return planned
            .map(p => ({ id: coordKey(p.lat, p.lng), lat: p.lat, lng: p.lng, rank: null, state: 'pending' as const }))
            .filter(p => !visited.has(p.id));
    }, [planned, captured, isCurrentRun, scan.status]);

    const points = useMemo(() => [...captured, ...pending], [captured, pending]);
    const summary = useMemo(() => summarizeRanks(captured.map(p => ({ rank: p.rank, captured: p.state !== 'no_data' }))), [captured]);
    const showsRanks = targetSet || focus !== null;
    const focusName = focus?.label ?? scan.businessName ?? undefined;

    const visiblePoints = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        const matches = FILTERS[filter].matches;
        return points.filter(p => matches(p)
            && (!query || parseListings(topResults.get(p.id)).some(b => b.name.toLowerCase().includes(query))));
    }, [points, filter, searchQuery, topResults]);

    const selectedPoint = points.find(p => p.id === selectedId) ?? null;
    const openPins = isCurrentRun && scan.currentRunId ? pending.length + summary.failedPoints : 0;

    const act = async (name: string, task: () => Promise<void>, failure: string) => {
        setBusy(name);
        setNotice(null);
        try {
            await task();
        } catch (error) {
            setNotice({ tone: 'error', text: `${failure} ${error instanceof Error ? error.message : ''}`.trim() });
        } finally {
            setBusy(null);
        }
    };

    const post = async (action: string, body?: object) => {
        const res = await fetch(`/api/scans/${scan.id}/${action}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body ?? {}),
        });
        if (!res.ok) {
            const answer = await res.json().catch(() => ({}));
            throw new Error(answer.error || `The app answered with status ${res.status}.`);
        }
    };

    const handleStop = () => {
        if (!confirm('Stop this scan? Results collected so far are kept.')) return;
        act('stop', async () => { await post('stop'); await showRun(null); }, 'The scan was not stopped.');
    };
    const handleRerun = () => {
        if (!confirm('Start a new run? Earlier runs stay in the timeline.')) return;
        act('rerun', async () => { await post('rerun'); setSelectedId(null); await showRun(null); }, 'The scan was not started.');
    };
    const handleResume = () =>
        act('resume', async () => { await post('rerun', { resume: true }); await showRun(null); }, 'The scan was not continued.');
    const handleCancelSchedule = () => {
        if (!confirm('Cancel the schedule? The scan will no longer run on its own.')) return;
        act('schedule', async () => { await post('cancel-schedule'); await reload(); }, 'The schedule was not cancelled.');
    };
    const handleDelete = () => {
        if (!confirm('Delete this report with all its runs? This cannot be undone.')) return;
        act('delete', async () => {
            const res = await fetch(`/api/scans/${scan.id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error();
            router.push('/scans');
        }, 'The report was not deleted.');
    };
    // The export libraries are large, so they load when somebody exports
    const handleExportXLSX = () => act('xlsx', async () => {
        const { exportToXLSX } = await import('@/lib/export');
        await exportToXLSX(scan.keyword, results, scan);
    }, 'The Excel file was not created.');
    const handleExportPDF = () => act('pdf', async () => {
        const { exportToPDF } = await import('@/lib/export');
        await exportToPDF(scan.keyword, results, scan);
    }, 'The PDF was not created.');

    const handleCopySummary = async () => {
        const run = runs.find(r => r.runId === activeRunId);
        const lines = [
            `Google Maps rankings for "${scan.keyword}"`,
            focusName && `Business: ${focusName}`,
            `Date: ${new Date(run?.runAt ?? scan.createdAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}`,
            showsRanks && `Visibility: ${summary.visibility.toFixed(1)} of 100`,
            showsRanks && (summary.avgRank !== null
                ? `Average rank: #${summary.avgRank.toFixed(1)}, found at ${summary.foundPoints} of ${summary.capturedPoints} pins`
                : `Not found at any of ${summary.capturedPoints} pins`),
            showsRanks && `In the top 3 at ${summary.top3Points} pins (${Math.round(summary.solv)}%)`,
            market.competitors.length > 0 && `Leading competitors: ${market.competitors.filter(b => b.key !== focus?.key).slice(0, 3).map(b => b.label).join(', ')}`,
        ];
        try {
            await navigator.clipboard.writeText(lines.filter(Boolean).join('\n'));
            setNotice({ tone: 'success', text: 'Summary copied to the clipboard.' });
        } catch {
            setNotice({ tone: 'error', text: 'The summary could not be copied. The browser blocked access to the clipboard.' });
        }
    };

    const showBusinessOnMap = (business: { key: string; label: string; isTarget: boolean }) => {
        setFocus(business.isTarget ? null : { key: business.key, label: business.label });
        setFilter('all');
        setSearchQuery('');
        setActiveTab('map');
        contentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    const selectPoint = (point: MapPoint) => {
        setSelectedId(point.id);
        // On narrow screens the details are below the map
        if (window.innerWidth < 1024) sidebarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    const doubtful = focus ? [] : doubtfulMatches(results, scan);
    const others = market.businesses.filter(b => !b.isTarget);
    const leaders = others.slice(0, 3);
    const totalPins = active ? Math.max(planned.length, points.length) : points.length;

    return (
        <div className="max-w-[1600px] mx-auto space-y-6">
            <ScanHeader
                scan={scan}
                pinCount={planned.length}
                openPins={openPins}
                busy={busy}
                canExport={results.length > 0}
                onStop={handleStop}
                onRerun={handleRerun}
                onResume={handleResume}
                onDelete={handleDelete}
                onExportXLSX={handleExportXLSX}
                onExportPDF={handleExportPDF}
                onCopySummary={handleCopySummary}
                onCancelSchedule={handleCancelSchedule}
            />

            {notice && <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>}
            {problem && (
                <Notice tone="error" action={<Button variant="outline" size="sm" onClick={reload}>Try again</Button>}>
                    {problem === 'not_found' ? 'This run no longer exists.' : 'The app did not answer. The figures below may be out of date.'}
                </Notice>
            )}
            {scan.status === 'FAILED' && isCurrentRun && (
                <Notice tone="error">
                    {summary.capturedPoints === 0 ? 'This run failed before any pin was captured.' : `This run failed. ${summary.capturedPoints} pins were captured before that.`}{' '}
                    See <Link href="/settings" className="underline">the log in Settings</Link> for the cause.
                </Notice>
            )}
            {active && !isCurrentRun && (
                <Notice tone="info" action={<Button variant="outline" size="sm" onClick={() => showRun(null)}>Show it</Button>}>
                    A newer run of this scan is in progress. You are looking at an earlier one.
                </Notice>
            )}

            <TimelineBar runs={runs} activeRunId={activeRunId} onSelectRun={(runId) => showRun(runId === scan.currentRunId ? null : runId)} />

            <div className={`space-y-6 transition-opacity ${switching ? 'opacity-50' : ''}`} aria-busy={switching}>
                {/* Whose ranks are shown */}
                {others.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <label htmlFor="ranks-of" className="text-sm font-bold text-gray-700">Show the ranks of</label>
                        <div className="w-full sm:w-96">
                            <Select
                                id="ranks-of"
                                value={focus?.key ?? ''}
                                onChange={(e) => {
                                    const business = others.find(b => b.key === e.target.value);
                                    setFocus(business ? { key: business.key, label: business.label } : null);
                                }}
                            >
                                <option value="">{targetSet ? `${scan.businessName || 'Tracked business'} (tracked)` : 'No target set'}</option>
                                {focus && !others.some(b => b.key === focus.key) && <option value={focus.key}>{focus.label} (not in this run)</option>}
                                {others.map(b => <option key={b.key} value={b.key}>{b.label}</option>)}
                            </Select>
                        </div>
                        {focus && <Button variant="link" size="sm" onClick={() => setFocus(null)}>Reset</Button>}
                    </div>
                )}

                {doubtful.length > 0 && (
                    <Notice
                        tone="warning"
                        action={<Button asChild variant="outline" size="sm"><Link href={`/scans/new?from=${encodeURIComponent(scan.id)}`}>Pick the business</Link></Button>}
                    >
                        This scan tracks &quot;{scan.businessName}&quot; by name only. The ranks below belong to{' '}
                        {doubtful.map(({ name, pins }) => `"${name}" (${pins} ${pins === 1 ? 'pin' : 'pins'})`).join(' and ')}.
                        If that is not your business, set the scan up again and pick it from the list.
                    </Notice>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    {showsRanks ? (
                        <>
                            <Metric
                                title="Visibility"
                                icon={<Eye size={18} />}
                                value={summary.capturedPoints ? summary.visibility.toFixed(1) : '-'}
                                note="Click-weighted, 100 is first place at every pin"
                                primary
                            />
                            <Metric
                                title="Average Rank"
                                icon={<Target size={18} />}
                                value={summary.avgRank !== null ? `#${summary.avgRank.toFixed(1)}` : summary.capturedPoints ? 'Not found' : '-'}
                                note={summary.capturedPoints
                                    ? `Found at ${summary.foundPoints} of ${summary.capturedPoints} pins (${Math.round(summary.coverage)}%)`
                                    : 'No pin captured yet'}
                            />
                            <Metric
                                title="In the Top 3"
                                icon={<Trophy size={18} />}
                                value={summary.capturedPoints ? `${Math.round(summary.solv)}%` : '-'}
                                note={`${summary.top3Points} of ${summary.capturedPoints} pins`}
                            />
                        </>
                    ) : (
                        <Card className="sm:col-span-1 xl:col-span-3">
                            <h2 className="flex items-center gap-2 text-sm font-bold text-gray-900"><Target size={16} className="text-blue-600" /> No target set</h2>
                            <p className="mt-1 text-sm text-gray-600">
                                This scan lists who ranks at every pin without tracking one business.
                                {others.length > 0 && ' Pick a business above to see its positions on the map.'}
                            </p>
                        </Card>
                    )}
                    <Metric
                        title="Pins Captured"
                        icon={<MapPin size={18} />}
                        value={`${summary.capturedPoints} of ${totalPins}`}
                        note={active ? (scan.status === 'PENDING' ? 'Waiting to start' : 'Scan in progress')
                            : summary.failedPoints > 0 ? `${summary.failedPoints} without data, left out of all averages`
                                : pending.length > 0 ? `${pending.length} not scanned` : 'All pins have data'}
                    >
                        <Progress value={summary.capturedPoints} max={totalPins} size="sm" color={active ? 'blue' : summary.capturedPoints === totalPins ? 'green' : 'yellow'} />
                    </Metric>
                </div>

                {leaders.length > 0 && (
                    <section aria-labelledby="leaders" className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h2 id="leaders" className="text-base font-bold text-gray-900 flex items-center gap-2">
                                <Trophy size={18} className="text-blue-600" />
                                {targetSet ? 'Strongest Competitors' : 'Strongest Listings'}
                            </h2>
                            <Button variant="ghost" size="sm" onClick={() => { setActiveTab('listings'); contentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} className="text-blue-700 font-bold">
                                View all {market.businesses.length} listings
                            </Button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            {leaders.map((biz) => (
                                <Card key={biz.key} noPadding className="p-4">
                                    <h3 className="font-bold text-gray-900 truncate" title={biz.label}>{biz.label}</h3>
                                    <p className="mt-1 text-xs text-gray-600">
                                        {Math.round(biz.shareOfVoice)}% share of voice, average rank #{biz.avgRank.toFixed(1)}
                                    </p>
                                    <p className="text-xs text-gray-600">
                                        Listed at {biz.appearances} of {market.capturedPoints} pins, top 3 at {biz.top3Points}
                                    </p>
                                    <Button variant="link" size="sm" className="h-auto p-0 mt-2" onClick={() => showBusinessOnMap(biz)}>Show on map</Button>
                                </Card>
                            ))}
                        </div>
                    </section>
                )}

                {scan.businessName && !focus && (
                    <TrendChart scanId={scan.id} keyword={scan.keyword} businessName={scan.businessName} refreshKey={`${runs.length}-${scan.status}`} />
                )}

                <div ref={contentRef} className="grid grid-cols-1 lg:grid-cols-4 gap-6 scroll-mt-4">
                    <Card noPadding className={`min-w-0 overflow-hidden flex flex-col ${activeTab === 'map' ? 'lg:col-span-3' : 'lg:col-span-4'} ${activeTab === 'intelligence' ? '' : 'h-[80vh] lg:h-[85vh]'}`}>
                        <div className="p-3 border-b border-gray-200 bg-white flex flex-wrap justify-between items-center gap-3">
                            <div role="group" aria-label="Report view" className="flex max-w-full gap-1 bg-gray-100 p-1 rounded-lg overflow-x-auto no-scrollbar">
                                {TABS.map(tab => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        aria-pressed={activeTab === tab.id}
                                        onClick={() => setActiveTab(tab.id)}
                                        className={`px-3 py-1.5 text-xs font-bold rounded-md whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${activeTab === tab.id ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                                    >
                                        {tab.title}
                                    </button>
                                ))}
                            </div>
                            {(activeTab === 'map' || activeTab === 'list') && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <div className="w-44">
                                        <Input
                                            className="h-9 text-xs"
                                            icon={<Search size={13} />}
                                            placeholder="Pins that list..."
                                            aria-label="Show only pins where this business is listed"
                                            value={searchQuery}
                                            onChange={(e) => setSearchQuery(e.target.value)}
                                        />
                                    </div>
                                    <div className="w-32">
                                        <Select className="h-9 py-1.5 text-xs" aria-label="Filter pins by rank" value={filter} onChange={(e) => setFilter(e.target.value as FilterId)}>
                                            {Object.entries(FILTERS).map(([id, { title }]) => (
                                                <option key={id} value={id} disabled={!showsRanks && id !== 'all' && id !== 'no_data'}>{title}</option>
                                            ))}
                                        </Select>
                                    </div>
                                    {activeTab === 'map' && showsRanks && (
                                        <Button variant={showHeatmap ? 'default' : 'outline'} size="sm" aria-pressed={showHeatmap} onClick={() => setShowHeatmap(!showHeatmap)}>
                                            <Layers size={13} /> Heatmap
                                        </Button>
                                    )}
                                    <span role="status" className="text-xs text-gray-600">
                                        {visiblePoints.length === points.length ? `${points.length} pins` : `${visiblePoints.length} of ${points.length} pins`}
                                    </span>
                                </div>
                            )}
                        </div>

                        <div className="flex-1 min-h-0 relative bg-gray-50 overflow-hidden">
                            {activeTab === 'map' && (
                                <MapComponent
                                    center={[scan.centerLat, scan.centerLng]}
                                    fitTo={points}
                                    points={visiblePoints}
                                    selectedPointId={selectedId}
                                    onPointClick={selectPoint}
                                    showHeatmap={showHeatmap && showsRanks}
                                />
                            )}
                            {activeTab === 'list' && visiblePoints.length > 0 && (
                                <PointList points={visiblePoints} topResults={topResults} onEnlarge={setEnlarged} />
                            )}
                            {activeTab === 'listings' && (
                                <AllListingsTable businesses={market.businesses} capturedPoints={market.capturedPoints} onShowOnMap={showBusinessOnMap} />
                            )}
                            {activeTab === 'intelligence' && (
                                <div className="p-3 sm:p-4">
                                    <CompetitorIntelligenceDashboard points={results} target={scan} capturedPoints={market.capturedPoints} />
                                </div>
                            )}
                            {(activeTab === 'map' || activeTab === 'list') && visiblePoints.length === 0 && (
                                <div className={`absolute z-[500] flex flex-col items-center text-center p-6 ${activeTab === 'map' ? 'inset-x-0 bottom-8 pointer-events-none' : 'inset-0 justify-center'}`}>
                                    <div className="pointer-events-auto rounded-xl bg-white border border-gray-200 shadow-lg px-5 py-4">
                                        <p className="font-bold text-gray-900">{points.length === 0 ? 'No pins in this run' : 'No pins match your filters'}</p>
                                        {points.length > 0 && <Button variant="link" size="sm" onClick={() => { setFilter('all'); setSearchQuery(''); }}>Clear filters</Button>}
                                    </div>
                                </div>
                            )}
                        </div>
                    </Card>

                    {activeTab === 'map' && (
                        <div ref={sidebarRef} className="min-w-0 lg:h-[85vh] scroll-mt-4">
                            <PinInspectionSidebar
                                point={selectedPoint}
                                topResults={selectedPoint ? topResults.get(selectedPoint.id) : undefined}
                                businessName={focusName}
                                onClose={() => setSelectedId(null)}
                            />
                        </div>
                    )}
                </div>
            </div>

            <Dialog open={enlarged !== null} onOpenChange={(open) => { if (!open) setEnlarged(null); }}>
                {enlarged && (
                    <DialogContent className="flex flex-col max-w-2xl w-[95vw] h-[80vh]">
                        <div className="pr-8">
                            <DialogTitle>{pointTitle(enlarged)}</DialogTitle>
                            <DialogDescription className="mt-1 mb-2 font-mono text-xs">{enlarged.lat.toFixed(5)}, {enlarged.lng.toFixed(5)}</DialogDescription>
                            <AddressResolver lat={enlarged.lat} lng={enlarged.lng} />
                        </div>
                        <div className="flex-1 min-h-0 rounded-xl overflow-hidden border border-gray-200">
                            <MapComponent center={[enlarged.lat, enlarged.lng]} zoom={16} points={[enlarged]} />
                        </div>
                    </DialogContent>
                )}
            </Dialog>
        </div>
    );
}

function Metric({ title, icon, value, note, primary = false, children }: {
    title: string; icon: React.ReactNode; value: string; note: string; primary?: boolean; children?: React.ReactNode;
}) {
    return (
        <Card noPadding className={`p-4 sm:p-5 ${primary ? 'bg-blue-700 border-blue-700 text-white' : ''}`}>
            <div className={`flex items-center justify-between mb-2 ${primary ? 'text-blue-100' : 'text-gray-600'}`}>
                <h2 className="text-sm font-bold">{title}</h2>
                <span aria-hidden>{icon}</span>
            </div>
            <p className={`text-3xl font-black mb-1 ${primary ? '' : 'text-gray-900'}`}>{value}</p>
            {children && <div className="my-2">{children}</div>}
            <p className={`text-xs ${primary ? 'text-blue-100' : 'text-gray-600'}`}>{note}</p>
        </Card>
    );
}
