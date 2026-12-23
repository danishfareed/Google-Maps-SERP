import { prisma } from './prisma';

type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

interface LogOptions {
    level?: LogLevel;
    source?: string;
    details?: any;
}

/** How much history the telemetry screen keeps. */
export const LOG_RETENTION = { maxRows: 5000, maxAgeDays: 30, pruneEvery: 250 };

const MAX_MESSAGE_LENGTH = 2000;
const MAX_DETAILS_LENGTH = 8000;
const SECRET_KEY = /pass(word|wd)?$|secret|token|authorization|api[-_]?key/i;

const state = globalThis as unknown as { gbpLogWrites?: number };

/** Remove credentials embedded in URLs, e.g. http://user:pass@proxy:8080 */
function redactText(text: string): string {
    return text.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi, '$1***@');
}

function serializeDetails(details: unknown): string | null {
    if (details === null || details === undefined) return null;
    try {
        const json = JSON.stringify(details, (key, value) => {
            if (key && value && SECRET_KEY.test(key)) return '***';
            return typeof value === 'bigint' ? value.toString() : value;
        });
        return json ? redactText(json).slice(0, MAX_DETAILS_LENGTH) : null;
    } catch {
        return null;
    }
}

/** Delete entries beyond the retention limits. Returns how many were removed. */
export async function pruneLogs(): Promise<number> {
    const { maxRows, maxAgeDays } = LOG_RETENTION;
    const cutoff = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000);
    let removed = (await prisma.systemLog.deleteMany({ where: { createdAt: { lt: cutoff } } })).count;

    const oldestKept = await prisma.systemLog.findMany({
        orderBy: { createdAt: 'desc' },
        skip: maxRows - 1,
        take: 1,
        select: { createdAt: true },
    });
    if (oldestKept.length > 0) {
        removed += (await prisma.systemLog.deleteMany({ where: { createdAt: { lt: oldestKept[0].createdAt } } })).count;
    }
    return removed;
}

export async function logSystem(message: string, options: LogOptions = {}) {
    const { level = 'INFO', source = 'SYSTEM', details = null } = options;
    const text = redactText(String(message)).slice(0, MAX_MESSAGE_LENGTH);

    // Step-by-step tracing goes to the console only. Stored, it was over 80% of the
    // table and pushed the entries worth reading off the telemetry screen.
    const persist = level !== 'DEBUG' || process.env.GBP_DEBUG_LOGS === '1';

    console.log(`[${level}] [${source}] ${text}`);
    if (!persist) return;

    try {
        await prisma.systemLog.create({
            data: { level, message: text, source, details: serializeDetails(details) }
        });

        state.gbpLogWrites = (state.gbpLogWrites ?? 0) + 1;
        if (state.gbpLogWrites % LOG_RETENTION.pruneEvery === 0) await pruneLogs();
    } catch (err) {
        console.error('Failed to write to system log:', err);
    }
}

export const logger = {
    info: (msg: string, source?: string, details?: any) => logSystem(msg, { level: 'INFO', source, details }),
    warn: (msg: string, source?: string, details?: any) => logSystem(msg, { level: 'WARN', source, details }),
    error: (msg: string, source?: string, details?: any) => logSystem(msg, { level: 'ERROR', source, details }),
    debug: (msg: string, source?: string, details?: any) => logSystem(msg, { level: 'DEBUG', source, details }),
};
