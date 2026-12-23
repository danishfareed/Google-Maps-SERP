'use client';

import { useEffect, useState } from 'react';
import {
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    ReferenceLine
} from 'recharts';
import { Card } from '@/components/ui';
import { TrendingUp, TrendingDown, Minus, RefreshCw } from 'lucide-react';

interface TrendPoint {
    date: string;
    avgRank: number | null;
    coverage?: number;
    scanId: string;
}

interface TrendChartProps {
    scanId: string;
    keyword: string;
    businessName: string;
    /** Changes when there is a new run to include. */
    refreshKey: string;
}

const shortDate = (value: string | number) => new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function TrendChart({ scanId, keyword, businessName, refreshKey }: TrendChartProps) {
    const [data, setData] = useState<TrendPoint[] | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        fetch(`/api/scans/history?keyword=${encodeURIComponent(keyword)}&businessName=${encodeURIComponent(businessName)}&scanId=${encodeURIComponent(scanId)}`, { signal: controller.signal })
            .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
            .then(result => { setData(result.history ?? []); setFailed(false); })
            .catch(() => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [scanId, keyword, businessName, refreshKey]);

    if (!data) {
        return (
            <Card className="flex items-center justify-center min-h-28">
                {failed
                    ? <p role="alert" className="text-sm text-gray-600">The ranking trend could not be loaded.</p>
                    : <RefreshCw className="animate-spin text-gray-400" size={24} aria-label="Loading ranking trend" />}
            </Card>
        );
    }

    const known = data.filter((p): p is TrendPoint & { avgRank: number } => typeof p.avgRank === 'number');
    if (known.length < 2) {
        return (
            <Card className="bg-gray-50 border-dashed">
                <p className="flex items-center justify-center gap-2 text-sm text-gray-600 text-center">
                    <TrendingUp className="shrink-0 text-gray-400" size={18} />
                    {data.length < 2
                        ? 'The ranking trend appears once this scan has two finished runs with results.'
                        : 'The business was found in fewer than two runs, so there is no trend to draw yet.'}
                </p>
            </Card>
        );
    }

    // A lower position number is better, so a positive difference is an improvement
    const change = known[0].avgRank - known[known.length - 1].avgRank;
    const direction = change > 0.5 ? 'up' : change < -0.5 ? 'down' : 'stable';
    const trend = {
        up: { icon: TrendingUp, text: `Improved by ${change.toFixed(1)}`, style: 'bg-green-50 text-green-800' },
        down: { icon: TrendingDown, text: `Dropped by ${Math.abs(change).toFixed(1)}`, style: 'bg-red-50 text-red-800' },
        stable: { icon: Minus, text: 'Stable', style: 'bg-gray-100 text-gray-700' },
    }[direction];
    const worst = Math.max(...known.map(p => p.avgRank));

    return (
        <Card noPadding className="p-4 sm:p-6 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                    <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                        <TrendingUp size={16} className="text-blue-600" />
                        Ranking Trend
                    </h3>
                    <p className="text-xs text-gray-600 mt-1">Average position of {businessName} for &quot;{keyword}&quot; where it was found, all runs of this scan</p>
                </div>
                <span className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold ${trend.style}`}>
                    <trend.icon size={14} /> {trend.text}
                </span>
            </div>

            <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data} margin={{ top: 10, right: 48, left: -12, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#4b5563' }} tickFormatter={shortDate} minTickGap={24} />
                        <YAxis
                            domain={[1, Math.max(12, Math.ceil(worst))]}
                            allowDecimals={false}
                            reversed
                            tick={{ fontSize: 11, fill: '#4b5563' }}
                            tickFormatter={(val) => `#${val}`}
                        />
                        <Tooltip
                            contentStyle={{ backgroundColor: 'white', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: 12 }}
                            formatter={(value) => [`#${Number(value).toFixed(1)}`, 'Average position']}
                            labelFormatter={(label) => new Date(String(label)).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
                        />
                        <ReferenceLine y={3} stroke="#16a34a" strokeDasharray="3 3" label={{ value: 'Top 3', position: 'right', fontSize: 11, fill: '#15803d' }} />
                        <ReferenceLine y={10} stroke="#d97706" strokeDasharray="3 3" label={{ value: 'Top 10', position: 'right', fontSize: 11, fill: '#b45309' }} />
                        <Line
                            type="linear"
                            dataKey="avgRank"
                            stroke="#2563eb"
                            strokeWidth={2.5}
                            connectNulls={false}
                            dot={{ fill: '#2563eb', r: 3 }}
                            activeDot={{ r: 5, fill: '#1d4ed8' }}
                        />
                    </LineChart>
                </ResponsiveContainer>
            </div>
        </Card>
    );
}
