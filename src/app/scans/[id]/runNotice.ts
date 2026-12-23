import type { ReportRun, ReportScan } from '@/components/scans/reportData';

/**
 * What to say above the figures when the latest run was cut short, or null. A run without a single
 * pin is not in the list of runs, and the report then shows an older one in its place.
 */
export function runNotice(
    scan: Pick<ReportScan, 'status' | 'currentRunId'>, runs: ReportRun[], activeRunId: string | null, capturedPins: number,
): { tone: 'error' | 'info'; text: string } | null {
    const failed = scan.status === 'FAILED';
    if (!failed && scan.status !== 'STOPPED') return null;
    const tone = failed ? 'error' : 'info';

    const shown = runs.find(run => run.runId === activeRunId);
    if (shown && scan.currentRunId && !runs.some(run => run.runId === scan.currentRunId)) {
        const date = new Date(shown.runAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
        return { tone, text: `The latest run ${failed ? 'failed' : 'was stopped'} before any pin was captured. You are looking at the run of ${date}.` };
    }

    // An earlier run was picked, or the pins that were not scanned already say that this one was stopped
    if (!failed || (shown && scan.currentRunId && shown.runId !== scan.currentRunId)) return null;
    return {
        tone,
        text: capturedPins === 0
            ? 'This run failed before any pin was captured.'
            : `This run failed. ${capturedPins} ${capturedPins === 1 ? 'pin was' : 'pins were'} captured before that.`,
    };
}
