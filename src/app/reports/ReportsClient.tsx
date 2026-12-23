'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { BarChart3, FileSpreadsheet, FileText, Search } from 'lucide-react';
import { Badge, Button, Card, Input, Progress, Select } from '@/components/ui';
import { Notice } from '@/components/scans/Notice';
import { latestPerLocation, type ReportScan } from '@/components/scans/reportData';
import { matchesSearch } from '@/components/scans/scanList';

export interface ReportRow {
    id: string;
    runId: string;
    keyword: string;
    businessName: string | null;
    targetSet: boolean;
    runAt: string;
    runCount: number;
    grid: string;
    radius: number;
    centerLat: number;
    centerLng: number;
    /** The run was stopped or failed before all pins were searched. */
    partial: boolean;
    capturedPoints: number;
    totalPoints: number;
    foundPoints: number;
    visibility: number;
    avgRank: number | null;
    solv: number;
}

/** Reports without a figure to compare go last. */
const visibilityOf = (r: ReportRow) => (r.targetSet && r.capturedPoints > 0 ? r.visibility : -1);

const SORTS: Record<string, (a: ReportRow, b: ReportRow) => number> = {
    newest: (a, b) => b.runAt.localeCompare(a.runAt),
    oldest: (a, b) => a.runAt.localeCompare(b.runAt),
    visibility: (a, b) => visibilityOf(b) - visibilityOf(a),
    keyword: (a, b) => a.keyword.localeCompare(b.keyword),
};

export default function ReportsClient({ reports }: { reports: ReportRow[] }) {
    const [searchQuery, setSearchQuery] = useState('');
    const [sortBy, setSortBy] = useState('newest');
    const [downloading, setDownloading] = useState<string | null>(null);
    const [error, setError] = useState('');

    const rows = useMemo(() => reports
        .filter(r => matchesSearch(searchQuery, [r.keyword, r.businessName, r.grid]))
        .sort(SORTS[sortBy]), [reports, searchQuery, sortBy]);

    const download = async (report: ReportRow, format: 'xlsx' | 'pdf') => {
        setDownloading(`${format}-${report.id}`);
        setError('');
        try {
            const res = await fetch(`/api/scans/${report.id}?runId=${encodeURIComponent(report.runId)}`);
            if (!res.ok) throw new Error(res.status === 404 ? 'It no longer exists.' : 'The app did not answer.');
            const scan: ReportScan = (await res.json()).scan;
            const points = latestPerLocation(scan.results);
            const { exportToPDF, exportToXLSX } = await import('@/lib/export');
            await (format === 'pdf' ? exportToPDF : exportToXLSX)(scan.keyword, points, scan);
        } catch (err) {
            setError(`The report "${report.keyword}" was not downloaded. ${err instanceof Error ? err.message : ''}`);
        } finally {
            setDownloading(null);
        }
    };

    return (
        <div className="max-w-7xl mx-auto space-y-6">
            <header>
                <div className="flex items-center gap-3 mb-2">
                    <div className="w-10 h-10 shrink-0 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-lg shadow-blue-500/20">
                        <BarChart3 size={20} />
                    </div>
                    <h1 className="text-2xl font-black text-gray-900 uppercase tracking-tight">Reports Library</h1>
                </div>
                <p className="text-sm text-gray-600">The last finished run of every scan, ready to download.</p>
            </header>

            {error && <Notice tone="error" onDismiss={() => setError('')}>{error}</Notice>}

            {reports.length === 0 ? (
                <Card>
                    <div className="py-16 flex flex-col items-center text-center">
                        <BarChart3 size={36} className="text-gray-300 mb-4" />
                        <h2 className="text-lg font-bold text-gray-900">No reports yet</h2>
                        <p className="mt-1 mb-6 text-sm text-gray-600">A scan appears here once it has finished.</p>
                        <Button asChild><Link href="/scans/new">New Ranking Report</Link></Button>
                    </div>
                </Card>
            ) : (
                <>
                    <div className="flex flex-col sm:flex-row gap-2">
                        <div className="flex-1 min-w-0">
                            <Input icon={<Search size={16} />} placeholder="Search keyword or business" aria-label="Search reports" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
                        </div>
                        <div className="sm:w-52">
                            <Select aria-label="Sort reports" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
                                <option value="newest">Newest first</option>
                                <option value="oldest">Oldest first</option>
                                <option value="visibility">Highest visibility first</option>
                                <option value="keyword">Keyword A to Z</option>
                            </Select>
                        </div>
                    </div>

                    <Card noPadding className="overflow-hidden">
                        <table className="w-full text-left text-sm">
                            <thead className="bg-gray-50 border-b border-gray-200 text-xs text-gray-600">
                                <tr>
                                    <th scope="col" className="px-4 sm:px-6 py-3 font-bold">Report</th>
                                    <th scope="col" className="hidden lg:table-cell px-4 py-3 font-bold">Grid</th>
                                    <th scope="col" className="hidden sm:table-cell px-4 py-3 font-bold" title="Click-weighted visibility: 100 is first place at every pin">Visibility</th>
                                    <th scope="col" className="hidden md:table-cell px-4 py-3 font-bold" title="Average position where the business was found">Avg Rank</th>
                                    <th scope="col" className="px-4 sm:px-6 py-3 font-bold text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {rows.map(report => {
                                    const empty = report.capturedPoints === 0;
                                    const figures = empty ? 'No data captured' : !report.targetSet ? 'No target set' : null;
                                    return (
                                        <tr key={report.id} className="hover:bg-blue-50/30 transition-colors">
                                            <td className="px-4 sm:px-6 py-3.5 max-w-0 w-full md:w-auto md:max-w-xs">
                                                <Link href={`/scans/${report.id}`} className="block rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                                                    <span className="block font-bold text-gray-900 hover:text-blue-700 break-words">{report.keyword}</span>
                                                    <span className={`block text-xs break-words ${report.targetSet ? 'text-blue-700' : 'text-gray-600'}`}>{report.businessName || (report.targetSet ? 'Tracked by ID' : 'No target set')}</span>
                                                </Link>
                                                <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                                                    <span suppressHydrationWarning>{new Date(report.runAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                                                    {report.runCount > 1 && <span>{report.runCount} runs</span>}
                                                    {report.partial && <Badge variant="warning">Partial</Badge>}
                                                </span>
                                                <span className="sm:hidden mt-1 block text-xs text-gray-800">
                                                    {figures ?? `Visibility ${report.visibility.toFixed(1)}, ${report.avgRank !== null ? `average #${report.avgRank.toFixed(1)}` : 'not found'}`}
                                                </span>
                                            </td>
                                            <td className="hidden lg:table-cell px-4 py-3.5 text-gray-700 whitespace-nowrap">
                                                {report.grid}, {report.radius} km
                                                <span className="block text-xs text-gray-600">
                                                    {report.capturedPoints === report.totalPoints ? `${report.totalPoints} pins` : `${report.capturedPoints} of ${report.totalPoints} pins with data`}
                                                </span>
                                            </td>
                                            <td className="hidden sm:table-cell px-4 py-3.5 w-44">
                                                {figures ? <span className="text-xs text-gray-600">{figures}</span> : (
                                                    <>
                                                        <span className="block mb-1 font-bold text-gray-900">{report.visibility.toFixed(1)} <span className="text-xs font-normal text-gray-600">of 100</span></span>
                                                        <Progress value={report.visibility} size="sm" />
                                                    </>
                                                )}
                                            </td>
                                            <td className="hidden md:table-cell px-4 py-3.5 whitespace-nowrap">
                                                {figures ? <span className="text-gray-500">-</span> : (
                                                    <>
                                                        <span className="block font-bold text-gray-900">{report.avgRank !== null ? `#${report.avgRank.toFixed(1)}` : 'Not found'}</span>
                                                        <span className="text-xs text-gray-600">at {report.foundPoints} of {report.capturedPoints} pins</span>
                                                    </>
                                                )}
                                            </td>
                                            <td className="px-2 sm:px-6 py-3.5">
                                                <div className="flex flex-wrap justify-end gap-1">
                                                    <Button asChild variant="ghost" size="sm" className="hidden md:inline-flex text-blue-700">
                                                        <Link href={`/scans/${report.id}`}>View Report</Link>
                                                    </Button>
                                                    {([['xlsx', 'Excel file', FileSpreadsheet], ['pdf', 'PDF', FileText]] as const).map(([format, name, Icon]) => {
                                                        const loading = downloading === `${format}-${report.id}`;
                                                        return (
                                                            <Button
                                                                key={format} variant="ghost" size="icon" className="h-9 w-9"
                                                                aria-label={`Download ${report.keyword} as ${name}`} title={`Download ${name}`}
                                                                disabled={empty || downloading !== null} isLoading={loading}
                                                                onClick={() => download(report, format)}
                                                            >
                                                                {!loading && <Icon size={16} />}
                                                            </Button>
                                                        );
                                                    })}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                        {rows.length === 0 && (
                            <div className="py-16 flex flex-col items-center text-center">
                                <p className="font-bold text-gray-900">No reports match your search</p>
                                <Button variant="link" size="sm" onClick={() => setSearchQuery('')}>Clear search</Button>
                            </div>
                        )}
                    </Card>
                </>
            )}
        </div>
    );
}
