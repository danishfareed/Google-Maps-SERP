import { Badge, Button } from '@/components/ui';
import { Download, ClipboardCopy, StopCircle, Trash2, MapPin, Calendar, ChevronLeft, RefreshCw, Clock, XCircle, CopyPlus, Grid, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { gridLabel, isActive, type ReportScan } from './reportData';
import { StatusBadge } from './StatusBadge';

interface ScanHeaderProps {
    scan: ReportScan;
    pinCount: number;
    /** Pins of the current run without data; offered for another try. */
    openPins: number;
    /** The action in progress, which blocks the others. */
    busy: string | null;
    canExport: boolean;
    onStop: () => void;
    onRerun: () => void;
    onResume: () => void;
    onDelete: () => void;
    onExportXLSX: () => void;
    onExportPDF: () => void;
    onCopySummary: () => void;
    onCancelSchedule: () => void;
}

function formatNextRun(nextRun: string | null | undefined, active: boolean) {
    if (!nextRun) return null;
    const date = new Date(nextRun);
    const diffMs = date.getTime() - Date.now();
    if (diffMs < 0) return active ? 'after this run' : 'due now';
    if (diffMs < 60_000) return 'in less than a minute';
    if (diffMs < 3600_000) return `in ${Math.round(diffMs / 60_000)} min`;
    if (diffMs < 86400_000) return `in ${Math.round(diffMs / 3600_000)} h`;
    return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function ScanHeader({
    scan, pinCount, openPins, busy, canExport,
    onStop, onRerun, onResume, onDelete, onExportXLSX, onExportPDF, onCopySummary, onCancelSchedule,
}: ScanHeaderProps) {
    const isScheduled = Boolean(scan.frequency && scan.frequency !== 'ONCE');
    const active = isActive(scan.status);
    const nextRunText = formatNextRun(scan.nextRun, active);
    const blocked = busy !== null;

    return (
        <header className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3 sm:gap-4 min-w-0">
                <Link
                    href="/scans"
                    aria-label="Back to all scans"
                    className="mt-1 w-8 h-8 shrink-0 rounded-full bg-white border border-gray-200 flex items-center justify-center hover:bg-gray-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                    <ChevronLeft size={16} className="text-gray-600" />
                </Link>
                <div className="min-w-0">
                    <div className="flex items-center gap-3 mb-2">
                        <div className="w-10 h-10 shrink-0 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-lg shadow-blue-200">
                            <MapPin size={20} />
                        </div>
                        <div className="min-w-0">
                            <h1 className="text-xl sm:text-2xl font-black text-gray-900 uppercase tracking-tight leading-tight break-words">
                                {scan.keyword}
                            </h1>
                            <p className={`text-xs font-bold break-words ${scan.businessName ? 'text-blue-700' : 'text-gray-500'}`}>
                                {scan.businessName ? `Tracking: ${scan.businessName}` : 'No target set'}
                            </p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-gray-600 font-medium">
                        <StatusBadge status={scan.status} />
                        <span className="flex items-center gap-1.5"><Grid size={12} className="text-blue-500" /> {gridLabel(scan)}, {pinCount} {pinCount === 1 ? 'pin' : 'pins'}, {scan.radius} km</span>
                        <span className="flex items-center gap-1.5"><MapPin size={12} className="text-blue-500" /> {scan.centerLat.toFixed(4)}, {scan.centerLng.toFixed(4)}</span>
                        <span className="flex items-center gap-1.5"><Calendar size={12} className="text-blue-500" /> {new Date(scan.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
                    </div>
                    {isScheduled && (
                        <div className="flex flex-wrap items-center gap-3 mt-2">
                            <Badge variant="blue" className="text-[10px] uppercase tracking-wide">
                                <RefreshCw className="w-3 h-3 mr-1" />
                                {scan.frequency}
                            </Badge>
                            {nextRunText && (
                                <span className="text-xs text-gray-600 font-medium flex items-center gap-1.5">
                                    <Clock size={12} className="text-blue-500" />
                                    Next run {nextRunText}
                                </span>
                            )}
                            <button
                                type="button"
                                onClick={onCancelSchedule}
                                disabled={blocked}
                                className="text-xs font-bold text-red-600 hover:text-red-800 hover:underline flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-50"
                            >
                                <XCircle size={12} />
                                Cancel schedule
                            </button>
                        </div>
                    )}
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {active ? (
                    <Button variant="destructive" size="sm" onClick={onStop} isLoading={busy === 'stop'} disabled={blocked}>
                        {busy !== 'stop' && <StopCircle size={14} />} Stop Scan
                    </Button>
                ) : (
                    <>
                        {openPins > 0 && (
                            <Button size="sm" onClick={onResume} isLoading={busy === 'resume'} disabled={blocked} title="Searches only the pins without data and keeps the rest of this run">
                                {busy !== 'resume' && <RotateCcw size={14} />} Scan {openPins} missing {openPins === 1 ? 'pin' : 'pins'}
                            </Button>
                        )}
                        <Button variant="outline" size="sm" onClick={onRerun} isLoading={busy === 'rerun'} disabled={blocked} className="bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 font-bold">
                            {busy !== 'rerun' && <RefreshCw size={14} />} Rerun
                        </Button>
                    </>
                )}
                <Button asChild variant="outline" size="sm">
                    <Link href={`/scans/new?from=${encodeURIComponent(scan.id)}`} title="New scan with the same settings, where you can add or remove pins">
                        <CopyPlus size={14} /> Duplicate
                    </Link>
                </Button>
                <Button variant="outline" size="sm" onClick={onExportXLSX} isLoading={busy === 'xlsx'} disabled={blocked || !canExport} aria-label="Download Excel file">
                    {busy !== 'xlsx' && <Download size={14} />} XLSX
                </Button>
                <Button variant="outline" size="sm" onClick={onExportPDF} isLoading={busy === 'pdf'} disabled={blocked || !canExport} aria-label="Download PDF report">
                    {busy !== 'pdf' && <Download size={14} />} PDF
                </Button>
                <Button variant="outline" size="sm" onClick={onCopySummary} disabled={!canExport} title="Copy the key figures as text">
                    <ClipboardCopy size={14} /> Copy Summary
                </Button>
                <Button variant="outline" size="sm" onClick={onDelete} isLoading={busy === 'delete'} disabled={blocked} className="text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200">
                    {busy !== 'delete' && <Trash2 size={14} />} Delete
                </Button>
            </div>
        </header>
    );
}
