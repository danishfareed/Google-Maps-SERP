'use client';

import { useMemo, useState } from 'react';
import { Card } from '@/components/ui';
import {
    BarChart3,
    Users,
    Star,
    TrendingUp,
    Building2,
    Phone,
    Globe,
    MapPin,
    CheckCircle2,
    AlertTriangle,
    BrainCircuit
} from 'lucide-react';
import { analyzeCompetitors } from '@/lib/analysis';
import { StrategicAnalysis } from './StrategicAnalysis';
import type { ReportPoint, ScanTarget } from './reportData';

interface CompetitorIntelligenceProps {
    points: ReportPoint[];
    target: ScanTarget;
    /** Pins with captured results, which everything here is based on. */
    capturedPoints: number;
}

export function CompetitorIntelligenceDashboard({ points, target, capturedPoints }: CompetitorIntelligenceProps) {
    const [activeTab, setActiveTab] = useState<'categories' | 'reviews' | 'profiles' | 'strategic'>('strategic');
    const { businessName, placeId } = target;
    const analysis = useMemo(
        () => analyzeCompetitors(points, businessName ?? undefined, placeId),
        [points, businessName, placeId]
    );

    if (analysis.competitors.length === 0) {
        return (
            <Card className="text-center">
                <BarChart3 className="mx-auto mb-3 text-gray-300" size={32} />
                <p className="font-bold text-gray-900">No competitors to analyze yet</p>
                <p className="mt-1 text-sm text-gray-600">This run has no captured listings. They appear here as soon as pins are scanned.</p>
            </Card>
        );
    }

    const { competitors, categoryMetrics, reviewMetrics, profileMetrics } = analysis;
    // Google does not always show review counts; without any, zeros would be made up.
    const reviewsKnown = (reviewMetrics.businessesWithReviewData ?? 0) > 0;
    const knownCount = (value: number) => (reviewsKnown ? value.toLocaleString() : 'Unknown');
    // Older versions stored review quotes as addresses. Without a real one, nothing is known about storefronts.
    const storefrontCount = (value: number) => (profileMetrics.withAddress > 0 ? value : 'Unknown');

    return (
        <div className="space-y-6">
            {/* Header with Stats */}
            <Card noPadding className="p-4 sm:p-6 bg-gradient-to-br from-indigo-50 to-white border border-indigo-100">
                <h2 className="text-xl font-black text-gray-900 flex items-center gap-2">
                    <BarChart3 className="shrink-0 text-indigo-600" size={24} />
                    Competitor Intelligence
                </h2>
                <p className="text-sm text-gray-600 mt-1 mb-4 sm:mb-6">{competitors.length} competitors found at {capturedPoints} captured pins</p>
                <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                    {[
                        { icon: Users, title: 'Competitors', value: competitors.length },
                        { icon: Star, title: 'Avg Rating', value: reviewMetrics.avgRating > 0 ? reviewMetrics.avgRating.toFixed(1) : 'Unknown' },
                        { icon: TrendingUp, title: 'Avg Reviews', value: reviewsKnown ? reviewMetrics.avgReviews.toFixed(0) : 'Unknown' },
                        { icon: Building2, title: 'Categories', value: categoryMetrics.totalCategories },
                    ].map(({ icon: Icon, title, value }) => (
                        <div key={title} className="min-w-0 bg-white rounded-xl p-3 sm:p-4 border border-gray-100 shadow-sm">
                            <dt className="flex items-center gap-2 text-gray-600 text-xs font-medium mb-1">
                                <Icon className="shrink-0" size={14} />
                                {title}
                            </dt>
                            <dd className="text-xl sm:text-2xl font-black text-gray-900">{value}</dd>
                        </div>
                    ))}
                </dl>
            </Card>

            {/* Tab Navigation */}
            <div className="flex gap-2 border-b border-gray-200 pb-2 overflow-x-auto">
                {(['strategic', 'categories', 'reviews', 'profiles'] as const).map(tab => (
                    <button
                        key={tab}
                        type="button"
                        aria-pressed={activeTab === tab}
                        onClick={() => setActiveTab(tab)}
                        className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors ${activeTab === tab
                            ? 'bg-indigo-600 text-white'
                            : 'text-gray-600 hover:bg-gray-100'
                            }`}
                    >
                        {tab === 'strategic' ? (
                            <div className="flex items-center gap-2">
                                <BrainCircuit size={16} />
                                <span>Insights</span>
                            </div>
                        ) : (
                            tab.charAt(0).toUpperCase() + tab.slice(1)
                        )}
                    </button>
                ))}
            </div>

            {/* Tab Content */}
            {activeTab === 'strategic' && (
                <StrategicAnalysis
                    competitors={competitors}
                    reviewMetrics={reviewMetrics}
                    target={target}
                    points={points}
                />
            )}
            {activeTab === 'categories' && (
                <Card>
                    <h3 className="font-bold text-gray-900 mb-4">Top Categories in Market</h3>
                    <div className="space-y-3">
                        {categoryMetrics.topCategories.map((cat, i) => (
                            <div key={cat.category} className="flex items-center gap-4">
                                <div className="w-8 text-sm font-bold text-gray-400">#{i + 1}</div>
                                <div className="flex-1">
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="font-medium text-gray-900">{cat.category}</span>
                                        <span className="text-sm text-gray-500">{cat.count} businesses</span>
                                    </div>
                                    <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                                        <div
                                            className="h-full bg-indigo-500 rounded-full transition-all"
                                            style={{ width: `${cat.percentage}%` }}
                                        />
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                    <div className="mt-6 p-4 bg-gray-50 rounded-lg">
                        <div className="grid grid-cols-2 gap-4 text-sm">
                            <div>
                                <span className="text-gray-500">Avg Categories/Business:</span>
                                <span className="ml-2 font-bold">{categoryMetrics.avgCategoriesPerBusiness.toFixed(1)}</span>
                            </div>
                            <div>
                                <span className="text-gray-500">Max Categories:</span>
                                <span className="ml-2 font-bold">{categoryMetrics.maxCategories}</span>
                            </div>
                        </div>
                    </div>
                </Card>
            )}

            {activeTab === 'reviews' && (
                <Card>
                    <h3 className="font-bold text-gray-900 mb-4">Review Analysis</h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                        <div className="p-4 bg-gray-50 rounded-xl">
                            <div className="text-xs text-gray-500 uppercase tracking-wider mb-1">Total Reviews</div>
                            <div className="text-xl font-black">{knownCount(reviewMetrics.totalReviews)}</div>
                        </div>
                        <div className="p-4 bg-gray-50 rounded-xl">
                            <div className="text-xs text-gray-500 uppercase tracking-wider mb-1">Max Reviews</div>
                            <div className="text-xl font-black">{knownCount(reviewMetrics.maxReviews)}</div>
                        </div>
                        <div className="p-4 bg-gray-50 rounded-xl">
                            <div className="text-xs text-gray-500 uppercase tracking-wider mb-1">Min Reviews</div>
                            <div className="text-xl font-black">{knownCount(reviewMetrics.minReviews)}</div>
                        </div>
                        <div className="p-4 bg-gray-50 rounded-xl">
                            <div className="text-xs text-gray-500 uppercase tracking-wider mb-1">No Reviews</div>
                            <div className="text-xl font-black text-amber-600">{knownCount(reviewMetrics.withoutReviews)}</div>
                        </div>
                    </div>

                    <h4 className="font-medium text-gray-700 mb-3">Rating Distribution</h4>
                    <div className="space-y-2">
                        {['5', '4', '3', '2', '1'].map(rating => {
                            const count = reviewMetrics.ratingDistribution[rating] || 0;
                            const total = Object.values(reviewMetrics.ratingDistribution).reduce((a, b) => a + b, 0);
                            const percentage = total > 0 ? (count / total) * 100 : 0;
                            return (
                                <div key={rating} className="flex items-center gap-3">
                                    <div className="w-12 flex items-center gap-1">
                                        <Star size={14} className="text-amber-400 fill-amber-400" />
                                        <span className="text-sm font-medium">{rating}</span>
                                    </div>
                                    <div className="flex-1 h-3 bg-gray-100 rounded-full overflow-hidden">
                                        <div
                                            className="h-full bg-amber-400 rounded-full"
                                            style={{ width: `${percentage}%` }}
                                        />
                                    </div>
                                    <div className="w-16 text-right text-sm text-gray-500">{count}</div>
                                </div>
                            );
                        })}
                    </div>
                </Card>
            )}

            {activeTab === 'profiles' && (
                <Card>
                    <h3 className="font-bold text-gray-900 mb-4">Profile Completeness Analysis</h3>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-6">
                        <div className="p-4 bg-gradient-to-br from-green-50 to-green-100 rounded-xl border border-green-200">
                            <div className="flex items-center gap-2 text-green-700 text-xs mb-1 [&>svg]:shrink-0">
                                <CheckCircle2 size={14} />
                                Avg Completeness
                            </div>
                            <div className="text-2xl font-black text-green-800">{profileMetrics.avgCompleteness.toFixed(0)}%</div>
                        </div>
                        <div className="p-4 bg-gray-50 rounded-xl">
                            <div className="flex items-center gap-2 text-gray-500 text-xs mb-1 [&>svg]:shrink-0">
                                <Phone size={14} />
                                With Phone
                            </div>
                            <div className="text-xl font-black">{profileMetrics.withPhone}</div>
                        </div>
                        <div className="p-4 bg-gray-50 rounded-xl">
                            <div className="flex items-center gap-2 text-gray-500 text-xs mb-1 [&>svg]:shrink-0">
                                <Globe size={14} />
                                With Website
                            </div>
                            <div className="text-xl font-black">{profileMetrics.withWebsite}</div>
                        </div>
                        <div className="p-4 bg-gray-50 rounded-xl">
                            <div className="flex items-center gap-2 text-gray-500 text-xs mb-1 [&>svg]:shrink-0">
                                <MapPin size={14} />
                                With Address
                            </div>
                            <div className="text-xl font-black">{storefrontCount(profileMetrics.withAddress)}</div>
                        </div>
                        <div className="p-4 bg-gray-50 rounded-xl">
                            <div className="flex items-center gap-2 text-gray-500 text-xs mb-1 [&>svg]:shrink-0">
                                <Building2 size={14} />
                                Physical Locations
                            </div>
                            <div className="text-xl font-black">{storefrontCount(profileMetrics.physicalLocations)}</div>
                        </div>
                        <div className="p-4 bg-amber-50 rounded-xl border border-amber-200">
                            <div className="flex items-center gap-2 text-amber-700 text-xs mb-1 [&>svg]:shrink-0">
                                <AlertTriangle size={14} />
                                Service Area Only
                            </div>
                            <div className="text-xl font-black text-amber-800">{storefrontCount(profileMetrics.serviceAreaBusinesses)}</div>
                        </div>
                    </div>
                </Card>
            )}
        </div>
    );
}

export default CompetitorIntelligenceDashboard;
