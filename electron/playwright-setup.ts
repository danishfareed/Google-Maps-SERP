import { BrowserWindow, ipcMain } from 'electron';
import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import { getPlaywrightBrowsersPath, getPlaywrightCliPath, isBrowserInstalled } from './paths';
import { log } from './log';

/** Playwright reports progress every 10%, which takes minutes on a slow line. */
const STALLED_AFTER_MS = 5 * 60_000;

export interface BrowserState {
  status: 'checking' | 'downloading' | 'ready' | 'error';
  percent?: number;
  size?: string;
  error?: string;
}

let mainWindow: BrowserWindow | null = null;
let state: BrowserState = { status: 'checking' };
let running: Promise<boolean> | null = null;
let installer: ChildProcess | null = null;

function setState(next: BrowserState): void {
  state = next;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('browser-state', state);
}

export function registerBrowserHandlers(): void {
  ipcMain.handle('get-browser-state', () => state);
  ipcMain.handle('install-browser', async () => {
    await ensurePlaywrightBrowser(mainWindow);
    return state;
  });
}

/**
 * Check that the browser for scans is installed and download it if not. The
 * interface shows the state and offers to try again after a failure.
 *
 * The download runs the *bundled* playwright-core CLI under the Electron
 * binary in Node mode (ELECTRON_RUN_AS_NODE=1), so users need no Node.js and the
 * browser revision always matches the one the scanner looks for.
 *
 * Never rejects: a failed download must not surface as a crash dialog.
 */
export function ensurePlaywrightBrowser(win: BrowserWindow | null): Promise<boolean> {
  mainWindow = win;
  running ??= install()
    .catch((err: any) => {
      log('ERROR', 'Browser setup failed:', err?.message || String(err));
      setState({ status: 'error', error: 'The browser engine could not be installed.' });
      return false;
    })
    .finally(() => { running = null; });
  return running;
}

async function install(): Promise<boolean> {
  if (isBrowserInstalled()) {
    setState({ status: 'ready' });
    return true;
  }

  const cliPath = getPlaywrightCliPath();
  if (!cliPath) {
    log('ERROR', 'Bundled playwright-core CLI not found');
    setState({ status: 'error', error: 'The app is incomplete. Please install it again.' });
    return false;
  }

  log('INFO', 'Downloading the browser engine...');
  setState({ status: 'downloading' });
  const browsersPath = getPlaywrightBrowsersPath();
  fs.mkdirSync(browsersPath, { recursive: true });

  const failure = await runInstall(cliPath, browsersPath);
  if (failure === null && isBrowserInstalled()) {
    log('INFO', 'Browser engine installed');
    setState({ status: 'ready' });
    return true;
  }

  log('ERROR', 'Browser download failed:', failure || 'the browser is still missing after the installation');
  setState({ status: 'error', error: explain(failure || '') });
  return false;
}

function explain(output: string): string {
  if (/ENOSPC|no space left/i.test(output)) {
    return 'There is not enough free disk space for the browser engine (about 350 MB).';
  }
  if (/ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|timed? ?out|Download failed|certificate/i.test(output)) {
    return 'The browser engine could not be downloaded. Check your internet connection, and that cdn.playwright.dev is not blocked by a firewall.';
  }
  return 'The browser engine could not be installed. Details are in the log file.';
}

/** Run `playwright-core install`. Resolves with null, or the output of a failed run. */
function runInstall(cliPath: string, browsersPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    let output = '';
    let stalled: NodeJS.Timeout;

    const child = spawn(process.execPath, [cliPath, 'install', 'chromium-headless-shell'], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        PLAYWRIGHT_BROWSERS_PATH: browsersPath,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    installer = child;

    const finish = (result: string | null) => {
      clearTimeout(stalled);
      installer = null;
      resolve(result);
    };
    const watch = () => {
      clearTimeout(stalled);
      stalled = setTimeout(() => {
        output += '\ntimed out';
        child.kill();
      }, STALLED_AFTER_MS);
    };
    watch();

    const onOutput = (data: Buffer) => {
      watch();
      const text = data.toString();
      output = (output + text).slice(-4000);
      const progress = [...text.matchAll(/(\d+)% of ([\d.]+ \w+)/g)].pop();
      if (progress) setState({ status: 'downloading', percent: Number(progress[1]), size: progress[2] });
    };
    child.stdout?.on('data', onOutput);
    child.stderr?.on('data', onOutput);
    child.on('error', (err) => finish(err.message));
    child.on('close', (code) => finish(code === 0 ? null : output.trim() || `exit code ${code}`));
  });
}

/** Stop a running download, for when the app quits. Playwright starts over next time. */
export function stopBrowserInstall(): void {
  installer?.kill();
}
