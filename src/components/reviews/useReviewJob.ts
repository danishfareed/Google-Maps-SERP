'use client';

import { useCallback, useState } from 'react';
import { readProgressStream, type ProgressLine, type ProgressOutcome } from '@/lib/reviewStream';

export interface LoggedLine extends ProgressLine {
    time: string;
}

export type JobState = 'idle' | 'running' | 'done' | 'failed';

/** Starts a review analysis and collects what it reports while it runs. */
export function useReviewJob() {
    const [state, setState] = useState<JobState>('idle');
    const [lines, setLines] = useState<LoggedLine[]>([]);

    const start = useCallback(async (url: string, body?: object): Promise<ProgressOutcome> => {
        const add = (line: ProgressLine) => setLines(prev => [...prev, { ...line, time: new Date().toLocaleTimeString([], { hour12: false }) }]);
        setLines([]);
        setState('running');
        let outcome: ProgressOutcome;
        let shown: string | undefined;
        try {
            const response = await fetch(url, {
                method: 'POST',
                ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
            });
            outcome = await readProgressStream(response, line => {
                if (line.type === 'error') shown = line.msg;
                add(line);
            });
        } catch {
            outcome = { ok: false, error: 'The app could not be reached. The analysis may still be running.' };
        }
        if (!outcome.ok && outcome.error !== shown) add({ msg: outcome.error!, type: 'error' });
        setState(outcome.ok ? 'done' : 'failed');
        return outcome;
    }, []);

    const dismiss = useCallback(() => setState('idle'), []);

    return { state, lines, running: state === 'running', start, dismiss };
}
