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
export function rejectionReason(headers: Headers, { desktop }: { desktop: boolean }): string | null {
    const host = headers.get('host');

    // The desktop app is only reached under this name. Another one means that a
    // website's domain was pointed at this computer.
    if (desktop && !isLoopbackHost(host)) return 'Unknown host';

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
