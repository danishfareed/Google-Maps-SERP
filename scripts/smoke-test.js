/**
 * Start the packaged app with an empty data folder of its own and check that it
 * really works: database, server, interface, data files and clean shutdown.
 * The checks inside the app are in electron/smoke-test.ts.
 *
 * Usage: node scripts/smoke-test.js [path of the app] [--browser] [--hidden]
 *   path       the executable, the .app or .AppImage; found in dist-electron if left out
 *   --browser  also download and start the browser that scans run in
 *   --hidden   do not show any windows
 */

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const OLD_SCAN_ID = 'smoke-old-scan';
const TIMEOUT_MS = 12 * 60_000;

function findExecutable() {
  const given = args.find((a) => !a.startsWith('--'));
  const candidates = given ? [path.resolve(given)] : [
    'dist-electron/mac-arm64/GBP Rank Tracker.app',
    'dist-electron/mac/GBP Rank Tracker.app',
    'dist-electron/win-unpacked/GBP Rank Tracker.exe',
    'dist-electron/linux-unpacked/gbp-rank-tracker',
  ].map((p) => path.join(root, p));
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(`No packaged app found. Looked for:\n  ${candidates.join('\n  ')}`);
  return found.endsWith('.app') ? path.join(found, 'Contents/MacOS/GBP Rank Tracker') : found;
}

/** A database as version 1.2 left it, to prove that updating keeps the data. */
function createOldDatabase(file) {
  const Database = require('better-sqlite3');
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(fs.readFileSync(path.join(root, 'tests/fixtures/desktop/schema-v1.2.sql'), 'utf8'));
  db.prepare(`INSERT INTO "Scan" ("id", "keyword", "createdAt", "status", "centerLat", "centerLng", "radius", "gridSize")
    VALUES (?, 'coffee shop', ?, 'COMPLETED', 41.8781, -87.6298, 5, 3)`).run(OLD_SCAN_ID, Date.now());
  const insert = db.prepare(`INSERT INTO "Result" ("id", "scanId", "lat", "lng", "rank", "topResults", "capturedAt") VALUES (?, ?, ?, ?, ?, ?, ?)`);
  for (let i = 0; i < 9; i++) {
    const top = [{ name: 'Example Coffee', rank: 1, rating: 4.5, reviews: 120, address: '1 Main St', url: '' }];
    insert.run(`smoke-${i}`, OLD_SCAN_ID, 41.87 + (i % 3) / 100, -87.62 + Math.floor(i / 3) / 100, i + 1, JSON.stringify(top), Date.now());
  }
  db.close();
}

function isListening(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

async function main() {
  const executable = findExecutable();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gbp-smoke-'));
  const userData = path.join(work, 'data');
  const reportFile = path.join(work, 'report.json');
  fs.mkdirSync(userData);
  createOldDatabase(path.join(userData, 'gbp-rank-tracker.db'));

  const env = {
    ...process.env,
    GBP_SMOKE_TEST: '1',
    GBP_USER_DATA_DIR: userData,
    GBP_SMOKE_REPORT: reportFile,
    GBP_SMOKE_SCAN: OLD_SCAN_ID,
    ...(flags.has('--browser') ? { GBP_SMOKE_BROWSER: '1' } : {}),
    ...(flags.has('--hidden') ? { GBP_SMOKE_HIDDEN: '1' } : {}),
  };
  // Set by some editors and test runners; it would start Electron as plain Node.
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.DATABASE_URL;

  console.log(`[smoke-test] ${executable}`);
  let output = '';
  const exit = await new Promise((resolve) => {
    const child = spawn(executable, [], { env, cwd: work, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve('no exit within 12 minutes');
    }, TIMEOUT_MS);
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.once('error', (err) => { clearTimeout(timer); resolve(err.message); });
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve(signal || code); });
  });

  const problems = [];
  const report = fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : null;
  for (const c of report?.checks || []) {
    console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name} (${c.ms} ms)${c.detail ? `\n      ${c.detail}` : ''}`);
  }
  if (!report) problems.push('the app ended without a report');
  else if (!report.ok) problems.push(report.reason);
  if (exit !== 0) problems.push(`exit code ${exit}`);

  if (report?.serverPort) {
    await new Promise((r) => setTimeout(r, 2000));
    if (await isListening(report.serverPort)) problems.push('the server is still running after the app quit');
    else console.log('PASS  the server stopped with the app');
  }
  if (!fs.existsSync(path.join(userData, 'backups')) || fs.readdirSync(path.join(userData, 'backups')).length === 0) {
    problems.push('the database was not backed up before the upgrade');
  } else console.log('PASS  the database was backed up before the upgrade');

  if (problems.length) {
    const logFile = path.join(userData, 'logs', 'main.log');
    const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : output;
    console.log(`\n--- log ---\n${log.split('\n').slice(-120).join('\n')}`);
    console.error(`\n[smoke-test] FAILED: ${problems.join('; ')}`);
  } else {
    console.log(`\n[smoke-test] The packaged app ${report.version} works on ${report.platform}.`);
  }
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch { /* Windows may still hold a file; it is a temporary folder */ }
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((err) => {
  console.error('[smoke-test]', err);
  process.exitCode = 1;
});
