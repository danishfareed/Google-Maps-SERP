'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu } from 'lucide-react';
import { Logo, Sidebar } from './Sidebar';
import { PageTransition } from './PageTransition';
import { UpdateNotifier } from './UpdateNotifier';
import { BrowserNotifier } from './BrowserNotifier';
import { useAlertWatch } from './useAlertWatch';
import { useBranding } from './useBranding';

const COLLAPSED_KEY = 'sidebar_collapsed';

export function ClientLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const branding = useBranding();
    const unreadAlerts = useAlertWatch();
    const [collapsed, setCollapsed] = useState(true);
    /** On small screens the sidebar is a drawer. */
    const [menuOpen, setMenuOpen] = useState(false);

    useEffect(() => {
        const load = () => setCollapsed(localStorage.getItem(COLLAPSED_KEY) !== 'false');
        load();
        window.addEventListener('storage', load); // changed in another tab
        return () => window.removeEventListener('storage', load);
    }, []);

    useEffect(() => setMenuOpen(false), [pathname]);

    useEffect(() => {
        if (!menuOpen) return;
        const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [menuOpen]);

    const toggleCollapsed = () => {
        localStorage.setItem(COLLAPSED_KEY, String(!collapsed));
        setCollapsed(!collapsed);
    };

    return (
        <>
            <div className="md:hidden sticky top-0 z-40 flex items-center gap-3 h-14 px-4 bg-white border-b border-gray-200 print:hidden">
                <button type="button" onClick={() => setMenuOpen(true)} aria-label="Open menu" aria-expanded={menuOpen} className="relative -ml-2 p-2 rounded-lg text-gray-600 hover:bg-gray-100">
                    <Menu size={20} />
                    {unreadAlerts > 0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-600" />}
                </button>
                <Link href="/" className="flex items-center gap-2 min-w-0">
                    <Logo src={branding.logo} />
                    <span className="font-bold text-gray-900 truncate">{branding.companyName}</span>
                </Link>
            </div>

            {menuOpen && <div onClick={() => setMenuOpen(false)} className="md:hidden fixed inset-0 z-40 bg-gray-900/40 print:hidden" />}
            <Sidebar
                branding={branding}
                unreadAlerts={unreadAlerts}
                collapsed={collapsed}
                onToggleCollapsed={toggleCollapsed}
                menuOpen={menuOpen}
                onCloseMenu={() => setMenuOpen(false)}
            />

            <main className={`transition-[margin] duration-300 ease-in-out min-h-screen min-w-0 p-4 sm:p-6 md:p-8 ${collapsed ? 'md:ml-20' : 'md:ml-64'} print:m-0 print:p-0`}>
                <PageTransition>
                    {children}
                </PageTransition>

                <footer className="mt-20 py-6 border-t border-gray-200/60 text-center print:hidden">
                    <p className="text-xs text-gray-500 font-medium">
                        Powered by <a href="https://vdesignu.com" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:text-blue-700 font-bold transition-colors">vdesignu.com</a>
                    </p>
                </footer>
            </main>

            <div className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-[9999] space-y-3 print:hidden">
                <BrowserNotifier />
                <UpdateNotifier />
            </div>
        </>
    );
}
