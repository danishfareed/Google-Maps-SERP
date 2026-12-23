/** Reads the progress events that a review analysis streams while it runs. */

export interface ProgressLine {
    msg: string;
    type: 'info' | 'error' | 'success';
}

export interface ProgressOutcome {
    ok: boolean;
    /** The saved analysis, when the run finished. */
    result?: { id: string; collectedReviews?: number; totalReviews?: number };
    error?: string;
}

/**
 * Passes every message to `onLine` and reports how the run ended. Events can be split
 * across network chunks anywhere, even inside a character.
 */
export async function readProgressStream(response: Response, onLine: (line: ProgressLine) => void): Promise<ProgressOutcome> {
    if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
        const body = await response.json().catch(() => null);
        return { ok: false, error: body?.error || `The server answered with an error (${response.status}).` };
    }

    const outcome: ProgressOutcome = { ok: false };
    const handle = (event: string) => {
        const data = event.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
        if (!data) return;
        let parsed: any;
        try { parsed = JSON.parse(data); } catch { return; }
        if (parsed.type === 'complete') {
            outcome.ok = true;
            outcome.result = parsed.result;
        } else if (parsed.msg) {
            const type = parsed.type === 'error' || parsed.type === 'success' ? parsed.type : 'info';
            if (type === 'error') outcome.error = parsed.msg;
            onLine({ msg: parsed.msg, type });
        }
    };

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = done ? '' : events.pop()!;
        events.forEach(handle);
        if (done) break;
    }

    if (outcome.ok) outcome.error = undefined;
    else outcome.error ??= 'The connection ended before the analysis finished. It may still be running.';
    return outcome;
}
