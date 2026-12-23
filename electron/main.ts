import { isSmokeTest } from './bootstrap';
import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, shell, WebContents } from 'electron';
import path from 'path';
import fs from 'fs';
import {
  getDatabasePath,
  getUserDataDir,
  isPackaged,
} from './paths';
import { log, initLogger, LOG_DIR, LOG_FILE } from './log';
import { setupDatabase } from './db-setup';
import { backupDatabase, findGoodBackup, restoreBackup } from './db-backup';
import { isDamagedDatabaseError } from './db-schema';
import { startServer, stopServer } from './server';
import { checkForUpdates, initUpdater, registerUpdateHandlers } from './updater';
import { ensurePlaywrightBrowser, registerBrowserHandlers, stopBrowserInstall } from './playwright-setup';
import { writeCrashReport, checkAndReportPreviousCrash } from './crash-reporter';
import { runSmokeTest, failSmokeTest } from './smoke-test';

const BACKUP_DIR = path.join(getUserDataDir(), 'backups');
const STATE_FILE = path.join(getUserDataDir(), 'window-state.json');
const MAX_RENDERER_RELOADS = 3;

// ─── State ────────────────────────────────────────────────────────────────
let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;
let serverPort = 0;
let isQuitting = false;

function getServerOrigin(): string {
  return `http://127.0.0.1:${serverPort}`;
}

// ─── Window State ─────────────────────────────────────────────────────────
interface WindowState {
  x?: number; y?: number;
  width: number; height: number;
  isMaximized?: boolean;
}

function loadWindowState(): WindowState {
  const fallback = { width: 1440, height: 900 };
  try {
    if (!fs.existsSync(STATE_FILE)) return fallback;
    const state: WindowState = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
    if (!(state.width > 0 && state.height > 0)) return fallback;

    // The monitor it was on may be gone. Keep the position only while enough
    // of the title bar can still be grabbed.
    const { x, y } = state;
    const visible = x !== undefined && y !== undefined && screen.getAllDisplays().some(({ workArea }) =>
      x + state.width > workArea.x + 100 && x < workArea.x + workArea.width - 100
      && y >= workArea.y - 10 && y < workArea.y + workArea.height - 50);
    return visible ? state : { width: state.width, height: state.height, isMaximized: state.isMaximized };
  } catch {
    // Corrupted state file — delete it so it doesn't fail on every launch
    fs.rmSync(STATE_FILE, { force: true });
    return fallback;
  }
}

function saveWindowState(win: BrowserWindow): void {
  try {
    // The size to return to when the window is no longer maximized
    const { x, y, width, height } = win.getNormalBounds();
    fs.writeFileSync(STATE_FILE, JSON.stringify({ x, y, width, height, isMaximized: win.isMaximized() }));
  } catch { /* best effort */ }
}

// ─── Navigation Rules ─────────────────────────────────────────────────────
function openExternally(url: string): void {
  let protocol = '';
  try { protocol = new URL(url).protocol; } catch { return; }
  // Other protocols can start programs on the user's computer.
  if (['https:', 'http:', 'mailto:'].includes(protocol)) {
    shell.openExternal(url).catch((err) => log('ERROR', 'Could not open a link:', err.message));
  }
}

/** Keep every window inside the app; other links open in the user's browser. */
function applyNavigationRules(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    // An empty window that the app itself fills, used for printing reports
    if (url === 'about:blank' || url === '') {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    }
    openExternally(url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event, url) => {
    let origin = '';
    try { origin = new URL(url).origin; } catch { /* not a valid address */ }
    if (origin === getServerOrigin()) return;
    event.preventDefault();
    openExternally(url);
  });

  contents.on('will-attach-webview', (event) => event.preventDefault());
}

// ─── Window Creation ──────────────────────────────────────────────────────
/** GBP_SMOKE_HIDDEN keeps a test run on a developer's machine out of the way. */
const showWindows = !(isSmokeTest && process.env.GBP_SMOKE_HIDDEN === '1');

function createSplashWindow(): BrowserWindow {
  const splash = new BrowserWindow({
    width: 400,
    height: 300,
    frame: false,
    transparent: false,
    resizable: false,
    show: showWindows,
    center: true,
    skipTaskbar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  // splash.html is copied next to the compiled main.js by copy-static.js.
  // The source location is checked as a fallback so a packaging slip degrades
  // to an empty splash rather than a chrome-error page (which then broke every
  // status update — see the executeJavaScript note in updateSplashStatus).
  const splashFile = [
    path.join(__dirname, 'splash.html'),
    path.join(__dirname, '..', 'splash.html'),
  ].find((candidate) => fs.existsSync(candidate));

  if (splashFile) {
    splash.loadFile(splashFile).catch((err: any) => {
      log('ERROR', `Failed to load splash screen: ${err?.message || err}`);
    });
  } else {
    log('ERROR', 'splash.html not found — continuing without splash content');
  }

  return splash;
}

function createMainWindow(): BrowserWindow {
  const state = loadWindowState();

  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: 'GBP Rank Tracker',
    titleBarStyle: 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,       // renderer cannot access Node APIs
      nodeIntegration: false,       // no require() in renderer
      webSecurity: true,            // enforce same-origin policy
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      // Sandbox the renderer — restricts OS-level access even if renderer is compromised
      sandbox: true,
    },
  });

  if (state.isMaximized && showWindows) win.maximize();

  // Save window state on resize/move (debounced)
  let saveTimeout: NodeJS.Timeout;
  const debouncedSave = () => {
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
      if (!win.isDestroyed()) saveWindowState(win);
    }, 500);
  };
  win.on('resize', debouncedSave);
  win.on('move', debouncedSave);

  // macOS: hide window instead of closing (click red X)
  win.on('close', (event) => {
    saveWindowState(win);
    if (process.platform === 'darwin' && !isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  // The page process can end, for example when memory runs out. Without a
  // reload the window stays blank until the app is restarted.
  let reloads = 0;
  win.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || isQuitting) return;
    const err = new Error(`Renderer process gone: ${details.reason} (exitCode ${details.exitCode})`);
    log('ERROR', err.message);
    writeCrashReport(err, LOG_FILE);
    if (++reloads <= MAX_RENDERER_RELOADS) win.webContents.reload();
  });

  return win;
}

/** Load a page of the app. A redirect while loading is not an error. */
async function loadApp(win: BrowserWindow, pathname = '/'): Promise<void> {
  try {
    await win.loadURL(getServerOrigin() + pathname);
  } catch (err: any) {
    if (err?.code !== 'ERR_ABORTED') throw err;
  }
}

/** After a server crash: show the page the user was on again. */
function reloadAfterServerRestart(port: number): void {
  const previousOrigin = getServerOrigin();
  serverPort = port;
  if (!mainWindow) return;

  let pathname = '/';
  try {
    const current = new URL(mainWindow.webContents.getURL());
    if (current.origin === previousOrigin) pathname = current.pathname + current.search;
  } catch { /* start at the dashboard */ }
  loadApp(mainWindow, pathname).catch((err) => log('ERROR', 'Failed to reload the window:', err.message));
}

// ─── Application Menu ─────────────────────────────────────────────────────
async function checkForUpdatesFromMenu(): Promise<void> {
  const update = await checkForUpdates();
  if (!mainWindow) return;
  mainWindow.show();
  if (update.status === 'available' || update.status === 'downloading' || update.status === 'downloaded') {
    return; // The notification in the window offers the next step.
  }
  await dialog.showMessageBox(mainWindow, update.status === 'error'
    ? { type: 'warning', message: 'Could not check for updates', detail: update.error }
    : { type: 'info', message: 'You have the latest version', detail: `GBP Rank Tracker ${app.getVersion()}` });
}

function createMenu(): void {
  const isMac = process.platform === 'darwin';
  const updateItem: Electron.MenuItemConstructorOptions = {
    label: 'Check for Updates…',
    enabled: isPackaged(),
    click: () => void checkForUpdatesFromMenu(),
  };

  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{
      label: 'GBP Rank Tracker',
      submenu: [
        { role: 'about' as const },
        updateItem,
        { type: 'separator' as const },
        { role: 'hide' as const },
        { role: 'hideOthers' as const },
        { role: 'unhide' as const },
        { type: 'separator' as const },
        { role: 'quit' as const },
      ],
    }] : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        // DevTools only available in development — not in packaged app
        ...(!isPackaged() ? [{ role: 'toggleDevTools' as const }] : []),
        { type: 'separator' as const },
        { role: 'resetZoom' as const },
        { role: 'zoomIn' as const },
        { role: 'zoomOut' as const },
        { type: 'separator' as const },
        { role: 'togglefullscreen' as const },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [
          { type: 'separator' as const },
          { role: 'front' as const },
        ] : [
          { role: 'close' as const },
        ]),
      ],
    },
    {
      label: 'Help',
      submenu: [
        ...(isMac ? [] : [updateItem, { type: 'separator' as const }]),
        {
          label: 'Open Logs Folder',
          click: () => void shell.openPath(LOG_DIR),
        },
        {
          label: 'Open Data Folder',
          click: () => void shell.openPath(getUserDataDir()),
        },
        { type: 'separator' },
        {
          label: 'Report a Bug',
          click: () => openExternally('https://github.com/danishfareed/Google-Maps-SERP/issues'),
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ─── Error Handling ───────────────────────────────────────────────────────
function showFatalError(title: string, message: string): void {
  log('ERROR', `FATAL: ${title} — ${message}`);
  if (isSmokeTest) {
    failSmokeTest(`${title}: ${message}`);
    return;
  }
  dialog.showErrorBox(title, `${message}\n\nLogs: ${LOG_DIR}`);
  app.quit();
}

// ─── Database ─────────────────────────────────────────────────────────────
async function prepareDatabase(): Promise<void> {
  try {
    const backup = await backupDatabase(getDatabasePath(), BACKUP_DIR, app.getVersion());
    if (backup) log('INFO', `Database backed up to ${backup}`);
  } catch (err: any) {
    log('ERROR', 'Database backup failed:', err.message);
    // The app may still start, but some scans or reviews can no longer be read.
    if (isDamagedDatabaseError(err) && !isSmokeTest) await offerRestore('Your database is damaged. Some scans or reviews may be missing.', 'Continue Without');
  }

  try {
    await setupDatabase();
  } catch (err: any) {
    if (isSmokeTest || !isDamagedDatabaseError(err)) throw err;
    log('ERROR', 'The database is damaged:', err.message);
    if (!(await offerRestore('Your database is damaged and cannot be opened.', 'Quit'))) throw err;
    await setupDatabase();
  }
}

/** Returns false when there is no usable backup or the user does not want it. */
async function offerRestore(message: string, otherwise: string): Promise<boolean> {
  const backup = findGoodBackup(BACKUP_DIR);
  if (!backup) {
    log('ERROR', 'There is no undamaged backup');
    return false;
  }

  const date = fs.statSync(backup).mtime.toLocaleString();
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: 'Database Damaged',
    message,
    detail: `The app can continue with the backup from ${date}. Scans and reviews added after that are lost. `
      + 'The damaged file is kept in the data folder.',
    buttons: ['Restore Backup', otherwise],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return false;
  log('INFO', `Restored ${backup}, damaged file kept as ${restoreBackup(backup, getDatabasePath())}`);
  return true;
}

// ─── IPC ──────────────────────────────────────────────────────────────────
function registerUtilityHandlers(): void {
  ipcMain.handle('get-log-path', () => LOG_DIR);
  ipcMain.handle('get-data-path', () => getUserDataDir());
  ipcMain.handle('open-log-folder', () => shell.openPath(LOG_DIR));
  ipcMain.handle('open-data-folder', () => shell.openPath(getUserDataDir()));
}

// ─── Session Security ─────────────────────────────────────────────────────
/**
 * Apply Content Security Policy to the default session.
 * Runs before any window loads content from the local Next.js server.
 *
 * Why each directive:
 *  - default-src self            : allow only our embedded server
 *  - script-src unsafe-inline    : required by Next.js hydration
 *  - script-src unsafe-eval      : required by the development server only
 *  - img-src                     : map tiles, photos in Google reviews, logos
 *  - frame-src none              : no iframes (prevents clickjacking)
 *  - object-src none             : no plugins
 *  - base-uri self               : prevents base tag hijacking
 *
 * Geocoding and update checks run in the server and main process, so the
 * interface itself only talks to the local server.
 */
function applyContentSecurityPolicy(): void {
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'unsafe-inline'${isPackaged() ? '' : " 'unsafe-eval'"}`,
    `style-src 'self' 'unsafe-inline'`,
    `font-src 'self' data:`,
    // Map tiles come from OpenStreetMap (no API key). Leaflet's marker images
    // are bundled with the app, so no CDN origin is needed here.
    `img-src 'self' data: blob: https://*.openstreetmap.org https://*.googleusercontent.com https://*.ggpht.com https://*.gstatic.com https://*.googleapis.com`,
    `connect-src 'self'${isPackaged() ? '' : ' ws:'}`,
    `frame-src 'none'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
  ].join('; ');

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!details.url.startsWith(`${getServerOrigin()}/`)) {
      callback({});
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
        'X-Content-Type-Options': ['nosniff'],
        'X-Frame-Options': ['DENY'],
        // OpenStreetMap answers requests without a Referer with an "Access
        // blocked" picture in place of the map tile. This policy sends other
        // sites the local address only, never the page.
        'Referrer-Policy': ['strict-origin-when-cross-origin'],
      },
    });
  });
}

function applyPermissionRules(): void {
  const allowed = new Set(['notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    callback(contents?.getURL().startsWith(`${getServerOrigin()}/`) && allowed.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) =>
    origin.replace(/\/$/, '') === getServerOrigin() && allowed.has(permission));
}

// ─── App Lifecycle ────────────────────────────────────────────────────────
async function start(): Promise<void> {
  initLogger();
  log('INFO', `App starting. Version ${app.getVersion()}, packaged=${isPackaged()}`);
  log('INFO', `Platform: ${process.platform} ${process.arch}, Electron ${process.versions.electron}`);
  log('INFO', `User data: ${getUserDataDir()}`);

  try {
    createMenu();
    applyPermissionRules();
    splashWindow = createSplashWindow();

    updateSplashStatus('Initializing database...');
    await prepareDatabase();

    updateSplashStatus('Starting server...');
    serverPort = await startServer({
      onRestarted: reloadAfterServerRestart,
      onGaveUp: (message) => showFatalError('Server Error', message),
    });
    log('INFO', `Server ready on port ${serverPort}`);

    // The interface asks for these as soon as it loads
    registerUpdateHandlers();
    registerBrowserHandlers();
    registerUtilityHandlers();
    applyContentSecurityPolicy();

    updateSplashStatus('Loading interface...');
    mainWindow = createMainWindow();
    await loadApp(mainWindow);

    if (showWindows) mainWindow.show();
    closeSplash();

    if (isSmokeTest) {
      await runSmokeTest(mainWindow, getServerOrigin());
      return;
    }

    void ensurePlaywrightBrowser(mainWindow);
    if (isPackaged()) initUpdater(mainWindow);
    await checkAndReportPreviousCrash(mainWindow);
  } catch (err: any) {
    log('ERROR', 'Fatal startup error:', err.message, err.stack);
    closeSplash();
    showFatalError(
      'Startup Failed',
      `GBP Rank Tracker could not start.\n\n${err.message}`
    );
  }
}

app.on('web-contents-created', (_event, contents) => applyNavigationRules(contents));

// Without the lock, another instance is running and has been told to show itself
// (second-instance). This one must not touch the database or the log.
if (app.requestSingleInstanceLock()) {
  // Groups the windows under the installed shortcut and lets notifications
  // show the app's name. Must equal appId in electron-builder.yml.
  app.setAppUserModelId('com.gbpranktracker.desktop');
  void app.whenReady().then(start);
} else {
  if (isSmokeTest) failSmokeTest('Another instance is using the same data folder');
  app.quit();
}

app.on('second-instance', () => {
  const win = mainWindow || splashWindow;
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

// macOS: re-show window when clicking dock icon
app.on('activate', () => mainWindow?.show());

// macOS: hide window on close, only quit via Cmd+Q or menu
app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  // On macOS this only happens while quitting. The splash screen closes after
  // the main window exists, so it never triggers this.
  app.quit();
});

app.on('will-quit', () => {
  stopBrowserInstall();
  stopServer();
});

// ─── Helpers ──────────────────────────────────────────────────────────────
function updateSplashStatus(message: string): void {
  try {
    if (splashWindow && !splashWindow.isDestroyed()) {
      // The surrounding try/catch cannot catch this: executeJavaScript
      // returns a promise, and a rejection here is what users saw as
      // "Script failed to execute" crash dialogs on every launch.
      // Guard the element lookup too — it is absent if the splash failed to load.
      splashWindow.webContents
        .executeJavaScript(
          `(() => { const el = document.getElementById('status'); if (el) el.textContent = ${JSON.stringify(message)}; })()`
        )
        .catch(() => { /* splash closed, or content never loaded */ });
    }
  } catch { /* splash may be gone */ }
}

function closeSplash(): void {
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
  splashWindow = null;
}

// ─── Global Error Handlers ────────────────────────────────────────────────
process.on('uncaughtException', (err) => {
  log('ERROR', 'Uncaught exception:', err.message, err.stack || '');
  if (isSmokeTest) failSmokeTest(`Uncaught exception: ${err.message}`);
  else writeCrashReport(err, LOG_FILE);
});

process.on('unhandledRejection', (err: any) => {
  log('ERROR', 'Unhandled rejection:', err?.message || String(err));
  if (isSmokeTest) failSmokeTest(`Unhandled rejection: ${err?.message || err}`);
  else if (err instanceof Error) writeCrashReport(err, LOG_FILE);
});

// Ctrl+C and Ctrl+Break in a terminal, `kill`, and session end on Linux
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
  if (signal !== 'SIGBREAK' || process.platform === 'win32') process.on(signal, () => app.quit());
}
