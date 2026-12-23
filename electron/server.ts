import http from 'http';
import net from 'net';
import fs from 'fs';
import path from 'path';
import { ChildProcess, spawn, spawnSync } from 'child_process';
import {
  getDatabaseUrl,
  getDataDir,
  getPlaywrightBrowsersPath,
  isPackaged,
} from './paths';
import { usesSeparateData } from './bootstrap';
import { log } from './log';

/**
 * Tried in order. The port is part of the origin, and the browser keeps
 * localStorage per origin: with a random port, the user's display name and
 * sidebar setting would be gone after every restart.
 */
const PREFERRED_PORTS = [47811, 47812, 47813, 47814];
const START_ATTEMPTS = 3;
/** First start after an install is slow while virus scanners read every file. */
const START_TIMEOUT_MS = 90_000;
const MAX_RESTARTS = 3;
const STABLE_AFTER_MS = 5 * 60_000;

export interface ServerEvents {
  /** The server crashed and is up again, normally on the same port. */
  onRestarted: (port: number) => void;
  onGaveUp: (message: string) => void;
}

let child: ChildProcess | null = null;
let stopping = false;
let restartCount = 0;
let events: ServerEvents;

function standaloneDir(): string {
  return path.join(process.resourcesPath, 'standalone');
}

function serverEnv(port: number): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
    DATABASE_URL: getDatabaseUrl(),
    GEORANKER_DATA_DIR: getDataDir(),
    GEORANKER_IS_ELECTRON: '1',
    PLAYWRIGHT_BROWSERS_PATH: getPlaywrightBrowsersPath(),
    NODE_ENV: 'production',
    ELECTRON_RUN_AS_NODE: '1',
  };
  delete env.NODE_OPTIONS;

  // Prisma picks its engine by distribution and would look for one that is not
  // shipped on Fedora and others. This one runs wherever OpenSSL 3 is installed.
  const engine = path.join(standaloneDir(), 'node_modules/.prisma/client/libquery_engine-debian-openssl-3.0.x.so.node');
  if (process.platform === 'linux' && fs.existsSync(engine)) env.PRISMA_QUERY_ENGINE_LIBRARY = engine;
  return env;
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}

function getRandomPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

async function choosePort(): Promise<number> {
  if (!usesSeparateData) {
    for (const port of PREFERRED_PORTS) {
      if (await isPortFree(port)) return port;
    }
  }
  return getRandomPort();
}

function respondsOn(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/' }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(5000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(port: number, process?: ChildProcess): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (process && (process.exitCode !== null || process.signalCode !== null)) {
      throw new Error(`The server stopped while starting (code ${process.exitCode}, signal ${process.signalCode})`);
    }
    if (await respondsOn(port)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`The server did not start within ${START_TIMEOUT_MS / 1000} seconds`);
}

async function spawnServer(port: number): Promise<void> {
  const dir = standaloneDir();
  const guard = path.join(__dirname, 'server-guard.js').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

  log('INFO', `Starting server on port ${port}...`);
  const started = spawn(process.execPath, ['--require', guard, path.join(dir, 'server.js')], {
    cwd: dir,
    env: serverEnv(port),
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
  });
  child = started;
  started.stdout?.on('data', (data: Buffer) => log('INFO', `[next] ${data.toString().trim()}`));
  started.stderr?.on('data', (data: Buffer) => log('ERROR', `[next] ${data.toString().trim()}`));
  started.on('error', (err) => log('ERROR', 'Server process error:', err.message));

  try {
    await waitForServer(port, started);
  } catch (err) {
    started.kill('SIGKILL');
    throw err;
  }

  const readyAt = Date.now();
  const onExit = (code: number | null, signal: string | null) => {
    if (stopping || child !== started) return;
    log('ERROR', `Server stopped unexpectedly (code ${code}, signal ${signal})`);
    if (Date.now() - readyAt > STABLE_AFTER_MS) restartCount = 0;
    void restart(port);
  };
  if (started.exitCode !== null || started.signalCode !== null) onExit(started.exitCode, started.signalCode);
  else started.once('exit', onExit);
}

async function restart(port: number): Promise<void> {
  while (!stopping) {
    if (++restartCount > MAX_RESTARTS) {
      events.onGaveUp(`The app server stopped ${restartCount} times and could not recover. Please reopen the app.`);
      return;
    }
    await new Promise((r) => setTimeout(r, 1000 * restartCount));
    if (stopping) return;
    try {
      log('INFO', `Restarting server (attempt ${restartCount}/${MAX_RESTARTS})...`);
      // The page keeps working without a new origin when the port stays the same.
      const next = (await isPortFree(port)) ? port : await choosePort();
      await spawnServer(next);
      events.onRestarted(next);
      return;
    } catch (err: any) {
      log('ERROR', 'Server restart failed:', err.message);
    }
  }
}

/** Start the server and return its port. In development, wait for `next dev`. */
export async function startServer(handlers: ServerEvents): Promise<number> {
  events = handlers;
  stopping = false;

  if (!isPackaged()) {
    const port = parseInt(process.env.PORT || '3000', 10);
    log('INFO', `Waiting for dev server on port ${port}...`);
    await waitForServer(port);
    return port;
  }

  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= START_ATTEMPTS; attempt++) {
    // Another program can take the port between the check and the start.
    const port = attempt === 1 ? await choosePort() : await getRandomPort();
    try {
      await spawnServer(port);
      return port;
    } catch (err: any) {
      lastError = err;
      log('ERROR', `Server start ${attempt}/${START_ATTEMPTS} failed:`, err.message);
    }
  }
  throw lastError;
}

/** Process id of the running server, for diagnostics. */
export function getServerPid(): number | undefined {
  return child?.pid;
}

/**
 * Stop the server and the browsers it started. Synchronous, because it runs
 * while the app quits; server-guard ends the process if the signal does not.
 */
export function stopServer(): void {
  stopping = true;
  const running = child;
  child = null;
  if (!running || running.exitCode !== null || running.signalCode !== null) return;

  if (process.platform === 'win32' && running.pid) {
    const result = spawnSync('taskkill', ['/pid', String(running.pid), '/T', '/F'], {
      stdio: 'ignore',
      timeout: 5000,
      windowsHide: true,
    });
    if (result.error || result.status !== 0) running.kill();
  } else {
    running.kill('SIGTERM');
  }
  if (running.connected) running.disconnect();
}
