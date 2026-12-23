import { NextResponse, type NextRequest } from 'next/server';
import { rejectionReason } from '@/lib/requestGuard';

export function proxy(request: NextRequest) {
    const reason = rejectionReason(request.headers, { desktop: process.env.GEORANKER_IS_ELECTRON === '1' });
    if (reason) return NextResponse.json({ error: reason }, { status: 403 });
    return NextResponse.next();
}

export const config = {
    matcher: '/api/:path*',
};
