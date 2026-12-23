'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp, Eye } from 'lucide-react';
import { countReviews, longDate, stars, type ReportReview } from '@/lib/reviewReport';

export function Section({ id, title, icon, note, children }: { id: string; title: string; icon: React.ReactNode; note?: string; children: React.ReactNode }) {
    return (
        <section id={id} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden scroll-mt-32 md:scroll-mt-20">
            <div className="px-4 sm:px-6 pt-5 pb-4 border-b border-gray-50">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-500/10 to-indigo-500/10 flex items-center justify-center shrink-0">{icon}</span>
                    {title}
                </h2>
                {note && <p className="text-xs text-gray-500 mt-2">{note}</p>}
            </div>
            <div className="p-4 sm:p-6">{children}</div>
        </section>
    );
}

export type Tone = 'blue' | 'green' | 'red' | 'amber' | 'violet' | 'gray';

const TONES: Record<Tone, string> = {
    blue: 'bg-blue-50/80 text-blue-700 border-blue-100',
    green: 'bg-emerald-50/80 text-emerald-700 border-emerald-100',
    red: 'bg-red-50/80 text-red-700 border-red-100',
    amber: 'bg-amber-50/80 text-amber-700 border-amber-100',
    violet: 'bg-violet-50/80 text-violet-700 border-violet-100',
    gray: 'bg-gray-50/80 text-gray-700 border-gray-100',
};

/** `hint` explains how the figure comes about. */
export function StatCard({ label, value, tone = 'blue', icon, hint }: { label: string; value: string | number; tone?: Tone; icon?: React.ReactNode; hint?: string }) {
    return (
        <div className={`rounded-xl p-3 border min-w-0 ${TONES[tone]}`} title={hint}>
            <div className="flex items-center gap-1.5 mb-1">
                {icon && <span className="opacity-60 shrink-0">{icon}</span>}
                <p className="text-[11px] font-semibold opacity-80 leading-tight">{label}</p>
            </div>
            <p className={`font-bold break-words ${String(value).length > 11 ? 'text-sm leading-7' : 'text-lg'}`}>{value}</p>
            {hint && <p className="sr-only">{hint}</p>}
        </div>
    );
}

export function Stars({ rating, className = '' }: { rating: number; className?: string }) {
    return <span role="img" aria-label={`${rating} of 5 stars`} className={`text-amber-500 whitespace-nowrap ${className}`}>{stars(rating)}</span>;
}

const SENTIMENT_STYLE: Record<string, string> = {
    POSITIVE: 'bg-emerald-100 text-emerald-700',
    NEGATIVE: 'bg-red-100 text-red-700',
    MIXED: 'bg-amber-100 text-amber-700',
};

export function SentimentBadge({ label }: { label: string }) {
    return <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${SENTIMENT_STYLE[label] ?? 'bg-gray-100 text-gray-600'}`}>{label}</span>;
}

/** Reviews behind a statement, folded away until they are wanted. */
export function SourceReviews({ reviews, total = reviews.length }: { reviews: ReportReview[]; total?: number }) {
    const [open, setOpen] = useState(false);
    if (!reviews.length) return null;
    return (
        <div className="mt-2">
            <button
                onClick={() => setOpen(!open)}
                aria-expanded={open}
                className="text-[11px] font-semibold text-violet-700 hover:text-violet-900 flex items-center gap-1 transition-colors text-left"
            >
                <Eye className="w-3 h-3 shrink-0" />
                {open ? 'Hide' : 'View'} {reviews.length < total ? `${reviews.length} of ${countReviews(total)}` : countReviews(reviews.length)}
                {open ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}
            </button>
            {open && (
                <div className="mt-2 max-h-64 overflow-y-auto space-y-2 border border-gray-100 rounded-xl p-2 sm:p-3 bg-gray-50/50">
                    {reviews.map(r => (
                        <div key={r.id} className="bg-white rounded-lg p-3 border border-gray-100 shadow-sm">
                            <div className="flex flex-wrap items-center gap-2 mb-1">
                                <ReviewerName review={r} />
                                <Stars rating={r.rating} className="text-[10px]" />
                                {r.publishedDate && <span className="text-[10px] text-gray-500">{r.publishedDate}</span>}
                                {r.carriedOver && <span className="text-[10px] text-amber-800">{r.readAt ? `last read ${longDate(r.readAt)}` : 'kept from an earlier run'}</span>}
                            </div>
                            <p dir="auto" className="text-xs text-gray-600 break-words">{r.text || 'Stars only, no text'}</p>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

export function ReviewerName({ review }: { review: ReportReview }) {
    const href = /^https:\/\/(www|maps)\.google\./.test(review.reviewerUrl || '') ? review.reviewerUrl : null;
    return href
        ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-blue-700 hover:underline break-words min-w-0"><bdi>{review.reviewerName}</bdi></a>
        : <span className="text-xs font-semibold text-gray-800 break-words min-w-0"><bdi>{review.reviewerName}</bdi></span>;
}
