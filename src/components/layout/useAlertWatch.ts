import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { loadNotificationChoice, showNotification } from './notifications';

const POLL_MS = 30_000;
/** Sent by whoever changes alerts, so that the count is right at once. */
export const ALERTS_CHANGED = 'alerts-changed';

interface Alert {
    id: string;
    type: string;
    message: string;
    scanId: string;
}

const TITLES: Record<string, string> = {
    RANK_UP: 'Rankings improved',
    RANK_DOWN: 'Rankings dropped',
    SCAN_ERROR: 'Problem with a scan',
};
const BUSY = ['RUNNING', 'PENDING'];

/**
 * Watches for new alerts and finished scans while the app is open. Returns the
 * number of unread alerts and shows desktop notifications if they are switched on.
 */
export function useAlertWatch(): number {
    const router = useRouter();
    const [unread, setUnread] = useState(0);
    /** Null until the first answer: what is there at the start is not news. */
    const knownAlerts = useRef<Set<string> | null>(null);
    const busyScans = useRef<Set<string>>(new Set());

    const check = useCallback(async () => {
        const choice = loadNotificationChoice();
        try {
            const res = await fetch('/api/alerts');
            if (!res.ok) return;
            const { alerts, unreadCount }: { alerts: Alert[]; unreadCount: number } = await res.json();
            setUnread(unreadCount);

            const fresh = knownAlerts.current ? alerts.filter(a => !knownAlerts.current!.has(a.id)) : [];
            knownAlerts.current = new Set(alerts.map(a => a.id));
            if (!choice.enabled) return;

            for (const alert of fresh) {
                if (!(alert.type === 'SCAN_ERROR' ? choice.problems : choice.rankings)) continue;
                showNotification(TITLES[alert.type] ?? 'Alert', alert.message.slice(0, 200), alert.id, () => router.push(`/scans/${alert.scanId}`));
            }

            if (!choice.finished) return;
            const scansRes = await fetch('/api/scans');
            if (!scansRes.ok) return;
            const { scans }: { scans: { id: string; keyword: string; status: string }[] } = await scansRes.json();
            for (const scan of scans) {
                if (scan.status === 'COMPLETED' && busyScans.current.has(scan.id)) {
                    showNotification('Scan finished', scan.keyword, `finished-${scan.id}`, () => router.push(`/scans/${scan.id}`));
                }
            }
            busyScans.current = new Set(scans.filter(s => BUSY.includes(s.status)).map(s => s.id));
        } catch { /* the next round tries again */ }
    }, [router]);

    useEffect(() => {
        // Runs while the window is hidden as well: that is when notifications matter.
        check();
        const timer = setInterval(check, POLL_MS);
        window.addEventListener(ALERTS_CHANGED, check);
        return () => {
            clearInterval(timer);
            window.removeEventListener(ALERTS_CHANGED, check);
        };
    }, [check]);

    return unread;
}
