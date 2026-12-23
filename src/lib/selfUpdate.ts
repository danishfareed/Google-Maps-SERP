import { exec, execFile } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { promisify } from 'util';

const STEP_TIMEOUT_MS = 10 * 60_000;
const OPTIONS = { timeout: STEP_TIMEOUT_MS, maxBuffer: 20 * 1024 * 1024 };

export interface UpdateOutcome {
    success: boolean;
    version: string;
    logs: string[];
    error?: string;
}

export function readVersion(root: string): string {
    try {
        return JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf-8')).version || 'unknown';
    } catch {
        return 'unknown';
    }
}

/** Only a copy made with `git clone` can be updated in place. */
export function canSelfUpdate(root: string): boolean {
    return process.env.GEORANKER_IS_ELECTRON !== '1' && existsSync(path.join(root, '.git'));
}

class StepError extends Error {}

/**
 * Update an installation that runs from source: fetch the code, install its
 * packages, back up and upgrade the database and, for a production server,
 * build again. Stops at the first step that fails.
 */
export async function runSelfUpdate(root: string, backupDatabase: () => Promise<string | null>): Promise<UpdateOutcome> {
    const logs: string[] = [];

    const step = async (label: string, hint: string, run: () => Promise<{ stdout: string; stderr: string }>) => {
        logs.push(`[${label}] started`);
        try {
            const { stdout, stderr } = await run();
            for (const text of [stdout, stderr]) if (text.trim()) logs.push(`[${label}] ${text.trim()}`);
        } catch (error: any) {
            const output = [error.stdout, error.stderr].filter(Boolean).join('\n').trim() || error.message;
            logs.push(`[${label}] FAILED: ${output}`);
            throw new StepError(hint);
        }
    };
    const program = (file: string, args: string[]) => promisify(execFile)(file, args, { cwd: root, ...OPTIONS });
    const npm = (command: string) => promisify(exec)(`npm ${command}`, { cwd: root, ...OPTIONS });

    try {
        await step('git', 'The new version could not be downloaded. If you changed files of the app, undo or commit those changes first.',
            () => program('git', ['pull', '--ff-only', 'origin', 'main']));
        await step('packages', 'The packages of the new version could not be installed. Run "npm install" in the app folder.',
            () => npm('install --no-audit --no-fund'));

        const backup = await backupDatabase();
        if (backup) logs.push(`[database] Backup: ${backup}`);
        // Without --accept-data-loss: Prisma stops instead of dropping columns that hold data.
        await step('database', 'The database could not be upgraded and was left as it is. Run "npx prisma db push" in the app folder to see why.',
            () => program(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'db', 'push', '--skip-generate']));

        if (process.env.NODE_ENV === 'production') {
            await step('build', 'The new version could not be built. Run "npm run build" in the app folder.', () => npm('run build'));
        }
        return { success: true, version: readVersion(root), logs };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!(error instanceof StepError)) logs.push(`FAILED: ${message}`);
        return { success: false, version: readVersion(root), logs, error: message };
    }
}
