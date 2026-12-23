'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, Flag, MessageCircle, MessageSquareText, PenTool, Search, X } from 'lucide-react';
import { CopyButton } from '@/components/scans/CopyButton';
import { draftReplies } from '@/lib/reviewReplies';
import { countReviews, longDate, newestFirst, type ReportReview } from '@/lib/reviewReport';
import { ReviewerName, Section, SentimentBadge, Stars } from './parts';

export interface ReviewFilter {
    text: string;
    /** Match whole words only, as the keyword counts do. */
    exact: boolean;
    rating: number | null;
    sentiment: string;
    state: string;
}

export const NO_FILTER: ReviewFilter = { text: '', exact: false, rating: null, sentiment: '', state: '' };

const PAGE = 20;
const SELECT = 'h-9 rounded-lg border border-gray-200 bg-white px-2 text-xs font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-violet-500';

type Order = 'newest' | 'lowest' | 'highest';

function matcher(filter: ReviewFilter): (review: ReportReview) => boolean {
    const text = filter.text.trim();
    if (!text) return () => true;
    if (filter.exact) {
        const words = text.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]")).join("\\s+");
        const pattern = new RegExp(`(?<![\\p{L}\\p{M}])${words}(?![\\p{L}\\p{M}])`, 'iu');
        return r => pattern.test(r.text || '');
    }
    const needle = text.toLowerCase();
    return r => [r.text, r.reviewerName, r.responseText].some(value => value?.toLowerCase().includes(needle));
}

export function ReviewBrowser({ reviews, capturedAt, businessName, filter, onFilter }: {
    reviews: ReportReview[];
    capturedAt: string;
    businessName: string;
    filter: ReviewFilter;
    onFilter: (filter: ReviewFilter) => void;
}) {
    const [order, setOrder] = useState<Order>('newest');
    const [visible, setVisible] = useState(PAGE);

    const sorted = useMemo(() => {
        const newest = newestFirst(reviews, capturedAt);
        return order === 'newest' ? newest : newest.sort((a, b) => order === 'lowest' ? a.rating - b.rating : b.rating - a.rating);
    }, [reviews, capturedAt, order]);

    const filtered = useMemo(() => {
        const matches = matcher(filter);
        return sorted.filter(r => (filter.rating === null || r.rating === filter.rating)
            && (!filter.sentiment || r.sentimentLabel === filter.sentiment)
            && (filter.state !== 'unanswered' || !r.responseText)
            && (filter.state !== 'answered' || Boolean(r.responseText))
            && (filter.state !== 'flagged' || r.isLikelyFake)
            && (filter.state !== 'text' || Boolean(r.text))
            && (filter.state !== 'now' || !r.carriedOver)
            && (filter.state !== 'kept' || Boolean(r.carriedOver))
            && matches(r));
    }, [sorted, filter]);

    const change = (part: Partial<ReviewFilter>) => { setVisible(PAGE); onFilter({ ...filter, ...part }); };
    const anyKept = reviews.some(r => r.carriedOver);
    const active = filter.text || filter.rating !== null || filter.sentiment || filter.state;

    return (
        <Section id="reviews" title={`Reviews (${reviews.length.toLocaleString()})`} icon={<MessageSquareText className="w-4 h-4 text-gray-500" />}>
            <div className="flex flex-wrap items-center gap-2 mb-3">
                <div className="relative w-full lg:w-auto lg:flex-1 min-w-0">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                        type="search"
                        value={filter.text}
                        onChange={e => change({ text: e.target.value, exact: false })}
                        placeholder="Search text, reviewer or reply"
                        aria-label="Search reviews"
                        className="w-full pl-10 pr-3 h-9 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-violet-500 bg-gray-50"
                    />
                </div>
                <select aria-label="Filter by stars" value={filter.rating ?? ''} onChange={e => change({ rating: e.target.value ? Number(e.target.value) : null })} className={SELECT}>
                    <option value="">All stars</option>
                    {[5, 4, 3, 2, 1].map(r => <option key={r} value={r}>{r} ★</option>)}
                </select>
                <select aria-label="Filter by sentiment" value={filter.sentiment} onChange={e => change({ sentiment: e.target.value })} className={SELECT}>
                    <option value="">All sentiments</option>
                    <option value="POSITIVE">Positive</option>
                    <option value="MIXED">Mixed</option>
                    <option value="NEUTRAL">Neutral</option>
                    <option value="NEGATIVE">Negative</option>
                </select>
                <select aria-label="Filter by state" value={filter.state} onChange={e => change({ state: e.target.value })} className={SELECT}>
                    <option value="">All reviews</option>
                    <option value="unanswered">Without a reply{anyKept ? ' when last read' : ''}</option>
                    <option value="answered">With a reply</option>
                    <option value="text">With text</option>
                    <option value="flagged">Flagged</option>
                    {anyKept && <option value="now">Read in this run</option>}
                    {anyKept && <option value="kept">Kept from earlier runs</option>}
                </select>
                <select aria-label="Sort reviews" value={order} onChange={e => setOrder(e.target.value as Order)} className={SELECT}>
                    <option value="newest">Newest first</option>
                    <option value="lowest">Lowest stars first</option>
                    <option value="highest">Highest stars first</option>
                </select>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500 mb-3">
                <span role="status">{active ? `${filtered.length.toLocaleString()} of ${reviews.length.toLocaleString()} reviews match${filter.text ? ` "${filter.text}"` : ''}` : countReviews(reviews.length)}</span>
                {active && (
                    <button onClick={() => { setVisible(PAGE); onFilter(NO_FILTER); }} className="flex items-center gap-1 font-semibold text-violet-700 hover:text-violet-900">
                        <X className="w-3 h-3" /> Clear filters
                    </button>
                )}
            </div>

            {filtered.length === 0 && <p className="text-sm text-gray-500 text-center py-8">No review matches these filters.</p>}
            <div className="space-y-3">
                {filtered.slice(0, visible).map(r => <ReviewCard key={r.id} review={r} businessName={businessName} />)}
            </div>
            {filtered.length > visible && (
                <button
                    onClick={() => setVisible(visible + 50)}
                    className="w-full mt-4 py-3 bg-gray-50 text-gray-700 rounded-xl text-sm font-semibold hover:bg-gray-100 transition-colors flex items-center justify-center gap-2"
                >
                    <ChevronDown className="w-4 h-4" /> Show {Math.min(50, filtered.length - visible)} more of {(filtered.length - visible).toLocaleString()}
                </button>
            )}
        </Section>
    );
}

/** Google serves profile pictures under /a/ and photos added to a review elsewhere. */
const isProfilePicture = (url: string) => /googleusercontent\.com\/a[-/]/.test(url);

function ReviewCard({ review: r, businessName }: { review: ReportReview; businessName: string }) {
    const [drafting, setDrafting] = useState(false);
    const [brokenImage, setBrokenImage] = useState(false);
    const image = r.reviewImage && r.reviewImage.startsWith('https://') && !brokenImage ? r.reviewImage : null;
    const details = [
        r.reviewCount ? `${r.reviewCount.toLocaleString()} review${r.reviewCount === 1 ? '' : 's'}` : '',
        r.photoCount ? `${r.photoCount.toLocaleString()} photo${r.photoCount === 1 ? '' : 's'}` : '',
        r.publishedDate ?? '',
    ].filter(Boolean).join(' · ');

    return (
        <article className={`border rounded-xl p-3 sm:p-4 ${r.isLikelyFake ? 'border-red-300 bg-red-50/30' : 'border-gray-200'}`}>
            <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                <div className="flex items-center gap-2 min-w-0">
                    {image && isProfilePicture(image)
                        ? <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBrokenImage(true)} className="w-8 h-8 rounded-full shrink-0 bg-gray-100" />
                        : <div aria-hidden className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-xs font-bold bg-gray-100 text-gray-500">{[...(r.reviewerName || '?')][0]}</div>}
                    <div className="min-w-0">
                        <ReviewerName review={r} />
                        <p className="text-[11px] text-gray-500">{details}</p>
                        {r.carriedOver && <p className="text-[11px] text-amber-800">Kept from an earlier run{r.readAt && `, last read ${longDate(r.readAt)}`}{!r.responseText && '. No owner reply at that time.'}</p>}
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <Stars rating={r.rating} className="text-xs" />
                    <SentimentBadge label={r.sentimentLabel} />
                    {r.isLikelyFake && <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-red-100 text-red-700 flex items-center gap-1"><Flag className="w-2.5 h-2.5" /> FLAGGED</span>}
                </div>
            </div>

            {r.text
                ? <p dir="auto" className="text-sm text-gray-700 leading-relaxed whitespace-pre-line break-words">{r.text}</p>
                : <p className="text-xs text-gray-500 italic">Stars only, no text</p>}

            {image && !isProfilePicture(image) && (
                <a href={image} target="_blank" rel="noopener noreferrer" className="inline-block mt-3">
                    <img src={image} alt={`Photo by ${r.reviewerName}`} loading="lazy" referrerPolicy="no-referrer" onError={() => setBrokenImage(true)} className="h-20 w-auto rounded-md border border-gray-200 object-cover hover:opacity-90 transition-opacity" />
                </a>
            )}

            {r.isLikelyFake && (
                <div className="mt-2 bg-red-50 rounded-lg p-3 border border-red-200">
                    <p className="text-[11px] font-bold text-red-700 mb-1">Why it is flagged (suspicion score {r.fakeScore}/100)</p>
                    <ul className="list-disc pl-4 text-[11px] text-red-700 space-y-0.5">{r.fakeReasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                </div>
            )}

            {r.responseText ? (
                <div className="mt-3 bg-blue-50 rounded-lg p-3 border-l-4 border-blue-400">
                    <p className="text-[11px] font-bold text-blue-700 mb-1 flex items-center gap-1"><MessageCircle className="w-3 h-3" /> Owner reply{r.responseDate ? ` · ${r.responseDate}` : ''}</p>
                    <p dir="auto" className="text-xs text-blue-900 whitespace-pre-line break-words">{r.responseText}</p>
                </div>
            ) : (
                <button onClick={() => setDrafting(!drafting)} aria-expanded={drafting} className="mt-3 text-xs font-semibold text-violet-700 hover:text-violet-900 flex items-center gap-1.5">
                    <PenTool className="w-3 h-3" /> {drafting ? 'Hide reply drafts' : 'Draft a reply'}
                </button>
            )}
            {drafting && !r.responseText && (
                <div className="mt-2 space-y-2">
                    {draftReplies(r, businessName).map(draft => (
                        <div key={draft.tone} className="bg-emerald-50 rounded-lg p-3 border border-emerald-100">
                            <div className="flex items-center justify-between gap-2 mb-1">
                                <span className="text-[11px] font-semibold text-emerald-800 capitalize">{draft.tone.replace(/-/g, ' ')}</span>
                                <CopyButton text={draft.text}>Copy</CopyButton>
                            </div>
                            <p className="text-xs text-emerald-900">{draft.text}</p>
                        </div>
                    ))}
                    <p className="text-[11px] text-gray-500">Drafts to adapt before you post them on Google.</p>
                </div>
            )}
        </article>
    );
}
