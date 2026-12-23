/** Runs once when the server starts, before it answers: update old rows, then start the scheduler. */
export async function register() {
    if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
        const { markOldFailedPins } = await import('./lib/oldFailedPins');
        await markOldFailedPins().catch(error => {
            console.error('[Start] Old failed pins could not be marked, will retry:', error instanceof Error ? error.message : error);
        });
        const { startScheduler } = await import('./lib/scheduler');
        startScheduler();
    }
}
