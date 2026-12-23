import { Card } from '@/components/ui';

export function SettingsSection({ title, description, actions, children }: {
    title: string;
    description?: React.ReactNode;
    actions?: React.ReactNode;
    children: React.ReactNode;
}) {
    return (
        <Card noPadding className="p-4 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-5">
                <div>
                    <h2 className="text-lg font-bold text-gray-900">{title}</h2>
                    {description && <p className="mt-1 text-sm text-gray-600 max-w-2xl">{description}</p>}
                </div>
                {actions && <div className="flex flex-wrap gap-2 shrink-0">{actions}</div>}
            </div>
            {children}
        </Card>
    );
}

export function Field({ label, hint, htmlFor, children }: { label: string; hint?: React.ReactNode; htmlFor: string; children: React.ReactNode }) {
    return (
        <div>
            <label htmlFor={htmlFor} className="block text-sm font-medium text-gray-900 mb-1.5">{label}</label>
            {children}
            {hint && <p className="mt-1.5 text-xs text-gray-500">{hint}</p>}
        </div>
    );
}

export function Toggle({ label, description, checked, disabled, onChange }: {
    label: string;
    description?: string;
    checked: boolean;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
}) {
    return (
        <label className={`flex items-start justify-between gap-4 py-3 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
            <span>
                <span className="block text-sm font-medium text-gray-900">{label}</span>
                {description && <span className="block text-sm text-gray-600">{description}</span>}
            </span>
            <span className="relative shrink-0 mt-0.5">
                <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
                <span className="block w-10 h-6 rounded-full bg-gray-300 peer-checked:bg-blue-600 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 transition-colors" />
                <span className="absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
            </span>
        </label>
    );
}

/** Calls an API of the app. Resolves with the answer, rejects with a message for the user. */
export async function callApi<T = any>(url: string, method = 'GET', body?: object): Promise<T> {
    let res: Response;
    try {
        res = await fetch(url, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
    } catch {
        throw new Error('The app did not answer. Please try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `The request failed (HTTP ${res.status}).`);
    return data;
}
