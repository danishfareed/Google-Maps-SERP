/** Log file of the main process, for the user's own diagnosis and bug reports. */
import path from 'path';
import fs from 'fs';
import { getUserDataDir } from './paths';

const MAX_LOG_SIZE = 5 * 1024 * 1024;

export const LOG_DIR = path.join(getUserDataDir(), 'logs');
export const LOG_FILE = path.join(LOG_DIR, 'main.log');

let size = 0;

function rotateIfLarge(): void {
  if (size <= MAX_LOG_SIZE) return;
  size = 0;
  fs.rmSync(path.join(LOG_DIR, 'main.prev.log'), { force: true });
  fs.renameSync(LOG_FILE, path.join(LOG_DIR, 'main.prev.log'));
}

export function initLogger(): void {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    size = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE).size : 0;
    rotateIfLarge();
  } catch { /* best effort */ }
}

export function log(level: 'INFO' | 'ERROR', ...args: unknown[]): void {
  const msg = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  const line = `[${new Date().toISOString()}] [${level}] ${msg}\n`;
  try {
    fs.appendFileSync(LOG_FILE, line);
    size += Buffer.byteLength(line);
    rotateIfLarge();
  } catch { /* best effort */ }
  if (level === 'ERROR') console.error('[main]', ...args);
  else console.log('[main]', ...args);
}
