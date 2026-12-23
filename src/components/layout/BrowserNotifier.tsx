'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download } from 'lucide-react';
import { Button, Progress } from '@/components/ui';
import { FloatingNotice } from './FloatingNotice';
import type { BrowserState } from './electron';

/** Desktop app only: shows the one-time download of the browser that scans run in. */
export function BrowserNotifier() {
    const [state, setState] = useState<BrowserState | null>(null);
    const [dismissed, setDismissed] = useState(false);
    const wasMissing = useRef(false);

    useEffect(() => {
        const api = window.electronAPI;
        if (!api) return;
        const update = (next: BrowserState) => {
            if (next.status === 'downloading' || next.status === 'error') wasMissing.current = true;
            setState(prev => {
                if (prev?.status !== next.status) setDismissed(false);
                return next;
            });
        };
        api.getBrowserState().then(update);
        return api.onBrowserState(update);
    }, []);

    useEffect(() => {
        if (state?.status !== 'ready') return;
        const timer = setTimeout(() => setDismissed(true), 8000);
        return () => clearTimeout(timer);
    }, [state?.status]);

    if (!state || dismissed || !wasMissing.current) return null;

    if (state.status === 'downloading') {
        return (
            <FloatingNotice icon={<Download size={18} />} title="Preparing the browser for scans" onDismiss={() => setDismissed(true)}>
                <p>One-time download. You can look around, scans can start when it is finished.</p>
                <div className="mt-2.5 space-y-1">
                    <Progress value={state.percent ?? 0} size="sm" />
                    <p>{state.percent === undefined ? 'Connecting...' : `${state.percent}% of ${state.size}`}</p>
                </div>
            </FloatingNotice>
        );
    }
    if (state.status === 'error') {
        return (
            <FloatingNotice icon={<AlertTriangle size={18} />} title="Scans are not possible yet" onDismiss={() => setDismissed(true)}>
                <p>{state.error}</p>
                <Button size="sm" className="mt-3" onClick={() => window.electronAPI?.installBrowser()}>Try again</Button>
            </FloatingNotice>
        );
    }
    if (state.status === 'ready') {
        return (
            <FloatingNotice icon={<CheckCircle2 size={18} />} title="Ready to scan" onDismiss={() => setDismissed(true)}>
                <p>The browser for scans is installed.</p>
            </FloatingNotice>
        );
    }
    return null;
}
