import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export interface NoticeContent {
    tone: 'error' | 'warning' | 'success' | 'info';
    text: string;
}

const TONES = {
    error: { box: 'bg-red-50 border-red-200 text-red-800', icon: AlertTriangle },
    warning: { box: 'bg-amber-50 border-amber-200 text-amber-900', icon: AlertTriangle },
    success: { box: 'bg-green-50 border-green-200 text-green-800', icon: CheckCircle2 },
    info: { box: 'bg-blue-50 border-blue-200 text-blue-800', icon: Info },
};

export function Notice({ tone, children, onDismiss, action }: {
    tone: NoticeContent['tone'];
    children: React.ReactNode;
    onDismiss?: () => void;
    action?: React.ReactNode;
}) {
    const { box, icon: Icon } = TONES[tone];
    return (
        <div role={tone === 'error' ? 'alert' : 'status'} className={`flex flex-wrap sm:flex-nowrap items-start gap-3 rounded-lg border px-4 py-3 text-sm ${box}`}>
            <Icon size={16} className="mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0 break-words">{children}</div>
            {action && <div className="order-last basis-full pl-7 sm:order-none sm:basis-auto sm:pl-0">{action}</div>}
            {onDismiss && (
                <button type="button" onClick={onDismiss} aria-label="Dismiss message" className="shrink-0 rounded p-0.5 hover:bg-black/5">
                    <X size={14} />
                </button>
            )}
        </div>
    );
}
