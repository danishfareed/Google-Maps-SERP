'use client';

import { Clock, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ReportRun } from './reportData';

interface TimelineBarProps {
    runs: ReportRun[];
    activeRunId: string | null;
    /** The newest run, which has no entry here when it ended before its first pin. */
    currentRunId?: string | null;
    onSelectRun: (runId: string) => void;
}

const day = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const time = (date: Date) => date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

export function TimelineBar({ runs, activeRunId, currentRunId, onSelectRun }: TimelineBarProps) {
    const scrollRef = useRef<HTMLDivElement>(null);
    const activeRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        const [bar, button] = [scrollRef.current, activeRef.current];
        // Scrolls the bar only; scrollIntoView would also move the page.
        if (bar && button) bar.scrollLeft = button.offsetLeft - (bar.clientWidth - button.offsetWidth) / 2;
    }, [activeRunId, runs.length]);

    if (runs.length <= 1) return null; // Don't show for single-run scans

    const scroll = (direction: -1 | 1) => scrollRef.current?.scrollBy({ left: direction * 240, behavior: 'smooth' });
    const arrowClass = 'shrink-0 w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

    return (
        <section aria-label="Scan runs" className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden [contain:inline-size]">
            <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 bg-gray-50/50">
                <Clock size={14} className="text-blue-600" />
                <h2 className="text-xs font-bold text-gray-600 uppercase tracking-wide">Scan Timeline</h2>
                <span className="text-xs text-gray-500 ml-auto">{runs.length} runs</span>
            </div>
            <div className="flex items-center gap-1 px-2 py-2">
                {runs.length > 4 && (
                    <button type="button" aria-label="Earlier runs" onClick={() => scroll(-1)} className={arrowClass}>
                        <ChevronLeft size={14} className="text-gray-600" />
                    </button>
                )}
                <div ref={scrollRef} className="relative flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar px-1 py-1">
                    {runs.map((run) => {
                        const selected = run.runId === activeRunId;
                        const date = new Date(run.runAt);
                        return (
                            <button
                                key={run.runId}
                                ref={selected ? activeRef : undefined}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => onSelectRun(run.runId)}
                                className={`shrink-0 flex flex-col items-center px-3 py-1.5 rounded-lg border transition-colors min-w-[92px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 ${selected
                                    ? 'bg-blue-600 border-blue-600 text-white'
                                    : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'}`}
                            >
                                <span className="text-xs font-bold">{day(date)}{run.runId === currentRunId && ' (latest)'}</span>
                                <span className={`text-[11px] ${selected ? 'text-blue-100' : 'text-gray-500'}`}>
                                    {time(date)}, {run.resultCount} pins
                                </span>
                            </button>
                        );
                    })}
                </div>
                {runs.length > 4 && (
                    <button type="button" aria-label="Later runs" onClick={() => scroll(1)} className={arrowClass}>
                        <ChevronRight size={14} className="text-gray-600" />
                    </button>
                )}
            </div>
        </section>
    );
}
