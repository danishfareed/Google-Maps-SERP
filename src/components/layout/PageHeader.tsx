import type { LucideIcon } from 'lucide-react';

/** Title of a page, with its main actions on the right. */
export function PageHeader({ icon: Icon, title, children, actions }: {
    icon: LucideIcon;
    title: string;
    children: React.ReactNode;
    actions?: React.ReactNode;
}) {
    return (
        <header className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
                <div className="flex items-center gap-3 mb-2">
                    <div className="w-10 h-10 shrink-0 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-lg shadow-blue-500/20">
                        <Icon size={20} />
                    </div>
                    <h1 className="text-2xl font-black text-gray-900 uppercase tracking-tight">{title}</h1>
                </div>
                <p className="text-sm text-gray-600">{children}</p>
            </div>
            {actions && <div className="flex flex-wrap gap-3">{actions}</div>}
        </header>
    );
}
