import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canSelfUpdate, runSelfUpdate } from '../src/lib/selfUpdate';
import { isForwardedFromElsewhere, isLoopbackHost, rejectionReason } from '../src/lib/requestGuard';

describe('rejectionReason', () => {
    const check = (headers: Record<string, string>, desktop = false) => rejectionReason(new Headers(headers), { desktop });

    it('allows the app itself and programs without browser headers', () => {
        expect(check({ host: 'localhost:3000' })).toBeNull();
        expect(check({ host: 'localhost:3000', origin: 'http://localhost:3000' })).toBeNull();
        expect(check({ host: '192.168.1.5:3000', origin: 'http://192.168.1.5:3000' })).toBeNull();
        expect(check({ host: '127.0.0.1:47811', origin: 'http://127.0.0.1:47811' }, true)).toBeNull();
        expect(check({ host: 'internal:3000', 'x-forwarded-host': 'seo.example.com', origin: 'https://seo.example.com' })).toBeNull();
        expect(check({ host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })).toBeNull();
    });

    it('refuses other websites', () => {
        expect(check({ host: 'localhost:3000', origin: 'https://evil.com' })).toBeTruthy();
        expect(check({ host: 'localhost:3000', origin: 'http://localhost:8080' })).toBeTruthy();
        expect(check({ host: 'localhost:3000', origin: 'null' })).toBeTruthy();
        expect(check({ host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })).toBeTruthy();
    });

    it('refuses a foreign name for the desktop app', () => {
        expect(check({ host: 'evil.com:47811', origin: 'http://evil.com:47811' }, true)).toBeTruthy();
    });
});

describe('local address checks', () => {
    it('compare the whole host name', () => {
        for (const host of ['localhost', 'localhost:3000', '127.0.0.1:1', '[::1]:3000']) expect(isLoopbackHost(host), host).toBe(true);
        for (const host of ['localhost.evil.com', '127.0.0.1.evil.com:80', '192.168.1.2', '', null]) expect(isLoopbackHost(host), String(host)).toBe(false);
    });

    it('notice visitors behind a proxy', () => {
        expect(isForwardedFromElsewhere(new Headers())).toBe(false);
        expect(isForwardedFromElsewhere(new Headers({ 'x-forwarded-for': '::1' }))).toBe(false);
        expect(isForwardedFromElsewhere(new Headers({ 'x-forwarded-for': '203.0.113.9, 127.0.0.1' }))).toBe(true);
    });
});

/** Works on a throwaway repository whose "GitHub" is a folder next to it. */
describe('runSelfUpdate', () => {
    let dir: string;
    let author: string;
    let app: string;

    const git = (cwd: string, ...args: string[]) => execFileSync('git', [
        '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...args,
    ], { cwd, stdio: 'pipe' });

    const release = (version: string, prismaCode: string) => {
        fs.mkdirSync(path.join(author, 'prisma-stub/build'), { recursive: true });
        fs.writeFileSync(path.join(author, 'prisma-stub/package.json'), JSON.stringify({ name: 'prisma', version }));
        fs.writeFileSync(path.join(author, 'prisma-stub/build/index.js'), prismaCode);
        fs.writeFileSync(path.join(author, '.gitignore'), 'node_modules\n*.txt\npackage-lock.json\n');
        fs.writeFileSync(path.join(author, 'package.json'), JSON.stringify({
            name: 'stub', version, private: true,
            scripts: { build: 'node -e "require(\'fs\').writeFileSync(\'built.txt\',\'yes\')"' },
            dependencies: { prisma: 'file:./prisma-stub' },
        }));
        git(author, 'add', '-A');
        git(author, 'commit', '-m', version);
        git(author, 'push', 'origin', 'main');
    };

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-update-'));
        author = path.join(dir, 'author');
        app = path.join(dir, 'app');
        fs.mkdirSync(author);
        git(dir, 'init', '--bare', '-b', 'main', 'remote.git');
        git(author, 'init', '-b', 'main');
        git(author, 'remote', 'add', 'origin', path.join(dir, 'remote.git'));
        release('1.0.0', '');
        git(dir, 'clone', path.join(dir, 'remote.git'), 'app');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const RECORD_ARGS = `require('fs').writeFileSync('args.txt', process.argv.slice(2).join(' '))`;

    it('updates code, packages and database, in this order', async () => {
        release('1.1.0', RECORD_ARGS);
        const backup = vi.fn(async () => {
            expect(fs.existsSync(path.join(app, 'args.txt'))).toBe(false);
            return 'backup.db';
        });
        const result = await runSelfUpdate(app, backup);
        expect(result).toMatchObject({ success: true, version: '1.1.0' });
        expect(backup).toHaveBeenCalledOnce();
        expect(fs.readFileSync(path.join(app, 'args.txt'), 'utf8')).toBe('db push --skip-generate');
        expect(fs.existsSync(path.join(app, 'built.txt'))).toBe(false);
        expect(result.logs.join('\n')).toContain('backup.db');
    }, 60_000);

    it('builds again when a production server runs', async () => {
        vi.stubEnv('NODE_ENV', 'production');
        release('1.1.0', RECORD_ARGS);
        expect(await runSelfUpdate(app, async () => null)).toMatchObject({ success: true });
        expect(fs.existsSync(path.join(app, 'built.txt'))).toBe(true);
    }, 60_000);

    it('stops when the database upgrade would lose data', async () => {
        release('1.1.0', `console.error('Use the --accept-data-loss flag'); process.exit(1)`);
        const result = await runSelfUpdate(app, async () => null);
        expect(result.success).toBe(false);
        expect(result.error).toContain('database could not be upgraded');
        expect(result.logs.join('\n')).toContain('--accept-data-loss');
    }, 60_000);

    it('stops before anything else when local changes are in the way', async () => {
        release('1.1.0', RECORD_ARGS);
        fs.writeFileSync(path.join(app, 'package.json'), '{"version":"my own"}');
        const backup = vi.fn(async () => null);
        const result = await runSelfUpdate(app, backup);
        expect(result.success).toBe(false);
        expect(result.error).toContain('undo or commit');
        expect(backup).not.toHaveBeenCalled();
    }, 60_000);

    it('is offered only for a git checkout outside the desktop app', () => {
        expect(canSelfUpdate(app)).toBe(true);
        expect(canSelfUpdate(dir)).toBe(false);
        vi.stubEnv('GEORANKER_IS_ELECTRON', '1');
        expect(canSelfUpdate(app)).toBe(false);
    });
});
