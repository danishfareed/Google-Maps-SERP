'use client';

import { useState } from 'react';
import { ExternalLink, Search, Wrench } from 'lucide-react';
import { Button, Card, Input } from '@/components/ui';
import { PageHeader } from '@/components/layout/PageHeader';
import { CopyButton } from '@/components/scans/CopyButton';
import { Notice } from '@/components/scans/Notice';
import { cidToMapsUrl, extractCidFromUrl, extractPlaceIdFromUrl, generateReviewLink } from '@/lib/analysis';

interface Business {
    name?: string;
    address?: string;
    category?: string;
    placeId?: string;
    cid?: string;
}

/** The ids that the input already contains. */
function readIds(input: string): Business | null {
    const placeId = extractPlaceIdFromUrl(input) ?? undefined;
    const cid = extractCidFromUrl(input) ?? input.match(/^\d{16,20}$/)?.[0];
    return placeId || cid ? { placeId, cid } : null;
}

export default function ToolsPage() {
    const [input, setInput] = useState('');
    const [found, setFound] = useState<Business[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [searching, setSearching] = useState(false);

    const find = async (e: React.FormEvent) => {
        e.preventDefault();
        const text = input.trim();
        setError(null);

        const direct = readIds(text);
        setFound(direct && [direct]);
        if (direct?.placeId) return;

        setSearching(true);
        try {
            const res = await fetch('/api/scans/lookup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(/^https?:|\w\.\w+\//.test(text) || direct ? { url: text } : { query: text }),
            });
            const data = await res.json();
            const businesses: Business[] = data.business ? [data.business] : data.results ?? [];
            if (businesses.length > 0) setFound(businesses);
            else if (!direct) setError((!res.ok && data.error) || 'No business was found. Check the link or name, or add the city to the search.');
        } catch {
            if (!direct) setError('The app did not answer. Please try again.');
        } finally {
            setSearching(false);
        }
    };

    return (
        <div className="max-w-4xl mx-auto space-y-6">
            <PageHeader icon={Wrench} title="Power Tools">Get the review link, Place ID and CID of any business on Google Maps.</PageHeader>

            <Card noPadding className="p-4 sm:p-6">
                <form onSubmit={find}>
                    <label htmlFor="business" className="block font-bold text-gray-900 mb-2">Which business?</label>
                    <div className="flex flex-col sm:flex-row gap-2">
                        <div className="flex-1 min-w-0">
                            <Input
                                id="business"
                                icon={<Search size={16} />}
                                placeholder="Google Maps link, name and city, Place ID or CID"
                                value={input}
                                onChange={e => setInput(e.target.value)}
                                maxLength={4000}
                            />
                        </div>
                        <Button type="submit" isLoading={searching} disabled={!input.trim()}>{searching ? 'Searching Google Maps' : 'Find'}</Button>
                    </div>
                    <p className="mt-2 text-xs text-gray-500">Short links from the Share button (maps.app.goo.gl) work as well. A search on Google Maps takes a few seconds.</p>
                </form>
            </Card>

            <div aria-live="polite" className="space-y-4">
                {error && <Notice tone="error">{error}</Notice>}
                {found && found.length > 1 && <p className="text-sm text-gray-600">{found.length} businesses match. Compare the address to pick the right one.</p>}
                {found?.map((business, i) => <BusinessIds key={business.placeId ?? business.cid ?? i} business={business} />)}
            </div>

            <div className="grid md:grid-cols-3 gap-4 text-sm">
                <About title="Review link">Opens the review form of the business directly. Send it to customers by e-mail, print it as a QR code or put it on the website.</About>
                <About title="Place ID">Text such as ChIJ... that names a place in Google&apos;s APIs. Google can change it, for example after a move.</About>
                <About title="CID">The number of a business profile. It stays the same, so scans use it to recognize the tracked business.</About>
            </div>
        </div>
    );
}

function BusinessIds({ business: { name, address, category, placeId, cid } }: { business: Business }) {
    return (
        <Card noPadding className="p-4 sm:p-6">
            {name && (
                <div className="mb-4">
                    <h2 className="font-bold text-gray-900">{name}</h2>
                    <p className="text-sm text-gray-600">{[category, address].filter(Boolean).join(' - ')}</p>
                </div>
            )}
            <dl className="space-y-4">
                {placeId && <IdRow label="Review link" value={generateReviewLink(placeId)} href={generateReviewLink(placeId)} />}
                {placeId && <IdRow label="Place ID" value={placeId} />}
                {cid && <IdRow label="CID" value={cid} />}
                {cid && <IdRow label="Maps link" value={cidToMapsUrl(cid)} href={cidToMapsUrl(cid)} />}
            </dl>
            {!placeId && <p className="mt-4 text-sm text-gray-600">Google did not return a Place ID, which the review link needs.</p>}
        </Card>
    );
}

function IdRow({ label, value, href }: { label: string; value: string; href?: string }) {
    return (
        <div className="grid sm:grid-cols-[7rem_minmax(0,1fr)_auto] gap-x-4 gap-y-1 items-center">
            <dt className="text-sm font-medium text-gray-600">{label}</dt>
            <dd className="font-mono text-sm text-gray-900 break-all">{value}</dd>
            <dd className="flex gap-2">
                <CopyButton text={value}>Copy</CopyButton>
                {href && (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 px-2 py-1 bg-white border border-gray-300 rounded-md text-xs font-medium text-gray-700 hover:bg-gray-50">
                        <ExternalLink size={11} /> Open
                    </a>
                )}
            </dd>
        </div>
    );
}

function About({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <div>
            <h3 className="font-bold text-gray-900 mb-1">{title}</h3>
            <p className="text-gray-600">{children}</p>
        </div>
    );
}
