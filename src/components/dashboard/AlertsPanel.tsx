'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Bell, Trash2, TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react';
import { Button, Card, Skeleton } from '@/components/ui';
import { Notice } from '@/components/scans/Notice';
import { ALERTS_CHANGED } from '@/components/layout/useAlertWatch';

interface Alert {
    id: string;
    type: string;
    message: string;
    scanId: string;
    read: boolean;
    createdAt: string;
}

const KINDS: Record<string, { icon: LucideIcon; color: string }> = {
    RANK_UP: { icon: TrendingUp, color: 'text-green-600 bg-green-50' },
    RANK_DOWN: { icon: TrendingDown, color: 'text-red-600 bg-red-50' },
    SCAN_ERROR: { icon: AlertTriangle, color: 'text-amber-600 bg-amber-50' },
};
const SHOWN = 5;

/** What changed in the rankings, and scans that need attention. */
export function AlertsPanel() {
    const [alerts, setAlerts] = useState<Alert[] | null>(null);
    const [unread, setUnread] = useState(0);
    const [showAll, setShowAll] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const res = await fetch('/api/alerts');
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);
            setAlerts(data.alerts);
            setUnread(data.unreadCount);
            setError(null);
        } catch {
            setError('The alerts could not be loaded.');
        }
    }, []);

    useEffect(() => {
        load();
        const timer = setInterval(load, 30_000);
        return () => clearInterval(timer);
    }, [load]);

    const change = async (method: 'POST' | 'DELETE', body: object) => {
        const res = await fetch('/api/alerts', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
        await load();
        if (!res?.ok) setError('The change was not saved.');
        window.dispatchEvent(new Event(ALERTS_CHANGED));
    };

    const shown = alerts?.slice(0, showAll ? undefined : SHOWN) ?? [];

    return (
        <Card noPadding className="overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-gray-900">
                    Alerts {unread > 0 && <span className="ml-1 align-middle text-xs font-bold text-white bg-red-600 rounded-full px-2 py-0.5">{unread} new</span>}
                </h2>
                {alerts && alerts.length > 0 && (
                    <div className="flex gap-1">
                        {unread > 0 && <Button variant="ghost" size="sm" onClick={() => change('POST', { all: true })}>Mark all as read</Button>}
                        <Button variant="ghost" size="sm" onClick={() => { if (confirm('Delete all alerts?')) change('DELETE', { all: true }); }}>Delete all</Button>
                    </div>
                )}
            </div>

            {error && <div className="p-4"><Notice tone="error">{error}</Notice></div>}
            {!alerts ? !error && (
                <div className="p-6 space-y-3"><Skeleton className="h-5 w-3/4" /><Skeleton className="h-5 w-1/2" /></div>
            ) : alerts.length === 0 ? (
                <p className="px-6 py-8 flex items-center justify-center gap-2 text-sm text-gray-600 text-center">
                    <Bell size={16} className="text-gray-400 shrink-0" /> No alerts. You will see it here when a tracked business moves or a scan fails.
                </p>
            ) : (
                <ul className="divide-y divide-gray-100">
                    {shown.map(alert => {
                        const { icon: Icon, color } = KINDS[alert.type] ?? { icon: Bell, color: 'text-gray-600 bg-gray-50' };
                        return (
                            <li key={alert.id} className={`px-4 sm:px-6 py-3 flex items-start gap-3 ${alert.read ? '' : 'bg-blue-50/40'}`}>
                                <span className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center ${color}`}><Icon size={16} /></span>
                                <Link
                                    href={`/scans/${alert.scanId}`}
                                    onClick={() => { if (!alert.read) change('POST', { id: alert.id, read: true }); }}
                                    className="flex-1 min-w-0 group"
                                >
                                    <span title={alert.message} className={`text-sm line-clamp-2 break-words group-hover:text-blue-700 ${alert.read ? 'text-gray-700' : 'font-semibold text-gray-900'}`}>{alert.message}</span>
                                    <span className="text-xs text-gray-500">{new Date(alert.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                                </Link>
                                <button type="button" onClick={() => change('DELETE', { id: alert.id })} aria-label="Delete alert" className="shrink-0 p-1.5 rounded text-gray-400 hover:text-red-600 hover:bg-red-50">
                                    <Trash2 size={14} />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
            {alerts && alerts.length > SHOWN && (
                <button type="button" onClick={() => setShowAll(!showAll)} className="w-full py-2.5 border-t border-gray-100 text-sm font-medium text-blue-600 hover:bg-gray-50">
                    {showAll ? 'Show fewer' : `Show all ${alerts.length}`}
                </button>
            )}
        </Card>
    );
}
