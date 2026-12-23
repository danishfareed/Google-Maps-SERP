/**
 * The app has no login, because it only serves the person at this computer. Any
 * website open in the same browser can still send requests to it, so the origin
 * of a request is checked before it reaches an API route.
 */

/** "127.0.0.1:3000" -> "127.0.0.1", "[::1]:3000" -> "::1" */
function hostnameOf(host: string): string {
    try {
        return new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, '');
    } catch {
        return '';
    }
}

export function isLoopbackHost(host: string | null): boolean {
    return ['localhost', '127.0.0.1', '::1'].includes(hostnameOf(host || ''));
}

/**
 * False when a website may have pointed its own domain at this computer to read
 * the app. That needs a domain name, so plain addresses and names of the local
 * network are fine. Only the desktop app is always reached as 127.0.0.1.
 */
export function isKnownHost(host: string | null, { desktop, allowed = '' }: { desktop: boolean; allowed?: string }): boolean {
    const name = hostnameOf(host || '');
    if (isLoopbackHost(host)) return true;
    if (desktop || !name) return false;
    const isAddress = name.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(name);
    return isAddress || !name.includes('.') || /\.(local|localhost)$/.test(name)
        || allowed.toLowerCase().split(',').some(entry => entry.trim() === name);
}

/** True when a proxy in front of the server says the visitor is on another computer. */
export function isForwardedFromElsewhere(headers: Headers): boolean {
    const visitor = headers.get('x-forwarded-for')?.split(',')[0].trim();
    return Boolean(visitor) && !['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost'].includes(visitor!);
}

function hostOfOrigin(origin: string): string | null {
    try {
        return new URL(origin).host;
    } catch {
        return null; // "null" is sent by sandboxed frames and local files
    }
}

/**
 * Why an API request must be refused, or null when it is fine. Programs such as
 * curl send none of these headers and are allowed.
 */
export function rejectionReason(headers: Headers): string | null {
    const host = headers.get('host');
    const origin = headers.get('origin');
    if (origin !== null) {
        const allowed = [host, headers.get('x-forwarded-host')].filter(Boolean);
        return allowed.includes(hostOfOrigin(origin)) ? null : 'Requests from other websites are not allowed';
    }

    // Pictures and scripts of another website are requested without an Origin.
    if (headers.get('sec-fetch-site') === 'cross-site' && headers.get('sec-fetch-mode') !== 'navigate') {
        return 'Requests from other websites are not allowed';
    }
    return null;
}
