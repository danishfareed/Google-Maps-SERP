/**
 * Checks the running app from the inside and exits, 0 when everything works.
 * Started by scripts/smoke-test.js on the packaged app, on every platform,
 * before a release is published. It always runs on a data folder of its own.
 *
 * GBP_SMOKE_REPORT=<file>   write the results as JSON (a Windows app has no console)
 * GBP_SMOKE_SCAN=<id>       this scan, put in an old database, must have survived
 * GBP_SMOKE_BROWSER=1       also download and start the browser for scans
 * GBP_SMOKE_HIDDEN=1        do not show any windows
 */
import { app, BrowserWindow, session } from 'electron';
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { isSmokeTest } from './bootstrap';
import { getPlaywrightBrowsersPath, isBrowserInstalled, isPackaged } from './paths';
import { ensurePlaywrightBrowser } from './playwright-setup';
import { getServerPid, stopServer } from './server';
import { log } from './log';

const TIMEOUT_MS = process.env.GBP_SMOKE_BROWSER === '1' ? 10 * 60_000 : 3 * 60_000;

const PAGES = ['/', '/scans', '/scans/new', '/reviews', '/schedules', '/reports', '/tools', '/settings', '/help'];

const ENDPOINTS: Record<string, (body: any) => boolean> = {
  '/api/scans': (b) => Array.isArray(b.scans ?? b),
  '/api/dashboard': (b) => typeof b === 'object' && !b.error,
  '/api/settings': (b) => typeof b === 'object' && !b.error,
  '/api/reviews': (b) => Array.isArray(b.analyses ?? b),
  '/api/proxies': (b) => Array.isArray(b.proxies ?? b),
  '/api/locations/autocomplete?type=country': (b) => (b.results ?? b).length > 200,
  '/api/locations/autocomplete?type=postal&countryCode=US&q=60601': (b) => JSON.stringify(b).includes('60601'),
};

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
  ms: number;
}

const checks: CheckResult[] = [];
let finished = false;
let serverPort: number | undefined;

function writeReport(ok: boolean, reason?: string): void {
  const report = { ok, reason, version: app.getVersion(), platform: `${process.platform}-${process.arch}`, serverPort, checks };
  for (const c of checks) log(c.ok ? 'INFO' : 'ERROR', `[smoke] ${c.ok ? 'PASS' : 'FAIL'} ${c.name} (${c.ms} ms) ${c.detail}`);
  log(ok ? 'INFO' : 'ERROR', `[smoke] ${ok ? 'All checks passed' : `Failed: ${reason}`}`);
  if (process.env.GBP_SMOKE_REPORT) fs.writeFileSync(process.env.GBP_SMOKE_REPORT, JSON.stringify(report, null, 2));
}

/** End the test run because the app itself failed. */
export function failSmokeTest(reason: string): void {
  if (finished) return;
  finished = true;
  writeReport(false, reason);
  stopServer();
  app.exit(1);
}

if (isSmokeTest) {
  setTimeout(() => failSmokeTest(`No result after ${TIMEOUT_MS / 1000} seconds`), TIMEOUT_MS).unref();
}

async function check(name: string, run: () => Promise<string | void>): Promise<void> {
  const started = Date.now();
  try {
    const detail = await run();
    checks.push({ name, ok: true, detail: detail || '', ms: Date.now() - started });
  } catch (err: any) {
    checks.push({ name, ok: false, detail: err?.message || String(err), ms: Date.now() - started });
  }
}

async function until<T>(what: string, probe: () => Promise<T | false | undefined>, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (err: any) {
      lastError = err?.message || String(err);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${what} did not happen within ${timeoutMs / 1000} s${lastError ? `: ${lastError}` : ''}`);
}

export async function runSmokeTest(win: BrowserWindow, origin: string): Promise<void> {
  serverPort = Number(new URL(origin).port);
  const inPage = <T>(script: string): Promise<T> => win.webContents.executeJavaScript(script);

  // Requests go through the page, so they pass the same rules as the interface.
  const getJson = async (url: string): Promise<any> => {
    const { status, text } = await inPage<{ status: number; text: string }>(
      `fetch(${JSON.stringify(url)}).then(async (r) => ({ status: r.status, text: await r.text() }))`);
    if (status !== 200) throw new Error(`HTTP ${status}: ${text.slice(0, 200)}`);
    return JSON.parse(text);
  };

  const consoleErrors: string[] = [];
  win.webContents.on('console-message', (event) => {
    // Pictures from other sites are allowed to be unreachable.
    if (event.level === 'error' && !/net::ERR_/.test(event.message)) consoleErrors.push(event.message.slice(0, 300));
  });
  win.webContents.on('preload-error', (_event, file, err) => consoleErrors.push(`${file}: ${err.message}`));

  await check('app version reaches the page', async () => {
    const version = await inPage<string>('window.electronAPI.getVersion()');
    if (version !== app.getVersion()) throw new Error(`expected ${app.getVersion()}, got ${version}`);
    return version;
  });

  for (const [url, isValid] of Object.entries(ENDPOINTS)) {
    await check(`GET ${url}`, async () => {
      const body = await getJson(url);
      if (!isValid(body)) throw new Error(`unexpected answer: ${JSON.stringify(body).slice(0, 200)}`);
    });
  }

  await check('settings are stored', async () => {
    await inPage(`fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'smoke_test', value: 'yes' }) })`);
    if (!JSON.stringify(await getJson('/api/settings')).includes('smoke_test')) throw new Error('the value is missing');
  });

  const oldScan = process.env.GBP_SMOKE_SCAN;
  if (oldScan) {
    await check('scan from an old database is still there', async () => {
      const { scan } = await getJson(`/api/scans/${encodeURIComponent(oldScan)}`);
      if (scan?.results?.length !== 9) throw new Error(`expected 9 results, got ${scan?.results?.length}`);
      return `${scan.keyword}, ${scan.results.length} results`;
    });
    PAGES.push(`/scans/${encodeURIComponent(oldScan)}`);
  }

  for (const page of PAGES) {
    await check(`page ${page}`, async () => {
      consoleErrors.length = 0;
      await win.loadURL(origin + page);
      await until('Styling and interaction', () => inPage<boolean>(`(() => {
        const sidebar = document.querySelector('aside');
        return Boolean(sidebar && getComputedStyle(sidebar).position === 'fixed'
          && Object.keys(sidebar).some((k) => k.startsWith('__reactFiber')));
      })()`));
      await new Promise((r) => setTimeout(r, 500));
      if (consoleErrors.length) throw new Error(consoleErrors.join(' | '));
    });
  }

  await check('map tiles are requested with a Referer', async () => {
    const referer = new Promise<string>((resolve) => {
      session.defaultSession.webRequest.onSendHeaders({ urls: ['https://tile.openstreetmap.org/*'] }, (details) => {
        resolve(details.requestHeaders.Referer || details.referrer || '');
      });
    });
    await inPage(`void (new Image().src = 'https://tile.openstreetmap.org/0/0/0.png?' + Date.now())`);
    const value = await Promise.race([referer, new Promise<string>((r) => setTimeout(() => r('no request'), 10_000))]);
    if (!value.startsWith(origin)) throw new Error(`Referer is "${value}", OpenStreetMap would block the maps`);
    return value;
  });

  if (process.env.GBP_SMOKE_BROWSER === '1') {
    await check('browser for scans downloads', async () => {
      if (!(await ensurePlaywrightBrowser(win)) || !isBrowserInstalled()) throw new Error('see the log');
    });
    await check('browser for scans starts', async () => {
      // The server's own copy of playwright-core, started the way the server is
      const script = `require('playwright-core').chromium.launch({ headless: true }).then(async (b) => {
        const page = await b.newPage();
        await page.setContent('<title>works</title>');
        process.stdout.write(await page.title() + ' ' + b.version());
        await b.close();
      }).catch((e) => { process.stderr.write(String(e.message)); process.exit(1); });`;
      const result = spawnSync(process.execPath, ['-e', script], {
        cwd: path.join(process.resourcesPath, 'standalone'),
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PLAYWRIGHT_BROWSERS_PATH: getPlaywrightBrowsersPath() },
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true,
      });
      if (result.status !== 0) throw new Error((result.stderr || String(result.error)).slice(0, 1000));
      return result.stdout;
    });
  }

  if (isPackaged()) {
    await check('server comes back after a crash', async () => {
      const before = getServerPid();
      if (!before) throw new Error('no server process');
      process.kill(before, 'SIGKILL');
      await until('A restart', async () => {
        const pid = getServerPid();
        return pid && pid !== before && (await getJson('/api/scans')) && true;
      }, 60_000);
    });
  }

  if (finished) return;
  finished = true;
  const failed = checks.filter((c) => !c.ok);
  writeReport(failed.length === 0, failed.map((c) => c.name).join(', ') || undefined);
  if (failed.length) {
    stopServer();
    app.exit(1);
  } else {
    // The regular way out, so the runner can check that nothing stays behind.
    app.quit();
  }
}
