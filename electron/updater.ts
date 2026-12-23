import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import fs from 'fs';
import path from 'path';
import { isPackaged } from './paths';
import { log } from './log';

const REPO_URL = 'https://github.com/danishfareed/Google-Maps-SERP';
const FIRST_CHECK_MS = 5_000;
const CHECK_INTERVAL_MS = 12 * 60 * 60_000;

export interface UpdateState {
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  percent?: number;
  error?: string;
  /** The user has to download and install the new version themselves. */
  manual: boolean;
}

let mainWindow: BrowserWindow | null = null;

/**
 * macOS only installs updates that are signed with the developer certificate
 * the running app was signed with. Without one, the app can announce a new
 * version but not install it. The same goes for Linux when the app was neither
 * started as an AppImage nor installed from the .deb package.
 */
export function needsManualUpdate(): boolean {
  if (process.platform === 'win32') return false;
  if (process.platform === 'linux') {
    return !process.env.APPIMAGE && !fs.existsSync(path.join(process.resourcesPath, 'package-type'));
  }
  return true;
}

/** File names are set by artifactName in electron-builder.yml. */
export function getDownloadUrl(version: string): string {
  const base = `${REPO_URL}/releases`;
  if (process.platform !== 'darwin') return `${base}/tag/v${version}`;
  const appleSilicon = process.arch === 'arm64' || app.runningUnderARM64Translation;
  return `${base}/download/v${version}/GBP-Rank-Tracker-${version}${appleSilicon ? '' : '-intel'}.dmg`;
}

let state: UpdateState = { status: 'idle', manual: needsManualUpdate() };

function setState(next: Partial<UpdateState>): void {
  state = { ...state, ...next };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-state', state);
}

function toText(notes: unknown): string {
  const text = Array.isArray(notes) ? notes.map((n) => n?.note || '').join('\n') : String(notes || '');
  return text
    .replace(/<\/(p|li|h\d|tr|div)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
    .slice(0, 4000);
}

function describeError(err: any): string {
  const message = String(err?.message || err);
  if (/ENOTFOUND|ECONN|ETIMEDOUT|ENETUNREACH|EAI_AGAIN|net::ERR_/.test(message)) {
    return 'Could not reach GitHub to check for updates. Check your internet connection.';
  }
  return message.split('\n')[0].slice(0, 300);
}

export async function checkForUpdates(): Promise<UpdateState> {
  if (!isPackaged()) return { ...state, status: 'current' };
  if (['checking', 'downloading', 'downloaded'].includes(state.status)) return state;
  const previous = state;
  setState({ status: 'checking', error: undefined });
  try {
    const result = await autoUpdater.checkForUpdates();
    if (result?.isUpdateAvailable) {
      const { version, releaseNotes } = result.updateInfo;
      setState({
        status: 'available',
        version,
        releaseNotes: toText(releaseNotes),
        releaseUrl: `${REPO_URL}/releases/tag/v${version}`,
      });
    } else {
      setState({ status: 'current' });
    }
  } catch (err) {
    log('ERROR', 'Update check failed:', describeError(err));
    // A failed background check must not take back an update already announced.
    if (previous.status === 'available') setState(previous);
    else setState({ status: 'error', error: describeError(err) });
  }
  return state;
}

async function downloadUpdate(): Promise<UpdateState> {
  if (!state.version) return state;
  if (state.manual) {
    await shell.openExternal(getDownloadUrl(state.version));
    return state;
  }
  setState({ status: 'downloading', percent: 0, error: undefined });
  try {
    await autoUpdater.downloadUpdate();
  } catch (err) {
    log('ERROR', 'Update download failed:', describeError(err));
    setState({ status: 'available', percent: undefined, error: describeError(err) });
  }
  return state;
}

/** IPC used by the interface. Registered in development as well. */
export function registerUpdateHandlers(): void {
  ipcMain.handle('get-version', () => app.getVersion());
  ipcMain.handle('get-update-state', () => state);
  ipcMain.handle('check-for-updates', () => checkForUpdates());
  ipcMain.handle('download-update', () => downloadUpdate());
  ipcMain.handle('install-update', () => {
    if (state.status === 'downloaded') autoUpdater.quitAndInstall(false, true);
  });
}

/** Look for updates regularly. Only call in packaged builds. */
export function initUpdater(win: BrowserWindow): void {
  mainWindow = win;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = !state.manual;

  autoUpdater.on('download-progress', (p) => setState({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', () => setState({ status: 'downloaded', percent: 100 }));
  // Failures are also thrown by the calls above; without a listener they would
  // count as an uncaught exception.
  autoUpdater.on('error', () => undefined);

  setTimeout(() => void checkForUpdates(), FIRST_CHECK_MS);
  setInterval(() => void checkForUpdates(), CHECK_INTERVAL_MS);
}
