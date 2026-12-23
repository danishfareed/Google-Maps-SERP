import { contextBridge, ipcRenderer } from 'electron';

/** Subscribe to a channel; returns the function that ends the subscription. */
function on(channel: string, callback: (state: unknown) => void): () => void {
  const listener = (_event: unknown, state: unknown) => callback(state);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

// The types for the interface are in src/components/layout/electron.ts.
contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,

  getVersion: () => ipcRenderer.invoke('get-version'),

  // App updates
  getUpdateState: () => ipcRenderer.invoke('get-update-state'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  onUpdateState: (callback: (state: unknown) => void) => on('update-state', callback),

  // The browser that scans run in
  getBrowserState: () => ipcRenderer.invoke('get-browser-state'),
  installBrowser: () => ipcRenderer.invoke('install-browser'),
  onBrowserState: (callback: (state: unknown) => void) => on('browser-state', callback),

  // Files
  getLogPath: () => ipcRenderer.invoke('get-log-path'),
  getDataPath: () => ipcRenderer.invoke('get-data-path'),
  openLogFolder: () => ipcRenderer.invoke('open-log-folder'),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
});
