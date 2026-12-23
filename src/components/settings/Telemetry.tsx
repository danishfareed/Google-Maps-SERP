'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { Badge, Button, Select, Skeleton } from '@/components/ui';
import { CopyButton } from '@/components/scans/CopyButton';
import { Notice } from '@/components/scans/Notice';
import { usePolling } from '@/components/scans/usePolling';
import { callApi, SettingsSection } from './SettingsSection';

interface SystemLog {
    id: string;
    level: string;
    message: string;
    source: string;
    details: string | null;
    createdAt: string;
}

const LEVELS: Record<string, { label: string; variant: 'destructive' | 'warning' | 'blue' | 'default' }> = {
    ERROR: { label: 'Error', variant: 'destructive' },
    WARN: { label: 'Warning', variant: 'warning' },
    INFO: { label: 'Info', variant: 'blue' },
    DEBUG: { label: 'Debug', variant: 'default' },
};
const LIMIT = 300;

function formatDetails(details: string): string {
    try {
        return JSON.stringify(JSON.parse(details), null, 2);
    } catch {
        return details;
    }
}

export function Telemetry() {
    const [logs, setLogs] = useState<SystemLog[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [level, setLevel] = useState('');
    const [source, setSource] = useState('');

    // A slow answer for the level chosen before must not replace the current list
    const latestRequest = useRef(0);
    const load = useCallback(async () => {
        const request = ++latestRequest.current;
        try {
            const query = new URLSearchParams({ limit: String(LIMIT), ...(level && { level }) });
            const answer = await callApi<{ logs: SystemLog[] }>(`/api/logs?${query}`);
            if (request !== latestRequest.current) return;
            setLogs(answer.logs);
            setError(null);
        } catch (e) {
            if (request === latestRequest.current) setError(e.message);
        }
    }, [level]);
    useEffect(() => { load(); }, [load]);
    usePolling(load, 10_000, true);

    const clear = async () => {
        if (!confirm('Delete all log entries?')) return;
        try {
            await callApi('/api/logs', 'DELETE');
            await load();
        } catch (e) {
            setError(e.message);
        }
    };

    const sources = useMemo(() => [...new Set([...(logs ?? []).map(l => l.source), ...(source ? [source] : [])])].sort(), [logs, source]);
    const shown = (logs ?? []).filter(l => !source || l.source === source);
    const asText = () => shown.map(l => [l.createdAt, l.level, l.source, l.message, l.details].filter(Boolean).join('  ')).join('\n');

    return (
        <SettingsSection
            title="Log"
            description={`What the app did in the background, newest first. The last ${LIMIT} entries are shown.`}
            actions={<>
                <Button variant="secondary" size="sm" isLoading={refreshing} onClick={async () => { setRefreshing(true); await load(); setRefreshing(false); }}><RefreshCw size={14} /> Refresh</Button>
                <Button variant="ghost" size="sm" disabled={!logs?.length} onClick={clear}><Trash2 size={14} /> Clear</Button>
            </>}
        >
            {error && <div className="mb-4"><Notice tone="error">{error}</Notice></div>}
            <div className="flex flex-wrap items-center gap-2 mb-4">
                <div className="w-40"><Select aria-label="Level" value={level} onChange={e => setLevel(e.target.value)}>
                    <option value="">All levels</option>
                    {Object.entries(LEVELS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
                </Select></div>
                <div className="w-48"><Select aria-label="Source" value={source} onChange={e => setSource(e.target.value)}>
                    <option value="">All sources</option>
                    {sources.map(s => <option key={s} value={s}>{s}</option>)}
                </Select></div>
                {shown.length > 0 && <CopyButton text={asText()}>Copy {shown.length} entries</CopyButton>}
            </div>

            {!logs ? !error && <Skeleton className="h-64 w-full" /> : shown.length === 0 ? (
                <p className="py-10 text-center text-sm text-gray-600">No entries.</p>
            ) : (
                <ul className="max-h-[36rem] overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-lg custom-scrollbar">
                    {shown.map(log => {
                        const kind = LEVELS[log.level] ?? { label: log.level, variant: 'default' as const };
                        return (
                            <li key={log.id} className="px-3 py-2 text-sm">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                                    <time dateTime={log.createdAt} className="tabular-nums">{new Date(log.createdAt).toLocaleString()}</time>
                                    <Badge variant={kind.variant}>{kind.label}</Badge>
                                    <span>{log.source}</span>
                                </div>
                                <p className="mt-1 text-gray-900 whitespace-pre-wrap break-words">{log.message}</p>
                                {log.details && (
                                    <details>
                                        <summary className="mt-1 text-xs font-medium text-blue-600 cursor-pointer w-fit">Details</summary>
                                        <pre className="mt-1 p-3 bg-gray-50 rounded text-xs text-gray-800 whitespace-pre-wrap break-words">{formatDetails(log.details)}</pre>
                                    </details>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
        </SettingsSection>
    );
}
