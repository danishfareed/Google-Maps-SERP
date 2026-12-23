# Changelog

All notable changes to this project will be documented in this file.

## [1.10.0] - 2026-12-22

### Results You Can Trust

A full review of the app against live Google Maps. Several features looked fine but quietly did not work; this release fixes them, and every packaged app is now started and tested before it is published.

#### Please note
- **Ranks may shift once if you scan another country.** Google ranks by country as well as location. Scans now ask for the country being scanned; before, Google used the country of your own internet connection. Scans in your own country should not change.
- **Google shows signed-out visitors only a few reviews** (5 per business at the time of writing). The app collects all it is given, adds new ones on every rerun, and says how many of how many it has. Star counts, totals and topics still cover all reviews.
- **Overdue daily and weekly scans start by themselves** shortly after you open the app.
- **Free proxy import is removed.** We tested 617 proxies from the four lists: 5% could open the connection Google Maps needs, and only 4 of the 12 fastest loaded results. Adding your own proxies works as before.
- **Running from source: the app now answers only on this computer**, because it has no login. To open it from other devices in a network you trust, use `npm run dev -- -H 0.0.0.0`.
- **Running from source: this update needs [a few steps by hand](https://github.com/danishfareed/Google-Maps-SERP#update-from-196-or-earlier)**, once. Copy your database before you start. The desktop app updates as usual.
- System logs older than 30 days, or beyond 5,000 entries, are deleted automatically.

#### Added
- **Delete pins from a grid** (#29): remove pins over water or outside town before a scan, with undo, restore and keyboard support. Reruns and schedules keep your grid.
- **Linux version** (#28): AppImage and .deb, 64-bit. There is also a separate download for Intel Macs.
- **Alerts** on the dashboard, an unread badge, and optional desktop notifications.
- **Webhook settings**: create, edit, test and switch off webhooks. Finished review analyses can send one too.
- **White-label PDF reports** with your company name, logo and color.
- **Resume a scan**: search only the pins that are missing or failed.
- **Show the ranks of any business** found in a scan, and duplicate a scan with its grid.
- **CSV export** of reviews, and the change since the previous run.

#### Fixed: rank tracking
- Tracking by Place ID never matched, because the stored IDs had extra text attached.
- Daily and weekly scans finished without searching again. They now start a new run, also after a restart, and wait for the browser download after an update instead of failing.
- A stopped scan was marked as completed.
- Pins that could not be loaded counted as "not ranked". They are now shown separately and left out of every average.
- A business could be confused with another branch or a similar name, and names in Arabic, Chinese, Cyrillic and other scripts never matched.
- Address and phone number were always empty.
- Typing an address and pressing Continue scanned New York, and smart city grids were discarded.
- ZIP grids had no postal codes in the released apps.
- Rank alerts missed businesses that dropped out of the results.
- The Scans and Reports pages could stay frozen in the released apps.

#### Fixed: reviews
- Collection stalled after a few reviews and could get stuck forever.
- Duplicates and unreadable entries counted as reviews, which made averages wrong.
- Sentiment, dates, fake-review checks and suggestions were reworked. Figures that cannot be known from a small sample say so.
- Reports show which reviews were read in this run and which were kept from earlier ones. Statements about owner replies use only the reviews read in this run.

#### Fixed: desktop app
- Updating from old versions keeps your data; the database is backed up first, and a damaged database can no longer replace the good backups.
- The app recovers when its server crashes, handles busy ports, and leaves no processes behind.

#### Changed
- **Scans are much faster**: reading a pin takes about 1 second instead of 10 or more, plus a short pause between pins.
- One definition for every figure: average rank (where found), coverage, ATGR (not found counts as 21) and share of the top 3.
- New Excel and PDF reports, including a rank map drawn to scale.
- Requests from other websites to the app are refused, and proxy passwords and webhook secrets are never shown again after saving.
- Updated Electron, Next.js, React and Playwright. No known vulnerabilities remain in the dependencies.

Thanks to @jstott8-collab and @TideAndType, whose pull requests contributed ideas to this release.

---

## [1.9.6] - 2026-09-30

### Maps Actually Render — OpenStreetMap Replaces CARTO

1.9.5 unblocked the map tiles in the Content Security Policy, but the maps still came up blank. The CSP was only half the problem: CARTO had moved its basemaps behind an API key, and was answering every tile request with `HTTP 200` and a 2KB placeholder image stamped "API KEY REQUIRED". Nothing in the app looked broken — the tiles just carried no map.

#### Fixed
- **Blank/gray maps, for real this time** (#24) — the basemap now comes from OpenStreetMap's standard tiles, which need no API key, no account and no sign-up. Verified end to end in a browser: tiles return 200 from `tile.openstreetmap.org` and the full 49-point grid renders with correct rank colours.
- **Leaflet marker images no longer come from a CDN** — the default marker, retina marker and shadow are imported from the `leaflet` package that is already a dependency, so they are bundled with the app. Maps now draw their markers with no network access at all, and the CSP needs no CDN origin.
- **Rank colours agree across the UI** — the list thumbnails used a different green (`#10b981`) and an `X` glyph for not-found, where the map and its legend used `#22c55e` and `✕`. All three now match.

#### Changed
- **CSP `img-src` tightened** — `*.basemaps.cartocdn.com` and `cdnjs.cloudflare.com` are gone; only `*.openstreetmap.org` remains alongside the local server.
- **Grid Status thumbnails mount lazily** — the tab rendered one full Leaflet instance per result row, so a 49-point scan mounted 49 maps and fired a few hundred tile requests in one burst. CARTO absorbed that; OpenStreetMap's tile usage policy does not. Each thumbnail now mounts only when its row scrolls near the viewport (49 slots, ~4 instances mounted at a time), which also makes the tab noticeably faster to open.
- **Tile source lives in one place** — `src/lib/mapTiles.ts` holds the tile URL and attribution, so the Electron CSP and both map components cannot drift apart. The build verification derives the allowed image hosts from the source, so a future provider change fails the build if the CSP is not updated with it.

#### Known trade-offs
- OpenStreetMap standard tiles have no `@2x` variant, so the basemap is slightly softer on Retina displays than CARTO's retina tiles were. No API-key-free provider offers `@2x` raster tiles.
- OpenStreetMap's cartography is more saturated than CARTO's Voyager style, so the basemap reads busier than the UI was originally designed around.

#### Notes
- `assetUrl()` in `src/lib/mapTiles.ts` resolves bundled image imports. Next's type declarations describe a `*.png` import as `StaticImageData`, but Turbopack emits a plain URL string for images resolved out of `node_modules`; `.src` type-checks against the declaration and is `undefined` at runtime. The helper accepts both shapes.

---

## [1.9.5] - 2026-09-19

### Startup Crash, Windows Browser Install & Blank Maps

Fixes every open crash report from 1.9.4. Three independent packaging bugs made the installed app unusable while `npm run dev` stayed perfectly healthy — none of them could reproduce outside a packaged build.

#### Fixed
- **Startup crash dialog on every launch** (#6, #7, #9, #17, #19, #23, #26) — `splash.html` was never copied into `electron/dist/`, so the splash window loaded a `chrome-error://` page instead. The status updates then called `document.getElementById('status').textContent` on an element that did not exist, and because `executeJavaScript()` returns a promise, the surrounding `try/catch` could not catch the rejection. Every launch produced "Script failed to execute, this normally means an error was thrown." Affected macOS and Windows equally. The build now copies the file, the path resolution falls back to the source location, and the status injection guards the element lookup and catches the promise.
- **`spawn EINVAL` on Windows** (#8, #10, #11, #13, #16, #20, #21, #22, #25) — the browser download ran `execFile('npx.cmd', ...)` without `shell: true`, which throws `EINVAL` on Node 18.20.2+/20.12.2+ (the CVE-2024-27980 hardening that Electron 34 ships). It also silently assumed the user had Node.js installed. The download now runs the bundled `playwright-core` CLI under the Electron binary in Node mode (`ELECTRON_RUN_AS_NODE=1`), so it needs neither `npx` nor a system Node install.
- **Downloaded browser reported as missing** (#11, #18, #26) — `npx playwright-core install` was unpinned, so it fetched the *latest* playwright-core and installed its browser revision (e.g. 1223) while the app looked for the revision its own pinned playwright-core expects (1208). Scans failed with "Executable doesn't exist at .../chromium_headless_shell-1208/...". Using the bundled CLI keeps the revision in lockstep, and `chromium-headless-shell` is now installed alongside `chromium` (the scanner launches headless, which uses the separate shell build).
- **Browser re-downloaded on every launch** — the "is it already installed?" probe hardcoded `chrome-win/`, `chrome-mac/Chromium.app` and `chrome-linux/`, but Playwright 1.58 installs Chrome-for-Testing layouts (`chrome-win64`, `chrome-mac-arm64/Google Chrome for Testing.app`, `chrome-linux64`). The probe therefore never matched on *any* platform, so the app re-ran the failing download every time it started. Path resolution now delegates to `playwright-core` itself rather than a hand-maintained table.
- **Maps rendered blank/gray** (#24) — the CSP added in 1.9.3 allowed only the OpenStreetMap domains in `img-src`, but the map components load tiles from `*.basemaps.cartocdn.com`. Every tile was blocked inside Electron while the same server rendered fine in a normal browser. Leaflet's default marker icons, served from `cdnjs.cloudflare.com`, were blocked by the same directive. Both origins are now allowed.
- **Browser setup failure crashed the app** — `ensurePlaywrightBrowser()` was called without a `.catch()`, so a failed or blocked download surfaced as an unhandled rejection and a crash dialog instead of a recoverable warning.
- **Unhelpful scan error during first-run download** — a scan started while the one-time browser download was still in progress showed Playwright's raw "run `npx playwright install`" message, which does not apply to an installed desktop app. All five launch sites now report that the engine is still downloading.
- **`tsc --noEmit` failure** — `crash-reporter.ts` used the `s` (dotAll) regex flag, unavailable under the root tsconfig's ES2017 target. Rewritten with an equivalent character class.

#### Added
- **Build invariant verification** (`scripts/verify-build.js`, `npm run verify`) — gates the release on the wiring these bugs slipped through: the splash asset is present, `img-src` covers every remote image host referenced in `src/`, the installer does not shell out to `npx`, `playwright-core` is packaged and asar-unpacked, and browser path resolution is delegated rather than hardcoded. Runs as part of `electron:prepare` and as its own CI step.
- **Splash regression test** (`scripts/test-splash.js`, `npm run test:splash`) — an Electron harness covering both the happy path and the failure path, asserting that a missing splash file produces no unhandled rejection. Verified to reproduce the original crash verbatim when run against the 1.9.4 implementation.

#### Changed
- **`playwright-core` is now bundled with the desktop app** — added to the electron-builder file whitelist and to `asarUnpack` (a child process cannot execute `cli.js` from inside `app.asar`). Adds ~10MB to the installer and removes the Node.js/npx requirement for end users.

---

## [1.9.4] - 2026-03-22

### Crash Reporting

Automatic crash detection with opt-in GitHub issue reporting. No external services, no data sent without user consent.

#### Added
- **Crash Report Writer** — Unhandled exceptions, unhandled promise rejections, and renderer process crashes (`render-process-gone`) are written as sanitized JSON files to `userData/crash-reports/`.
- **Post-Crash Dialog** — On the next launch after a crash, a dialog appears: "The app crashed during the previous session. Would you like to report this to the developer?" User paths and system usernames are stripped before display.
- **Pre-Filled GitHub Issue** — Clicking "Report on GitHub" opens `github.com/.../issues/new` in the browser with error message, stack trace, recent log tail, and environment info (app version, OS, Electron/Node versions) pre-populated. The user reviews the content and submits via their own GitHub account.
- **URL Length Guard** — If the pre-filled issue URL exceeds 8000 characters, the log tail is truncated to keep the URL functional in all browsers.
- **Path Sanitization** — Home directory, userData path, Windows `C:\Users\<name>`, and Unix `/home/<name>` patterns are replaced with `<home>` / `<userData>` before anything is shown or sent.

---

## [1.9.3] - 2026-03-22

### Security Hardening & Stability

Comprehensive security improvements for the Electron desktop app plus resilience fixes that prevent the app from entering unrecoverable states across startup, shutdown, crashes, and database operations.

#### Security
- **Content Security Policy (CSP)** — Full CSP applied to all renderer responses via `session.webRequest.onHeadersReceived`. Restricts scripts, styles, fonts, images, and network connections to only trusted origins (localhost server, OpenStreetMap tiles, Nominatim, Overpass API, GitHub API). `frame-src 'none'`, `object-src 'none'` block iframe injection and plugin exploitation.
- **Additional Security Headers** — All responses now include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer` to prevent MIME sniffing, clickjacking, and referrer leakage.
- **Renderer Sandbox** — BrowserWindow now runs with `sandbox: true`, isolating the renderer in an OS-level sandboxed process. Prevents compromised renderer code from accessing Node.js APIs or the filesystem directly.
- **DevTools Locked in Production** — The View → Developer Tools menu item is only shown in development builds. DevTools are completely inaccessible in packaged `.dmg`/`.exe` distributions.
- **Keyword Input Length Cap** — Scan keywords are now capped at 200 characters server-side (`POST /api/scans`). Prevents excessively long inputs from causing unbounded memory usage in the scraper and database.

#### Stability
- **Window State File Corruption** — If the saved window position/size JSON becomes corrupted (e.g. disk full, forced quit), the app previously failed to launch. Now detects parse errors, deletes the corrupted file, and falls back to default window dimensions.
- **Windows Process Cleanup (spawnSync)** — On Windows, the Next.js server child process is now killed using `spawnSync('taskkill', ...)` instead of async `spawn`. The previous async approach could leave orphaned node processes running after the app quit.
- **Server Crash Loop Prevention** — If the embedded Next.js server crashes more than 3 times (configurable `MAX_SERVER_RESTARTS`), the app stops attempting restarts and shows an error dialog instead of looping indefinitely.
- **Database Migration Error Handling** — The Prisma migration step now correctly swallows only "duplicate column" and "already exists" SQLite errors (safe to ignore on re-runs). All other migration errors are re-thrown and surfaced to the user.
- **better-sqlite3 in Packaged App** — If `better-sqlite3` fails to load in a packaged Electron build, the app now throws a descriptive error immediately instead of silently falling back to `npx prisma` (which doesn't exist in the packaged app).
- **Playwright Download Timeout** — Chromium download timeout increased from 5 minutes to 10 minutes. Slow connections were timing out before the ~150MB download could complete.

#### CI/CD
- **Node.js 22 in GitHub Actions** — Upgraded from Node.js 20 (deprecated) to Node.js 22 in all CI workflow jobs.
- **Standalone Output Verification** — Build workflow now verifies `.next/standalone/server.js` exists after `next build` before proceeding to copy and package. Catches misconfigured builds before they produce a broken installer.
- **FORCE_JAVASCRIPT_ACTIONS_TO_NODE24** — Added environment variable to `update-release` job to suppress GitHub Actions Node.js deprecation warnings.

---

## [1.9.2] - 2026-03-22

### macOS Ad-Hoc Code Signing

Eliminates the "app is damaged and can't be opened" Gatekeeper error on macOS 13+ without requiring an Apple Developer account.

#### Added
- **Ad-Hoc Signing via `afterSign` Hook** — `scripts/after-sign.js` runs `codesign --force --deep --sign -` on the assembled `.app` bundle before it is packaged into the `.dmg`. This satisfies Gatekeeper's minimum code signing requirement using a local ad-hoc identity (`-`).
- **`identity: null` in electron-builder** — Prevents electron-builder from searching for or requiring a Developer ID certificate. Combined with ad-hoc signing, the app opens without Gatekeeper quarantine errors.
- **`CSC_IDENTITY_AUTO_DISCOVERY: false` in CI** — macOS GitHub Actions runner no longer attempts certificate discovery from the system keychain, preventing build failures on runners without Apple credentials.

#### Notes
- Ad-hoc signing is not notarized — first launch still requires right-click → Open on macOS. Full Apple notarization requires a paid Developer account and can be added later.
- Windows SmartScreen is unaffected by this change.

---

## [1.9.1] - 2026-03-22

### CI Build Fixes & Auto-Publishing

Resolved two CI failures that prevented macOS and Windows installers from being produced, and fixed GitHub Releases publishing so downloads are publicly accessible.

#### Fixed
- **macOS EEXIST Hardlink Conflict** — `electron-builder` was attempting to copy `.next/static` into the app package twice: once via `scripts/copy-static.js` (which runs before packaging) and once via a duplicate `extraResources` entry in `electron-builder.yml`. The second copy failed with `EEXIST` when trying to create hardlinks over existing files. Removed the duplicate `extraResources` entry.
- **Windows Invalid `icon.ico`** — `build-resources/icon.ico` was a PNG file renamed to `.ico` (667KB with `\x89PNG` header). `rcedit` rejected it with "Reserved header is not 0 or image type is not icon". Regenerated as a proper multi-resolution ICO binary (70KB) containing embedded PNG images at 16, 32, 48, 64, 128, and 256px using Python Pillow.
- **GitHub Releases Published as Drafts** — `electron-builder --publish always` creates draft releases by default. The `update-release` workflow job was updating the release body but not setting `draft: false`, so releases remained invisible to unauthenticated users. Added `draft: false` to the `updateRelease` API call. Releases now auto-publish after both platform builds complete.

---

## [1.9.0] - 2026-03-22

### Failure-Proof Scanner & UX Features

Major reliability improvements to the scan engine plus new user experience features for faster workflows.

#### Scanner Reliability
- **Scan Resumability** — If a scan crashes or is restarted at point 45/100, it resumes from point 46 instead of restarting. Queries existing results by runId and skips already-completed grid points automatically.
- **Circuit Breaker** — Tracks consecutive scrape failures. After 5 in a row (Google is likely blocking), pauses for 60 seconds, relaunches browser with a fresh proxy, then resumes. Prevents wasting retries against an active block.
- **Dead Proxy Auto-Disable** — Failed proxies are now both marked DEAD and auto-disabled (`enabled: false`), removing them from the rotation pool permanently until manually re-enabled.

#### New Features
- **Grid Preset Templates** (`/api/presets`) — Save grid configurations with names (e.g., "Downtown Chicago 5x5"). Reuse presets when creating new scans instead of reconfiguring every time. Full CRUD API.
- **Saved Business Profiles** (`/api/businesses`) — Store businesses with name, Place ID, address, phone, website, category, Google URL, coordinates, and notes. Select from saved businesses when creating scans. Search support.
- **Scan Time Estimator** (`/api/scans/estimate`) — Before starting a scan, get an accurate time estimate: "This 9×9 grid will take about 12 minutes (81 points)." Accounts for grid shape, radius, and per-point scrape time.
- **Scan Cloning** (`/api/scans/[id]/clone`) — Duplicate any existing scan's configuration as a new PENDING scan. Supports overrides (change keyword, frequency, etc.) while keeping grid settings.
- **Review Response Templates** (`/api/reviews/[id]/templates`) — Generates 3 contextual reply templates per review based on rating (1-5), sentiment, and detected topics (service, food, price, cleanliness, wait time). Purely algorithmic, no external API.

#### Database
- New `GridPreset` model for storing reusable grid configurations
- New `SavedBusiness` model for storing business profiles

---

## [1.8.1] - 2026-03-22

### Review Module Reliability Overhaul (1000+ Reviews)

Deep analysis and fix of the entire review pipeline to handle businesses with 1000+ reviews reliably.

#### Fixed
- **Stall Detection Bug (CRITICAL)** — `networkReviews.size` was compared against `lastDOMCount` instead of `lastNetworkCount`, causing false stall triggers that terminated scraping prematurely. Network and DOM counts are now tracked independently.
- **Scroll Speed Too Slow** — Base scroll delay for 1000+ reviews reduced from 2500ms to 1500ms. Faster delays across all tiers (600/800/1000/1200/1500ms vs 800/1200/1500/2000/2500ms). This ~doubles throughput for large collections.
- **Adaptive Timeout** — Global timeout now scales with expected review count: 45 min (< 500 reviews), 90 min (500–1000), 120 min (1000+). Previously hardcoded at 45 min for all sizes.
- **Max Scroll Attempts Increased** — From `expectedTotal × 4` (cap 6000) to `expectedTotal × 5` (cap 8000), giving more runway for large collections.
- **Proactive "Load More" Button** — Now clicks Google's "Load More" button every 8 scroll cycles during normal operation. Previously only clicked during stall recovery, missing reviews that required explicit loading.
- **One-by-One DB Inserts (CRITICAL)** — Both POST and rerun routes were inserting reviews one at a time (1000 INSERT statements for 1000 reviews). Replaced with multi-row batch INSERTs (50 per statement), reducing DB round-trips by 98%.
- **Rerun Sentiment Updates Not Batched** — Rerun route was updating sentiment scores one-by-one via raw SQL. Replaced with Prisma `$transaction` batches of 50, matching the POST route pattern.
- **Stuck SCRAPING/ANALYZING Status** — POST route catch block now marks the analysis as FAILED with error message, preventing permanently stuck records.
- **No Server-Side Pagination** — Review detail GET now supports `?page=N&limit=N` query params (default: page 1, 200 per page). Returns `pagination` object with `total`, `totalPages`, `hasMore`. Use `limit=0` for all reviews (backwards compatible).

---

## [1.8.0] - 2026-03-22

### Competitive Intelligence & Analytics Platform

Major feature release adding 10 new API endpoints and infrastructure to match and exceed paid Local SEO SaaS tools (Local Falcon, BrightLocal, Whitespark).

#### New Features
- **Webhook System** — Full CRUD API (`/api/webhooks`) with HMAC-SHA256 signed payloads. Events: `SCAN_COMPLETE`, `RANK_CHANGE`, `SCAN_FAILED`, `REVIEW_COMPLETE`. Fire-and-forget dispatcher integrated into scanner completion, rank change alerts, and failure handler.
- **Share of Voice (SOV)** — `/api/scans/[id]/share-of-voice` calculates CTR-weighted market share across all grid points. Includes competitor SOV leaderboard, rank distribution breakdown, and coverage percentages.
- **Competitor Intelligence** — `/api/scans/[id]/competitors` aggregates competitor presence across grid points with dominance scores, coverage %, and Herfindahl-Hirschman Index (HHI) for market concentration analysis.
- **Ranking Volatility Tracking** — `/api/scans/[id]/volatility` measures rank stability per grid point across runs using standard deviation + linear regression. Stability grades (A–F), most volatile/stable points, and trend classification (improving/declining/stable).
- **Heatmap Data API** — `/api/scans/[id]/heatmap` returns color-coded grid points with CTR visibility scores, quadrant analysis (NE/NW/SE/SW), and top competitor per point.
- **Keyword Cannibalization Detector** — `/api/scans/cannibalization` identifies overlapping scans competing for the same geographic area using Haversine distance + Jaccard keyword similarity with severity ratings and merge recommendations.
- **Executive Summary** — `/api/scans/[id]/summary` auto-generates natural language insights with metrics, top competitors, and 3–5 actionable recommendations.
- **GBP Audit** — `/api/scans/[id]/audit` scores business profiles across 5 categories (Visibility, Rankings, Reviews, Profile Completeness, Competitive Position) with competitor benchmarking.
- **Scan Run Comparison** — `/api/scans/[id]/compare` compares two scan runs side-by-side with rank deltas, direction classification, and visibility change tracking.
- **Multi-Location Overview** — `/api/scans/overview` aggregates all scans for a business with trend analysis across locations.
- **White-Label Settings** — `/api/settings/whitelabel` GET/PUT for company name, logo URL, brand color, favicon, support email, and custom domain. Stored via GlobalSetting model with upsert.

#### Infrastructure
- **Scan Queue Persistence** — Queue state survives server restarts. `recoverQueue()` resets interrupted RUNNING→PENDING scans and re-enqueues all pending work on startup.
- **Webhook Dispatcher** — `src/lib/webhookDispatcher.ts` with HMAC-SHA256 signing, 5s timeout, parallel dispatch via `Promise.allSettled`.
- **Scanner Webhook Integration** — `SCAN_COMPLETE` dispatched after successful completion, `RANK_CHANGE` after alert creation, `SCAN_FAILED` in error handler.

---

## [1.7.1] - 2026-03-22

### Full Codebase Audit & Scanner Accuracy Overhaul

Comprehensive 6-phase security and quality audit covering all API routes, frontend components, and library code. Deep analysis of the scan pipeline identified and fixed critical accuracy and reliability issues in the scanner, scraper, and grid engines.

#### Security
- **CRITICAL: Localhost Guard on Update Endpoint** — `/api/system/update` (which runs `git pull` + `npm install`) is now restricted to localhost-only requests via host + x-forwarded-for validation.
- **SQL Injection Prevention** — Replaced all `$queryRawUnsafe` calls with parameterized `$queryRaw(Prisma.sql\`...\`)` across scan detail, review detail, and review rerun routes.
- **Error Message Leak** — Proxy validation endpoint no longer exposes internal error messages to clients.
- **Input Validation** — Scan creation now validates keyword (required, trimmed), clamps radius (0.5–100km), gridSize (1–15), and whitelists shape/frequency values. Lookback POST validates `scanIds` is an array.
- **PATCH Whitelisting** — Scan update endpoint only accepts whitelisted fields, preventing arbitrary field modification.

#### Fixed
- **SAB (Service Area Business) Override Bug** — Explicit SAB flag from Google API was being incorrectly overridden by the address-has-digits heuristic. Explicit API flag is now authoritative and never downgraded.
- **Scanner Race Condition** — Stopped/reset scans continued processing inside the retry loop. Added mid-retry status check to abort immediately when scan is stopped.
- **No Backoff on Google Blocks** — Non-proxy errors (HTTP 418/429, captcha, unusual traffic) now trigger browser re-launch with proxy rotation + exponential backoff (2s, 4s, 8s) between retries.
- **Scroll Loading Too Aggressive** — Increased from 3 to 5 no-new-results iterations and 12 to 15 max scroll cycles to capture all 20 results reliably when Google pauses lazy-loading.
- **SMART Grid Scaling** — Ring distances were scaled by `radiusKm / 3` (hardcoded 3km baseline). Fixed to scale by `radiusKm / maxRingDist` so all radius values produce correct coverage.
- **Stop Endpoint Missing Validation** — `/api/scans/[id]/stop` now returns 404 for missing scans and 409 for already-stopped scans instead of crashing with 500.
- **HTTP 200 on Error** — 8 API routes were returning HTTP 200 with error payloads. All catch blocks now return proper 4xx/5xx status codes.
- **Stale Polling Closure** — Scan detail page had a monolithic `useEffect` causing stale `activeRunId` in the polling interval. Split into separate initial-fetch and polling effects with correct dependency arrays.
- **Missing React Keys** — Added stable `key` props to competitor lists, business cards, review lists, priority issues, and suggested responses.
- **Prisma Type Casts** — Removed all `(prisma as any)` casts (15+ instances) by regenerating the Prisma client.
- **Visibility Score Edge Case** — CTR lookup now caps rank at 20 (`Math.min(rank, 20)`) so ranks >20 don't return 0 CTR.

#### Added
- **Error Boundaries** — Added `error.tsx` (segment-level) and `global-error.tsx` (root-level) Next.js error boundaries for graceful crash recovery.
- **Fetch Error Handling** — Scan detail page fetch now checks `res.ok` and handles HTTP errors gracefully instead of silently failing.

#### Changed
- **Structured Logging** — Migrated 40+ `console.log`/`console.error` calls across 16 API routes to the structured `logger` utility with source tags (SCANNER, PROXY, REVIEWS, SCHEDULER, etc.).
- **Performance: Memoized Computations** — `totalPoints`, `avgRank`, `visibilityScore`, and `filteredResults` are now wrapped in `useMemo`; `fetchScan` wrapped in `useCallback` to prevent unnecessary re-renders on large datasets.
- **Browser Type Safety** — Typed Playwright browser variable in lookup route (`Browser | null` instead of `any`).
- **Anti-Detection Timing** — Mouse movement simulation interval changed from fixed 1s to randomized 3-5s to reduce fingerprinting risk.

---

## [1.7.0] - 2026-03-03

### Apify-Level Review Scraper & Export Overhaul

This release completely rewrites the review scraping engine for dramatically improved speed and completeness, and adds rich export options.

#### Added
- **Hybrid Network Interception Scraper:** Reviews are now captured directly from Google Maps' XHR responses via `page.on('response')`, extracting data from API payloads instead of relying solely on fragile DOM selectors.
- **Dual-Stream Collection:** Network interception and DOM scrolling run in parallel — network captures the raw data, DOM provides fallback and enrichment (owner responses, expanded text).
- **Pagination Token Detection:** The scraper detects base64 pagination tokens in API responses for potential follow-up requests.
- **All Languages Filter:** Scraper now automatically selects "All languages" before scrolling, capturing reviews in every language instead of just the browser default.
- **XLSX Export:** Multi-tab Excel export with detailed review data, metrics, and analysis.
- **JSON Export:** Full structured data export in JSON format.
- **PDF Report Export:** Comprehensive multi-page printable report with executive summary, rating distribution, sentiment analysis, response quality, keywords, themes, strengths/weaknesses, risk alerts, action items, monthly trends, flagged reviews, unresponded negative reviews, and complete review listing.

#### Changed
- **2x Faster Scrolling:** Scroll delays reduced from 1500-3500ms to 800-2500ms since scrolling now only needs to trigger network requests, not wait for DOM rendering.
- **Sort-Toggle Recovery:** Triggers every 20 stalls instead of 30 for faster stall recovery.
- **Scroll Increments:** Increased to 1200-2400px for more aggressive lazy-load triggering.
- **Infographic Export → PDF Export:** Renamed and completely rewritten with extensive detail.

#### Fixed
- **Prisma Runtime Errors:** Replaced Prisma ORM calls for `runId`, `runAt`, and `currentRunId` with raw SQL queries to bypass Prisma client type validation cache issues.
- **Review Rerun Errors:** Fixed `distinct` query and `currentRunId` field errors in rerun/history API routes.
- **Language Filter Gap:** Fixed issue where scraper collected ~89% of reviews because Google Maps defaults to showing only the user's browser language.

---

## [1.6.1] - 2026-02-27

### Address Resolver Reliability Patch

#### Fixed
- **Address Resolution Failures:** Fixed an issue where the `AddressResolver` would fail with "Location unknown" due to browser CORS policies and strict OpenStreetMap rate limits.
- **Backend API Proxy:** Requests are now routed through a dedicated local `/api/system/reverse-geocode` proxy with a strictly managed server-side 1.5-second processing queue.

---

## [1.6.0] - 2026-02-27

### Grid Status Enhancements Release

#### Added
- **Interactive Grid Status List:** The Grid Status tab now displays a lightweight interactive MiniMap for each row, avoiding performance issues for large grids.
- **Address Resolution:** Added reverse geocoding to automatically resolve grid anchor coordinates into full, readable street addresses using OpenStreetMap.
- **Enlarged Map View:** Clicking the enlarge icon on any row's MiniMap opens a full-screen interactive modal for precise spatial inspection of that specific coordinate.

#### Changed
- Removed character limits and truncation from the street address display so the full location context is fully visible.

---

## [1.5.0] - 2026-02-27

### Timeline, History & One-Click Update Release

#### Added
- **Scan Timeline:** Scan detail page now shows a horizontal timeline bar to switch between previous runs. Only visible when a scan has 2+ runs (scheduled repeats or manual reruns).
- **Run History Preservation:** Re-running a scan no longer deletes old results. Each execution gets a unique `runId` — all history is preserved in the database.
- **Scheduled Scan Info in Header:** Scheduled scans now display frequency badge (DAILY/WEEKLY), next run countdown, and a "Cancel Schedule" button directly in the scan report header.
- **One-Click App Update:** The update notification banner now has a "Get Update" button that runs `git pull → pnpm install → prisma db push` in the background and shows a live terminal log — no command line needed.
- **Cancel Schedule Endpoint:** `POST /api/scans/[id]/cancel-schedule` sets frequency to ONCE and clears nextRun.
- **Dynamic Version Check:** `GET /api/system/update` returns the local `package.json` version so the update banner always shows the correct current version.

#### Fixed
- **Update Banner Always Showing:** `CURRENT_VERSION` was hardcoded to `1.2.0` in the component — now fetched dynamically from the server, so it only shows when there is actually a newer version on GitHub.
- **Map Auto-Pan on Pin Click:** Prior fix using `requestAnimationFrame` + `map.setView` to freeze position was reinforced with `bubblingMouseEvents={false}`.

---

## [1.4.0] - 2026-02-27

### Scanner Accuracy & CID Matching Release

This release fixes critical accuracy issues in the scanner — businesses are now matched by their unique CID/Place ID instead of loose name matching, and zip code lookups are geographically precise.

#### Fixed
- **Critical: PlaceId Never Saved** — `api/scans/route.ts` used `(req as any).placeId` instead of the destructured `placeId` variable, meaning the Place ID was **never persisted** to the database. Every scan fell back to name matching.
- **CID Format Mismatch** — Business lookup extracted CID as hex while the scraper converted to decimal. These never matched. Both now use consistent decimal format.
- **False Positive Name Matching** — Removed the 80% token overlap matching that caused unrelated businesses sharing common words (e.g., "Cash For Junk Cars Arizona" matching "Cash For Junk Scrap Cars") to show as found. Now requires exact match or 10+ character substring containment.
- **Zip Code Search Returning Wrong Cities** — Postal lookup used substring matching (`pnLower.includes(cityLower)`) which matched "Chicago Park, CA" for a "Chicago" search. Now uses strict exact-match and bounding-box-first strategy.
- **Map Auto-Pan on Pin Click** — Clicking a pin no longer moves or zooms the map. View position is frozen using save/restore with `requestAnimationFrame`.

#### Added
- **CID-First Matching** — Scanner now matches businesses in priority order: CID → PlaceID → Cross-check → Strict name match. This eliminates false positives.
- **Auto-Save CID** — On first name-based match, the CID is automatically saved to the scan record so all subsequent grid points use CID matching.
- **Numbered Map Markers** — Grid points now display the actual rank number (1-20) inside each marker. Colors: green (1-3), orange (4-10), red (11-20), dark gray with ✕ (not found).
- **Radius-Based Postal Lookup** — Added Haversine-based radius search as a fallback for zip code lookups when bounding box returns too few results.
- **Updated Map Legend** — Legend now shows numbered examples for each rank tier and includes the "Not Found" state.

#### Changed
- **Zip Code Strategy Reversed** — Bounding box is now the primary lookup (geographically exact), with radius and name-match as fallbacks. Previously name-match was primary, causing cross-state false positives.
- **Lookup CID Extraction** — Both URL imports and search results now extract CID as decimal and include ChIJ Place ID when available.

---

## [1.3.0] - 2026-02-12

### Review Intel & Deep Scraping Release

This release transforms the Review Intelligence module with deep scraping capabilities, source attribution for every insight, and robust handling for large business profiles (1000+ reviews).

#### Added
- **Source Attribution:** Every insight (Strengths, Weaknesses, Sentiments, Themes) now includes an expandable "Source Reviews" section showing the exact reviews that generated the finding.
- **Deep Scraping for Large Businesses:** Completely rewritten scraper logic to handle businesses with 1700+ reviews. Includes robust retry logic, "Load More" handling, and unique ID tracking.
- **CSV Export:** Added ability to export all review data and computed metrics to a formatted CSV file.
- **Client-Side Local Guide Fallback:** Ensures Local Guide distribution graphs render even if API data is incomplete, by computing from the review list on the fly.

#### Fixed
- **"Zero Reviews" Bug:** Fixed a critical issue where looking up businesses would sometimes return 0 reviews due to DOM selector changes or timing issues.
- **Duplicate Reviews:** Implemented a multi-layer deduplication strategy (Strict ID matching + Nested element filtering) to eliminate duplicate reviews caused by Google's nested DOM structure.
- **Preview Count Accuracy:** Fixed a regex bug in the preview route where ratings (e.g., "4.3") were sometimes misread as review counts (e.g., "43").

---
## [1.2.0] - 2026-02-11

### Place ID & Automation Release

This release introduces precision business tracking using Google Place IDs and significantly improves the installation/update experience.

#### Added
- **Place ID Tracking:** Businesses are now tracked via their unique Google Place ID (`pid`) and CID (`cid`) instead of name matching. This eliminates hallucinations and ensures 100% accurate tracking even if business names change.
- **Improved Browser Isolation:** Implemented stricter "clean slate" logic for every scan point, including randomized User-Agents and canvas noise to prevent fingerprinting.
- **One-Click Installation:** Installers for macOS and Windows now automatically create the `.env` file with default configurations. No manual setup required.
- **One-Click Updates:** Added `update_mac.sh` and `update_windows.bat` to automate pulling latest code, updating dependencies, and rebuilding the app.

#### Changed
- **Scan Creation:** "My Business" mode now captures Place ID from Google Maps URLs or search results.
- **Business Cards:** Now display Place ID and CID in the expanded view for verification.

---

## [1.1.0] - 2026-02-10

### Comprehensive Audit & Accuracy Release

This release focuses on a deep audit of the application's core logic, significantly improving scanning accuracy, data reliability, and user experience.

#### Added
- **Isolated Browser Contexts:** Each grid point now runs in a fresh browser context to prevent Google's personalization from skewing results.
- **Improved Scraper Logic:** Added intelligent scrolling to ensure all 20 local pack results are captured reliably.
- **Enhanced Accuracy Headers:** Implemented `DNT` and `Sec-GPC` headers to further reduce search personalization.
- **Normalized Business Matching:** Replaced naive substring matching with a robust normalization algorithm (strips LLC/Inc suffixes, punctuation, etc.) for precise target business detection.
- **Real-time Dashboard Stats:** Dashboard now pulls actual data from the database (completed/active scans) instead of placeholder values.
- **Click-outside Dismiss:** Business lookup search dropdown now automatically dismisses when clicking elsewhere.

#### Changed
- **Scanner Zoom Level:** Increased to `15z` for better local-pack relevance at each grid point.
- **Competitor Intelligence Calculation:** Fixed a critical bug where review metrics were double-counted per-appearance. Statistics now correctly reflect unique businesses.
- **Strategic Analysis Refinement:** Threat score calculation denominator fixed to use total appearances instead of grid points.
- **UI Tab Fix:** Categories data now correctly renders under the "Categories" tab in the Competitor Intelligence dashboard.
- **openNow logic:** Refined to prevent false-positives for closed businesses (e.g., "Opens at 9 AM").

#### Fixed
- **Profile Metrics Typo:** Fixed `servicAreaBusinesses` typo throughout the codebase.
- **Strategic Analysis Styling:** Removed hacky string manipulation for threat level colors; implemented a type-safe hex color mapping.

#### Security
- **PATCH Endpoint Hardening:** Added field whitelisting to the scan update API to prevent arbitrary field modification.

---
