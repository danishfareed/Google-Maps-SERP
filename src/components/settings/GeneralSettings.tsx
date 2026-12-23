'use client';

import { useEffect, useState } from 'react';
import { Download, FolderOpen, RefreshCw } from 'lucide-react';
import { Button, Input } from '@/components/ui';
import { Notice, type NoticeContent } from '@/components/scans/Notice';
import type { BrowserState, UpdateState } from '@/components/layout/electron';
import { loadUserName, saveUserName } from '@/components/layout/userName';
import { Field, SettingsSection } from './SettingsSection';

export function GeneralSettings() {
    const [name, setName] = useState('');
    const [notice, setNotice] = useState<NoticeContent | null>(null);
    const [isDesktop, setIsDesktop] = useState(false);

    useEffect(() => {
        setName(loadUserName());
        setIsDesktop(Boolean(window.electronAPI));
    }, []);

    const save = (e: React.FormEvent) => {
        e.preventDefault();
        saveUserName(name.trim());
        setName(loadUserName());
        setNotice({ tone: 'success', text: 'Saved.' });
    };

    return (
        <div className="space-y-6">
            <SettingsSection title="Your name" description="Shown at the bottom of the sidebar. It stays on this computer.">
                <form onSubmit={save} className="flex flex-col sm:flex-row sm:items-end gap-2 max-w-lg">
                    <div className="flex-1">
                        <Field label="Display name" htmlFor="display-name">
                            <Input id="display-name" value={name} maxLength={60} onChange={e => { setName(e.target.value); setNotice(null); }} />
                        </Field>
                    </div>
                    <Button type="submit">Save</Button>
                </form>
                {notice && <div className="mt-4 max-w-lg"><Notice tone={notice.tone}>{notice.text}</Notice></div>}
            </SettingsSection>

            {isDesktop ? <DesktopApp /> : (
                <SettingsSection title="About this app" description={`Version ${process.env.NEXT_PUBLIC_APP_VERSION}, running in your browser. A message appears here in the app when a new version is out.`}>
                    <SourceLink />
                </SettingsSection>
            )}
        </div>
    );
}

function SourceLink() {
    return (
        <p className="text-sm text-gray-600">
            GBP Rank Tracker is free, open source software.{' '}
            <a href="https://github.com/danishfareed/Google-Maps-SERP" target="_blank" rel="noopener noreferrer" className="font-medium text-blue-600 hover:underline">Source code and issues on GitHub</a>
        </p>
    );
}

function DesktopApp() {
    const [update, setUpdate] = useState<UpdateState | null>(null);
    const [browser, setBrowser] = useState<BrowserState | null>(null);
    const [dataPath, setDataPath] = useState('');

    useEffect(() => {
        const api = window.electronAPI!;
        api.getUpdateState().then(setUpdate);
        api.getBrowserState().then(setBrowser);
        api.getDataPath().then(setDataPath);
        const stops = [api.onUpdateState(setUpdate), api.onBrowserState(setBrowser)];
        return () => stops.forEach(stop => stop());
    }, []);

    const api = window.electronAPI!;
    return (
        <SettingsSection title="Desktop app" description={`Version ${process.env.NEXT_PUBLIC_APP_VERSION}`}>
            <dl className="divide-y divide-gray-100 border-y border-gray-100 mb-5">
                <Row label="Updates" text={updateText(update)}>
                    {update?.status === 'available' ? (
                        <Button variant="secondary" size="sm" onClick={() => api.downloadUpdate()}><Download size={14} /> Download</Button>
                    ) : update?.status === 'downloaded' ? (
                        <Button size="sm" onClick={() => api.installUpdate()}><RefreshCw size={14} /> Restart now</Button>
                    ) : (
                        <Button variant="secondary" size="sm" isLoading={update?.status === 'checking'} disabled={update?.status === 'downloading'} onClick={() => api.checkForUpdates()}>Check now</Button>
                    )}
                </Row>
                <Row label="Browser for scans" text={browserText(browser)}>
                    {browser?.status === 'error' && <Button variant="secondary" size="sm" onClick={() => api.installBrowser()}>Try again</Button>}
                </Row>
                <Row label="Your data" text={dataPath}>
                    <Button variant="secondary" size="sm" onClick={() => api.openDataFolder()}><FolderOpen size={14} /> Open folder</Button>
                </Row>
                <Row label="Log files" text="Useful when you report a problem.">
                    <Button variant="secondary" size="sm" onClick={() => api.openLogFolder()}><FolderOpen size={14} /> Open folder</Button>
                </Row>
            </dl>
            <SourceLink />
        </SettingsSection>
    );
}

function Row({ label, text, children }: { label: string; text: string; children?: React.ReactNode }) {
    return (
        <div className="py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
                <dt className="text-sm font-medium text-gray-900">{label}</dt>
                <dd className="text-sm text-gray-600 break-all">{text}</dd>
            </div>
            {children}
        </div>
    );
}

function updateText(state: UpdateState | null): string {
    switch (state?.status) {
        case 'checking': return 'Looking for a new version...';
        case 'current': return 'You have the newest version.';
        case 'available': return `Version ${state.version} is available.${state.manual ? ' Download it and install it over this one.' : ''}`;
        case 'downloading': return `Downloading version ${state.version}: ${state.percent ?? 0}%`;
        case 'downloaded': return `Version ${state.version} is installed at the next start.`;
        case 'error': return state.error || 'The update check failed.';
        default: return 'Checked automatically when the app starts.';
    }
}

function browserText(state: BrowserState | null): string {
    switch (state?.status) {
        case 'ready': return 'Installed.';
        case 'downloading': return state.percent === undefined ? 'Connecting...' : `Downloading: ${state.percent}% of ${state.size}`;
        case 'error': return state.error || 'The download failed.';
        default: return 'Checking...';
    }
}
