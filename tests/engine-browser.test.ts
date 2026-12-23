import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

// Playwright reads this once, when it is loaded
const { installed, folder } = await vi.hoisted(async () => {
    const fs = await import('node:fs');
    const nodePath = await import('node:path');
    const folder = fs.mkdtempSync(nodePath.join((await import('node:os')).tmpdir(), 'gbp-browsers-'));
    const installed = process.env.PLAYWRIGHT_BROWSERS_PATH;
    process.env.PLAYWRIGHT_BROWSERS_PATH = folder;
    return { installed, folder };
});
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { POST as lookup } from '@/app/api/scans/lookup/route';
import { BrowserMissingError, chromium, findMissingBrowser, getElectronLaunchDefaults, launchChromium } from '@/lib/browser';
import { jsonRequest } from './fixtures/engine/fakes';

const launch = () => launchChromium({ headless: true, ...getElectronLaunchDefaults() });
const work = mkdtempSync(path.join(tmpdir(), 'gbp-browser-'));

/** The headless browser this version of Playwright starts, if this computer has it. */
const cache = installed ?? {
    darwin: path.join(homedir(), 'Library/Caches/ms-playwright'),
    win32: path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright'),
}[process.platform as string] ?? path.join(homedir(), '.cache/ms-playwright');
const revision = chromium.executablePath().match(/chromium-(\d+)/)?.[1];
const shell = existsSync(cache) ? readdirSync(cache).find(name => name.startsWith('chromium_headless_shell') && name.endsWith(`-${revision}`)) : undefined;

/** A browser folder as Playwright lays it out, holding a program that cannot run. */
function brokenBrowser(complete: boolean): string {
    const dir = path.join(work, `chromium_headless_shell-${complete ? 1 : 2}`);
    const program = path.join(dir, 'shell', 'chrome-headless-shell');
    mkdirSync(path.dirname(program), { recursive: true });
    writeFileSync(program, 'half a file');
    chmodSync(program, 0o644);
    if (complete) writeFileSync(path.join(dir, 'INSTALLATION_COMPLETE'), '');
    return program;
}

afterEach(() => { vi.unstubAllEnvs(); });
afterAll(() => {
    rmSync(work, { recursive: true, force: true });
    rmSync(folder, { recursive: true, force: true });
});

describe('without an installed browser', () => {
    it('tells users of the source code what to install', async () => {
        await expect(launch()).rejects.toThrow(BrowserMissingError);
        await expect(launch()).rejects.toThrow(/npx playwright install chromium/);
        expect(await findMissingBrowser()).toBeInstanceOf(BrowserMissingError);
    });

    it('tells users of the desktop app to wait for the download', async () => {
        vi.stubEnv('GEORANKER_IS_ELECTRON', '1');
        const { message } = (await findMissingBrowser())!;
        expect(message).toMatch(/still being downloaded.*notice at the bottom right is gone/);
        expect(message).not.toMatch(/npx/);
    });

    it('names a wrong path in the settings', async () => {
        vi.stubEnv('PLAYWRIGHT_CHROMIUM_PATH', path.join(work, 'nothing-here'));
        expect((await findMissingBrowser())!.message).toMatch(/nothing-here.*PLAYWRIGHT_CHROMIUM_PATH/);
    });

    it('is the answer of the business search', async () => {
        const res = await lookup(jsonRequest('POST', { query: 'plumber chicago' }));
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: expect.stringMatching(/npx playwright install chromium/), code: 'BROWSER_MISSING' });
    });
});

describe('a browser that does not start', () => {
    it('counts as missing while it is being unpacked', async () => {
        vi.stubEnv('PLAYWRIGHT_CHROMIUM_PATH', brokenBrowser(false));
        expect(await findMissingBrowser()).toBeInstanceOf(BrowserMissingError);
    });

    it('is broken once it is complete: nothing waits for it, and its own error is shown', async () => {
        vi.stubEnv('PLAYWRIGHT_CHROMIUM_PATH', brokenBrowser(true));
        expect(await findMissingBrowser()).toBeNull();
        const error = await launch().catch(e => e);
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(BrowserMissingError);
    });
});

// Last, because it installs one
it.skipIf(!shell)('is found when only the headless shell is installed, as in the desktop app', async () => {
    symlinkSync(path.join(cache, shell!), path.join(folder, shell!), 'junction');
    expect(existsSync(chromium.executablePath())).toBe(false);
    expect(await findMissingBrowser()).toBeNull();
}, 30_000);
