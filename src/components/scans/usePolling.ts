import { useEffect, useRef } from 'react';

/**
 * Calls `task` every `intervalMs` while `active`. It waits for one call to finish before planning
 * the next, stops while the window is hidden and catches up as soon as it is visible again.
 */
export function usePolling(task: () => Promise<unknown>, intervalMs: number, active: boolean) {
    const taskRef = useRef(task);
    useEffect(() => { taskRef.current = task; });

    useEffect(() => {
        if (!active) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let stopped = false;
        let running = false;

        const plan = () => {
            clearTimeout(timer);
            if (!stopped && !document.hidden) timer = setTimeout(run, intervalMs);
        };
        const run = async () => {
            if (running) return;
            running = true;
            try {
                await taskRef.current();
            } finally {
                running = false;
                plan();
            }
        };
        const onVisibilityChange = () => {
            clearTimeout(timer);
            if (!document.hidden) run();
        };

        plan();
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            stopped = true;
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, [intervalMs, active]);
}
