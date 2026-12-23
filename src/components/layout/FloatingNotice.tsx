import { X } from 'lucide-react';

/** A message card in the corner of the window. ClientLayout stacks them. */
export function FloatingNotice({ icon, title, onDismiss, children }: {
    icon: React.ReactNode;
    title: string;
    onDismiss?: () => void;
    children: React.ReactNode;
}) {
    return (
        <section role="status" aria-label={title} className="relative bg-white border border-gray-200 border-l-4 border-l-blue-600 rounded-xl shadow-2xl p-4">
            {onDismiss && (
                <button type="button" onClick={onDismiss} aria-label="Dismiss" className="absolute top-2 right-2 rounded p-1 text-gray-400 hover:text-gray-700 hover:bg-gray-100">
                    <X size={16} />
                </button>
            )}
            <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">{icon}</div>
                <div className="flex-1 min-w-0">
                    <h2 className="text-sm font-bold text-gray-900 pr-6">{title}</h2>
                    <div className="mt-0.5 text-xs text-gray-600 leading-relaxed">{children}</div>
                </div>
            </div>
        </section>
    );
}
