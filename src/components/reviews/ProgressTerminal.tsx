'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { JobState, LoggedLine } from './useReviewJob';

const TITLES: Record<JobState, string> = { idle: '', running: 'Collecting reviews', done: 'Finished', failed: 'Stopped with an error' };
const DOTS: Record<JobState, string> = { idle: '', running: 'bg-green-500 animate-pulse', done: 'bg-green-500', failed: 'bg-red-500' };
const COLORS = { error: 'text-red-400', success: 'text-green-400', info: 'text-gray-300' };

/** Floating log of a running analysis. It stays open until it is closed, so an error can be read. */
export function ProgressTerminal({ state, lines, onClose }: { state: JobState; lines: LoggedLine[]; onClose: () => void }) {
    const [collapsed, setCollapsed] = useState(false);
    const logRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
    }, [lines, collapsed]);

    if (state === 'idle') return null;
    return (
        <div className={`fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-50 ${collapsed ? 'w-64' : 'w-[calc(100vw-2rem)] sm:w-[450px]'}`}>
            <div className="bg-[#1e1e1e] rounded-2xl shadow-2xl overflow-hidden border border-white/10">
                <div className="bg-[#2d2d2d] px-4 py-2.5 flex items-center gap-2 border-b border-white/5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${DOTS[state]}`} />
                    <span role="status" className="flex-1 text-xs text-gray-300 font-mono">{TITLES[state]}</span>
                    <button
                        onClick={() => setCollapsed(!collapsed)}
                        aria-expanded={!collapsed}
                        aria-label={collapsed ? 'Show the log' : 'Hide the log'}
                        className="p-1 hover:bg-white/10 rounded transition-colors text-gray-400"
                    >
                        {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                    {state !== 'running' && (
                        <button onClick={onClose} aria-label="Close the log" className="p-1 hover:bg-white/10 rounded transition-colors text-gray-400">
                            <X className="w-4 h-4" />
                        </button>
                    )}
                </div>
                {!collapsed && (
                    <div ref={logRef} className="p-4 overflow-y-auto font-mono text-[11px] space-y-1.5 h-[min(300px,45vh)]">
                        {lines.map((line, i) => (
                            <div key={i} className={`flex items-start gap-2 ${COLORS[line.type]}`}>
                                <span className="text-gray-500 select-none whitespace-nowrap">{line.time}</span>
                                <span className="min-w-0 break-words">{line.msg}</span>
                            </div>
                        ))}
                        {state === 'running' && <div className="w-1.5 h-3 bg-gray-500 animate-pulse" />}
                    </div>
                )}
            </div>
        </div>
    );
}
