/**
 * Build-invariant verification for the packaged desktop app.
 *
 * Every check here exists because a shipped build broke for real users
 * (see GitHub issues #6-#26). These are packaging/wiring bugs that never
 * show up in `npm run dev` — only in the installed app — so they need an
 * explicit gate in CI.
 *
 * Usage: node scripts/verify-build.js [--packaged]
 *   --packaged  also assert artifacts that only exist after electron:prepare
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const packagedMode = process.argv.includes('--packaged');

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || 'ok' });
  } catch (err) {
    results.push({ name, ok: false, detail: err.message });
  }
}
function read(rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) throw new Error(`missing file: ${rel}`);
  return fs.readFileSync(p, 'utf8');
}
/** Strip comments so checks match real code, not the prose explaining it. */
function readCode(rel) {
  return read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

// ── 1. Splash screen must be loadable from the compiled main process ──────
// Issue #6/#7/#9/#17/#19/#23/#26: main.js lives in electron/dist/ and loaded
// `__dirname/splash.html`, but the build never copied the HTML there. The
// splash fell back to a chrome-error page, and the executeJavaScript status
// update then threw "Script failed to execute" on every launch.
check('splash.html resolvable from electron/dist', () => {
  if (!fs.existsSync(path.join(root, 'electron', 'splash.html'))) {
    throw new Error('electron/splash.html missing from source');
  }
  if (!packagedMode) return 'source present (run with --packaged to assert dist copy)';
  const distCopy = path.join(root, 'electron', 'dist', 'splash.html');
  if (!fs.existsSync(distCopy)) {
    throw new Error('electron/dist/splash.html missing — copy-static.js must copy it');
  }
  return 'electron/dist/splash.html present';
});

// Splash status injection must not produce unhandled rejections. A sync
// try/catch cannot catch a rejected executeJavaScript promise.
check('splash status update handles promise rejection', () => {
  const main = read('electron/main.ts');
  const fn = main.slice(main.indexOf('function updateSplashStatus'));
  const body = fn.slice(0, fn.indexOf('\n}'));
  if (!/executeJavaScript/.test(body)) throw new Error('updateSplashStatus no longer injects JS — update this check');
  if (!/\.catch\(/.test(body)) {
    throw new Error('executeJavaScript() result is not .catch()-ed — a missing element rejects and crashes the app');
  }
  return 'rejection handled';
});

// ── 2. CSP must allow every remote image host the UI actually loads ───────
// Issue #24: img-src allowed the OpenStreetMap domains, but the maps load
// tiles from *.basemaps.cartocdn.com, so every map rendered blank/gray.
check('CSP img-src covers all tile hosts used in src/', () => {
  const main = read('electron/main.ts');
  const imgSrc = (main.match(/`img-src[^`]*`/) || [])[0];
  if (!imgSrc) throw new Error('could not locate img-src directive in main.ts');

  const hosts = new Set();
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|jsx?)$/.test(e.name)) {
        const src = fs.readFileSync(p, 'utf8');
        // TileLayer / ImageOverlay style raster URLs
        for (const m of src.matchAll(/https:\/\/([a-z0-9.{}*-]+)\/[^"'`\s]*\.(?:png|jpg|jpeg|webp)/gi)) {
          hosts.add(m[1].replace(/^\{s\}\./, ''));
        }
      }
    }
  })(path.join(root, 'src'));

  const missing = [...hosts].filter((h) => {
    const parts = h.split('.');
    // allow an exact host or a wildcard that covers it
    for (let i = 0; i < parts.length; i++) {
      const candidate = (i === 0 ? '' : '*.') + parts.slice(i).join('.');
      if (imgSrc.includes(candidate)) return false;
    }
    return true;
  });
  if (missing.length) {
    throw new Error(`img-src blocks tile host(s): ${missing.join(', ')}`);
  }
  return hosts.size ? `allows ${[...hosts].join(', ')}` : 'no remote image hosts found';
});

// OpenStreetMap answers requests without a Referer with an "Access blocked"
// picture, with status 200, so every map looks broken while no request fails.
check('map tiles are requested with a Referer', () => {
  const main = readCode('electron/main.ts');
  if (/['"](no-referrer|same-origin)['"]/.test(main)) {
    throw new Error('Referrer-Policy hides the origin from tile.openstreetmap.org — maps would show "Access blocked"');
  }
  return 'origin is sent';
});

// ── 3. Browser install must not shell out to npx ──────────────────────────
// Issue #8/#10/#11/#13/#16/#20/#21/#22/#25: execFile('npx.cmd', ...) without
// shell:true throws EINVAL on Node >=20.12 (CVE-2024-27980 hardening), and it
// assumed end users have Node installed at all.
check('playwright install does not invoke npx', () => {
  const setup = readCode('electron/playwright-setup.ts');
  if (/npx/.test(setup)) {
    throw new Error('playwright-setup still references npx — spawns EINVAL on Windows and requires system Node');
  }
  if (/execFile\s*\(/.test(setup)) {
    throw new Error('playwright-setup still uses execFile — use spawn(process.execPath) with ELECTRON_RUN_AS_NODE');
  }
  if (!/ELECTRON_RUN_AS_NODE/.test(setup)) {
    throw new Error('playwright-setup should run the bundled CLI via ELECTRON_RUN_AS_NODE');
  }
  return 'uses bundled playwright-core CLI via Electron-as-Node';
});

// The bundled CLI must actually ship, and outside the asar so a child
// process can execute it by real path.
check('playwright-core is packaged and unpacked', () => {
  if (!fs.existsSync(path.join(root, 'node_modules', 'playwright-core', 'cli.js'))) {
    throw new Error('node_modules/playwright-core/cli.js not installed');
  }
  const yml = read('electron-builder.yml');
  if (!/node_modules\/playwright-core\/\*\*/.test(yml)) {
    throw new Error('electron-builder.yml files[] does not include node_modules/playwright-core/**');
  }
  const unpackSection = yml.slice(yml.indexOf('asarUnpack:'));
  if (!/playwright-core/.test(unpackSection.slice(0, 400))) {
    throw new Error('playwright-core must be in asarUnpack so the child process can exec cli.js');
  }
  return 'packaged + unpacked';
});

// The CLI is resolved through package.json because playwright-core's
// "exports" map does not list ./cli.js — resolving that subpath directly
// throws ERR_PACKAGE_PATH_NOT_EXPORTED, which getPlaywrightCliPath() would
// swallow, silently disabling the browser download.
check('playwright-core CLI path actually resolves', () => {
  const pkgJson = require.resolve('playwright-core/package.json');
  const cli = path.join(path.dirname(pkgJson), 'cli.js');
  if (!fs.existsSync(cli)) throw new Error(`derived CLI path does not exist: ${cli}`);

  let direct = null;
  try {
    require.resolve('playwright-core/cli.js');
    direct = 'resolved';
  } catch (err) {
    direct = err.code;
  }
  if (direct === 'resolved') {
    return 'cli.js resolves (exports map now allows the direct subpath too)';
  }
  const src = readCode('electron/paths.ts');
  if (/require\.resolve\(['"]playwright-core\/cli\.js['"]\)/.test(src)) {
    throw new Error(`paths.ts resolves playwright-core/cli.js directly, which throws ${direct}`);
  }
  return `derived via package.json (direct subpath throws ${direct})`;
});

// Next.js standalone tracing strips cli.js, so the standalone copy can never
// run the installer. Documented here so the reason stays visible.
check('standalone playwright-core is not relied on for install', () => {
  const standaloneCli = path.join(root, '.next', 'standalone', 'node_modules', 'playwright-core', 'cli.js');
  if (fs.existsSync(standaloneCli)) return 'standalone cli.js present (unused, fine)';
  return 'standalone cli.js stripped by Next tracing (expected — install uses the asar-unpacked copy)';
});

// ── 4. Browser path resolution must match playwright's own registry ───────
// Issue #11/#18/#26: the hand-written path table expected chrome-win/,
// chrome-mac/Chromium.app and chrome-linux/, but playwright 1.58 installs
// Chrome-for-Testing layouts (chrome-win64, chrome-mac-arm64/Google Chrome
// for Testing.app, chrome-linux64). The "already installed" probe therefore
// never matched, so the app re-downloaded — and re-crashed — every launch.
check('chromium path resolution delegates to playwright-core', () => {
  const paths = readCode('electron/paths.ts');
  if (/chrome-win['"/]|chrome-mac['"/]|Chromium\.app/.test(paths)) {
    throw new Error('paths.ts hardcodes stale browser directory names — delegate to playwright-core executablePath()');
  }
  if (!/playwright-core/.test(paths)) {
    throw new Error('paths.ts should ask playwright-core for the executable path');
  }
  return 'delegates to playwright-core';
});

// isBrowserInstalled() in paths.ts looks for this folder and revision.
check('installer and app agree on where the browser is', () => {
  const pkgDir = path.dirname(require.resolve('playwright-core/package.json'));
  const { browsers } = JSON.parse(fs.readFileSync(path.join(pkgDir, 'browsers.json'), 'utf8'));
  const shell = browsers.find((b) => b.name === 'chromium-headless-shell');
  if (!shell) throw new Error('browsers.json has no chromium-headless-shell — update paths.ts and playwright-setup.ts');

  const dir = path.join(os.tmpdir(), 'verify-browsers');
  const plan = execFileSync(process.execPath, [path.join(pkgDir, 'cli.js'), 'install', '--dry-run', 'chromium-headless-shell'], {
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: dir },
    encoding: 'utf8',
  });
  const expected = path.join(dir, `chromium_headless_shell-${shell.revision}`);
  if (!plan.includes(expected)) throw new Error(`the installer does not use ${expected}:\n${plan}`);
  return path.basename(expected);
});

// ── 5. Background browser setup must never crash the app ─────────────────
// A failed/blocked download is recoverable; it must not surface as an
// unhandled rejection crash dialog.
check('ensurePlaywrightBrowser never rejects', () => {
  const setup = readCode('electron/playwright-setup.ts');
  const fn = setup.slice(setup.indexOf('export function ensurePlaywrightBrowser'));
  if (!/\.catch\(/.test(fn.slice(0, fn.indexOf('\n}')))) {
    throw new Error('ensurePlaywrightBrowser(...) has no .catch() — a download failure becomes a crash dialog');
  }
  return 'rejection handled';
});

// ── 6. Everything the main process requires must be in the package ────────
// electron-builder's own dependency search is turned off, so a new dependency
// of a dependency is missing in the installed app until it is listed.
const yml = read('electron-builder.yml');

/** Packages the main process loads, with all of their dependencies. */
function requiredPackages() {
  const found = new Set();
  const visited = new Set();
  const visit = (name, from) => {
    let dir = from;
    while (!fs.existsSync(path.join(dir, 'node_modules', name, 'package.json'))) {
      if (dir === root) throw new Error(`${name} is not installed`);
      dir = path.dirname(dir);
    }
    const pkgDir = path.join(dir, 'node_modules', name);
    if (visited.has(pkgDir)) return;
    visited.add(pkgDir);
    // Nested copies are part of the folder of the package that contains them.
    const [, top] = path.relative(root, pkgDir).split(path.sep);
    found.add(top.startsWith('@') ? path.relative(root, pkgDir).split(path.sep).slice(1, 3).join('/') : top);
    const { dependencies = {} } = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    for (const dep of Object.keys(dependencies)) if (!BUILD_ONLY.includes(dep)) visit(dep, pkgDir);
  };

  const builtin = new Set(require('module').builtinModules);
  for (const file of fs.readdirSync(path.join(root, 'electron')).filter((f) => f.endsWith('.ts'))) {
    const code = readCode(`electron/${file}`).replace(/^import type .*$/gm, '');
    for (const [, name] of code.matchAll(/(?:from |require\(|require\.resolve\(|import )['"]([^.'"][^'"]*)['"]/g)) {
      const pkg = name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/');
      if (pkg !== 'electron' && !builtin.has(pkg.replace(/^node:/, ''))) visit(pkg, root);
    }
  }
  return found;
}
/** better-sqlite3 needs these headers only to compile itself. */
const BUILD_ONLY = ['node-addon-api'];

check('electron-builder.yml lists every dependency of the main process', () => {
  const listed = new Set([...yml.matchAll(/^\s*- "node_modules\/((?:@[^/"]+\/)?[^/"]+)\//gm)].map((m) => m[1]));
  const required = requiredPackages();
  const missing = [...required].filter((p) => !listed.has(p));
  const unused = [...listed].filter((p) => !required.has(p));
  if (missing.length) throw new Error(`missing in files[]: ${missing.join(', ')}`);
  if (unused.length) throw new Error(`no longer needed in files[]: ${unused.join(', ')}`);
  return `${required.size} packages`;
});

check('better-sqlite3 has a ready-made binary for every platform we ship', () => {
  if (!yml.includes('- "node_modules/better-sqlite3/prebuilds/**"')) throw new Error('files[] does not include them');
  for (const target of ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64']) {
    if (!fs.existsSync(path.join(root, 'node_modules/better-sqlite3/prebuilds', `${target}.node`))) {
      throw new Error(`${target}.node is missing`);
    }
  }
  return 'darwin, win32, linux';
});

// electron-builder drops a node_modules folder directly below "from".
check('the packages of the server are copied on their own', () => {
  if (!/from: "\.next\/standalone\/node_modules"\s+to: "standalone\/node_modules"/.test(yml)) {
    throw new Error('add .next/standalone/node_modules to extraResources in electron-builder.yml');
  }
  return 'separate extraResources entry';
});

check('server-guard.js is outside the asar archive', () => {
  if (!/asarUnpack:[\s\S]*?electron\/dist\/server-guard\.js/.test(yml)) {
    throw new Error('add electron/dist/server-guard.js to asarUnpack — node cannot --require it from the archive');
  }
  return 'unpacked';
});

// ── 7. The desktop database must match prisma/schema.prisma ───────────────
// db-schema.ts holds the schema as SQL because the Prisma CLI is not shipped.
// A column that exists only in schema.prisma makes every query on its table
// fail in the installed app.
check('electron/db-schema.ts matches prisma/schema.prisma', () => {
  const ts = require('typescript');
  const { outputText } = ts.transpileModule(read('electron/db-schema.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const compiled = { exports: {} };
  new Function('module', 'exports', 'require', outputText)(compiled, compiled.exports, require);

  const prisma = path.join(path.dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
  const prismaSql = execFileSync(process.execPath, [
    prisma, 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', path.join(root, 'prisma/schema.prisma'), '--script',
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  const Database = require('better-sqlite3');
  const describe = (sql) => {
    const db = new Database(':memory:');
    db.exec(sql);
    const lines = db.prepare(`
      SELECT t.name || '.' || c.name || ' ' || c.type || ' notnull=' || c."notnull" || ' pk=' || c.pk AS line
      FROM sqlite_master t, pragma_table_info(t.name) c WHERE t.type = 'table' AND t.name <> '_prisma_migrations'
      UNION ALL SELECT 'index ' || name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`).all();
    db.close();
    return new Set(lines.map((l) => l.line));
  };
  const wanted = describe(prismaSql);
  const actual = describe(compiled.exports.TABLES_SQL + compiled.exports.INDEXES_SQL);
  const missing = [...wanted].filter((l) => !actual.has(l));
  const extra = [...actual].filter((l) => !wanted.has(l));
  if (missing.length || extra.length) {
    throw new Error(`only in schema.prisma: ${missing.join('; ') || '-'} | only in db-schema.ts: ${extra.join('; ') || '-'}`);
  }
  return `${wanted.size} columns and indexes`;
});

// ── 8. Data and server files of the packaged app ──────────────────────────
if (packagedMode) {
  // Without these files, ZIP code grids and postal code search silently find
  // nothing. Releases up to 1.9.6 were built with an empty folder.
  check('postal code data is built', () => require('./build-postal-data.js').checkOutput());

  check('Next.js output is complete', () => {
    const standalone = path.join(root, '.next', 'standalone');
    const engines = 'node_modules/.prisma/client';
    for (const file of [
      'server.js',
      '.next/static',
      'public',
      'node_modules/playwright-core/browsers.json',
      `${engines}/libquery_engine-darwin-arm64.dylib.node`,
      `${engines}/libquery_engine-darwin.dylib.node`,
      `${engines}/libquery_engine-debian-openssl-3.0.x.so.node`,
      `${engines}/query_engine-windows.dll.node`,
    ]) {
      if (!fs.existsSync(path.join(standalone, file))) throw new Error(`.next/standalone/${file} is missing`);
    }
    return 'server, assets, browser list and database engines present';
  });

  // The file tracing of Next.js includes whole folders that the code looks at.
  check('Next.js output holds nothing of the repository itself', () => {
    const unwanted = ['.git', 'data', 'electron', 'tests', 'prisma', 'dist-electron', 'dev.db']
      .filter((name) => fs.existsSync(path.join(root, '.next', 'standalone', name)));
    if (unwanted.length > 0) throw new Error(`.next/standalone contains ${unwanted.join(', ')}. Add it to outputFileTracingExcludes in next.config.ts.`);
    return 'clean';
  });
}

// ── Report ────────────────────────────────────────────────────────────────
let failed = 0;
console.log('\nBuild invariant verification\n' + '─'.repeat(60));
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}\n      ${r.detail}`);
  if (!r.ok) failed++;
}
console.log('─'.repeat(60));
console.log(`${results.length - failed}/${results.length} passed\n`);
process.exit(failed ? 1 : 0);
