/**
 * proxy      the proxy itself refused or dropped the connection
 * offline    this computer has no working internet connection
 * blocked    Google answered with a captcha, rate limit or consent wall
 * timeout    nothing usable arrived in time
 * browser    Chromium crashed or was closed
 * other      anything else, e.g. an unreadable page
 */
export type ScrapeErrorKind = 'proxy' | 'offline' | 'blocked' | 'timeout' | 'browser' | 'other';

const PATTERNS: [ScrapeErrorKind, RegExp][] = [
    ['proxy', /ERR_PROXY|ERR_TUNNEL_CONNECTION_FAILED|ERR_SOCKS|ERR_NO_SUPPORTED_PROXIES|ERR_UNEXPECTED_PROXY_AUTH|ERR_INVALID_AUTH_CREDENTIALS|ERR_MANDATORY_PROXY/i],
    ['offline', /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_ADDRESS_UNREACHABLE|ERR_NETWORK_IO_SUSPENDED/i],
    // Status codes must stand alone: these messages contain URLs with coordinates such as 41.4291
    ['blocked', /captcha|unusual traffic|\/sorry\/|consent|\bblocked\b|rate.?limit|(?<![\d.])(?:403|418|429)(?![\d.])/i],
    ['timeout', /timeout|timed out/i],
    ['browser', /target (?:page|closed|crashed)|has been closed|browser.*(?:closed|disconnected|crash)|page crashed/i],
];

/** Dropped connections are the proxy's fault when there is one, a passing hiccup otherwise. */
const CONNECTION_DROPPED = /ERR_CONNECTION_(?:RESET|CLOSED|REFUSED|ABORTED|TIMED_OUT)|ERR_EMPTY_RESPONSE|ERR_SSL|ERR_CERT|ERR_TIMED_OUT/i;

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function classifyScrapeError(error: unknown, viaProxy = false): ScrapeErrorKind {
    const message = messageOf(error);
    if (viaProxy && CONNECTION_DROPPED.test(message)) return 'proxy';
    // The first line carries the reason; the call log below it repeats the URL and page text
    const headline = message.split('\n')[0];
    return PATTERNS.find(([, pattern]) => pattern.test(headline))?.[0]
        ?? PATTERNS.find(([, pattern]) => pattern.test(message))?.[0]
        ?? 'other';
}

/** The reason in one short line a user can read, without stack traces, colours or call logs. */
export function describeError(error: unknown): string {
    const clean = messageOf(error)
        .replace(/\u001b\[[0-9;]*m/g, '')
        .replace(/\n?=*\s*(?:Call log|logs)\b[\s\S]*$/i, '');
    const lines = clean.split('\n').map(l => l.trim()).filter(Boolean);
    // Prisma puts a code excerpt first and the reason last
    const line = /^Invalid `/.test(lines[0] ?? '') ? lines[lines.length - 1] : lines[0];
    return (line || 'Unknown error').slice(0, 300);
}

const EXPLANATIONS: Partial<Record<ScrapeErrorKind, string>> = {
    proxy: 'The proxy did not accept the connection',
    offline: 'No internet connection',
    timeout: 'Google Maps did not respond in time',
    browser: 'The browser closed unexpectedly',
};

/** What to store on a grid point that could not be captured. */
export function explainScrapeError(error: unknown, viaProxy = false): string {
    return EXPLANATIONS[classifyScrapeError(error, viaProxy)] ?? describeError(error);
}
