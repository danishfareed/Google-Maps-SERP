'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Calendar, CalendarOff, Play, Plus } from 'lucide-react';
import { Button, Card, Select, Skeleton } from '@/components/ui';
import { PageHeader } from '@/components/layout/PageHeader';
import { Notice, type NoticeContent } from '@/components/scans/Notice';
import { gridLabel, isActive } from '@/components/scans/reportData';
import { toListItem, type ScanListItem } from '@/components/scans/scanList';
import { StatusBadge } from '@/components/scans/StatusBadge';
import { usePolling } from '@/components/scans/usePolling';

const HOUR = 3_600_000;

function nextRunText(scan: ScanListItem): { text: string; relative: string } {
    if (!scan.nextRun) return { text: 'Not set', relative: 'The time is set within a minute' };
    const date = new Date(scan.nextRun);
    const text = date.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const left = date.getTime() - Date.now();
    if (left <= 0) return { text, relative: isActive(scan.status) ? 'Running now' : 'Due, starts within a minute' };
    if (left < HOUR) return { text, relative: `in ${Math.max(1, Math.round(left / 60_000))} min` };
    if (left < 48 * HOUR) return { text, relative: `in ${Math.round(left / HOUR)} h` };
    return { text, relative: `in ${Math.round(left / (24 * HOUR))} days` };
}

export default function SchedulesPage() {
    const [scans, setScans] = useState<ScanListItem[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const [notice, setNotice] = useState<NoticeContent | null>(null);

    const load = useCallback(async () => {
        try {
            const res = await fetch('/api/scans');
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);
            setScans(data.scans.map(toListItem));
            setFailed(false);
        } catch {
            setFailed(true);
        }
    }, []);
    useEffect(() => { load(); }, [load]);
    usePolling(load, 10_000, true);

    const recurring = useMemo(() => (scans ?? [])
        .filter(s => s.frequency === 'DAILY' || s.frequency === 'WEEKLY')
        .sort((a, b) => (a.nextRun ?? '').localeCompare(b.nextRun ?? '')), [scans]);
    const others = useMemo(() => (scans ?? []).filter(s => s.frequency === 'ONCE'), [scans]);

    const send = async (scan: ScanListItem, url: string, init: RequestInit, done: string) => {
        setBusy(scan.id);
        setNotice(null);
        try {
            const res = await fetch(`/api/scans/${scan.id}${url}`, { headers: { 'Content-Type': 'application/json' }, ...init });
            const data = await res.json().catch(() => ({}));
            setNotice(res.ok ? { tone: 'success', text: done } : { tone: 'error', text: data.error || 'The change was not saved.' });
            await load();
        } catch {
            setNotice({ tone: 'error', text: 'The app did not answer. Nothing was changed.' });
        } finally {
            setBusy(null);
        }
    };

    const setFrequency = (scan: ScanListItem, frequency: string) => send(scan, '',
        { method: 'PATCH', body: JSON.stringify({ frequency }) },
        `"${scan.keyword}" now runs ${frequency === 'DAILY' ? 'every day' : 'every week'}.`);
    const runNow = (scan: ScanListItem) => send(scan, '/rerun', { method: 'POST' }, `A new run of "${scan.keyword}" was started.`);
    const cancel = (scan: ScanListItem) => {
        if (!confirm(`Stop repeating "${scan.keyword}"? Its reports are kept.`)) return;
        send(scan, '/cancel-schedule', { method: 'POST' }, `"${scan.keyword}" does not repeat any more.`);
    };

    return (
        <div className="max-w-7xl mx-auto space-y-6">
            <PageHeader
                icon={Calendar}
                title="Schedules"
                actions={<Button asChild><Link href="/scans/new"><Plus size={16} /> New Schedule</Link></Button>}
            >
                Scans that repeat every day or every week.
            </PageHeader>

            {notice && <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>}
            {failed && (
                <Notice tone="error" action={<button type="button" onClick={load} className="shrink-0 font-semibold underline">Try again</button>}>
                    The schedules could not be loaded.
                </Notice>
            )}

            {!scans ? !failed && (
                <Card><div className="space-y-4">{[1, 2, 3].map(i => <Skeleton key={i} className="h-6 w-full" />)}</div></Card>
            ) : recurring.length === 0 ? (
                <Card>
                    <div className="py-14 flex flex-col items-center text-center">
                        <Calendar size={36} className="text-gray-300 mb-4" />
                        <h2 className="text-lg font-bold text-gray-900">Nothing is scheduled</h2>
                        <p className="mt-1 mb-6 text-sm text-gray-600 max-w-md">
                            A scan that repeats shows how rankings develop over time. Choose Daily or Weekly when you create one{others.length > 0 && ', or repeat an existing scan below'}.
                        </p>
                        <Button asChild><Link href="/scans/new"><Plus size={16} /> New Ranking Report</Link></Button>
                    </div>
                </Card>
            ) : (
                <Card noPadding className="overflow-hidden">
                    <ul className="divide-y divide-gray-100">
                        {recurring.map(scan => {
                            const next = nextRunText(scan);
                            return (
                                <li key={scan.id} className="px-4 sm:px-6 py-4 grid gap-3 items-center sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_11rem_8.5rem_auto]">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2">
                                            <Link href={`/scans/${scan.id}`} className="font-semibold text-gray-900 hover:text-blue-700 truncate">{scan.keyword}</Link>
                                            <StatusBadge status={scan.status} />
                                        </div>
                                        <p className="text-xs text-gray-500 truncate">{[scan.businessName, `${gridLabel(scan)}, ${scan.pinCount} pins`].filter(Boolean).join(' - ')}</p>
                                    </div>
                                    <div className="text-sm">
                                        <p className="text-gray-900">{next.text}</p>
                                        <p className="text-xs text-gray-500">{next.relative}</p>
                                    </div>
                                    <Select aria-label={`How often "${scan.keyword}" runs`} value={scan.frequency} disabled={busy === scan.id} onChange={e => setFrequency(scan, e.target.value)}>
                                        <option value="DAILY">Every day</option>
                                        <option value="WEEKLY">Every week</option>
                                    </Select>
                                    <div className="flex gap-2 sm:justify-end">
                                        <Button variant="secondary" size="sm" disabled={busy === scan.id || isActive(scan.status)} onClick={() => runNow(scan)}><Play size={14} /> Run now</Button>
                                        <Button variant="ghost" size="sm" disabled={busy === scan.id} onClick={() => cancel(scan)} className="hover:text-red-600 hover:bg-red-50"><CalendarOff size={14} /> Stop repeating</Button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </Card>
            )}

            {others.length > 0 && (
                <RepeatExisting scans={others} busy={busy !== null} onSchedule={(scan, frequency) => setFrequency(scan, frequency)} />
            )}

            <p className="text-sm text-gray-600">
                Scheduled scans run while the app is open. A run that was missed because the app was closed is caught up once, soon after the next start.
                Changes in the average position appear as <Link href="/" className="text-blue-600 hover:underline">alerts on the dashboard</Link>.
            </p>
        </div>
    );
}

function RepeatExisting({ scans, busy, onSchedule }: { scans: ScanListItem[]; busy: boolean; onSchedule: (scan: ScanListItem, frequency: string) => void }) {
    const [scanId, setScanId] = useState('');
    const [frequency, setFrequency] = useState('WEEKLY');
    const scan = scans.find(s => s.id === scanId);

    return (
        <Card noPadding className="p-4 sm:p-6">
            <h2 className="font-bold text-gray-900 mb-3">Repeat an existing scan</h2>
            <form
                className="flex flex-col sm:flex-row gap-2"
                onSubmit={e => { e.preventDefault(); if (scan) { onSchedule(scan, frequency); setScanId(''); } }}
            >
                <div className="flex-1 min-w-0">
                    <Select aria-label="Scan to repeat" value={scan ? scanId : ''} onChange={e => setScanId(e.target.value)}>
                        <option value="">Choose a scan</option>
                        {scans.map(s => (
                            <option key={s.id} value={s.id}>{[s.keyword, s.businessName, gridLabel(s)].filter(Boolean).join(' - ')}</option>
                        ))}
                    </Select>
                </div>
                <div className="sm:w-40">
                    <Select aria-label="How often" value={frequency} onChange={e => setFrequency(e.target.value)}>
                        <option value="WEEKLY">Every week</option>
                        <option value="DAILY">Every day</option>
                    </Select>
                </div>
                <Button type="submit" disabled={!scan || busy}>Schedule</Button>
            </form>
        </Card>
    );
}
