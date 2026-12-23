'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { Notice } from '@/components/scans/Notice';
import { loadNotificationChoice, notificationsSupported, saveNotificationChoice, showNotification, type NotificationChoice } from '@/components/layout/notifications';
import { SettingsSection, Toggle } from './SettingsSection';

export function NotificationSettings() {
    const [choice, setChoice] = useState<NotificationChoice | null>(null);
    const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
    const [tested, setTested] = useState(false);

    useEffect(() => {
        setChoice(loadNotificationChoice());
        setPermission(notificationsSupported() ? Notification.permission : 'unsupported');
    }, []);

    const change = (changes: Partial<NotificationChoice>) => {
        const next = { ...choice!, ...changes };
        saveNotificationChoice(next);
        setChoice(next);
    };

    const switchOn = async (enabled: boolean) => {
        if (enabled && Notification.permission !== 'granted') {
            const answer = await Notification.requestPermission();
            setPermission(answer);
            if (answer !== 'granted') return;
        }
        change({ enabled });
    };

    if (!choice) return null;
    const active = choice.enabled && permission === 'granted';

    return (
        <SettingsSection title="Desktop notifications" description="Shown by your system while the app is open, also when its window is in the background. Everything is listed under Alerts on the dashboard as well.">
            {permission === 'unsupported' && <Notice tone="info">This browser does not support notifications.</Notice>}
            {permission === 'denied' && <Notice tone="error">Notifications are blocked for this app. Allow them in the settings of your browser or system, then reload.</Notice>}
            <div className="divide-y divide-gray-100 max-w-2xl">
                <Toggle label="Show notifications" checked={active} disabled={permission === 'unsupported' || permission === 'denied'} onChange={switchOn} />
                <Toggle label="A scan has finished" checked={choice.finished} disabled={!active} onChange={finished => change({ finished })} />
                <Toggle label="Rankings changed" description="The average position of a tracked business moved since the run before." checked={choice.rankings} disabled={!active} onChange={rankings => change({ rankings })} />
                <Toggle label="Problems" description="A scan failed or could not read all pins." checked={choice.problems} disabled={!active} onChange={problems => change({ problems })} />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button variant="secondary" size="sm" disabled={!active} onClick={() => { showNotification('GBP Rank Tracker', 'Notifications work.', `test-${Date.now()}`); setTested(true); }}>Send a test</Button>
                {tested && <span className="text-sm text-gray-600">Sent. If nothing appears, check the notification settings and focus mode of your system.</span>}
            </div>
        </SettingsSection>
    );
}
