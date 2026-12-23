'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { Badge, Button, Input, Select, Skeleton } from '@/components/ui';
import { Notice, type NoticeContent } from '@/components/scans/Notice';
import { callApi, Field, SettingsSection } from './SettingsSection';

interface Proxy {
    id: string;
    host: string;
    port: number;
    username: string | null;
    type: string;
    enabled: boolean;
    status: string;
    lastTestedAt: string | null;
}

const EMPTY = { host: '', port: '', username: '', password: '', type: 'RESIDENTIAL' };
const STATUS: Record<string, { label: string; variant: 'success' | 'destructive' | 'default' }> = {
    ACTIVE: { label: 'Working', variant: 'success' },
    DEAD: { label: 'Not working', variant: 'destructive' },
    UNTESTED: { label: 'Not tested', variant: 'default' },
};
const SHOWN = 50;

export function ProxySettings() {
    const [proxies, setProxies] = useState<Proxy[] | null>(null);
    const [useProxies, setUseProxies] = useState(false);
    const [adding, setAdding] = useState(false);
    const [form, setForm] = useState(EMPTY);
    const [showAll, setShowAll] = useState(false);
    const [busy, setBusy] = useState<'route' | 'add' | 'test' | 'delete' | null>(null);
    const [notice, setNotice] = useState<NoticeContent | null>(null);

    const load = useCallback(async () => setProxies((await callApi<{ proxies: Proxy[] }>('/api/proxies')).proxies), []);

    useEffect(() => {
        Promise.all([load(), callApi('/api/settings').then(({ settings }) => setUseProxies(settings.useSystemProxy === 'false'))])
            .catch(e => setNotice({ tone: 'error', text: e.message }));
    }, [load]);

    const run = async (what: typeof busy, task: () => Promise<string | void>) => {
        setBusy(what);
        setNotice(null);
        try {
            const text = await task();
            if (text) setNotice({ tone: 'success', text });
        } catch (e) {
            setNotice({ tone: 'error', text: e.message });
        } finally {
            setBusy(null);
            await load().catch(() => { });
        }
    };

    const chooseRoute = (proxied: boolean) => run('route', async () => {
        await callApi('/api/settings', 'POST', { key: 'useSystemProxy', value: String(!proxied) });
        setUseProxies(proxied);
    });

    const add = (e: React.FormEvent) => {
        e.preventDefault();
        run('add', async () => {
            await callApi('/api/proxies', 'POST', form);
            setForm(EMPTY);
            setAdding(false);
            return 'The proxy was added. Test it to see if it reaches Google Maps.';
        });
    };

    const test = () => run('test', async () => {
        let active = 0, dead = 0, remaining = 0;
        // The app tests a part of the list per request
        for (let round = 0; round < 20; round++) {
            const result = await callApi('/api/proxies', 'PATCH', { action: 'VALIDATE_ALL' });
            active += result.active;
            dead += result.dead;
            if (round === 0) remaining = result.remaining;
            else remaining -= result.tested;
            await load();
            if (remaining <= 0 || !result.tested) break;
        }
        return active + dead === 0 ? 'No enabled proxy to test.' : `${active} of ${active + dead} proxies work.`;
    });

    const removeAll = () => {
        if (confirm('Remove all proxies from the list?')) run('delete', async () => { await callApi('/api/proxies?id=all', 'DELETE'); });
    };

    const usable = proxies?.filter(p => p.enabled && p.status !== 'DEAD').length ?? 0;
    const shown = showAll ? proxies : proxies?.slice(0, SHOWN);

    return (
        <div className="space-y-6">
            {notice && <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>}

            <SettingsSection title="How scans connect" description="Google limits how often one address can search. Your own connection is fine for a few scans a day; large or frequent scans need proxies.">
                <fieldset disabled={busy !== null} className="grid sm:grid-cols-2 gap-3">
                    <legend className="sr-only">Connection</legend>
                    <Choice checked={!useProxies} onChange={() => chooseRoute(false)} title="My own connection" text="Fast and free." />
                    <Choice checked={useProxies} onChange={() => chooseRoute(true)} title="The proxies below" text="Every pin uses a random proxy from the list." />
                </fieldset>
                {proxies && useProxies && usable === 0 && (
                    <div className="mt-4"><Notice tone="error">The list has no usable proxy, so scans still use your own connection.</Notice></div>
                )}
                {proxies && !useProxies && proxies.length > 0 && (
                    <p className="mt-3 text-sm text-gray-600">The proxies below are not used at the moment.</p>
                )}
            </SettingsSection>

            <SettingsSection
                title={proxies ? `Proxies (${proxies.length})` : 'Proxies'}
                description={proxies && proxies.length > 0 ? `${proxies.filter(p => p.status === 'ACTIVE').length} working, ${proxies.filter(p => p.status === 'DEAD').length} not working, ${proxies.filter(p => p.status === 'UNTESTED').length} not tested` : undefined}
                actions={<>
                    <Button size="sm" onClick={() => setAdding(!adding)}><Plus size={14} /> Add</Button>
                    <Button variant="secondary" size="sm" isLoading={busy === 'test'} disabled={busy !== null || !proxies?.length} onClick={test}><ShieldCheck size={14} /> Test all</Button>
                    {proxies && proxies.length > 0 && <Button variant="ghost" size="sm" disabled={busy !== null} onClick={removeAll}><Trash2 size={14} /> Remove all</Button>}
                </>}
            >
                {adding && (
                    <form onSubmit={add} className="mb-5 p-4 bg-gray-50 border border-gray-200 rounded-lg space-y-4">
                        <div className="grid sm:grid-cols-2 gap-4">
                            <Field label="Host" htmlFor="proxy-host" hint="host, or the complete host:port:user:password from your provider">
                                <Input id="proxy-host" required autoFocus placeholder="proxy.example.com" value={form.host} onChange={e => setForm({ ...form, host: e.target.value })} />
                            </Field>
                            <Field label="Port" htmlFor="proxy-port">
                                <Input id="proxy-port" inputMode="numeric" placeholder="8080" value={form.port} onChange={e => setForm({ ...form, port: e.target.value })} />
                            </Field>
                            <Field label="User name" htmlFor="proxy-user">
                                <Input id="proxy-user" autoComplete="off" value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} />
                            </Field>
                            <Field label="Password" htmlFor="proxy-password">
                                <Input id="proxy-password" type="password" autoComplete="new-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} />
                            </Field>
                            <Field label="Kind" htmlFor="proxy-type" hint="A note for yourself. Residential proxies are blocked less often.">
                                <Select id="proxy-type" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>
                                    <option value="RESIDENTIAL">Residential</option>
                                    <option value="DATACENTER">Datacenter</option>
                                </Select>
                            </Field>
                        </div>
                        <div className="flex gap-2">
                            <Button type="submit" size="sm" isLoading={busy === 'add'}>Add proxy</Button>
                            <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>Cancel</Button>
                        </div>
                    </form>
                )}

                {!proxies ? !notice && <Skeleton className="h-24 w-full" /> : proxies.length === 0 ? (
                    <p className="py-6 text-center text-sm text-gray-600">No proxies. Add the HTTP proxy of a provider such as Bright Data, Decodo (Smartproxy), Oxylabs or IPRoyal: they show host, port, user name and password in their dashboard.</p>
                ) : (
                    <>
                        <ul className="divide-y divide-gray-100 border-y border-gray-100">
                            {shown!.map(proxy => {
                                const status = STATUS[proxy.status] ?? STATUS.UNTESTED;
                                return (
                                    <li key={proxy.id} className="py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                                        <div className="flex-1 min-w-48">
                                            <p className={`font-mono text-sm break-all ${proxy.enabled ? 'text-gray-900' : 'text-gray-400 line-through'}`}>{proxy.host}:{proxy.port}</p>
                                            <p className="text-xs text-gray-500">{[
                                                proxy.type === 'RESIDENTIAL' ? 'Residential' : 'Datacenter',
                                                proxy.username && `user ${proxy.username}`,
                                                proxy.lastTestedAt && `tested ${new Date(proxy.lastTestedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`,
                                            ].filter(Boolean).join(', ')}</p>
                                        </div>
                                        <Badge variant={status.variant}>{status.label}</Badge>
                                        <div className="flex">
                                            <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => run('route', async () => { await callApi('/api/proxies', 'PUT', { id: proxy.id, enabled: !proxy.enabled }); })}>{proxy.enabled ? 'Disable' : 'Enable'}</Button>
                                            <Button variant="ghost" size="sm" disabled={busy !== null} aria-label={`Remove ${proxy.host}`} className="hover:text-red-600 hover:bg-red-50" onClick={() => run('delete', async () => { await callApi(`/api/proxies?id=${proxy.id}`, 'DELETE'); })}><Trash2 size={14} /></Button>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                        {proxies.length > SHOWN && (
                            <Button variant="ghost" size="sm" className="mt-3" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `Show all ${proxies.length}`}</Button>
                        )}
                    </>
                )}
            </SettingsSection>
        </div>
    );
}

function Choice({ checked, onChange, title, text }: { checked: boolean; onChange: () => void; title: string; text: string }) {
    return (
        <label className={`flex items-start gap-3 p-4 rounded-lg border cursor-pointer ${checked ? 'border-blue-600 bg-blue-50/50' : 'border-gray-200 hover:bg-gray-50'}`}>
            <input type="radio" name="connection" checked={checked} onChange={onChange} className="mt-1 accent-blue-600" />
            <span>
                <span className="block text-sm font-medium text-gray-900">{title}</span>
                <span className="block text-sm text-gray-600">{text}</span>
            </span>
        </label>
    );
}
