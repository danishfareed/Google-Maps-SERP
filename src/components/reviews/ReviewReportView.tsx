'use client';

import { useState } from 'react';
import {
    Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, Award, BarChart3, BrainCircuit, CalendarDays, CheckCircle, CircleAlert, Clock, Copy,
    Crosshair, Eye, FileText, Flag, Flame, Gauge, Hash, Heart, Lightbulb, MessageCircle, MessageSquareText, Minus, PenTool, Quote, Scale, Shield, ShieldAlert,
    ShieldCheck, Sparkles, Star, Target, ThumbsDown, ThumbsUp, TrendingDown, TrendingUp, Trophy, UserCheck, UserX, Users, Zap
} from 'lucide-react';
import { CopyButton } from '@/components/scans/CopyButton';
import { countReviews, describeReplyBasis, formatPercent, formatSigned, readingCounts, reviewFlow, type ReportReview, type ReviewReport } from '@/lib/reviewReport';
import { NO_FILTER, ReviewBrowser, type ReviewFilter } from './ReviewBrowser';
import { Section, SentimentBadge, SourceReviews, Stars, StatCard, type Tone } from './parts';

const ICON = 'w-3 h-3';
const good = (ok: boolean, otherwise: Tone = 'red'): Tone => ok ? 'green' : otherwise;

const SELECTION_HINT = 'Unknown: Google showed only a selection of the reviews';

const SEVERITY: Record<string, string> = {
    CRITICAL: 'bg-red-200 text-red-800', URGENT: 'bg-red-100 text-red-700', HIGH: 'bg-orange-100 text-orange-700',
    MEDIUM: 'bg-amber-100 text-amber-700', LOW: 'bg-blue-100 text-blue-700',
};

export function ReviewReportView({ report }: { report: ReviewReport }) {
    const [filter, setFilter] = useState<ReviewFilter>(NO_FILTER);
    const { reviews, analysis } = report;
    const { overview, sentiment, ratings, responses, legitimacy, content, temporal, actions, competitive, coverage } = analysis;

    const flow = reviewFlow(report);
    const { now, kept } = readingCounts(report);
    const pick = (indexes: number[] = []): ReportReview[] => indexes.map(i => reviews[i]).filter(Boolean);
    const show = (part: Partial<ReviewFilter>) => {
        setFilter({ ...NO_FILTER, ...part });
        document.getElementById('reviews')?.scrollIntoView({ behavior: 'smooth' });
    };

    const [, responseTime, responseTimeBasis] = responses.averageResponseTime.match(/^(.*?)(?:\s*\((.*)\))?$/)!;

    const sections: [string, string, boolean][] = [
        ['actions', 'Actions', true], ['ratings', 'Ratings', true], ['sentiment', 'Sentiment', true], ['topics', 'Topics', true], ['replies', 'Replies', true],
        ['trends', 'Trends', temporal.reviewsPerMonth.length > 0 || Boolean(temporal.reviewsPerYear?.length)], ['authenticity', 'Authenticity', true], ['targets', 'Targets', competitive.industryBenchmark.length > 0], ['reviews', 'Reviews', true],
    ];

    return (
        <div className="space-y-6">
            {/* ==================== KEY FIGURES ==================== */}
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
                <StatCard icon={<Gauge className={ICON} />} label="Health Score" value={`${overview.healthScore} (${overview.gradeLabel})`} tone={overview.healthScore >= 80 ? 'green' : overview.healthScore >= 60 ? 'amber' : 'red'} hint="Combines rating, sentiment, reply rate, authenticity and promoters" />
                <StatCard icon={<Star className={ICON} />} label="Average Rating" value={overview.averageRating.toFixed(2)} tone="amber" hint={coverage?.ratingSource === 'google' ? "From Google's star counts for all reviews" : 'Average of the collected reviews'} />
                <StatCard icon={<MessageCircle className={ICON} />} label="Response Rate" value={formatPercent(overview.responseRate) + (kept ? ` of ${now}` : '')} tone={good(overview.responseRate > 50)} hint={kept ? `Share of the ${countReviews(now)} read in this run that have an owner reply` : 'Share of reviews with an owner reply'} />
                <StatCard icon={<BrainCircuit className={ICON} />} label="Sentiment" value={formatSigned(overview.sentimentScore)} tone={good(overview.sentimentScore > 0)} hint="Average sentiment from -1 (negative) to +1 (positive)" />
                <StatCard icon={<TrendingUp className={ICON} />} label="Momentum" value={overview.reputationMomentum} tone={overview.reputationMomentum === 'RISING' ? 'green' : overview.reputationMomentum === 'FALLING' ? 'red' : 'gray'} hint="Ratings of the last three months compared with before" />
                <StatCard icon={<Flag className={ICON} />} label="Reviews to Check" value={legitimacy.totalSuspicious} tone={good(overview.fakeReviewPercentage <= 10)} hint="Reviews with several suspicious signals" />
                <StatCard icon={<Scale className={ICON} />} label="NPS (estimate)" value={formatSigned(overview.netPromoterScore)} tone={overview.netPromoterScore > 30 ? 'green' : overview.netPromoterScore > 0 ? 'amber' : 'red'} hint="Share of 5-star reviews minus share of 1-3 star reviews" />
                <StatCard icon={<Heart className={ICON} />} label="Satisfaction" value={`${overview.customerSatisfactionIndex}/100`} tone={good(overview.customerSatisfactionIndex > 70, 'amber')} hint="Average rating on a scale from 0 (all 1 star) to 100 (all 5 stars)" />
                <StatCard icon={<Activity className={ICON} />} label="Engagement" value={`${overview.engagementScore}/100`} tone={good(overview.engagementScore > 50, 'amber')} hint="Half reply rate, half share of reviews with a written comment" />
                <StatCard icon={<Clock className={ICON} />} label="Freshness" value={flow.freshness === null ? 'N/A' : `${flow.freshness}/100`} tone={flow.freshness === null ? 'gray' : good(flow.freshness > 50, 'amber')} hint={flow.freshness === null ? SELECTION_HINT : 'How recent the ten newest reviews are'} />
                <StatCard icon={<Flame className={ICON} />} label="New per Month" value={flow.perMonth ?? 'N/A'} tone={flow.perMonth === null ? 'gray' : 'blue'} hint={flow.perMonth === null ? SELECTION_HINT : 'Average number of new reviews per month'} />
                <StatCard icon={<ShieldCheck className={ICON} />} label="Trust Score" value={`${legitimacy.overallTrustScore}/100`} tone={good(legitimacy.overallTrustScore > 70)} hint="100 means that no review shows suspicious signals" />
            </div>

            <nav aria-label="Report sections" className="sticky top-14 md:top-0 z-20 -mx-2 px-2 py-2 bg-white/90 backdrop-blur border-b border-gray-100 overflow-x-auto">
                <div className="flex gap-1.5 w-max">
                    {sections.filter(([, , present]) => present).map(([id, label]) => (
                        <button key={id} onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-600 hover:bg-violet-50 hover:text-violet-700 transition-colors">
                            {label}
                        </button>
                    ))}
                </div>
            </nav>

            <div className="grid md:grid-flow-col md:auto-cols-fr gap-4 empty:hidden">
                <Points title="Strengths" icon={<Trophy className="w-4 h-4" />} items={overview.strengthsSummary} box="bg-emerald-50/70 border-emerald-100" head="text-emerald-800" text="text-emerald-800" bullet={<CheckCircle className="w-3 h-3 mt-0.5 shrink-0" />} />
                <Points title="Weaknesses" icon={<AlertTriangle className="w-4 h-4" />} items={overview.weaknessesSummary} box="bg-red-50/70 border-red-100" head="text-red-800" text="text-red-800" bullet={<Minus className="w-3 h-3 mt-0.5 shrink-0" />} />
                <Points title="Risk Alerts" icon={<ShieldAlert className="w-4 h-4" />} items={overview.riskAlerts} box="bg-amber-50/70 border-amber-100" head="text-amber-800" text="text-amber-800" bullet={<CircleAlert className="w-3 h-3 mt-0.5 shrink-0" />} />
            </div>

            {/* ==================== ACTION ITEMS ==================== */}
            <Section id="actions" title="Action Items" icon={<Target className="w-4 h-4 text-red-500" />}>
                <div className="bg-violet-50/70 rounded-xl p-4 mb-4 border border-violet-100">
                    <p className="text-xs font-semibold text-violet-800 flex items-start gap-1.5"><Sparkles className="w-3.5 h-3.5 shrink-0 mt-px" /> {actions.overallRecommendation}</p>
                </div>
                {actions.priorityIssues.length > 0 && (
                    <div className="space-y-3 mb-4">
                        {actions.priorityIssues.map(issue => (
                            <div key={issue.issue} className="border border-gray-200 rounded-xl p-4">
                                <div className="flex items-start justify-between gap-3 mb-1">
                                    <h3 className="text-sm font-semibold text-gray-900">{issue.issue}</h3>
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 ${SEVERITY[issue.severity] ?? SEVERITY.LOW}`}>{issue.severity}</span>
                                </div>
                                <p className="text-xs text-gray-500 mb-2">{issue.evidence}</p>
                                <p className="text-xs text-gray-700 bg-gray-50 rounded-lg p-2 flex items-start gap-1.5">
                                    <Lightbulb className="w-3 h-3 mt-0.5 shrink-0 text-amber-500" /> {issue.suggestion}
                                </p>
                            </div>
                        ))}
                    </div>
                )}
                <div className="grid md:grid-cols-2 gap-4">
                    <Points title="Quick Wins" icon={<Zap className="w-3.5 h-3.5" />} items={actions.quickWins} box="bg-emerald-50/70 border-emerald-100" head="text-emerald-800" text="text-emerald-800" bullet={<CheckCircle className="w-3 h-3 mt-0.5 shrink-0" />} />
                    <Points title="Long Term" icon={<Target className="w-3.5 h-3.5" />} items={actions.longTermStrategies} box="bg-blue-50/70 border-blue-100" head="text-blue-800" text="text-blue-800" bullet={<Crosshair className="w-3 h-3 mt-0.5 shrink-0" />} />
                </div>
                {actions.suggestedResponses.length > 0 && (
                    <div className="mt-5">
                        <Label icon={<PenTool className="w-3 h-3 text-violet-500" />}>Reply drafts for the newest unanswered negative reviews</Label>
                        <div className="space-y-3">
                            {actions.suggestedResponses.map((draft, i) => (
                                <div key={i} className="border border-gray-200 rounded-xl p-4">
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                        <span className="flex items-center gap-2 text-xs font-semibold text-gray-700"><bdi>{draft.reviewerName}</bdi> <SentimentBadge label={draft.sentiment} /></span>
                                        <Stars rating={draft.rating} className="text-xs" />
                                    </div>
                                    <p dir="auto" className="text-xs text-gray-500 italic mb-2 break-words">{draft.reviewText}</p>
                                    <div className="bg-emerald-50 rounded-lg p-3 border border-emerald-100">
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <p className="text-[11px] font-semibold text-emerald-700">Draft, adapt it before you post it</p>
                                            <CopyButton text={draft.suggestedResponse}>Copy</CopyButton>
                                        </div>
                                        <p className="text-xs text-emerald-900">{draft.suggestedResponse}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </Section>

            {/* ==================== RATINGS ==================== */}
            <Section
                id="ratings" title="Rating Distribution" icon={<Star className="w-4 h-4 text-amber-500" />}
                note={coverage?.ratingSource === 'google' ? "These are Google's own star counts for all reviews. Trend and recency are read from the collected reviews." : undefined}
            >
                <div className="grid lg:grid-cols-2 gap-6">
                    <div className="space-y-2">
                        {[...ratings.distribution].reverse().map(d => (
                            <button key={d.rating} onClick={() => show({ rating: d.rating })} title={`Show the ${d.rating}-star reviews`} className="w-full flex items-center gap-3 group">
                                <span className="text-xs font-semibold w-8 text-left text-gray-600">{d.rating} ★</span>
                                <span className="flex-1 h-7 bg-gray-100 rounded-full overflow-hidden group-hover:bg-gray-200 transition-colors">
                                    <span className={`block h-full rounded-full ${d.rating >= 4 ? 'bg-emerald-400' : d.rating === 3 ? 'bg-amber-400' : 'bg-red-400'}`} style={{ width: `${d.percentage}%` }} />
                                </span>
                                <span className="text-xs font-medium text-gray-600 w-24 text-right">{d.count.toLocaleString()} ({d.percentage}%)</span>
                            </button>
                        ))}
                    </div>
                    <div className="grid grid-cols-2 gap-3 content-start">
                        <StatCard
                            icon={ratings.improvingOrDeclining === 'IMPROVING' ? <ArrowUpRight className={ICON} /> : ratings.improvingOrDeclining === 'DECLINING' ? <ArrowDownRight className={ICON} /> : <Minus className={ICON} />}
                            label="Trend" value={ratings.improvingOrDeclining} tone={ratings.improvingOrDeclining === 'IMPROVING' ? 'green' : ratings.improvingOrDeclining === 'DECLINING' ? 'red' : 'gray'}
                            hint="Last three months compared with before; small differences count as stable"
                        />
                        <StatCard icon={<Clock className={ICON} />} label="Weighted by Recency" value={flow.weightedRating?.toFixed(2) ?? 'N/A'} tone={flow.weightedRating === null ? 'gray' : 'blue'} hint={flow.weightedRating === null ? SELECTION_HINT : 'A review loses half its weight every 12 months'} />
                        <StatCard icon={<Scale className={ICON} />} label="Bayesian Average" value={ratings.bayesianAverage.toFixed(2)} tone="violet" hint="Corrected for small numbers of reviews, useful for comparing businesses" />
                        <StatCard icon={<Activity className={ICON} />} label="Polarization" value={`${Math.round(ratings.polarizationIndex * 100)}%`} tone={good(ratings.polarizationIndex < 0.4, 'amber')} hint="0% = customers agree, 100% = evenly split between 1-2 and 4-5 stars" />
                    </div>
                </div>
                {ratings.anomalyPeriods.length > 0 && (
                    <ul className="mt-4 bg-amber-50 rounded-xl p-3 border border-amber-100 space-y-1">
                        {ratings.anomalyPeriods.map(a => <li key={a.period + a.reason} className="text-xs text-amber-800">{a.period}: {a.reason}</li>)}
                    </ul>
                )}
            </Section>

            {/* ==================== SENTIMENT ==================== */}
            <Section
                id="sentiment" title="Sentiment Analysis" icon={<ThumbsUp className="w-4 h-4 text-emerald-500" />}
                note={sentiment.textReviewCount !== undefined ? `Read from the ${countReviews(sentiment.textReviewCount)} with text. Reviews without text${sentiment.otherLanguageCount ? ` and ${sentiment.otherLanguageCount} in other languages` : ''} are judged by their stars.` : undefined}
            >
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
                    <StatCard icon={<BrainCircuit className={ICON} />} label="Overall" value={sentiment.overallLabel} tone={sentiment.overallLabel === 'POSITIVE' ? 'green' : sentiment.overallLabel === 'NEGATIVE' ? 'red' : 'amber'} />
                    <StatCard icon={<ThumbsUp className={ICON} />} label="Positive" value={sentiment.positiveCount} tone="green" />
                    <StatCard icon={<Scale className={ICON} />} label="Mixed" value={sentiment.mixedCount} tone="amber" />
                    <StatCard icon={<Minus className={ICON} />} label="Neutral" value={sentiment.neutralCount} tone="gray" />
                    <StatCard icon={<ThumbsDown className={ICON} />} label="Negative" value={sentiment.negativeCount} tone="red" />
                </div>

                {sentiment.aspectSentiments.length > 0 && (
                    <div className="mb-5">
                        <Label icon={<Crosshair className="w-3 h-3 text-indigo-500" />}>What the comments are about</Label>
                        <div className="grid sm:grid-cols-2 gap-3">
                            {sentiment.aspectSentiments.map(a => {
                                const total = a.positive + a.negative + a.neutral;
                                return (
                                    <div key={a.aspect} className="bg-gray-50 rounded-lg p-3 border border-gray-100">
                                        <div className="flex items-center justify-between gap-2">
                                            <h3 className="text-xs font-bold text-gray-800">{a.aspect}</h3>
                                            <p className="flex gap-2.5 text-[11px]">
                                                <span className="text-emerald-700" title="Positive">{a.positive} positive</span>
                                                <span className="text-red-700" title="Negative">{a.negative} negative</span>
                                                <span className="text-gray-500" title="Mentioned without a judgement">{a.neutral} neutral</span>
                                            </p>
                                        </div>
                                        <div className="flex h-1.5 mt-2 rounded-full overflow-hidden bg-gray-200">
                                            <span className="bg-emerald-500" style={{ width: `${(a.positive / total) * 100}%` }} />
                                            <span className="bg-red-500" style={{ width: `${(a.negative / total) * 100}%` }} />
                                        </div>
                                        <SourceReviews reviews={pick(a.reviewIndexes)} total={total} />
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                <div className="grid md:grid-cols-2 gap-4 mb-5">
                    <Extreme title="Most Positive" review={sentiment.mostPositiveReview} positive />
                    <Extreme title="Most Negative" review={sentiment.mostNegativeReview} />
                </div>

                {sentiment.emotionBreakdown.length > 0 && (
                    <div className="mb-5">
                        <Label icon={<Heart className="w-3 h-3 text-pink-500" />}>Emotions in the comments</Label>
                        <div className="flex flex-wrap gap-2">
                            {sentiment.emotionBreakdown.map(e => <span key={e.emotion} className="px-3 py-1.5 bg-violet-50 text-violet-700 rounded-full text-xs font-medium">{e.emotion} ({e.count})</span>)}
                        </div>
                    </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                    <StatCard icon={<Crosshair className={ICON} />} label="Text Agrees with Stars" value={`${sentiment.ratingTextAlignment}%`} tone={good(sentiment.ratingTextAlignment > 70, 'amber')} hint="Share of clearly worded reviews whose text and stars point the same way" />
                    <StatCard icon={<Eye className={ICON} />} label="Text Contradicts Stars" value={sentiment.sarcasmSuspectCount} tone={good(sentiment.sarcasmSuspectCount <= 3, 'amber')} hint="Reviews whose words say the opposite of the stars, often a wrong tap" />
                </div>
            </Section>

            {/* ==================== TOPICS & KEYWORDS ==================== */}
            <Section id="topics" title="Topics & Keywords" icon={<FileText className="w-4 h-4 text-indigo-500" />}>
                {content.topKeywords.length === 0 && content.praiseThemes.length === 0 && content.complaintThemes.length === 0 && (
                    <p className="text-sm text-gray-500">There is not enough text in these reviews to find topics.</p>
                )}
                <div className="grid md:grid-cols-2 gap-4 mb-5 empty:hidden">
                    <Themes title="Praise" items={content.praiseThemes} pick={pick} positive />
                    <Themes title="Complaints" items={content.complaintThemes} pick={pick} />
                </div>
                <Chips title="Most mentioned words" icon={<Hash className="w-3 h-3 text-indigo-500" />} items={content.topKeywords.map(k => ({ text: k.word, count: k.count, tone: k.sentiment }))} onPick={text => show({ text, exact: true })} />
                <Chips title="Common phrases" icon={<Quote className="w-3 h-3 text-blue-500" />} items={content.topPhrases.map(p => ({ text: p.phrase, count: p.count }))} onPick={text => show({ text, exact: true })} />
                {content.staffMentions && content.staffMentions.length > 0 && (
                    <div className="mb-5">
                        <Label icon={<UserCheck className="w-3 h-3 text-emerald-500" />}>People mentioned by name</Label>
                        <div className="flex flex-wrap gap-2">
                            {content.staffMentions.map(s => (
                                <button key={s.name} onClick={() => show({ text: s.name, exact: true })} title={`Show the reviews that mention ${s.name}`} className="px-3 py-1.5 bg-gray-50 border border-gray-200 text-gray-700 rounded-full text-xs font-medium hover:border-violet-300">
                                    {s.name} <span className="text-gray-500">{countReviews(s.count)}, {s.avgRating}★</span>
                                </button>
                            ))}
                        </div>
                    </div>
                )}
                <Chips title="Services mentioned" icon={<Award className="w-3 h-3 text-amber-500" />} items={content.servicesMentioned.map(s => ({ text: s.service, count: s.count, tone: s.sentiment }))} />
                <Chips title="Topics listed by Google" icon={<Sparkles className="w-3 h-3 text-violet-500" />} items={report.topics.map(t => ({ text: t.label, count: t.count }))} />
                <Chips title="Other businesses mentioned" icon={<Users className="w-3 h-3 text-gray-500" />} items={content.competitorMentions.map(text => ({ text }))} onPick={text => show({ text, exact: true })} />
            </Section>

            {/* ==================== OWNER REPLIES ==================== */}
            <Section id="replies" title="Owner Replies" icon={<MessageSquareText className="w-4 h-4 text-blue-500" />} note={describeReplyBasis(report) ?? undefined}>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <StatCard icon={<MessageCircle className={ICON} />} label="Response Rate" value={formatPercent(responses.responseRate) + (kept ? ` of ${now}` : '')} tone={good(responses.responseRate > 50)} />
                    <StatCard icon={<ShieldAlert className={ICON} />} label="Reply to 1-2★" value={formatPercent(responses.responseRateNegative)} tone={responses.responseRateNegative === null ? 'gray' : good(responses.responseRateNegative > 80)} hint="Share of negative reviews with a reply" />
                    <StatCard icon={<Clock className={ICON} />} label="Response Time" value={responseTime} tone="blue" hint={responseTimeBasis ? `Basis: ${responseTimeBasis}` : 'Not enough dated replies'} />
                    <StatCard icon={<Award className={ICON} />} label="Reply Quality" value={responses.responseQualityScore === null ? 'N/A' : `${responses.responseQualityScore}/100`} tone={responses.responseQualityScore === null ? 'gray' : good(responses.responseQualityScore > 60, 'amber')} hint="Personal, varied, long enough, and understanding towards critics" />
                    <StatCard icon={<UserCheck className={ICON} />} label="Name the Reviewer" value={formatPercent(responses.personalizedRate)} tone={responses.totalResponses ? good(responses.personalizedRate > 50, 'amber') : 'gray'} />
                    <StatCard icon={<Copy className={ICON} />} label="Repeated Text" value={formatPercent(responses.templateDetectionRate)} tone={responses.totalResponses ? good(responses.templateDetectionRate <= 30, 'amber') : 'gray'} hint="Replies made up of sentences that also appear in other replies" />
                    <StatCard icon={<Heart className={ICON} />} label="Empathy to Critics" value={formatPercent(responses.empathyScore)} tone={responses.empathyScore === null ? 'gray' : good(responses.empathyScore > 50, 'amber')} hint="Share of replies to 1-3 star reviews that apologise or acknowledge the problem" />
                    <StatCard icon={<Shield className={ICON} />} label="Defensive Tone" value={formatPercent(responses.defensiveLanguageRate)} tone={responses.defensiveLanguageRate === null ? 'gray' : good(responses.defensiveLanguageRate <= 20)} hint="Share of replies to 1-3 star reviews that dispute the review" />
                </div>
                {(responses.unrespondedNegatives.length > 0 || Boolean(responses.keptWithoutReply)) && (
                    <button onClick={() => show({ state: 'unanswered' })} className="mt-4 text-xs font-semibold text-violet-700 hover:text-violet-900">Show all reviews without a reply{kept ? ' when last read' : ''}</button>
                )}
            </Section>

            {/* ==================== TRENDS ==================== */}
            {sections[5][2] && (
                <Section
                    id="trends" title="Review Trends" icon={<Clock className="w-4 h-4 text-teal-500" />}
                    note={coverage?.isSelection ? 'Google showed only a selection of the reviews, so these counts say nothing about the real volume.' : undefined}
                >
                    {!coverage?.isSelection && <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
                        <StatCard icon={<CalendarDays className={ICON} />} label="Reviews per Month" value={temporal.averageReviewsPerMonth} tone="blue" />
                        <StatCard icon={<Activity className={ICON} />} label="Volume" value={temporal.recentTrend} tone={temporal.recentTrend === 'ACCELERATING' ? 'green' : temporal.recentTrend === 'DECELERATING' ? 'red' : 'gray'} hint="Last three months compared with the three before" />
                        <StatCard icon={<TrendingUp className={ICON} />} label="Busiest Month" value={temporal.busiestMonth} tone="green" />
                        <StatCard icon={<TrendingDown className={ICON} />} label="Slowest Month" value={temporal.slowestMonth} tone="amber" />
                    </div>}
                    <div className="grid lg:grid-cols-2 gap-6">
                        <Bars title="By month" rows={temporal.reviewsPerMonth.map(m => ({ label: m.month + (m.incomplete ? ' *' : ''), count: m.count, rating: m.avgRating }))} />
                        {(temporal.reviewsPerYear?.length ?? 0) > 1 && <Bars title="By year" rows={temporal.reviewsPerYear!.map(y => ({ label: y.period, count: y.count, rating: y.avgRating }))} />}
                        {temporal.dayOfWeekDistribution.length > 0 && <Bars title="By weekday" rows={temporal.dayOfWeekDistribution.map(d => ({ label: d.day, count: d.count }))} />}
                    </div>
                    {temporal.reviewsPerMonth.some(m => m.incomplete) && <p className="text-xs text-gray-500 mt-3">* The collected reviews end in this month, so its count is a minimum.</p>}
                    {temporal.seasonalPattern && <p className="text-xs text-gray-700 mt-3">{temporal.seasonalPattern}</p>}
                </Section>
            )}

            {/* ==================== AUTHENTICITY ==================== */}
            <Section id="authenticity" title="Reviewer Authenticity" icon={<Shield className="w-4 h-4 text-violet-500" />} note="Signals for a manual check, not proof. A review is flagged only when several of them coincide.">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <StatCard icon={<Flag className={ICON} />} label="Reviews to Check" value={`${legitimacy.totalSuspicious} (${legitimacy.suspiciousPercentage}%)`} tone={good(legitimacy.suspiciousPercentage <= 10)} />
                    <StatCard icon={<UserX className={ICON} />} label="Single-Review Accounts" value={`${legitimacy.oneReviewPercentage}%`} tone={good(legitimacy.oneReviewPercentage <= 40, 'amber')} hint="Of the reviewers whose profile data is known" />
                    <StatCard icon={<Copy className={ICON} />} label="Copied Texts" value={legitimacy.duplicateContentCount} tone={good(legitimacy.duplicateContentCount <= 2, 'amber')} hint="Reviews with the same text as another reviewer" />
                    <StatCard icon={<Star className={ICON} />} label="Stars Without Text" value={`${legitimacy.ratingOnlyPercentage}%`} tone="gray" />
                </div>
                {legitimacy.suspiciousPatterns.length > 0 && (
                    <ul className="mt-4 bg-amber-50 rounded-xl p-3 border border-amber-100 space-y-1">
                        {legitimacy.suspiciousPatterns.map(p => <li key={p} className="text-xs text-amber-800">{p}</li>)}
                    </ul>
                )}
                {legitimacy.totalSuspicious > 0 && (
                    <button onClick={() => show({ state: 'flagged' })} className="mt-4 text-xs font-semibold text-violet-700 hover:text-violet-900">Show the flagged reviews and why they are flagged</button>
                )}
            </Section>

            {/* ==================== TARGETS ==================== */}
            {competitive.industryBenchmark.length > 0 && <Section id="targets" title="Recommended Targets" icon={<BarChart3 className="w-4 h-4 text-indigo-500" />} note="Rules of thumb for a healthy profile, not measured industry averages.">
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                    {competitive.industryBenchmark.map(b => {
                        const met = b.yours >= b.benchmark;
                        return (
                            <div key={b.metric} className={`rounded-xl p-3 text-center ${met ? 'bg-emerald-50' : 'bg-red-50'}`}>
                                <p className="text-[11px] font-semibold text-gray-600">{b.metric}</p>
                                <p className="text-lg font-bold">{b.yours}</p>
                                <p className="text-[11px] text-gray-500">Target: {b.benchmark}</p>
                                <p className={`text-[11px] font-bold ${met ? 'text-emerald-700' : 'text-red-700'}`}>{b.verdict}</p>
                            </div>
                        );
                    })}
                </div>
            </Section>}

            <ReviewBrowser reviews={reviews} capturedAt={report.capturedAt} businessName={report.businessName} filter={filter} onFilter={setFilter} />
        </div>
    );
}

function Label({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
    return <h3 className="text-xs font-semibold text-gray-700 mb-2 flex items-center gap-1.5">{icon} {children}</h3>;
}

function Points({ title, icon, items, box, head, text, bullet }: { title: string; icon: React.ReactNode; items: string[]; box: string; head: string; text: string; bullet: React.ReactNode }) {
    if (!items.length) return null;
    return (
        <div className={`rounded-xl p-4 border ${box}`}>
            <h3 className={`text-sm font-semibold mb-3 flex items-center gap-2 ${head}`}>{icon} {title}</h3>
            <ul className="space-y-1.5">{items.map(item => <li key={item} className={`text-xs flex items-start gap-1.5 ${text}`}>{bullet} {item}</li>)}</ul>
        </div>
    );
}

function Extreme({ title, review, positive = false }: { title: string; review: { text: string; reviewer: string } | null; positive?: boolean }) {
    if (!review) return null;
    return (
        <div className={`rounded-xl p-4 ${positive ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-900'}`}>
            <h3 className="text-xs font-semibold mb-1 flex items-center gap-1">{positive ? <ThumbsUp className="w-3 h-3" /> : <ThumbsDown className="w-3 h-3" />} {title}</h3>
            <p dir="auto" className="text-xs italic line-clamp-4 break-words">{review.text}</p>
            <p className="text-[11px] mt-1 opacity-80"><bdi>{review.reviewer}</bdi></p>
        </div>
    );
}

function Themes({ title, items, pick, positive = false }: {
    title: string; items: { theme: string; count: number; examples: string[]; reviewIndexes?: number[] }[]; pick: (indexes?: number[]) => ReportReview[]; positive?: boolean;
}) {
    if (!items.length) return null;
    return (
        <div className={`rounded-xl p-4 border ${positive ? 'bg-emerald-50/70 border-emerald-100 text-emerald-900' : 'bg-red-50/70 border-red-100 text-red-900'}`}>
            <h3 className="text-xs font-semibold mb-3 flex items-center gap-1.5">{positive ? <CheckCircle className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />} {title}</h3>
            <div className="space-y-3">
                {items.map(t => (
                    <div key={t.theme}>
                        <p className="text-xs font-semibold">{t.theme} ({t.count})</p>
                        {t.examples[0] && <p dir="auto" className="text-[11px] italic opacity-90 break-words">{t.examples[0]}</p>}
                        <SourceReviews reviews={pick(t.reviewIndexes)} total={t.count} />
                    </div>
                ))}
            </div>
        </div>
    );
}

const CHIP_TONES: Record<string, string> = {
    positive: 'bg-emerald-50 text-emerald-800 border-emerald-200', negative: 'bg-red-50 text-red-800 border-red-200',
};

function Chips({ title, icon, items, onPick }: { title: string; icon: React.ReactNode; items: { text: string; count?: number; tone?: string }[]; onPick?: (text: string) => void }) {
    if (!items.length) return null;
    return (
        <div className="mb-5 last:mb-0">
            <Label icon={icon}>{title}</Label>
            <div className="flex flex-wrap gap-2">
                {items.map(item => {
                    const className = `px-3 py-1.5 rounded-full text-xs font-medium border ${CHIP_TONES[item.tone ?? ''] ?? 'bg-gray-50 text-gray-700 border-gray-200'}`;
                    const content = <>{item.text}{item.count !== undefined && <span className="opacity-70"> ({item.count})</span>}</>;
                    return onPick
                        ? <button key={item.text} onClick={() => onPick(item.text)} title="Show the reviews that mention this" className={`${className} hover:border-violet-400`}>{content}</button>
                        : <span key={item.text} className={className}>{content}</span>;
                })}
            </div>
        </div>
    );
}

function Bars({ title, rows }: { title: string; rows: { label: string; count: number; rating?: number | null }[] }) {
    if (!rows.length) return null;
    const max = Math.max(...rows.map(r => r.count), 1);
    return (
        <div>
            <h3 className="text-xs font-semibold text-gray-700 mb-2">{title}</h3>
            <div className="space-y-1.5">
                {rows.map(r => (
                    <div key={r.label} className="flex items-center gap-3">
                        <span className="text-xs font-medium w-24 shrink-0 text-gray-600">{r.label}</span>
                        <div className="flex-1 h-4 bg-gray-100 rounded-full overflow-hidden"><div className="h-full bg-violet-400 rounded-full" style={{ width: `${(r.count / max) * 100}%` }} /></div>
                        <span className="text-xs text-gray-600 w-20 shrink-0 text-right">{r.count}{r.rating != null && <span className="text-gray-500">, {r.rating.toFixed(1)}★</span>}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}
