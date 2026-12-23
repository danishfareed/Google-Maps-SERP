'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
    AlertTriangle, Building2, CheckCircle, Clock, ExternalLink, Loader2, MapPin, MessageSquareText, RefreshCw, Search, Star, Trash2
} from 'lucide-react';
import { ProgressTerminal } from '@/components/reviews/ProgressTerminal';
import { useReviewJob } from '@/components/reviews/useReviewJob';
import { Notice } from '@/components/scans/Notice';
import { usePolling } from '@/components/scans/usePolling';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/Dialog';
import { countReviews } from '@/lib/reviewReport';

interface ReviewAnalysisSummary {
    id: string;
    businessName: string;
    businessUrl: string;
    placeId: string | null;
    totalReviews: number;
    averageRating: number;
    status: string;
    error: string | null;
    createdAt: string;
    lastRunAt: string;
    collectedReviews: number;
    runCount: number;
    collection: { carriedOver?: number } | null;
}

interface BusinessPreview {
    name: string;
    averageRating: number;
    totalReviews: number;
    placeId?: string;
    address?: string;
    category?: string;
}

const RUNNING = ['PENDING', 'SCRAPING', 'ANALYZING'];

export default function ReviewsPage() {
    const [analyses, setAnalyses] = useState<ReviewAnalysisSummary[] | null>(null);
    const [listError, setListError] = useState('');
    const [actionError, setActionError] = useState('');
    const [url, setUrl] = useState('');
    const [lookingUp, setLookingUp] = useState(false);
    const [lookupError, setLookupError] = useState('');
    const [candidate, setCandidate] = useState<{ url: string; business: BusinessPreview } | null>(null);
    const [deleting, setDeleting] = useState<string | null>(null);
    const job = useReviewJob();

    const loadAnalyses = useCallback(async () => {
        try {
            const response = await fetch('/api/reviews');
            const body = await response.json();
            if (!response.ok || !Array.isArray(body)) throw new Error(body?.error);
            setAnalyses(body);
            setListError('');
        } catch (error: any) {
            setListError(error.message || 'The analyses could not be loaded.');
        }
    }, []);

    useEffect(() => { loadAnalyses(); }, [loadAnalyses]);
    const active = job.running || Boolean(analyses?.some(a => RUNNING.includes(a.status)));
    usePolling(loadAnalyses, 4000, active || Boolean(listError));

    async function lookUp() {
        const link = url.trim();
        if (!link || lookingUp) return;
        setLookingUp(true);
        setLookupError('');
        try {
            const response = await fetch('/api/reviews/preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: link }),
            });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(body.error || 'The business could not be looked up.');
            if (!body.name || body.name === 'Unknown Business') throw new Error('No business was found at this link. Open the business in Google Maps and copy its link.');
            setCandidate({ url: link, business: body });
        } catch (error: any) {
            setLookupError(error instanceof TypeError ? 'The app could not be reached. Check that it is still running.' : error.message);
        } finally {
            setLookingUp(false);
        }
    }

    async function run(path: string, body?: object) {
        setActionError('');
        const outcome = job.start(path, body);
        // The new row or status exists as soon as the run has started
        setTimeout(loadAnalyses, 800);
        await outcome;
        await loadAnalyses();
    }

    function startAnalysis() {
        if (!candidate) return;
        const { url: link, business } = candidate;
        setCandidate(null);
        setUrl('');
        run('/api/reviews', {
            url: link, businessName: business.name, totalReviews: business.totalReviews, averageRating: business.averageRating, placeId: business.placeId,
        });
    }

    function rerun(analysis: { id: string; businessName: string }) {
        if (confirm(`Collect the reviews of "${analysis.businessName}" again? Earlier runs stay available.`)) run(`/api/reviews/${analysis.id}/rerun`);
    }

    async function remove(analysis: ReviewAnalysisSummary) {
        const warning = RUNNING.includes(analysis.status) ? 'It is still running and will be stopped.' : 'All of its runs will be deleted.';
        if (!confirm(`Delete the analysis of "${analysis.businessName}"? ${warning} This cannot be undone.`)) return;
        setDeleting(analysis.id);
        setActionError('');
        try {
            const response = await fetch(`/api/reviews/${analysis.id}`, { method: 'DELETE' });
            if (!response.ok && response.status !== 404) throw new Error();
        } catch {
            setActionError(`"${analysis.businessName}" could not be deleted. Please try again.`);
        }
        await loadAnalyses();
        setDeleting(null);
    }

    const existing = candidate && analyses?.find(a => a.businessUrl === candidate.url
        || (candidate.business.placeId && a.placeId === candidate.business.placeId));

    return (
        <div className="space-y-8">
            <div>
                <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
                    <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center shadow-lg shadow-violet-200 shrink-0">
                        <MessageSquareText className="w-5 h-5 text-white" />
                    </span>
                    Review Intelligence
                </h1>
                <p className="text-gray-500 mt-1 text-sm">Ratings, sentiment, topics, owner replies and suspicious reviews of any Google business profile</p>
            </div>

            <form onSubmit={e => { e.preventDefault(); lookUp(); }} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 sm:p-6">
                <label htmlFor="business-url" className="block text-sm font-semibold text-gray-900 mb-1">Analyze a business</label>
                <p className="text-xs text-gray-500 mb-4">Paste the link of a business from Google Maps. You can check that it is the right one before the analysis starts.</p>
                <div className="flex flex-col sm:flex-row gap-3">
                    <div className="flex-1 relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                        <input
                            id="business-url"
                            type="text"
                            inputMode="url"
                            value={url}
                            onChange={e => { setUrl(e.target.value); setLookupError(''); }}
                            placeholder="https://www.google.com/maps/place/..."
                            className="w-full pl-10 pr-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent bg-gray-50"
                            disabled={lookingUp}
                        />
                    </div>
                    <button
                        type="submit"
                        disabled={lookingUp || !url.trim()}
                        className="px-6 py-3 bg-violet-600 text-white rounded-xl text-sm font-semibold hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors"
                    >
                        {lookingUp ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                        {lookingUp ? 'Looking up...' : 'Look Up'}
                    </button>
                </div>
                {lookupError && <p role="alert" className="text-red-600 text-xs mt-2">{lookupError}</p>}
            </form>

            <Dialog open={candidate !== null} onOpenChange={open => { if (!open) setCandidate(null); }}>
                {candidate && (
                    <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl" aria-describedby="confirm-business">
                        <DialogTitle>Is this the right business?</DialogTitle>
                        <div className="flex items-start gap-4">
                            <div className="w-12 h-12 rounded-xl bg-violet-100 flex items-center justify-center shrink-0"><Building2 className="w-6 h-6 text-violet-600" /></div>
                            <div className="min-w-0">
                                <p dir="auto" className="text-base font-bold text-gray-900 break-words">{candidate.business.name}</p>
                                {candidate.business.category && <p className="text-xs text-gray-500 mt-0.5">{candidate.business.category}</p>}
                                {candidate.business.address && <p className="flex items-start gap-1 text-xs text-gray-500 mt-1"><MapPin className="w-3 h-3 mt-0.5 shrink-0" /> {candidate.business.address}</p>}
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-center">
                            <div className="bg-amber-50 rounded-xl p-3">
                                <p className="text-xl font-bold text-amber-700">{candidate.business.averageRating > 0 ? `${candidate.business.averageRating.toFixed(1)} ★` : 'N/A'}</p>
                                <p className="text-xs text-amber-700">Average rating</p>
                            </div>
                            <div className="bg-violet-50 rounded-xl p-3">
                                <p className="text-xl font-bold text-violet-700">{candidate.business.totalReviews > 0 ? candidate.business.totalReviews.toLocaleString() : 'N/A'}</p>
                                <p className="text-xs text-violet-700">Reviews on Google</p>
                            </div>
                        </div>
                        <DialogDescription id="confirm-business" className="text-xs">
                            Google currently shows only about 5 reviews to visitors who are not signed in, so expect a small sample. Each later run adds the reviews it can see and keeps the earlier ones. Collecting goes on when you leave this page, but not when you quit the app.
                        </DialogDescription>
                        {existing && (
                            <Notice tone="info">
                                You already have an analysis of this business. <Link href={`/reviews/${existing.id}`} className="font-semibold underline">Open it</Link> and use Rerun to keep all runs in one place.
                            </Notice>
                        )}
                        <div className="flex gap-3">
                            <button onClick={() => setCandidate(null)} className="flex-1 px-4 py-2.5 border border-gray-200 text-gray-700 rounded-xl text-sm font-semibold hover:bg-gray-50 transition-colors">Cancel</button>
                            <button
                                onClick={startAnalysis}
                                disabled={job.running}
                                className="flex-1 px-4 py-2.5 bg-violet-600 text-white rounded-xl text-sm font-semibold hover:bg-violet-700 disabled:opacity-50 flex items-center justify-center gap-2 transition-colors"
                            >
                                <CheckCircle className="w-4 h-4" /> Start analysis
                            </button>
                        </div>
                        {job.running && <p className="text-xs text-gray-500">Another analysis is running. You can start this one when it has finished.</p>}
                    </DialogContent>
                )}
            </Dialog>

            <section>
                <h2 className="text-sm font-semibold text-gray-900 mb-4">Analyses</h2>
                <div className="space-y-3">
                    {actionError && <Notice tone="error" onDismiss={() => setActionError('')}>{actionError}</Notice>}
                    {listError && <Notice tone="error">{listError} Trying again.</Notice>}
                    {analyses === null && !listError && (
                        <div role="status" className="flex items-center justify-center py-12 text-gray-500"><Loader2 className="w-6 h-6 animate-spin mr-2" /> Loading...</div>
                    )}
                    {analyses?.length === 0 && (
                        <div className="text-center py-16 px-4 bg-white rounded-2xl border border-gray-100">
                            <MessageSquareText className="w-12 h-12 text-gray-300 mx-auto mb-3" />
                            <p className="text-gray-500 text-sm">No analyses yet. Paste the Google Maps link of a business above to get started.</p>
                        </div>
                    )}
                    {analyses?.map(a => (
                        <AnalysisRow key={a.id} analysis={a} busy={job.running} deleting={deleting === a.id} onRerun={() => rerun(a)} onDelete={() => remove(a)} />
                    ))}
                </div>
            </section>

            <ProgressTerminal state={job.state} lines={job.lines} onClose={job.dismiss} />
        </div>
    );
}

const STATUS: Record<string, { icon: typeof Clock; color: string; label: string }> = {
    PENDING: { icon: Clock, color: 'text-gray-400', label: 'Waiting' },
    SCRAPING: { icon: Loader2, color: 'text-amber-500 animate-spin', label: 'Collecting reviews' },
    ANALYZING: { icon: Loader2, color: 'text-blue-500 animate-spin', label: 'Analyzing' },
    COMPLETED: { icon: CheckCircle, color: 'text-emerald-500', label: 'Completed' },
    FAILED: { icon: AlertTriangle, color: 'text-red-500', label: 'Failed' },
};

function AnalysisRow({ analysis: a, busy, deleting, onRerun, onDelete }: {
    analysis: ReviewAnalysisSummary; busy: boolean; deleting: boolean; onRerun: () => void; onDelete: () => void;
}) {
    const { icon: StatusIcon, color, label } = STATUS[a.status] ?? STATUS.PENDING;
    const running = RUNNING.includes(a.status);
    const partial = a.collectedReviews > 0 && a.collectedReviews < a.totalReviews;
    const kept = a.collection?.carriedOver ?? 0;
    return (
        <div className={`bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex flex-col md:flex-row md:items-center gap-3 md:gap-4 ${deleting ? 'opacity-50' : ''}`}>
            <div className="flex items-center gap-2 md:w-40 shrink-0">
                <StatusIcon className={`w-4 h-4 ${color}`} />
                <span className="text-xs font-medium text-gray-600">{label}</span>
            </div>
            <div className="flex-1 min-w-0">
                <h3 dir="auto" className="text-sm font-semibold text-gray-900 break-words">
                    <Link href={`/reviews/${a.id}`} className="hover:text-violet-700">{a.businessName}</Link>
                </h3>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500 mt-0.5">
                    {a.averageRating > 0 && <span className="flex items-center gap-1"><Star className="w-3 h-3 text-amber-400 fill-amber-400" /> {a.averageRating.toFixed(1)}</span>}
                    {partial
                        ? <span>{a.collectedReviews.toLocaleString()} of {a.totalReviews.toLocaleString()} reviews collected</span>
                        : (a.totalReviews || a.collectedReviews) > 0 && <span>{countReviews(a.totalReviews || a.collectedReviews)}</span>}
                    {kept > 0 && <span>{(a.collectedReviews - kept).toLocaleString()} read in the last run</span>}
                    {a.runCount > 1 && <span>{a.runCount} runs</span>}
                    <span>{new Date(a.lastRunAt || a.createdAt).toLocaleDateString()}</span>
                </div>
                {a.error && !running && <p className={`text-xs mt-1 break-words ${a.status === 'FAILED' ? 'text-red-600' : 'text-amber-700'}`}>{a.error}</p>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
                {a.status === 'COMPLETED' && (
                    <Link href={`/reviews/${a.id}`} className="px-4 h-9 bg-violet-50 text-violet-700 rounded-lg text-xs font-semibold hover:bg-violet-100 transition-colors flex items-center gap-1.5">
                        <ExternalLink className="w-3 h-3" /> View report
                    </Link>
                )}
                {!running && (
                    <button onClick={onRerun} disabled={busy} className="px-3 h-9 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-semibold hover:bg-emerald-100 disabled:opacity-50 transition-colors flex items-center gap-1.5">
                        <RefreshCw className="w-3 h-3" /> {a.status === 'FAILED' ? 'Try again' : 'Rerun'}
                    </button>
                )}
                <button onClick={onDelete} disabled={deleting} aria-label={`Delete the analysis of ${a.businessName}`} title="Delete" className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors">
                    <Trash2 className="w-4 h-4" />
                </button>
            </div>
        </div>
    );
}
