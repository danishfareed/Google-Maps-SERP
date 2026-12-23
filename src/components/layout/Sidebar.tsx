'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
    LayoutDashboard,
    Settings,
    Plus,
    TrendingUp,
    MapPin,
    BarChart3,
    Calendar,
    ChevronRight,
    PanelLeftClose,
    HelpCircle,
    Wrench,
    MessageSquareText,
    X
} from 'lucide-react';
import { Button } from '@/components/ui';
import type { Branding } from '@/lib/branding';
import { DEFAULT_USER_NAME, loadUserName, USER_NAME_CHANGED } from './userName';

const navItems = [
    { href: '/', icon: LayoutDashboard, label: 'Dashboard' },
    { href: '/scans', icon: MapPin, label: 'Rank Tracker' },
    { href: '/reviews', icon: MessageSquareText, label: 'Review Intel' },
    { href: '/tools', icon: Wrench, label: 'Power Tools' },
    { href: '/schedules', icon: Calendar, label: 'Schedules' },
    { href: '/reports', icon: BarChart3, label: 'Reports' },
    { href: '/settings', icon: Settings, label: 'Settings' },
    { href: '/help', icon: HelpCircle, label: 'Help & Docs' },
];

export function Logo({ src }: { src: string }) {
    if (src) return <img src={src} alt="" className="h-8 max-w-24 object-contain shrink-0" />;
    return (
        <span className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center text-white shadow-sm shadow-blue-200 shrink-0">
            <TrendingUp size={18} />
        </span>
    );
}

/** Names an icon while the sidebar shows icons only. */
function Tooltip({ children }: { children: React.ReactNode }) {
    return (
        <span aria-hidden className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-2 py-1 bg-gray-900 text-white text-xs font-semibold rounded shadow-lg whitespace-nowrap z-[100] hidden group-hover:block group-focus-visible:block">
            {children}
        </span>
    );
}

interface SidebarProps {
    branding: Branding;
    unreadAlerts: number;
    collapsed: boolean;
    onToggleCollapsed: () => void;
    menuOpen: boolean;
    onCloseMenu: () => void;
}

export function Sidebar({ branding, unreadAlerts, collapsed, onToggleCollapsed, menuOpen, onCloseMenu }: SidebarProps) {
    const pathname = usePathname();
    const [userName, setUserName] = useState(DEFAULT_USER_NAME);
    /** Icons only. The drawer on small screens always shows the names. */
    const compact = collapsed && !menuOpen;

    useEffect(() => {
        const load = () => setUserName(loadUserName());
        load();
        window.addEventListener(USER_NAME_CHANGED, load);
        return () => window.removeEventListener(USER_NAME_CHANGED, load);
    }, []);

    return (
        <aside
            className={`
                sidebar-bg fixed top-0 left-0 h-dvh flex flex-col z-50 transition-all duration-300 ease-in-out print:hidden
                ${compact ? 'w-20' : 'w-64'}
                ${menuOpen ? 'visible' : 'max-md:invisible max-md:-translate-x-full'}
            `}
        >
            {/* Logo Area */}
            <div className={`p-5 border-b border-gray-100 flex items-center gap-2 ${compact ? 'justify-center' : 'justify-between'}`}>
                <Link href="/" aria-label={compact ? branding.companyName : undefined} className="flex items-center gap-2 min-w-0">
                    {compact && branding.logo ? <img src={branding.logo} alt="" className="h-8 max-w-12 object-contain" /> : <Logo src={branding.logo} />}
                    {!compact && (
                        <span className="text-base font-bold text-gray-900 tracking-tight leading-tight line-clamp-2 break-words">
                            {branding.companyName}
                        </span>
                    )}
                </Link>
                {menuOpen ? (
                    <button type="button" onClick={onCloseMenu} aria-label="Close menu" className="md:hidden p-1.5 hover:bg-gray-100 rounded-md text-gray-500">
                        <X size={18} />
                    </button>
                ) : compact ? (
                    <button type="button" onClick={onToggleCollapsed} aria-label="Expand sidebar" className="absolute -right-3 top-6 w-6 h-6 bg-white border border-gray-200 rounded-full flex items-center justify-center text-gray-500 shadow-sm hover:text-blue-600 z-50">
                        <ChevronRight size={14} />
                    </button>
                ) : (
                    <button type="button" onClick={onToggleCollapsed} aria-label="Collapse sidebar" className="p-1.5 hover:bg-gray-100 rounded-md text-gray-500">
                        <PanelLeftClose size={16} />
                    </button>
                )}
            </div>

            {/* Primary Navigation. Scrolling would cut off the tooltips of the compact form. */}
            <nav aria-label="Main" className={`flex-1 min-h-0 py-5 space-y-1 ${compact ? 'px-2' : 'px-4 overflow-y-auto'}`}>
                <Button asChild className={`group relative w-full mb-5 ${compact ? 'px-0' : 'px-4'}`}>
                    <Link href="/scans/new" aria-label={compact ? 'New Report' : undefined}>
                        <Plus className="w-4 h-4 shrink-0" />
                        {compact ? <Tooltip>New Report</Tooltip> : 'New Report'}
                    </Link>
                </Button>

                {navItems.map(({ href, icon: Icon, label }) => {
                    const isActive = pathname === href || (href !== '/' && pathname.startsWith(href));
                    const unread = href === '/' ? unreadAlerts : 0;
                    const name = unread > 0 ? `${label}, ${unread} new ${unread === 1 ? 'alert' : 'alerts'}` : label;
                    return (
                        <Link
                            key={href}
                            href={href}
                            aria-label={compact || unread > 0 ? name : undefined}
                            aria-current={isActive ? 'page' : undefined}
                            className={`
                                group relative flex items-center gap-3 py-2.5 rounded-lg transition-colors text-sm font-medium
                                focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500
                                ${compact ? 'justify-center px-0' : 'px-3'}
                                ${isActive ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}
                            `}
                        >
                            <Icon className={`w-5 h-5 shrink-0 ${isActive ? 'text-blue-600' : 'text-gray-400 group-hover:text-gray-500'}`} />
                            {!compact && <span>{label}</span>}
                            {unread > 0 && (compact
                                ? <span className="absolute top-1.5 right-4 w-2 h-2 rounded-full bg-red-600" />
                                : <span className="ml-auto min-w-5 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[11px] font-bold text-center">{unread > 99 ? '99+' : unread}</span>
                            )}
                            {compact && <Tooltip>{name}</Tooltip>}
                        </Link>
                    );
                })}
            </nav>

            {/* Footer / User Profile */}
            <Link href="/settings" title={`${userName}, version ${process.env.NEXT_PUBLIC_APP_VERSION}`} className={`p-4 border-t border-gray-100 bg-gray-50/50 hover:bg-gray-100/70 flex items-center gap-3 ${compact ? 'justify-center' : ''}`}>
                <span className="w-9 h-9 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-xs font-bold border border-blue-200 shrink-0 uppercase">
                    {userName.split(/\s+/).map(n => n[0]).join('').slice(0, 2)}
                </span>
                {!compact && (
                    <span className="min-w-0">
                        <span className="block text-sm font-medium text-gray-900 truncate">{userName}</span>
                        <span className="block text-xs text-gray-500">Version {process.env.NEXT_PUBLIC_APP_VERSION}</span>
                    </span>
                )}
            </Link>
        </aside>
    );
}
