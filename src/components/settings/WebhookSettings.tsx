'use client';

import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { Badge, Button, Input, Skeleton } from '@/components/ui';
import { Notice, type NoticeContent } from '@/components/scans/Notice';
import { callApi, Field, SettingsSection } from './SettingsSection';

interface Webhook {
    id: string;
    url: string;
    events: string[];
    enabled: boolean;
    hasSecret: boolean;
    secret: string | null;
}

const EVENTS: { id: string; label: string }[] = [
    { id: 'SCAN_COMPLETE', label: 'Scan finished' },
    { id: 'RANK_CHANGE', label: 'Rankings changed' },
    { id: 'SCAN_FAILED', label: 'Scan failed' },
    { id: 'REVIEW_COMPLETE', label: 'Reviews collected' },
];

interface Draft { id?: string; url: string; events: string[]; secret: string }
const NEW: Draft = { url: '', events: EVENTS.map(e => e.id), secret: '' };

export function WebhookSettings() {
    const [webhooks, setWebhooks] = useState<Webhook[] | null>(null);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [notice, setNotice] = useState<NoticeContent | null>(null);

    const load = useCallback(async () => setWebhooks((await callApi('/api/webhooks')).webhooks), []);
    useEffect(() => { load().catch(e => setNotice({ tone: 'error', text: e.message })); }, [load]);

    const run = async (what: string, task: () => Promise<NoticeContent | null>) => {
        setBusy(what);
        setNotice(null);
        try {
            setNotice(await task());
            await load();
        } catch (e) {
            setNotice({ tone: 'error', text: e.message });
        } finally {
            setBusy(null);
        }
    };

    const save = (e: React.FormEvent) => {
        e.preventDefault();
        run('save', async () => {
            await callApi('/api/webhooks', draft!.id ? 'PUT' : 'POST', draft!);
            setDraft(null);
            return null;
        });
    };

    const test = (webhook: Webhook) => run(`test-${webhook.id}`, async () => {
        const result = await callApi('/api/webhooks', 'PATCH', { id: webhook.id, action: 'TEST' });
        return result.success
            ? { tone: 'success', text: `The receiver accepted the test (HTTP ${result.status}, ${result.durationMs} ms).` }
            : { tone: 'error', text: `The test was not delivered: ${result.error || `HTTP ${result.status}`}` };
    });

    const remove = (webhook: Webhook) => {
        if (confirm(`Delete the webhook to ${webhook.url}?`)) run(`delete-${webhook.id}`, async () => { await callApi(`/api/webhooks?id=${webhook.id}`, 'DELETE'); return null; });
    };

    return (
        <SettingsSection
            title="Webhooks"
            description="Send events to Zapier, Make, n8n, Slack workflows or your own server, for example to fill a spreadsheet or inform a client."
            actions={<Button size="sm" onClick={() => { setDraft(NEW); setNotice(null); }}><Plus size={14} /> Add</Button>}
        >
            {notice && <div className="mb-4"><Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice></div>}

            {draft && (
                <form onSubmit={save} className="mb-5 p-4 bg-gray-50 border border-gray-200 rounded-lg space-y-4">
                    <Field label="Address" htmlFor="webhook-url" hint="Receives a POST request with JSON: event, payload and timestamp.">
                        <Input id="webhook-url" type="url" required autoFocus placeholder="https://hooks.example.com/..." value={draft.url} onChange={e => setDraft({ ...draft, url: e.target.value })} />
                    </Field>
                    <fieldset>
                        <legend className="text-sm font-medium text-gray-900 mb-1.5">Events</legend>
                        <div className="flex flex-wrap gap-x-5 gap-y-2">
                            {EVENTS.map(event => (
                                <label key={event.id} className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        className="accent-blue-600"
                                        checked={draft.events.includes(event.id)}
                                        onChange={e => setDraft({ ...draft, events: e.target.checked ? [...draft.events, event.id] : draft.events.filter(id => id !== event.id) })}
                                    />
                                    {event.label}
                                </label>
                            ))}
                        </div>
                    </fieldset>
                    <Field label="Secret (optional)" htmlFor="webhook-secret" hint="If set, the header X-Webhook-Signature holds the HMAC-SHA256 of the body, so the receiver can check where it comes from.">
                        <Input id="webhook-secret" type="password" autoComplete="new-password" value={draft.secret} onChange={e => setDraft({ ...draft, secret: e.target.value })} />
                    </Field>
                    <div className="flex gap-2">
                        <Button type="submit" size="sm" isLoading={busy === 'save'} disabled={draft.events.length === 0}>Save</Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>Cancel</Button>
                    </div>
                </form>
            )}

            {!webhooks ? !notice && <Skeleton className="h-16 w-full" /> : webhooks.length === 0 ? (
                !draft && <p className="py-6 text-center text-sm text-gray-600">No webhooks.</p>
            ) : (
                <ul className="divide-y divide-gray-100 border-y border-gray-100">
                    {webhooks.map(webhook => (
                        <li key={webhook.id} className="py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                            <div className="flex-1 min-w-48">
                                <p className="text-sm font-medium text-gray-900 break-all">{webhook.url}</p>
                                <p className="text-xs text-gray-500">{[EVENTS.filter(e => webhook.events.includes(e.id)).map(e => e.label).join(', '), webhook.hasSecret && 'signed'].filter(Boolean).join(' - ')}</p>
                            </div>
                            <Badge variant={webhook.enabled ? 'success' : 'default'}>{webhook.enabled ? 'On' : 'Off'}</Badge>
                            <div className="flex flex-wrap">
                                <Button variant="ghost" size="sm" isLoading={busy === `test-${webhook.id}`} disabled={busy !== null} onClick={() => test(webhook)}><Send size={14} /> Test</Button>
                                <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => run('toggle', async () => { await callApi('/api/webhooks', 'PUT', { id: webhook.id, enabled: !webhook.enabled }); return null; })}>{webhook.enabled ? 'Switch off' : 'Switch on'}</Button>
                                <Button variant="ghost" size="sm" disabled={busy !== null} aria-label={`Edit ${webhook.url}`} onClick={() => { setDraft({ id: webhook.id, url: webhook.url, events: webhook.events, secret: webhook.secret ?? '' }); setNotice(null); }}><Pencil size={14} /></Button>
                                <Button variant="ghost" size="sm" disabled={busy !== null} aria-label={`Delete ${webhook.url}`} className="hover:text-red-600 hover:bg-red-50" onClick={() => remove(webhook)}><Trash2 size={14} /></Button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </SettingsSection>
    );
}
