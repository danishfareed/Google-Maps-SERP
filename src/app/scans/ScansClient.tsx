'use client';

import { useState, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, Download, Plus, MapPin, Grid, CalendarClock, CopyPlus, Trash2, RefreshCw } from 'lucide-react';
import { Button, Card, Input, Select } from '@/components/ui';
import { Notice, type NoticeContent } from '@/components/scans/Notice';
import { StatusBadge } from '@/components/scans/StatusBadge';
import { gridLabel, hasTarget, isActive } from '@/components/scans/reportData';
import { matchesSearch, toListItem, type ScanListItem } from '@/components/scans/scanList';
import { usePolling } from '@/components/scans/usePolling';

const SORTS: Record<string, (a: ScanListItem, b: ScanListItem) => number> = {
    newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
    oldest: (a, b) => a.createdAt.localeCompare(b.createdAt),
    keyword: (a, b) => a.keyword.localeCompare(b.keyword),
};

export default function ScansClient({ initialScans }: { initialScans: ScanListItem[] }) {
    const router = useRouter();
    const [scans, setScans] = useState(initialScans);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [sortBy, setSortBy] = useState('newest');
    /** The scan and action being worked on. */
    const [busy, setBusy] = useState<string | null>(null);
    const [exporting, setExporting] = useState<string | null>(null);
    const [notice, setNotice] = useState<NoticeContent | null>(null);

    const fetchScans = useCallback(async () => {
        try {
            const res = await fetch('/api/scans');
            const data = await res.json();
            if (res.ok && Array.isArray(data.scans)) setScans(data.scans.map(toListItem));
        } catch { /* the next poll tries again */ }
    }, []);
    usePolling(fetchScans, 5000, scans.some(s => isActive(s.status)));

    const act = async (id: string, action: 'delete' | 'rerun', request: () => Promise<Response>, onDone: () => void) => {
        setBusy(`${action}-${id}`);
        setNotice(null);
        const failure = action === 'delete' ? 'The report was not deleted.' : 'The scan was not started.';
        try {
            const res = await request();
            const data = await res.json().catch(() => ({}));
            if (res.ok) onDone();
            else setNotice({ tone: 'error', text: `${failure} ${data.error || ''}`.trim() });
        } catch {
            setNotice({ tone: 'error', text: `${failure} The app did not answer.` });
        } finally {
            setBusy(null);
        }
    };

    const handleDelete = (scan: ScanListItem) => {
        if (!confirm(`Delete the report "${scan.keyword}" with all its runs? This cannot be undone.`)) return;
        act(scan.id, 'delete',
            () => fetch(`/api/scans/${scan.id}`, { method: 'DELETE' }),
            () => setScans(prev => prev.filter(s => s.id !== scan.id)));
    };

    const handleRerun = (scan: ScanListItem) => {
        if (!confirm(`Start a new run of "${scan.keyword}"? Earlier runs stay in its timeline.`)) return;
        act(scan.id, 'rerun',
            () => fetch(`/api/scans/${scan.id}/rerun`, { method: 'POST' }),
            () => router.push(`/scans/${scan.id}`));
    };

    const filteredScans = useMemo(() => scans
        .filter(s => (statusFilter === 'all' || s.status === statusFilter)
            && matchesSearch(searchQuery, [s.keyword, s.businessName, s.status, gridLabel(s)]))
        .sort(SORTS[sortBy]), [scans, searchQuery, statusFilter, sortBy]);

    const handleExport = async () => {
        setNotice(null);
        setExporting('Preparing...');
        try {
            const { exportAllScansToXLSX } = await import('@/lib/export');
            await exportAllScansToXLSX(filteredScans, (done, total) => setExporting(`${done} of ${total}`));
        } catch {
            setNotice({ tone: 'error', text: 'The Excel file was not created.' });
        } finally {
            setExporting(null);
        }
    };

    return (
        <div className="max-w-7xl mx-auto space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                    <div className="flex items-center gap-3 mb-2">
                        <div className="w-10 h-10 shrink-0 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-lg shadow-blue-500/20">
                            <MapPin size={20} />
                        </div>
                        <h1 className="text-2xl font-black text-gray-900 uppercase tracking-tight">Rank Tracker</h1>
                    </div>
                    <p className="text-sm text-gray-600">Every grid scan, with its latest status.</p>
                </div>
                <div className="flex flex-wrap gap-3">
                    <Button variant="outline" onClick={handleExport} isLoading={exporting !== null} disabled={filteredScans.length === 0} title="Excel file with the latest run of every scan in the list">
                        {exporting ?? <><Download size={16} /> Export {filteredScans.length === scans.length ? 'All' : `${filteredScans.length} Shown`}</>}
                    </Button>
                    <Button asChild>
                        <Link href="/scans/new"><Plus size={16} /> New Ranking Report</Link>
                    </Button>
                </div>
            </div>

            {notice && <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>}

            {scans.length === 0 ? (
                <Card>
                    <div className="py-16 flex flex-col items-center text-center">
                        <MapPin size={36} className="text-gray-300 mb-4" />
                        <h2 className="text-lg font-bold text-gray-900">No scans yet</h2>
                        <p className="mt-1 mb-6 text-sm text-gray-600 max-w-sm">A scan searches Google Maps from a grid of pins and shows who ranks at each of them.</p>
                        <Button asChild><Link href="/scans/new"><Plus size={16} /> New Ranking Report</Link></Button>
                    </div>
                </Card>
            ) : (
                <>
                    <div className="flex flex-col sm:flex-row gap-2">
                        <div className="flex-1 min-w-0">
                            <Input
                                icon={<Search size={16} />}
                                placeholder="Search keyword, business or status"
                                aria-label="Search scans"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                            />
                        </div>
                        <div className="sm:w-44">
                            <Select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                                <option value="all">All statuses</option>
                                <option value="RUNNING">Running</option>
                                <option value="PENDING">Waiting</option>
                                <option value="COMPLETED">Completed</option>
                                <option value="STOPPED">Stopped</option>
                                <option value="FAILED">Failed</option>
                            </Select>
                        </div>
                        <div className="sm:w-44">
                            <Select aria-label="Sort scans" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
                                <option value="newest">Newest first</option>
                                <option value="oldest">Oldest first</option>
                                <option value="keyword">Keyword A to Z</option>
                            </Select>
                        </div>
                    </div>

                    <Card noPadding className="overflow-hidden">
                        <table className="w-full text-left text-sm">
                            <thead className="bg-gray-50 border-b border-gray-200 text-xs text-gray-600">
                                <tr>
                                    <th scope="col" className="px-4 sm:px-6 py-3 font-bold">Scan</th>
                                    <th scope="col" className="hidden md:table-cell px-4 py-3 font-bold">Grid</th>
                                    <th scope="col" className="hidden lg:table-cell px-4 py-3 font-bold">Center</th>
                                    <th scope="col" className="hidden sm:table-cell px-4 py-3 font-bold">Status</th>
                                    <th scope="col" className="px-4 sm:px-6 py-3 font-bold text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {filteredScans.map((scan) => (
                                    <tr key={scan.id} className="hover:bg-blue-50/30 transition-colors">
                                        <td className="px-4 sm:px-6 py-3.5 max-w-0 w-full md:w-auto md:max-w-xs">
                                            <Link href={`/scans/${scan.id}`} className="block rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                                                <span className="block font-bold text-gray-900 hover:text-blue-700 break-words">{scan.keyword}</span>
                                                <span className={`block text-xs break-words ${hasTarget(scan) ? 'text-blue-700' : 'text-gray-600'}`}>{scan.businessName || (hasTarget(scan) ? 'Tracked by ID' : 'No target set')}</span>
                                            </Link>
                                            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                                                <span suppressHydrationWarning>{new Date(scan.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                                                {scan.frequency !== 'ONCE' && <span className="flex items-center gap-1"><CalendarClock size={12} /> {scan.frequency === 'DAILY' ? 'Daily' : 'Weekly'}</span>}
                                                <span className="sm:hidden"><StatusBadge status={scan.status} /></span>
                                            </span>
                                        </td>
                                        <td className="hidden md:table-cell px-4 py-3.5 text-gray-700 whitespace-nowrap">
                                            <span className="flex items-center gap-1.5"><Grid size={13} className="text-gray-400" /> {gridLabel(scan)}</span>
                                            <span className="block text-xs text-gray-600">{scan.pinCount} {scan.pinCount === 1 ? 'pin' : 'pins'}, {scan.radius} km</span>
                                        </td>
                                        <td className="hidden lg:table-cell px-4 py-3.5 text-xs font-mono text-gray-600 whitespace-nowrap">{scan.centerLat.toFixed(4)}, {scan.centerLng.toFixed(4)}</td>
                                        <td className="hidden sm:table-cell px-4 py-3.5"><StatusBadge status={scan.status} /></td>
                                        <td className="px-2 sm:px-6 py-3.5">
                                            <div className="flex flex-wrap justify-end gap-1">
                                                <Button asChild variant="ghost" size="sm" className="hidden xl:inline-flex text-blue-700">
                                                    <Link href={`/scans/${scan.id}`}>View Results</Link>
                                                </Button>
                                                <Button
                                                    variant="ghost" size="icon" className="h-9 w-9 text-emerald-700"
                                                    aria-label={`Rerun ${scan.keyword}`} title="Rerun"
                                                    disabled={isActive(scan.status) || busy !== null}
                                                    isLoading={busy === `rerun-${scan.id}`}
                                                    onClick={() => handleRerun(scan)}
                                                >
                                                    {busy !== `rerun-${scan.id}` && <RefreshCw size={15} />}
                                                </Button>
                                                <Button asChild variant="ghost" size="icon" className="hidden sm:inline-flex h-9 w-9">
                                                    <Link href={`/scans/new?from=${encodeURIComponent(scan.id)}`} aria-label={`Duplicate ${scan.keyword}`} title="Duplicate"><CopyPlus size={15} /></Link>
                                                </Button>
                                                <Button
                                                    variant="ghost" size="icon" className="h-9 w-9 hover:text-red-700 hover:bg-red-50"
                                                    aria-label={`Delete ${scan.keyword}`} title="Delete"
                                                    disabled={busy !== null}
                                                    isLoading={busy === `delete-${scan.id}`}
                                                    onClick={() => handleDelete(scan)}
                                                >
                                                    {busy !== `delete-${scan.id}` && <Trash2 size={15} />}
                                                </Button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {filteredScans.length === 0 && (
                            <div className="py-16 flex flex-col items-center text-center">
                                <p className="font-bold text-gray-900">No scans match your filters</p>
                                <Button variant="link" size="sm" onClick={() => { setSearchQuery(''); setStatusFilter('all'); }}>Clear filters</Button>
                            </div>
                        )}
                    </Card>
                </>
            )}
        </div>
    );
}
