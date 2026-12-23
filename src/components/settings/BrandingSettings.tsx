'use client';

import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { Button, Input, Skeleton } from '@/components/ui';
import { Notice, type NoticeContent } from '@/components/scans/Notice';
import { BRANDING_CHANGED } from '@/components/layout/useBranding';
import { DEFAULT_BRANDING, toBranding, type Branding } from '@/lib/branding';
import { callApi, Field, SettingsSection } from './SettingsSection';

const LOGO_WIDTH = 600;
const LOGO_HEIGHT = 200;

/** Any picture the browser can show, as a PNG small enough for the settings and for PDF files. */
async function toLogo(file: File): Promise<string> {
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        // Vector pictures may come without a size
        const width = image.naturalWidth || LOGO_WIDTH;
        const height = image.naturalHeight || LOGO_HEIGHT;
        const scale = Math.min(LOGO_WIDTH / width, LOGO_HEIGHT / height, file.type === 'image/svg+xml' ? Infinity : 1);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png');
    } finally {
        URL.revokeObjectURL(url);
    }
}

export function BrandingSettings() {
    const [branding, setBranding] = useState<Branding | null>(null);
    const [notice, setNotice] = useState<NoticeContent | null>(null);
    const [saving, setSaving] = useState(false);
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => {
        callApi('/api/settings/whitelabel')
            .then(({ settings }) => setBranding(toBranding(settings)))
            .catch(e => setNotice({ tone: 'error', text: e.message }));
    }, []);

    const change = (changes: Partial<Branding>) => {
        setBranding(prev => prev && { ...prev, ...changes });
        setNotice(null);
    };

    const chooseLogo = async (file: File | undefined) => {
        if (!file) return;
        try {
            change({ logo: await toLogo(file) });
        } catch {
            setNotice({ tone: 'error', text: 'This file is not a picture that can be used as a logo. Try a PNG or JPEG.' });
        }
    };

    const save = async (next: Branding) => {
        setSaving(true);
        try {
            const { settings } = await callApi('/api/settings/whitelabel', 'PUT', {
                company_name: next.companyName, logo_url: next.logo, brand_color: next.color, support_email: next.supportEmail,
            });
            setBranding(toBranding(settings));
            setNotice({ tone: 'success', text: 'Saved.' });
            window.dispatchEvent(new Event(BRANDING_CHANGED));
        } catch (e) {
            setNotice({ tone: 'error', text: e.message });
        } finally {
            setSaving(false);
        }
    };

    return (
        <SettingsSection title="Branding" description="Put the name and logo of your agency on this app and on the PDF reports you send to clients.">
            {!branding ? !notice && <Skeleton className="h-40 w-full" /> : (
                <form className="space-y-5 max-w-lg" onSubmit={e => { e.preventDefault(); save(branding); }}>
                    <Field label="Company name" htmlFor="company-name">
                        <Input id="company-name" value={branding.companyName} maxLength={60} placeholder={DEFAULT_BRANDING.companyName} onChange={e => change({ companyName: e.target.value })} />
                    </Field>
                    <Field label="Logo" htmlFor="logo" hint="PNG, JPEG or SVG. A wide logo on a transparent or white background works best.">
                        <div className="flex flex-wrap items-center gap-3">
                            {branding.logo && <img src={branding.logo} alt="Current logo" className="h-12 max-w-48 object-contain border border-gray-200 rounded-lg p-1.5 bg-white" />}
                            <input ref={fileInput} id="logo" type="file" accept="image/*" className="sr-only" tabIndex={-1} onChange={e => { chooseLogo(e.target.files?.[0]); e.target.value = ''; }} />
                            <Button type="button" variant="secondary" size="sm" onClick={() => fileInput.current?.click()}><ImagePlus size={14} /> {branding.logo ? 'Replace' : 'Choose a picture'}</Button>
                            {branding.logo && <Button type="button" variant="ghost" size="sm" onClick={() => change({ logo: '' })}><Trash2 size={14} /> Remove</Button>}
                        </div>
                    </Field>
                    <Field label="Report color" htmlFor="brand-color" hint="Used for the title bar and headings of PDF reports.">
                        <div className="flex items-center gap-3">
                            <input id="brand-color" type="color" value={branding.color} onChange={e => change({ color: e.target.value })} className="w-14 h-10 p-1 rounded-lg border border-gray-300 bg-white cursor-pointer" />
                            <span className="font-mono text-sm text-gray-700">{branding.color}</span>
                        </div>
                    </Field>
                    <Field label="Contact e-mail" htmlFor="support-email" hint="Printed at the bottom of PDF reports. Leave it empty to print none.">
                        <Input id="support-email" type="email" value={branding.supportEmail} maxLength={200} placeholder="hello@agency.com" onChange={e => change({ supportEmail: e.target.value })} />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                        <Button type="submit" isLoading={saving}>Save</Button>
                        <Button type="button" variant="ghost" disabled={saving} onClick={() => { if (confirm('Go back to the original name, logo and color?')) save(DEFAULT_BRANDING); }}>Reset</Button>
                    </div>
                </form>
            )}
            {notice && <div className="mt-4 max-w-lg"><Notice tone={notice.tone}>{notice.text}</Notice></div>}
        </SettingsSection>
    );
}
