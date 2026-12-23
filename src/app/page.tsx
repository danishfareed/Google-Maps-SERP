'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, AlertTriangle, CheckCircle2, LayoutDashboard, Layers, MapPin, Plus, type LucideIcon } from 'lucide-react';
import { Button, Card, Skeleton } from '@/components/ui';
import { AlertsPanel } from '@/components/dashboard/AlertsPanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { Notice } from '@/components/scans/Notice';
import { gridLabel } from '@/components/scans/reportData';
import { StatusBadge } from '@/components/scans/StatusBadge';
import { usePolling } from '@/components/scans/usePolling';

interface RecentScan {
    id: string;
    keyword: string;
    businessName: string | null;
    status: string;
    gridSize: number;
    shape: string;
    frequency: string;
    createdAt: string;
    lastRunAt: string | null;
    runCount: number;
    metrics: { avgRank: number | null; top3Points: number } | null;
    capturedPoints: number;
}

interface DashboardData {
    scansCount: number;
    completedScans: number;
    activeScans: number;
    failedScans: number;
    recentScans: RecentScan[];
}

const FREQUENCIES: Record<string, string> = { ONCE: 'Once', DAILY: 'Daily', WEEKLY: 'Weekly' };

export default function DashboardPage() {
    const [data, setData] = useState<DashboardData | null>(null);
    const [failed, setFailed] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await fetch('/api/dashboard');
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            setData(await res.json());
            setFailed(false);
        } catch {
            setFailed(true);
        }
    }, []);

    useEffect(() => { load(); }, [load]);
    // Scheduled scans start on their own, so an idle dashboard looks as well, only less often.
    usePolling(load, data?.activeScans ? 5000 : 30_000, true);

    return (
        <div className="max-w-7xl mx-auto space-y-6">
            <PageHeader
                icon={LayoutDashboard}
                title="Dashboard"
                actions={<Button asChild><Link href="/scans/new"><Plus size={16} /> New Ranking Report</Link></Button>}
            >
                Your latest scans and what changed in them.
            </PageHeader>

            {failed && (
                <Notice tone="error" action={<button type="button" onClick={load} className="shrink-0 font-semibold underline">Try again</button>}>
                    The dashboard could not be loaded.
                </Notice>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6">
                <Stat icon={Layers} label="Scans" value={data?.scansCount} color="bg-blue-50 text-blue-600" />
                <Stat icon={Activity} label="Running or waiting" value={data?.activeScans} color="bg-indigo-50 text-indigo-600" />
                <Stat icon={CheckCircle2} label="Completed" value={data?.completedScans} color="bg-green-50 text-green-600" />
                <Stat icon={AlertTriangle} label="Failed" value={data?.failedScans} color="bg-red-50 text-red-600" />
            </div>

            <Card noPadding className="overflow-hidden">
                <div className="px-4 sm:px-6 py-4 border-b border-gray-100 flex items-center justify-between">
                    <h2 className="text-lg font-bold text-gray-900">Recent reports</h2>
                    <Link href="/scans" className="text-sm text-blue-600 hover:text-blue-700 font-medium">View all</Link>
                </div>
                {!data ? !failed && (
                    <div className="p-6 space-y-4">{[1, 2, 3].map(i => <Skeleton key={i} className="h-5 w-full" />)}</div>
                ) : data.recentScans.length === 0 ? (
                    <div className="px-6 py-14 flex flex-col items-center text-center">
                        <MapPin size={36} className="text-gray-300 mb-4" />
                        <h3 className="font-bold text-gray-900">No scans yet</h3>
                        <p className="mt-1 mb-5 text-sm text-gray-600 max-w-sm">A scan searches Google Maps from a grid of pins and shows who ranks at each of them.</p>
                        <Button asChild><Link href="/scans/new"><Plus size={16} /> New Ranking Report</Link></Button>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead className="bg-gray-50 border-b border-gray-100 text-xs font-semibold text-gray-600">
                                <tr>
                                    <th className="px-4 sm:px-6 py-3">Report</th>
                                    <th className="px-4 py-3" title="Average position at the pins where the business was found">Average rank</th>
                                    <th className="px-4 py-3 hidden sm:table-cell" title="Share of the captured pins where the business is in the top 3">Top 3</th>
                                    <th className="px-4 py-3 hidden lg:table-cell">Grid</th>
                                    <th className="px-4 py-3 hidden md:table-cell">Repeats</th>
                                    <th className="px-4 py-3 hidden md:table-cell">Last run</th>
                                    <th className="px-4 sm:px-6 py-3 hidden sm:table-cell">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {data.recentScans.map(scan => (
                                    <tr key={scan.id} className="relative hover:bg-gray-50">
                                        <td className="px-4 sm:px-6 py-3 max-w-56 sm:max-w-64">
                                            <Link href={`/scans/${scan.id}`} className="block font-semibold text-gray-900 truncate after:absolute after:inset-0">{scan.keyword}</Link>
                                            <span className="block text-xs text-gray-500 truncate">{scan.businessName || 'No business tracked'}</span>
                                            {scan.status !== 'COMPLETED' && <span className="sm:hidden"><StatusBadge status={scan.status} /></span>}
                                        </td>
                                        <td className="px-4 py-3 font-semibold text-gray-900 tabular-nums">{scan.metrics?.avgRank ?? <Dash scan={scan} />}</td>
                                        <td className="px-4 py-3 hidden sm:table-cell tabular-nums text-gray-700">
                                            {scan.metrics && scan.capturedPoints > 0 ? `${Math.round((scan.metrics.top3Points / scan.capturedPoints) * 100)}%` : <Dash scan={scan} />}
                                        </td>
                                        <td className="px-4 py-3 hidden lg:table-cell text-gray-700">{gridLabel(scan)}</td>
                                        <td className="px-4 py-3 hidden md:table-cell text-gray-700">{FREQUENCIES[scan.frequency] ?? scan.frequency}</td>
                                        <td className="px-4 py-3 hidden md:table-cell text-gray-700 whitespace-nowrap">{new Date(scan.lastRunAt ?? scan.createdAt).toLocaleDateString([], { dateStyle: 'medium' })}</td>
                                        <td className="px-4 sm:px-6 py-3 hidden sm:table-cell"><StatusBadge status={scan.status} /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            <AlertsPanel />
        </div>
    );
}

function Stat({ icon: Icon, label, value, color }: { icon: LucideIcon; label: string; value: number | undefined; color: string }) {
    return (
        <Card noPadding className="p-4 sm:p-6 flex items-start justify-between gap-2">
            <div className="min-w-0">
                <p className="text-sm font-medium text-gray-600">{label}</p>
                <p className="text-2xl sm:text-3xl font-bold text-gray-900 mt-1 tabular-nums">{value ?? '-'}</p>
            </div>
            <div className={`p-2 rounded-lg shrink-0 ${color}`}><Icon size={20} /></div>
        </Card>
    );
}

function Dash({ scan }: { scan: RecentScan }) {
    const reason = !scan.metrics ? 'This scan does not track a business'
        : scan.capturedPoints === 0 ? 'No results yet' : 'The business was not found at any pin';
    return <span title={reason} className="font-normal text-gray-400">-</span>;
}
