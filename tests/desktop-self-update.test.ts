import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canSelfUpdate, runSelfUpdate } from '../src/lib/selfUpdate';
import { NextRequest } from 'next/server';
import { isForwardedFromElsewhere, isKnownHost, isLoopbackHost, rejectionReason } from '../src/lib/requestGuard';
import { config, proxy } from '../src/proxy';

describe('rejectionReason', () => {
    const check = (headers: Record<string, string>) => rejectionReason(new Headers(headers));

    it('allows the app itself and programs without browser headers', () => {
        expect(check({ host: 'localhost:3000' })).toBeNull();
        expect(check({ host: 'localhost:3000', origin: 'http://localhost:3000' })).toBeNull();
        expect(check({ host: '192.168.1.5:3000', origin: 'http://192.168.1.5:3000' })).toBeNull();
        expect(check({ host: '127.0.0.1:47811', origin: 'http://127.0.0.1:47811' })).toBeNull();
        expect(check({ host: 'internal:3000', 'x-forwarded-host': 'seo.example.com', origin: 'https://seo.example.com' })).toBeNull();
        expect(check({ host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })).toBeNull();
    });

    it('refuses other websites', () => {
        expect(check({ host: 'localhost:3000', origin: 'https://evil.com' })).toBeTruthy();
        expect(check({ host: 'localhost:3000', origin: 'http://localhost:8080' })).toBeTruthy();
        expect(check({ host: 'localhost:3000', origin: 'null' })).toBeTruthy();
        expect(check({ host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })).toBeTruthy();
    });

});

describe('proxy', () => {
    afterEach(() => vi.unstubAllEnvs());
    const status = (url: string, host: string, headers = {}) => proxy(new NextRequest(url, { headers: { host, ...headers } })).status;

    it.each(['/', '/reports', '/scans/abc', '/api/scans'])('answers %s only under a known name', (page) => {
        const url = `http://127.0.0.1:3000${page}`;
        for (const desktop of ['1', '']) {
            vi.stubEnv('GEORANKER_IS_ELECTRON', desktop);
            expect(status(url, '127.0.0.1:47811')).toBe(200);
            expect(status(url, 'evil.com:47811')).toBe(403);
            expect(status(url, '192.168.1.5.evil.com')).toBe(403);
        }
        vi.stubEnv('GBP_ALLOWED_HOSTS', 'other.example.com, seo.example.com');
        expect(status(url, 'seo.example.com')).toBe(200);
        expect(status(url, 'evil.example.com')).toBe(403);
    });

    it('checks the origin of API requests only', () => {
        const other = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' };
        expect(status('http://localhost:3000/api/scans', 'localhost:3000', other)).toBe(403);
        expect(status('http://localhost:3000/scans', 'localhost:3000', other)).toBe(200);
    });

    it('covers pages and API routes, not program files', () => {
        const covered = (path: string) => new RegExp(`^${config.matcher}$`).test(path);
        for (const path of ['/', '/reports', '/scans/x', '/api/scans', '/releases.json']) expect(covered(path), path).toBe(true);
        for (const path of ['/_next/static/a.js', '/icons/icon-192.png', '/manifest.json']) expect(covered(path), path).toBe(false);
    });

    it('allows addresses and local names when run from source, but only this computer for the desktop app', () => {
        for (const host of ['192.168.1.5:3000', '[fe80::1]:3000', 'my-pc:3000', 'my-pc.local']) {
            expect(isKnownHost(host, { desktop: false }), host).toBe(true);
            expect(isKnownHost(host, { desktop: true }), host).toBe(false);
        }
        expect(isKnownHost(null, { desktop: false })).toBe(false);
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
