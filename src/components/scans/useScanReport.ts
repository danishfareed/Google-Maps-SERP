import { useCallback, useEffect, useRef, useState } from 'react';
import { isActive, type ReportRun, type ReportScan } from './reportData';
import { usePolling } from './usePolling';

interface ReportData {
    scan: ReportScan;
    runs: ReportRun[];
    /** The run the results belong to. */
    activeRunId: string | null;
}

/**
 * Loads one run of a scan and follows it while it is in progress. Only the latest request counts,
 * so a slow answer for one run never replaces another the user has switched to.
 */
export function useScanReport(scanId: string) {
    const [data, setData] = useState<ReportData | null>(null);
    const [problem, setProblem] = useState<'not_found' | 'unreachable' | null>(null);
    const [switching, setSwitching] = useState(false);
    const requestedRun = useRef<string | null>(null); // null follows the current run
    const request = useRef<AbortController | null>(null);

    const load = useCallback(async () => {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        const query = requestedRun.current ? `?runId=${encodeURIComponent(requestedRun.current)}` : '';
        try {
            const res = await fetch(`/api/scans/${encodeURIComponent(scanId)}${query}`, { signal: controller.signal });
            const body = res.ok ? await res.json() : null;
            if (controller.signal.aborted) return;
            if (body?.scan) {
                setData({ scan: body.scan, runs: body.runs ?? [], activeRunId: body.activeRunId ?? null });
                setProblem(null);
            } else {
                setProblem(res.status === 404 ? 'not_found' : 'unreachable');
            }
        } catch {
            if (!controller.signal.aborted) setProblem('unreachable');
        } finally {
            if (request.current === controller) setSwitching(false);
        }
    }, [scanId]);

    useEffect(() => {
        load();
        return () => request.current?.abort();
    }, [load]);

    const showRun = useCallback((runId: string | null) => {
        requestedRun.current = runId;
        setSwitching(true);
        return load();
    }, [load]);

    usePolling(load, 5000, Boolean(data && isActive(data.scan.status) && problem !== 'not_found'));

    return { data, problem, switching, reload: load, showRun };
}
