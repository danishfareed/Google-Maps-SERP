'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, XCircle } from 'lucide-react';

export function CopyButton({ text, children }: { text: string; children: React.ReactNode }) {
    const [result, setResult] = useState<'copied' | 'failed' | null>(null);

    useEffect(() => {
        if (!result) return;
        const timer = setTimeout(() => setResult(null), 2000);
        return () => clearTimeout(timer);
    }, [result]);

    const copy = () => navigator.clipboard.writeText(text).then(() => setResult('copied'), () => setResult('failed'));

    return (
        <button
            type="button"
            onClick={copy}
            title={text}
            className="flex items-center gap-1.5 px-2 py-1 bg-white border border-gray-300 rounded-md text-xs font-medium text-gray-700 hover:bg-gray-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
            {result === 'copied' ? <CheckCircle2 size={11} className="text-green-600" />
                : result === 'failed' ? <XCircle size={11} className="text-red-600" />
                    : <Copy size={11} className="text-gray-500" />}
            <span role="status">{result === 'copied' ? 'Copied' : result === 'failed' ? 'Not copied' : children}</span>
        </button>
    );
}
