'use client';

import { useEffect, useState } from 'react';
import { Bell, Palette, ScrollText, Settings as SettingsIcon, ShieldCheck, User, Webhook } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { BrandingSettings } from '@/components/settings/BrandingSettings';
import { GeneralSettings } from '@/components/settings/GeneralSettings';
import { NotificationSettings } from '@/components/settings/NotificationSettings';
import { ProxySettings } from '@/components/settings/ProxySettings';
import { Telemetry } from '@/components/settings/Telemetry';
import { WebhookSettings } from '@/components/settings/WebhookSettings';

const TABS = [
    { id: 'general', label: 'General', icon: User, content: GeneralSettings },
    { id: 'branding', label: 'Branding', icon: Palette, content: BrandingSettings },
    { id: 'proxies', label: 'Proxies', icon: ShieldCheck, content: ProxySettings },
    { id: 'notifications', label: 'Notifications', icon: Bell, content: NotificationSettings },
    { id: 'webhooks', label: 'Webhooks', icon: Webhook, content: WebhookSettings },
    { id: 'logs', label: 'Log', icon: ScrollText, content: Telemetry },
];

export default function SettingsPage() {
    // The tab is part of the address, so that it survives a reload and can be linked to
    const [active, setActive] = useState('general');
    useEffect(() => {
        const read = () => setActive(window.location.hash.slice(1) || 'general');
        read();
        window.addEventListener('hashchange', read);
        return () => window.removeEventListener('hashchange', read);
    }, []);

    const { content: Content, id } = TABS.find(t => t.id === active) ?? TABS[0];

    return (
        <div className="max-w-5xl mx-auto space-y-6">
            <PageHeader icon={SettingsIcon} title="Settings">Everything is stored on this computer.</PageHeader>

            <nav aria-label="Settings" className="flex flex-wrap gap-1 border-b border-gray-200 pb-2">
                {TABS.map(tab => (
                    <a
                        key={tab.id}
                        href={`#${tab.id}`}
                        aria-current={tab.id === id ? 'page' : undefined}
                        className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${tab.id === id ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-100'}`}
                    >
                        <tab.icon size={16} /> {tab.label}
                    </a>
                ))}
            </nav>

            <Content />
        </div>
    );
}
