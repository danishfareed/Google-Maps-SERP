/** Desktop notifications: what the user chose in Settings, kept in this browser. */

const STORAGE_KEY = 'gbpranktracker_notifications';

export interface NotificationChoice {
    enabled: boolean;
    /** A scan has finished. */
    finished: boolean;
    /** The average position of a tracked business moved. */
    rankings: boolean;
    /** A scan failed or could not read some points. */
    problems: boolean;
}

const DEFAULTS: NotificationChoice = { enabled: false, finished: true, rankings: true, problems: true };

export function notificationsSupported(): boolean {
    return typeof window !== 'undefined' && 'Notification' in window;
}

export function loadNotificationChoice(): NotificationChoice {
    try {
        return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') };
    } catch {
        return DEFAULTS;
    }
}

export function saveNotificationChoice(choice: NotificationChoice): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(choice));
}

export function showNotification(title: string, body: string, tag: string, onClick?: () => void): void {
    if (!notificationsSupported() || Notification.permission !== 'granted') return;
    // The tag keeps two open tabs from showing the same message twice.
    const notification = new Notification(title, { body, tag, icon: '/icons/icon-192.png' });
    notification.onclick = () => {
        window.focus();
        onClick?.();
        notification.close();
    };
}
