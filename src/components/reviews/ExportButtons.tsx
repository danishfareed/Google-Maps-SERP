'use client';

import { useState } from 'react';
import { Download, FileJson, FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import type { ReviewReport } from '@/lib/reviewReport';

type Exporter = typeof import('@/lib/reviewExport');

const FORMATS: { label: string; icon: typeof Download; title: string; run: (exporter: Exporter, report: ReviewReport, runId: string | null) => unknown }[] = [
    { label: 'PDF report', icon: Download, title: 'Report for a client: key figures, actions, topics and the newest reviews', run: (e, report, runId) => e.exportReviewsToPDF(report, runId) },
    { label: 'XLSX', icon: FileSpreadsheet, title: 'Workbook with all metrics and every review', run: (e, report) => e.exportReviewsToXLSX(report) },
    { label: 'CSV', icon: FileText, title: 'Every review as one row', run: (e, report) => e.exportReviewsToCSV(report) },
    { label: 'JSON', icon: FileJson, title: 'All metrics and reviews for other programs', run: (e, report) => e.exportReviewsToJSON(report) },
];

export function ExportButtons({ report, runId }: { report: ReviewReport; runId: string | null }) {
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState('');

    async function run(format: typeof FORMATS[number]) {
        setBusy(format.label);
        setError('');
        try {
            await format.run(await import('@/lib/reviewExport'), report, runId);
        } catch (e: any) {
            console.error('Review export failed', e);
            setError(`The ${format.label} could not be created: ${e.message}`);
        } finally {
            setBusy(null);
        }
    }

    return (
        <div className="min-w-0">
            <div className="flex flex-wrap gap-2">
                {FORMATS.map(format => {
                    const Icon = busy === format.label ? Loader2 : format.icon;
                    return (
                        <button
                            key={format.label}
                            onClick={() => run(format)}
                            disabled={busy !== null}
                            title={format.title}
                            className="px-3 h-9 bg-white border border-gray-200 text-gray-700 rounded-lg text-xs font-semibold hover:bg-gray-50 disabled:opacity-60 transition-colors flex items-center gap-1.5"
                        >
                            <Icon className={`w-3.5 h-3.5 ${busy === format.label ? 'animate-spin' : ''}`} /> {format.label}
                        </button>
                    );
                })}
            </div>
            {error && <p role="alert" className="text-xs text-red-600 mt-2">{error}</p>}
        </div>
    );
}
