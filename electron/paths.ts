import { app } from 'electron';
import path from 'path';
import fs from 'fs';

/**
 * Path resolution for GBP Rank Tracker.
 * Handles three contexts: npm run dev, electron:dev, and packaged app.
 */

export function isPackaged(): boolean {
  return app.isPackaged;
}

/** User data directory — persists across updates */
export function getUserDataDir(): string {
  return app.getPath('userData');
}

/** Database file path in userData */
export function getDatabasePath(): string {
  return path.join(getUserDataDir(), 'gbp-rank-tracker.db');
}

/** Database URL for Prisma */
export function getDatabaseUrl(): string {
  return `file:${getDatabasePath()}`;
}

/**
 * App resources directory — where bundled files live.
 * Packaged: process.resourcesPath (inside .app/Contents/Resources)
 * Dev: project root
 */
export function getResourcesDir(): string {
  if (isPackaged()) {
    return process.resourcesPath;
  }
  return path.resolve(__dirname, '..');
}

/** Data directory containing the postal/ files */
export function getDataDir(): string {
  return path.join(getResourcesDir(), 'data');
}

/** Playwright browsers directory in userData */
export function getPlaywrightBrowsersPath(): string {
  return path.join(getUserDataDir(), 'playwright-browsers');
}

/**
 * True when the browser the scanner launches is completely installed.
 *
 * Names and revision come from the bundled playwright-core, so this always asks
 * for the build that the scanner will look for. `headless: true` runs the
 * separate headless shell; the full browser is not needed. Playwright writes
 * the marker file last, so an interrupted download does not count.
 */
export function isBrowserInstalled(): boolean {
  try {
    const pkgDir = path.dirname(require.resolve('playwright-core/package.json'));
    const { browsers } = JSON.parse(fs.readFileSync(path.join(pkgDir, 'browsers.json'), 'utf-8'));
    const shell = browsers.find((b: any) => b.name === 'chromium-headless-shell');
    const revisions = new Set<string>([shell.revision, ...Object.values<string>(shell.revisionOverrides || {})]);
    const dir = getPlaywrightBrowsersPath();
    if (!fs.existsSync(dir)) return false;
    return fs.readdirSync(dir).some((name) => {
      const match = name.match(/^chromium_headless_shell.*-(\d+)$/);
      return match !== null && revisions.has(match[1])
        && fs.existsSync(path.join(dir, name, 'INSTALLATION_COMPLETE'));
    });
  } catch (err: any) {
    console.error('[paths] Could not read the Playwright browser list:', err?.message);
    return false;
  }
}

/**
 * Path to the bundled playwright-core CLI, used to download browsers.
 *
 * In a packaged app this must resolve outside the asar archive: a child
 * process cannot execute a script from inside app.asar, so playwright-core is
 * listed in electron-builder's asarUnpack.
 */
export function getPlaywrightCliPath(): string | undefined {
  try {
    // Resolve via package.json, not 'playwright-core/cli.js' directly:
    // playwright-core declares an "exports" map that does not list ./cli.js,
    // so resolving the subpath throws ERR_PACKAGE_PATH_NOT_EXPORTED.
    // "./package.json" is exported, so derive the package root from it.
    const pkgJson = require.resolve('playwright-core/package.json');
    const cli = path.join(path.dirname(pkgJson), 'cli.js');

    // In a packaged app the module lives inside app.asar, which a child
    // process cannot execute from; electron-builder writes a real copy to
    // app.asar.unpacked (see asarUnpack in electron-builder.yml).
    const unpacked = cli.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    if (fs.existsSync(unpacked)) return unpacked;
    return fs.existsSync(cli) ? cli : undefined;
  } catch (err: any) {
    console.error('[paths] Could not locate playwright-core CLI:', err?.message);
    return undefined;
  }
}
