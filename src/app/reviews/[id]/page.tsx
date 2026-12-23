'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, CalendarDays, Clock, ExternalLink, Loader2, MessageSquareText, RefreshCw, Star } from 'lucide-react';
import { ExportButtons } from '@/components/reviews/ExportButtons';
import { ProgressTerminal } from '@/components/reviews/ProgressTerminal';
import { ReviewReportView } from '@/components/reviews/ReviewReportView';
import { useReviewJob } from '@/components/reviews/useReviewJob';
import { Notice } from '@/components/scans/Notice';
import { usePolling } from '@/components/scans/usePolling';
import { buildReviewReport, countReviews, describeBasis, describeChange, describeReading, readingCounts, type ReviewAnalysisDetail, type ReviewReport } from '@/lib/reviewReport';

const RUNNING = ['PENDING', 'SCRAPING', 'ANALYZING'];

export default function ReviewResultsPage() {
    const { id } = useParams<{ id: string }>();
    const [detail, setDetail] = useState<ReviewAnalysisDetail | null>(null);
    const [problem, setProblem] = useState<{ missing: boolean; text: string } | null>(null);
    const [switchingTo, setSwitchingTo] = useState<string | null>(null);
    const job = useReviewJob();
    const newestRequest = useRef(0);

    /** Loads a run, the latest one by default. A slower answer to an earlier request is dropped. */
    const load = useCallback(async (runId?: string) => {
        const request = ++newestRequest.current;
        setSwitchingTo(runId ?? null);
        try {
            const response = await fetch(`/api/reviews/${id}${runId ? `?runId=${encodeURIComponent(runId)}` : ''}`);
            const body = await response.json();
            if (request !== newestRequest.current) return;
            if (!response.ok) setProblem({ missing: response.status === 404, text: body.error || 'The analysis could not be loaded.' });
            else { setProblem(null); setDetail(body); }
        } catch {
            if (request === newestRequest.current) setProblem({ missing: false, text: 'The analysis could not be loaded. Check that the app is still running.' });
        } finally {
            if (request === newestRequest.current) setSwitchingTo(null);
        }
    }, [id]);

    useEffect(() => { load(); }, [load]);

    const running = job.running || (detail !== null && RUNNING.includes(detail.status));

    // Only the status is asked for while a run is active; the reviews are loaded once it has finished
    usePolling(async () => {
        const response = await fetch(`/api/reviews/${id}?limit=1`).catch(() => null);
        if (!response?.ok) return;
        const { status, businessName } = await response.json();
        if (!RUNNING.includes(status)) await load();
        else setDetail(prev => prev && { ...prev, status, businessName });
    }, 4000, running && !job.running);

    const report = useMemo(() => detail?.reviews?.length ? buildReviewReport(detail) : null, [detail]);

    async function rerun() {
        if (!detail || !confirm(`Collect the reviews of "${detail.businessName}" again? Earlier runs stay available.`)) return;
        await job.start(`/api/reviews/${id}/rerun`);
        await load();
    }

    if (!detail) return (
        <div className="space-y-6">
            <BackLink />
            {problem ? (
                <Panel icon={<AlertTriangle className="w-10 h-10 text-red-500" />} title={problem.missing ? 'Analysis not found' : 'Something went wrong'} text={problem.missing ? 'It may have been deleted.' : problem.text}>
                    {!problem.missing && <RetryButton label="Try again" onClick={() => load()} />}
                </Panel>
            ) : (
                <div role="status" className="flex items-center justify-center h-96 text-gray-500"><Loader2 className="w-6 h-6 animate-spin mr-3" /> Loading analysis...</div>
            )}
        </div>
    );

    const isRunning = RUNNING.includes(detail.status) || job.running;
    return (
        <div className="space-y-6 pb-12">
            <Header detail={detail} report={report} running={isRunning} onRerun={rerun} />

            {problem && <Notice tone="error" onDismiss={() => setProblem(null)}>{problem.text}</Notice>}
            {!isRunning && detail.error && report && <Notice tone="error" action={<RetryButton label="Rerun" onClick={rerun} />}>{detail.error}</Notice>}
            {isRunning && report && <Notice tone="info">{detail.status === 'ANALYZING' ? 'The new reviews are being analyzed.' : 'Fresh reviews are being collected.'} The report below shows the previous run until this is done.</Notice>}

            {detail.runs.length > 1 && <Runs detail={detail} report={report} switchingTo={switchingTo} onSelect={load} />}

            {report ? (
                <div className={switchingTo ? 'opacity-50 pointer-events-none transition-opacity' : undefined} aria-busy={switchingTo !== null}>
                    <CoverageNote report={report} message={detail.collection?.message} />
                    <ReviewReportView key={detail.activeRunId} report={report} />
                </div>
            ) : isRunning ? (
                <Panel icon={<Loader2 className="w-10 h-10 animate-spin text-violet-500" />} title={detail.status === 'ANALYZING' ? 'Analyzing the reviews' : 'Collecting reviews from Google Maps'} text="This page updates on its own when the report is ready. You can leave it in the meantime." />
            ) : detail.status === 'FAILED' ? (
                <Panel icon={<AlertTriangle className="w-10 h-10 text-red-500" />} title="The analysis failed" text={detail.error || 'No reason was recorded.'}><RetryButton label="Try again" onClick={rerun} /></Panel>
            ) : (
                <Panel icon={<MessageSquareText className="w-10 h-10 text-gray-300" />} title="No reviews were collected" text="The business may not have any reviews yet, or Google did not show them. Run the analysis again to check."><RetryButton label="Run again" onClick={rerun} /></Panel>
            )}

            <ProgressTerminal state={job.state} lines={job.lines} onClose={job.dismiss} />
        </div>
    );
}

function Header({ detail, report, running, onRerun }: { detail: ReviewAnalysisDetail; report: ReviewReport | null; running: boolean; onRerun: () => void }) {
    const link = /^https?:\/\//.test(detail.businessUrl) ? detail.businessUrl : null;
    const rating = report ? report.googleRating : detail.averageRating;
    const reading = report ? describeReading(report) : '';
    return (
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
            <div className="min-w-0">
                <BackLink />
                <h1 dir="auto" className="text-xl font-bold text-gray-900 break-words mt-2">{detail.businessName}</h1>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500 mt-1">
                    {rating !== null && rating > 0 && (
                        <span className="flex items-center gap-1"><Star className="w-4 h-4 text-amber-400 fill-amber-400" /> {rating.toFixed(1)} on Google</span>
                    )}
                    {report ? <span>{describeBasis(report)}</span> : detail.totalReviews > 0 && <span>{countReviews(detail.totalReviews)} on Google</span>}
                    {report && <span title={new Date(report.capturedAt).toLocaleString()}>{reading[0].toUpperCase() + reading.slice(1)}</span>}
                    {link && <a href={link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-blue-700 hover:underline">Open in Google Maps <ExternalLink className="w-3 h-3" /></a>}
                </div>
            </div>
            <div className="flex flex-wrap items-start gap-2 xl:shrink-0">
                <button
                    onClick={onRerun}
                    disabled={running}
                    className="px-3 h-9 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-lg text-xs font-semibold hover:bg-emerald-100 disabled:opacity-60 transition-colors flex items-center gap-1.5"
                >
                    {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} {running ? 'Running...' : 'Rerun'}
                </button>
                {report && <ExportButtons report={report} runId={detail.activeRunId} />}
            </div>
        </div>
    );
}

function CoverageNote({ report, message }: { report: ReviewReport; message?: string }) {
    const coverage = report.analysis.coverage;
    if (!coverage) return null;
    const removed = [
        coverage.unreadableRemoved ? `${coverage.unreadableRemoved.toLocaleString()} unreadable rows` : '',
        coverage.duplicatesRemoved ? `${coverage.duplicatesRemoved.toLocaleString()} duplicates` : '',
    ].filter(Boolean).join(' and ');
    const { kept } = readingCounts(report);
    if (!coverage.isPartial && !removed && !kept && coverage.confidence !== 'LOW') return null;

    return (
        <div className="mb-6 space-y-3">
            {coverage.isPartial && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <p className="font-semibold">This report covers {describeBasis(report)}.</p>
                    <div className="h-1.5 rounded-full bg-amber-200 overflow-hidden my-2 max-w-md"><div className="h-full bg-amber-500" style={{ width: `${coverage.percentage}%` }} /></div>
                    <p className="text-xs">
                        {message ?? 'The remaining reviews could not be collected.'} Treat topics, sentiment and trends as a sample.
                        {coverage.ratingSource === 'google' && " Average, star distribution and NPS use Google's counts for all reviews."}
                    </p>
                </div>
            )}
            {kept > 0 && (
                <Notice tone="warning">
                    {describeReading(report)}. The kept ones may have been edited, answered or removed since then. They are marked in the list below, and the reply figures leave them out.
                </Notice>
            )}
            {!coverage.isPartial && coverage.confidence === 'LOW' && <Notice tone="info">Based on only {countReviews(coverage.collected)}: treat the figures as a first impression.</Notice>}
            {removed && <Notice tone="info">{removed} from an older version of the collector are left out of this report. Rerun the analysis for a clean set.</Notice>}
        </div>
    );
}

function Runs({ detail, report, switchingTo, onSelect }: { detail: ReviewAnalysisDetail; report: ReviewReport | null; switchingTo: string | null; onSelect: (runId: string) => void }) {
    const selected = switchingTo ?? detail.activeRunId;
    return (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
            <h2 className="flex items-center gap-2 mb-3 text-xs font-bold text-gray-700"><Clock className="w-4 h-4 text-violet-500" /> Runs ({detail.runs.length})</h2>
            <div className="flex flex-wrap gap-2">
                {detail.runs.map(run => {
                    const active = selected === run.runId;
                    return (
                        <button
                            key={run.runId}
                            onClick={() => onSelect(run.runId)}
                            aria-pressed={active}
                            title={new Date(run.runAt).toLocaleString()}
                            className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 ${active ? 'bg-violet-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                        >
                            {switchingTo === run.runId ? <Loader2 className="w-3 h-3 animate-spin" /> : <CalendarDays className="w-3 h-3" />}
                            {new Date(run.runAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            <span className={active ? 'text-violet-100' : 'text-gray-500'}>{countReviews(run.reviewCount)}</span>
                        </button>
                    );
                })}
            </div>
            {report?.change && (
                <p className="text-xs text-gray-600 mt-3">
                    On Google since the run of {new Date(report.change.since).toLocaleDateString()}: <span className="font-semibold text-gray-900">{describeChange(report.change)}</span>
                </p>
            )}
        </div>
    );
}

function BackLink() {
    return <Link href="/reviews" className="text-xs text-gray-500 hover:text-gray-700 inline-flex items-center gap-1"><ArrowLeft className="w-3 h-3" /> Back to all analyses</Link>;
}

function RetryButton({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button onClick={onClick} className="px-3 h-8 shrink-0 bg-white border border-gray-300 text-gray-700 rounded-lg text-xs font-semibold hover:bg-gray-50 inline-flex items-center gap-1.5">
            <RefreshCw className="w-3 h-3" /> {label}
        </button>
    );
}

function Panel({ icon, title, text, children }: { icon: React.ReactNode; title: string; text: string; children?: React.ReactNode }) {
    return (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-8 sm:p-12 flex flex-col items-center text-center">
            {icon}
            <h2 className="text-lg font-semibold text-gray-900 mt-4 mb-1">{title}</h2>
            <p className="text-sm text-gray-500 max-w-lg break-words mb-4">{text}</p>
            {children}
        </div>
    );
}
