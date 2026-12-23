/** Every execution of a scan has its own id, which also records when it started. */
export function createRunId(): string {
    return `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Start time encoded in a run id, or null for ids from older versions. */
export function runStartedAt(runId: string | null | undefined): Date | null {
    const ms = Number(runId?.match(/^run-(\d{12,14})-/)?.[1]);
    return ms ? new Date(ms) : null;
}
