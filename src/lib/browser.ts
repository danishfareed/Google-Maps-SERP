import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium as pwChromium, type Browser, type LaunchOptions } from 'playwright-core';

/**
 * Centralized Playwright browser launcher.
 * In Electron, uses PLAYWRIGHT_CHROMIUM_PATH env var for bundled browser.
 * In web dev mode, uses default Playwright chromium.
 */

export const chromium = pwChromium;

export function getElectronLaunchDefaults(): Partial<LaunchOptions> {
    const opts: Partial<LaunchOptions> = {};
    if (process.env.PLAYWRIGHT_CHROMIUM_PATH) {
        opts.executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
    }
    return opts;
}

/**
 * User agent of a regular desktop Chrome on this machine, carrying the version
 * of the Chromium that is actually running. A hard-coded version goes stale with
 * every browser update and then contradicts what the page can observe.
 */
export function desktopUserAgent(browser: Browser): string {
    const major = browser.version().split('.')[0];
    const platform = process.platform === 'win32'
        ? 'Windows NT 10.0; Win64; x64'
        : process.platform === 'darwin'
            ? 'Macintosh; Intel Mac OS X 10_15_7'
            : 'X11; Linux x86_64';
    return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/** No browser is installed, as opposed to one that is there but does not start. */
export class BrowserMissingError extends Error {
    constructor() {
        super(missingBrowserText());
        this.name = 'BrowserMissingError';
    }
}

function missingBrowserText(): string {
    if (process.env.PLAYWRIGHT_CHROMIUM_PATH) {
        return `There is no browser at ${process.env.PLAYWRIGHT_CHROMIUM_PATH}. Correct the setting PLAYWRIGHT_CHROMIUM_PATH or remove it.`;
    }
    return process.env.GEORANKER_IS_ELECTRON === '1'
        ? 'The browser that runs the searches is still being downloaded (once, about 100 MB). Try again when the notice at the bottom right is gone. If it reports a problem, start the download again there.'
        : 'The browser that runs the searches is not installed. Run "npx playwright install chromium" in the app folder, then try again.';
}

/**
 * Launch Chromium. Throws a BrowserMissingError when it is not installed, in
 * place of Playwright's own advice, which does not fit the desktop app.
 */
export async function launchChromium(options: LaunchOptions): Promise<Browser> {
    try {
        return await pwChromium.launch(options);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/Executable doesn't exist/i.test(message) || isHalfInstalled(message)) throw new BrowserMissingError();
        throw error;
    }
}

/**
 * Whether the browser that failed to start is still being unpacked. Playwright
 * writes a marker file into the folder of a browser once it is complete.
 */
function isHalfInstalled(launchError: string): boolean {
    const folder = launchError.match(/<launching> (.+?[\\/]chromium[^\\/]*-\d+)[\\/]/)?.[1];
    return folder !== undefined && !existsSync(path.join(folder, 'INSTALLATION_COMPLETE'));
}

/**
 * The reason why a scan could not start its browser now, or null when one is
 * installed. Starting it is the only reliable test: headless launches use the
 * separate headless shell, whose path Playwright does not tell. A browser that is
 * there but does not start is not reported here, so that the scan runs and its
 * own error says what is wrong.
 */
export async function findMissingBrowser(): Promise<BrowserMissingError | null> {
    try {
        const browser = await launchChromium({ headless: true, ...getElectronLaunchDefaults() });
        await browser.close().catch(() => { });
    } catch (error) {
        if (error instanceof BrowserMissingError) return error;
    }
    return null;
}
