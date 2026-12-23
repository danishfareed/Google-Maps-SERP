'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, RefreshCw, Sparkles } from 'lucide-react';
import { Button, Progress } from '@/components/ui';
import { isNewerVersion } from '@/lib/version';
import { FloatingNotice } from './FloatingNotice';
import type { UpdateState } from './electron';

const GITHUB_RAW = 'https://raw.githubusercontent.com/danishfareed/Google-Maps-SERP/main';
const RELEASES_URL = 'https://github.com/danishfareed/Google-Maps-SERP/releases/latest';
const CURRENT_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || '';

export function UpdateNotifier() {
    const [isDesktop, setIsDesktop] = useState<boolean | null>(null);
    useEffect(() => setIsDesktop(Boolean(window.electronAPI)), []);

    if (isDesktop === null) return null;
    return isDesktop ? <DesktopUpdate /> : <WebUpdate />;
}

function ReleaseNotes({ lines }: { lines: string[] }) {
    if (lines.length === 0) return null;
    return (
        <details className="mt-3 border-t border-gray-100 pt-2">
            <summary className="cursor-pointer font-semibold text-gray-700 hover:text-blue-700">What is new</summary>
            <ul className="mt-2 max-h-40 overflow-y-auto space-y-1 custom-scrollbar">
                {lines.map((line, i) => <li key={i}>{line}</li>)}
            </ul>
        </details>
    );
}

function ErrorLine({ children }: { children: React.ReactNode }) {
    return (
        <p role="alert" className="mt-2 flex items-start gap-1.5 rounded-lg bg-red-50 p-2 text-red-700">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" /> <span className="min-w-0 break-words">{children}</span>
        </p>
    );
}

/** The state lives in electron/updater.ts. */
function DesktopUpdate() {
    const [state, setState] = useState<UpdateState | null>(null);
    const [dismissed, setDismissed] = useState(false);

    useEffect(() => {
        const api = window.electronAPI!;
        api.getUpdateState().then(setState);
        return api.onUpdateState(next => {
            // Also sent when the user chose "Check for Updates" in the menu
            if (next.status === 'checking' || next.status === 'downloaded') setDismissed(false);
            setState(next);
        });
    }, []);

    if (!state?.version || dismissed || !['available', 'downloading', 'downloaded'].includes(state.status)) return null;
    const api = window.electronAPI!;

    if (state.status === 'downloaded') {
        return (
            <FloatingNotice icon={<CheckCircle2 size={18} />} title={`Version ${state.version} is ready`} onDismiss={() => setDismissed(true)}>
                <p>It is installed when you restart the app. A running scan continues afterwards.</p>
                <Button size="sm" className="mt-3" onClick={() => api.installUpdate()}><RefreshCw size={14} /> Restart now</Button>
            </FloatingNotice>
        );
    }
    if (state.status === 'downloading') {
        return (
            <FloatingNotice icon={<Download size={18} />} title={`Downloading version ${state.version}`}>
                <div className="mt-2 space-y-1"><Progress value={state.percent ?? 0} size="sm" /><p>{state.percent ?? 0}%</p></div>
            </FloatingNotice>
        );
    }
    return (
        <FloatingNotice icon={<Sparkles size={18} />} title={`Version ${state.version} is available`} onDismiss={() => setDismissed(true)}>
            <p>
                You have version {CURRENT_VERSION}.
                {state.manual && ' Download the new version, quit this app and install it over the old one. Your data stays.'}
            </p>
            {state.error && <ErrorLine>{state.error}</ErrorLine>}
            <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button size="sm" onClick={() => api.downloadUpdate()}><Download size={14} /> {state.error ? 'Try again' : 'Download'}</Button>
                {state.releaseUrl && <a href={state.releaseUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 hover:underline">Release page</a>}
            </div>
            <ReleaseNotes lines={(state.releaseNotes || '').split('\n').filter(Boolean)} />
        </FloatingNotice>
    );
}

/** Installations that run from source update through git, see /api/system/update. */
function WebUpdate() {
    const [latest, setLatest] = useState<{ version: string; changes: string[]; canUpdate: boolean } | null>(null);
    const [phase, setPhase] = useState<'idle' | 'updating' | 'done'>('idle');
    const [error, setError] = useState('');
    const [logs, setLogs] = useState<string[]>([]);

    useEffect(() => {
        let cancelled = false;
        const getJson = async (url: string) => {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
        };
        (async () => {
            const local = await getJson('/api/system/update');
            const { version } = await getJson(`${GITHUB_RAW}/package.json`);
            if (!isNewerVersion(version, local.version)) return;
            const releases = await getJson(`${GITHUB_RAW}/public/releases.json`).catch(() => []);
            const changes: string[] = releases.find((r: { version: string }) => r.version === version)?.changes ?? [];
            if (!cancelled) setLatest({ version, changes, canUpdate: local.canUpdate === true });
        })().catch(() => { /* offline; checked again on the next start */ });
        return () => { cancelled = true; };
    }, []);

    const update = async () => {
        setPhase('updating');
        setError('');
        setLogs([]);
        try {
            const res = await fetch('/api/system/update', { method: 'POST' });
            const data = await res.json();
            setLogs(data.logs || []);
            if (!res.ok || !data.success) throw new Error(data.error || 'The update failed.');
            setPhase('done');
        } catch (err) {
            setError((err as Error).message);
            setPhase('idle');
        }
    };

    if (!latest) return null;
    const dismiss = phase === 'updating' ? undefined : () => setLatest(null);

    return (
        <FloatingNotice
            icon={phase === 'done' ? <CheckCircle2 size={18} /> : <Sparkles size={18} />}
            title={phase === 'done' ? `Updated to version ${latest.version}` : `Version ${latest.version} is available`}
            onDismiss={dismiss}
        >
            <p>{phase === 'done' ? 'Restart the server to use it.' : `You have version ${CURRENT_VERSION}.`}</p>
            {error && <ErrorLine>{error}</ErrorLine>}
            {phase !== 'done' && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                    {latest.canUpdate && (
                        <Button size="sm" onClick={update} isLoading={phase === 'updating'}>
                            {phase === 'updating' ? 'Updating, this takes a few minutes' : error ? 'Try again' : 'Update now'}
                        </Button>
                    )}
                    <a href={RELEASES_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 hover:underline">Release page</a>
                </div>
            )}
            {logs.length > 0 && (
                <details className="mt-3">
                    <summary className="cursor-pointer font-semibold text-gray-700">Log</summary>
                    <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-gray-900 p-2 text-[11px] text-gray-300 whitespace-pre-wrap">{logs.join('\n')}</pre>
                </details>
            )}
            {phase === 'idle' && <ReleaseNotes lines={latest.changes} />}
        </FloatingNotice>
    );
}
