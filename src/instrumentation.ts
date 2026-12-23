/** Runs once when the server starts: continue interrupted scans and start the scheduler. */
export async function register() {
    if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
        const { startScheduler } = await import('./lib/scheduler');
        startScheduler();
    }
}
