/** What electron/preload.ts offers to the interface in the desktop app. */

export interface UpdateState {
    status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'downloaded' | 'error';
    version?: string;
    releaseNotes?: string;
    releaseUrl?: string;
    percent?: number;
    error?: string;
    /** The app opens the download, the user installs it. */
    manual: boolean;
}

/** The browser that scans run in, downloaded on first start. */
export interface BrowserState {
    status: 'checking' | 'downloading' | 'ready' | 'error';
    percent?: number;
    size?: string;
    error?: string;
}

export interface ElectronApi {
    isElectron: true;
    getVersion: () => Promise<string>;

    getUpdateState: () => Promise<UpdateState>;
    checkForUpdates: () => Promise<UpdateState>;
    downloadUpdate: () => Promise<UpdateState>;
    installUpdate: () => Promise<void>;
    onUpdateState: (callback: (state: UpdateState) => void) => () => void;

    getBrowserState: () => Promise<BrowserState>;
    installBrowser: () => Promise<BrowserState>;
    onBrowserState: (callback: (state: BrowserState) => void) => () => void;

    getLogPath: () => Promise<string>;
    getDataPath: () => Promise<string>;
    openLogFolder: () => Promise<string>;
    openDataFolder: () => Promise<string>;
}

declare global {
    interface Window {
        electronAPI?: ElectronApi;
    }
}
