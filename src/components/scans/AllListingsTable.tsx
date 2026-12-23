'use client';

import { Fragment, useMemo, useState } from 'react';
import { Badge, Button, Input, Select } from '@/components/ui';
import {
    ArrowUpDown, ArrowUp, ArrowDown, Search,
    Star, Phone, Globe, MapPin, ChevronDown, ChevronUp, Map as MapIcon
} from 'lucide-react';
import { cidToMapsUrl, generateReviewLink } from '@/lib/analysis';
import type { MarketBusiness } from '@/lib/marketAnalysis';
import { CopyButton } from './CopyButton';

type SortField = 'label' | 'coverage' | 'top3Points' | 'avgRank' | 'visibility' | 'rating' | 'reviews' | 'profileCompleteness';
type ListingFilter = 'all' | 'top3' | 'top10' | 'rating' | 'website' | 'noWebsite' | 'phone';

const COLUMNS: Array<{ field: SortField; title: string; hint?: string; align?: string }> = [
    { field: 'label', title: 'Business', align: 'text-left' },
    { field: 'coverage', title: 'Found At', hint: 'Share of the captured pins where the business is listed' },
    { field: 'top3Points', title: 'Top 3', hint: 'Pins where the business is in the top 3' },
    { field: 'avgRank', title: 'Avg Rank', hint: 'Average position where the business is listed, with its best and worst' },
    { field: 'visibility', title: 'Visibility', hint: 'Click-weighted visibility: 100 is first place at every pin' },
    { field: 'rating', title: 'Rating' },
    { field: 'reviews', title: 'Reviews' },
    { field: 'profileCompleteness', title: 'Profile', hint: 'Profile score' },
];

/** A low position is good and names read from A; everything else starts with the largest value. */
const ASCENDING_FIRST: SortField[] = ['label', 'avgRank'];

const FILTERS: Record<ListingFilter, (b: MarketBusiness) => boolean> = {
    all: () => true,
    top3: b => b.top3Points > 0,
    top10: b => b.top10Points > 0,
    rating: b => b.rating !== undefined,
    website: b => Boolean(b.website),
    noWebsite: b => !b.website,
    phone: b => Boolean(b.phone),
};

export function sortBusinesses(businesses: MarketBusiness[], field: SortField, ascending: boolean): MarketBusiness[] {
    const direction = ascending ? 1 : -1;
    return [...businesses].sort((a, b) => {
        const [x, y] = [a[field], b[field]];
        // Unknown values go last whichever way the column is sorted
        if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
        const order = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number);
        return order !== 0 ? order * direction : b.coverage - a.coverage || a.avgRank - b.avgRank;
    });
}

interface AllListingsTableProps {
    businesses: MarketBusiness[];
    capturedPoints: number;
    onShowOnMap: (business: MarketBusiness) => void;
}

const rankStyle = (rank: number) =>
    rank <= 3 ? 'bg-green-100 text-green-800' : rank <= 10 ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-700';

const Unknown = () => <span className="text-gray-500" title="Not shown by Google in this run">-</span>;

export function AllListingsTable({ businesses, capturedPoints, onShowOnMap }: AllListingsTableProps) {
    const [sortField, setSortField] = useState<SortField>('coverage');
    const [ascending, setAscending] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [filter, setFilter] = useState<ListingFilter>('all');
    const [onlyTarget, setOnlyTarget] = useState(false);
    const [expanded, setExpanded] = useState<string | null>(null);

    const rows = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        const matching = businesses.filter(b =>
            FILTERS[filter](b)
            && (!onlyTarget || b.isTarget)
            && (!query || [b.label, b.address, ...b.categories].some(text => text?.toLowerCase().includes(query)))
        );
        return sortBusinesses(matching, sortField, ascending);
    }, [businesses, filter, onlyTarget, searchQuery, sortField, ascending]);

    const hasTarget = businesses.some(b => b.isTarget);

    const sortBy = (field: SortField) => {
        setAscending(sortField === field ? !ascending : ASCENDING_FIRST.includes(field));
        setSortField(field);
    };

    if (businesses.length === 0) {
        return (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-white">
                <Search size={32} className="mb-3 text-gray-300" />
                <p className="font-bold text-gray-900">No listings captured</p>
                <p className="mt-1 text-sm text-gray-600">This run has no search results. They appear here as soon as pins are scanned.</p>
            </div>
        );
    }

    return (
        <div className="h-full flex flex-col bg-white">
            <div className="p-3 border-b border-gray-200 flex flex-wrap items-center gap-2">
                <div className="w-full sm:w-64">
                    <Input
                        className="h-9 text-xs"
                        icon={<Search size={14} />}
                        placeholder="Name, category or address"
                        aria-label="Search listings"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                    />
                </div>
                <div className="w-44">
                    <Select className="h-9 py-1.5 text-xs" aria-label="Filter listings" value={filter} onChange={(e) => setFilter(e.target.value as ListingFilter)}>
                        <option value="all">All listings</option>
                        <option value="top3">In the top 3 somewhere</option>
                        <option value="top10">In the top 10 somewhere</option>
                        <option value="rating">With a rating</option>
                        <option value="website">With a website</option>
                        <option value="noWebsite">Without a website</option>
                        <option value="phone">With a phone number</option>
                    </Select>
                </div>
                {hasTarget && (
                    <Button variant={onlyTarget ? 'default' : 'outline'} size="sm" aria-pressed={onlyTarget} onClick={() => setOnlyTarget(!onlyTarget)}>
                        Your business only
                    </Button>
                )}
                <p role="status" className="ml-auto text-xs text-gray-600">
                    {rows.length === businesses.length ? `${businesses.length} listings` : `${rows.length} of ${businesses.length} listings`} at {capturedPoints} pins
                </p>
            </div>

            <div className="flex-1 min-h-0 overflow-auto custom-scrollbar">
                <table className="w-full min-w-[860px] text-xs">
                    <thead className="sticky top-0 bg-white shadow-[0_1px_0_#e5e7eb] z-10">
                        <tr>
                            {COLUMNS.map(({ field, title, hint, align = 'text-center' }) => {
                                const sorted = sortField === field;
                                const Icon = !sorted ? ArrowUpDown : ascending ? ArrowUp : ArrowDown;
                                return (
                                    <th key={field} scope="col" aria-sort={sorted ? (ascending ? 'ascending' : 'descending') : 'none'} className={`px-2 py-1.5 ${align}`}>
                                        <button
                                            type="button"
                                            title={hint}
                                            onClick={() => sortBy(field)}
                                            className={`inline-flex items-center gap-1 rounded px-1 py-1.5 font-bold whitespace-nowrap hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${sorted ? 'text-gray-900' : 'text-gray-600'}`}
                                        >
                                            {title}
                                            <Icon size={12} className={sorted ? 'text-blue-600' : 'text-gray-400'} />
                                        </button>
                                    </th>
                                );
                            })}
                            <th scope="col" className="px-3 py-1.5 text-left font-bold text-gray-600">Actions</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                        {rows.map(biz => {
                            const open = expanded === biz.key;
                            return (
                                <Fragment key={biz.key}>
                                    <tr className={biz.isTarget ? 'bg-blue-50' : open ? 'bg-gray-50' : 'hover:bg-gray-50'}>
                                        <td className="px-2 py-2.5 max-w-[280px]">
                                            <button
                                                type="button"
                                                aria-expanded={open}
                                                onClick={() => setExpanded(open ? null : biz.key)}
                                                className="flex w-full items-start gap-2 rounded px-1 text-left hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                                            >
                                                {open ? <ChevronUp size={14} className="mt-0.5 shrink-0 text-gray-500" /> : <ChevronDown size={14} className="mt-0.5 shrink-0 text-gray-500" />}
                                                <span className="min-w-0">
                                                    <span className="font-bold text-gray-900 break-words">{biz.label}</span>
                                                    {biz.isTarget && <Badge variant="blue" className="ml-1.5 text-[10px] py-0">Your business</Badge>}
                                                    <span className="block text-gray-600">
                                                        {biz.category}{biz.isSAB && `${biz.category ? ', ' : ''}service area`}
                                                    </span>
                                                </span>
                                            </button>
                                        </td>
                                        <td className="px-2 py-2.5 text-center">
                                            <span className="font-bold text-gray-900">{Math.round(biz.coverage)}%</span>
                                            <span className="block text-gray-600">{biz.appearances} of {capturedPoints}</span>
                                        </td>
                                        <td className="px-2 py-2.5 text-center">
                                            {biz.top3Points > 0
                                                ? <><span className="font-bold text-green-800">{biz.top3Points}</span><span className="block text-gray-600">{Math.round(biz.solv)}%</span></>
                                                : <span className="text-gray-500">0</span>}
                                        </td>
                                        <td className="px-2 py-2.5 text-center">
                                            <span className={`inline-block rounded px-2 py-0.5 font-bold ${rankStyle(biz.avgRank)}`}>#{biz.avgRank.toFixed(1)}</span>
                                            <span className="block text-gray-600">{biz.bestRank === biz.worstRank ? 'same everywhere' : `${biz.bestRank} to ${biz.worstRank}`}</span>
                                        </td>
                                        <td className="px-2 py-2.5 text-center font-bold text-gray-900">{biz.visibility < 0.05 ? '0' : biz.visibility.toFixed(1)}</td>
                                        <td className="px-2 py-2.5 text-center">
                                            {biz.rating !== undefined
                                                ? <span className="inline-flex items-center gap-1 font-bold text-gray-900"><Star size={12} className="text-amber-500 fill-amber-500" />{biz.rating.toFixed(1)}</span>
                                                : <Unknown />}
                                        </td>
                                        <td className="px-2 py-2.5 text-center text-gray-800">{biz.reviews !== undefined ? biz.reviews.toLocaleString() : <Unknown />}</td>
                                        <td className="px-2 py-2.5 text-center text-gray-800">{biz.profileCompleteness !== undefined ? `${biz.profileCompleteness}%` : <Unknown />}</td>
                                        <td className="px-3 py-2">
                                            <div className="flex items-center gap-1">
                                                <Button variant="ghost" size="icon" className="h-8 w-8 text-blue-600" onClick={() => onShowOnMap(biz)} aria-label={`Show the ranks of ${biz.label} on the map`} title="Show ranks on the map">
                                                    <MapIcon size={14} />
                                                </Button>
                                                {biz.website && (
                                                    <Button asChild variant="ghost" size="icon" className="h-8 w-8">
                                                        <a href={biz.website} target="_blank" rel="noopener noreferrer" aria-label={`Website of ${biz.label}`} title="Website"><Globe size={14} /></a>
                                                    </Button>
                                                )}
                                                {(biz.cid || biz.url) && (
                                                    <Button asChild variant="ghost" size="icon" className="h-8 w-8">
                                                        <a href={biz.cid ? cidToMapsUrl(biz.cid) : biz.url} target="_blank" rel="noopener noreferrer" aria-label={`${biz.label} on Google Maps`} title="Google Maps"><MapPin size={14} /></a>
                                                    </Button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                    {open && (
                                        <tr>
                                            <td colSpan={COLUMNS.length + 1} className="bg-gray-50 px-6 py-4">
                                                <ListingDetails biz={biz} />
                                            </td>
                                        </tr>
                                    )}
                                </Fragment>
                            );
                        })}
                    </tbody>
                </table>

                {rows.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-16 text-center">
                        <p className="font-bold text-gray-900">No listings match your filters</p>
                        <Button variant="link" size="sm" onClick={() => { setSearchQuery(''); setFilter('all'); setOnlyTarget(false); }}>Clear filters</Button>
                    </div>
                )}
            </div>
        </div>
    );
}

function ListingDetails({ biz }: { biz: MarketBusiness }) {
    const distribution = [
        { label: 'Top 3', count: biz.top3Points, color: 'bg-green-600' },
        { label: '4 to 10', count: biz.top10Points - biz.top3Points, color: 'bg-amber-500' },
        { label: '11 or lower', count: biz.appearances - biz.top10Points, color: 'bg-red-600' },
    ];
    const heading = 'mb-2 font-bold text-gray-600';
    return (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 max-w-5xl">
            <div>
                <h4 className={heading}>Positions</h4>
                <dl className="space-y-1.5">
                    {distribution.map(({ label, count, color }) => (
                        <div key={label} className="flex items-center gap-2">
                            <dt className="w-20 text-gray-700">{label}</dt>
                            <dd className="flex items-center gap-2">
                                <span className="w-16 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                                    <span className={`block h-full ${color}`} style={{ width: `${(count / biz.appearances) * 100}%` }} />
                                </span>
                                <span className="font-bold text-gray-900">{count}</span>
                            </dd>
                        </div>
                    ))}
                </dl>
            </div>
            <div className="min-w-0">
                <h4 className={heading}>Contact</h4>
                <div className="space-y-1.5 text-gray-800">
                    {biz.address && <p className="flex gap-2"><MapPin size={12} className="mt-0.5 shrink-0 text-gray-500" />{biz.address}</p>}
                    {biz.phone && <p className="flex gap-2"><Phone size={12} className="mt-0.5 shrink-0 text-gray-500" />{biz.phone}</p>}
                    {biz.website && (
                        <p className="flex gap-2">
                            <Globe size={12} className="mt-0.5 shrink-0 text-gray-500" />
                            <a href={biz.website} target="_blank" rel="noopener noreferrer" className="truncate text-blue-700 hover:underline">
                                {biz.website.replace(/^https?:\/\/(www\.)?/, '').replace(/[/?].*$/, '')}
                            </a>
                        </p>
                    )}
                    {!biz.address && !biz.phone && !biz.website && <p className="text-gray-600">Nothing captured</p>}
                </div>
            </div>
            <div>
                <h4 className={heading}>Categories</h4>
                {biz.categories.length > 0
                    ? <div className="flex flex-wrap gap-1.5">{biz.categories.map(cat => <Badge key={cat}>{cat}</Badge>)}</div>
                    : <p className="text-gray-600">Unknown</p>}
            </div>
            <div>
                <h4 className={heading}>IDs</h4>
                <div className="flex flex-wrap gap-2">
                    {biz.cid && <CopyButton text={biz.cid}>CID</CopyButton>}
                    {biz.placeId && <CopyButton text={biz.placeId}>Place ID</CopyButton>}
                    {biz.placeId && <CopyButton text={generateReviewLink(biz.placeId)}>Review link</CopyButton>}
                    {!biz.cid && !biz.placeId && <p className="text-gray-600">No Google ID captured</p>}
                </div>
            </div>
        </div>
    );
}
