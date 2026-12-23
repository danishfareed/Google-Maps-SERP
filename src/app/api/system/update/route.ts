import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { isForwardedFromElsewhere, isLoopbackHost, rejectionReason } from '@/lib/requestGuard';
import { canSelfUpdate, readVersion, runSelfUpdate } from '@/lib/selfUpdate';

const PROJECT_ROOT = process.cwd();

const globalForUpdate = globalThis as unknown as { gbpUpdateRunning?: boolean };

export async function GET() {
    return NextResponse.json({ version: readVersion(PROJECT_ROOT), canUpdate: canSelfUpdate(PROJECT_ROOT) });
}

/** Copy the database next to itself, including what is still in its write-ahead log. */
async function backupDatabase(): Promise<string | null> {
    const databases = await prisma.$queryRaw<{ name: string; file: string }[]>`PRAGMA database_list`;
    const file = databases.find(d => d.name === 'main')?.file;
    if (!file) return null;
    const target = `${file}.backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    await prisma.$executeRawUnsafe('VACUUM INTO ?', target);
    return target;
}

export async function POST(req: Request) {
    // In Electron, updates are handled by electron-updater, not git pull
    if (process.env.GEORANKER_IS_ELECTRON === '1') {
        return NextResponse.json({ error: 'Use the desktop app updater instead' }, { status: 400 });
    }

    // This replaces the program code, so only the person at this computer may
    // start it. The origin is checked here as well as in src/proxy.ts, so that
    // the route never depends on the proxy being in place.
    if (!isLoopbackHost(req.headers.get('host')) || isForwardedFromElsewhere(req.headers)) {
        return NextResponse.json({ error: 'Updates can only be started on the computer that runs the app (http://localhost)' }, { status: 403 });
    }
    const refused = rejectionReason(req.headers, { desktop: false });
    if (refused) return NextResponse.json({ error: refused }, { status: 403 });

    if (!canSelfUpdate(PROJECT_ROOT)) {
        return NextResponse.json({
            error: 'This copy was not installed with git and cannot update itself. Download the new version from GitHub.',
        }, { status: 409 });
    }
    if (globalForUpdate.gbpUpdateRunning) {
        return NextResponse.json({ error: 'An update is already running' }, { status: 409 });
    }

    globalForUpdate.gbpUpdateRunning = true;
    try {
        const result = await runSelfUpdate(PROJECT_ROOT, backupDatabase);
        if (!result.success) {
            await logger.error(`Update failed: ${result.error}`, 'SYSTEM', { logs: result.logs });
            return NextResponse.json({ success: false, error: result.error, logs: result.logs }, { status: 500 });
        }
        return NextResponse.json({
            success: true,
            newVersion: result.version,
            logs: result.logs,
            message: 'Update successful! Please restart the app to apply changes.',
        });
    } finally {
        globalForUpdate.gbpUpdateRunning = false;
    }
}
