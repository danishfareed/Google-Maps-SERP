import { NextResponse, type NextRequest } from 'next/server';
import { isKnownHost, rejectionReason } from '@/lib/requestGuard';

const refuse = (error: string) => NextResponse.json({ error }, { status: 403 });

export function proxy(request: NextRequest) {
    const desktop = process.env.GEORANKER_IS_ELECTRON === '1';
    // Pages contain scans as well, so this applies to them too.
    if (!isKnownHost(request.headers.get('host'), { desktop, allowed: process.env.GBP_ALLOWED_HOSTS })) {
        return refuse(desktop ? 'Unknown host' : 'Unknown host. To open the app under this name, add it to GBP_ALLOWED_HOSTS in the file .env');
    }
    if (request.nextUrl.pathname.startsWith('/api/')) {
        const reason = rejectionReason(request.headers);
        if (reason) return refuse(reason);
    }
    return NextResponse.next();
}

export const config = {
    // Everything except program files and icons, which are the same for everyone
    matcher: '/((?!_next/|icons/|manifest\\.json$|favicon\\.ico$).*)',
};
