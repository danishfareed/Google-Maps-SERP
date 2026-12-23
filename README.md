# GBP Rank Tracker — Free Google Maps Rank Checker & Local SEO Grid Tool

**The #1 free, open-source Google Maps rank tracker for local SEO professionals.**
Track your Google Business Profile rankings across a geographic grid — see exactly where you rank #1 and where you disappear from every location in your service area.

[![Download for macOS](https://img.shields.io/badge/Download-macOS-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/danishfareed/Google-Maps-SERP/releases/latest)
[![Download for Windows](https://img.shields.io/badge/Download-Windows-0078D6?style=for-the-badge)](https://github.com/danishfareed/Google-Maps-SERP/releases/latest)
[![Download for Linux](https://img.shields.io/badge/Download-Linux-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/danishfareed/Google-Maps-SERP/releases/latest)

[![Latest version](https://img.shields.io/github/v/release/danishfareed/Google-Maps-SERP?label=version&color=2563eb)](https://github.com/danishfareed/Google-Maps-SERP/releases/latest)
[![Total downloads](https://img.shields.io/github/downloads/danishfareed/Google-Maps-SERP/total?label=downloads&color=16a34a)](https://github.com/danishfareed/Google-Maps-SERP/releases)
[![GitHub stars](https://img.shields.io/github/stars/danishfareed/Google-Maps-SERP?label=stars&color=f59e0b&logo=github)](https://github.com/danishfareed/Google-Maps-SERP/stargazers)
[![Build and package tests](https://img.shields.io/github/actions/workflow/status/danishfareed/Google-Maps-SERP/build-desktop.yml?label=build%20%26%20app%20tests)](https://github.com/danishfareed/Google-Maps-SERP/actions/workflows/build-desktop.yml)
[![Last commit](https://img.shields.io/github/last-commit/danishfareed/Google-Maps-SERP?color=6366f1)](https://github.com/danishfareed/Google-Maps-SERP/commits/main)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![No API key needed](https://img.shields.io/badge/API%20key-not%20needed-0ea5e9)](#privacy--data-ownership)
[![Pull requests welcome](https://img.shields.io/badge/PRs-welcome-ec4899)](#contributing)

![GBP Rank Tracker: rank grid of a coffee shop in Chicago](docs/preview.jpg)

---

## Download Desktop App

No terminal. No Node.js. No setup. **One click to install and start tracking.**

| Platform | File | Requirements |
|----------|------|--------------|
| **macOS**, Apple chip (M1 and newer) | `GBP-Rank-Tracker-<version>.dmg` | macOS 13+ |
| **macOS**, Intel chip | `GBP-Rank-Tracker-<version>-intel.dmg` | macOS 13+ |
| **Windows**, 64-bit | `GBP-Rank-Tracker-Setup-<version>.exe` | Windows 10/11 |
| **Linux**, any distribution | `GBP-Rank-Tracker-<version>.AppImage` | 64-bit |
| **Linux**, Debian and Ubuntu | `GBP-Rank-Tracker-<version>.deb` | 64-bit |

**[Get the latest release →](https://github.com/danishfareed/Google-Maps-SERP/releases/latest)**

The app is not signed with a paid certificate, so your system warns you at the first start. The full source code is in this repository.

- **Windows:** click **More info** → **Run anyway**.
- **macOS:** open the app once, then go to **System Settings → Privacy & Security** and click **Open Anyway**.

**Updates:** the app checks GitHub Releases and tells you when a new version is available.

---

## What Is GBP Rank Tracker?

Google Maps rankings are **hyperlocal**. A business might rank #1 when someone searches from 2 blocks away but rank #15 from 5 miles out. Standard rank checkers only check from a single location and miss this entirely.

**GBP Rank Tracker solves this** by creating a grid of geographic checkpoints around your target area, running real Google Maps searches from each point using browser automation, and mapping every result into a color-coded ranking heatmap.

```
  Green (#1-3)   Orange (#4-10)   Red (#11-20)   Black (not found)
```

Every grid point captures the full top-20 SERP — complete competitive intelligence, not just your own position.

**100% private. 100% free. No API keys. No subscriptions. No data leaves your machine.**

---

## Features

### Google Maps Rank Tracking Grid
- **Geo-grid rank tracking** — square, circle, ZIP code or smart city grids
- **Editable grids** — move or delete single pins, for example over water or outside town, and save the grid for later
- **Real browser-based checks** — uses actual Google Maps via browser automation, not third-party APIs
- **Track any keyword** — "plumber near me", "best pizza", "dentist", any Google Maps search
- **Multi-run history** — track ranking changes over time with timeline comparisons
- **Scheduled scans** — daily or weekly rank checks while the app is open; missed ones catch up when you open it
- **Full competitor analysis** — see which businesses dominate each zone of the map

### Google Reviews Analyzer
- **Collects every review Google shows to signed-out visitors** — currently 5 per business and run; reruns add new ones to those you already have
- **Star counts, total, average and topics for all reviews**, with the change since your last run
- **Sentiment and topics** — what customers praise and complain about
- **Reviews to check** — flags duplicates and unusual patterns
- **Owner replies** — reply rate, reply time and drafts for unanswered reviews
- **Export everything** — XLSX, PDF, JSON, CSV formats

### Intelligence Dashboard
- **Market share analysis** — Herfindahl-Hirschman Index (HHI) for competitive concentration scoring
- **Share of Voice** — which businesses dominate search results across your entire service area
- **Geographic heatmaps** — color-coded grid pins showing strength and blind spots at a glance
- **Competitor threat scoring** — automatic identification of your biggest ranking threats
- **Rank change alerts** — in the app, as desktop notifications, or by webhook

### Enterprise-Grade Features
- **Your own proxies** — add HTTP proxies of any provider, test them, and let scans rotate through them
- **White-label PDF reports** — your company name, logo and color
- **Webhooks** — send finished scans and rank changes to Slack, Zapier, n8n or your own server
- **Grid presets** — save and reuse grid configurations for recurring audits
- **Business profiles** — save frequently tracked businesses for quick access
- **Offline postal code database** — 1.8M+ postal codes across 121 countries for ZIP-based grids
- **System logging** — full diagnostic telemetry for troubleshooting

---

## How It Works

```
1. Open the desktop app
2. Enter your business name or paste your Google Maps URL
3. Choose a keyword (e.g., "plumber near me")
4. Configure your grid (size, shape, radius)
5. Click "Run Scan"
```

The app creates virtual search points across your service area, performs real Google Maps searches from each location using a headless browser, captures the full top-20 results, and maps everything into an interactive heatmap.

---

## Run from Source (Developer Setup)

If you prefer running from source rather than the desktop app:

### Prerequisites
- Node.js 22.12 or later — [nodejs.org](https://nodejs.org/)
- Git — [git-scm.com](https://git-scm.com/)

### Quick Start

```bash
git clone https://github.com/danishfareed/Google-Maps-SERP.git
cd Google-Maps-SERP
cp .env.example .env
npm install
npx prisma db push
npx playwright install chromium
npm run postal   # optional: postal codes for ZIP grids (GeoNames)
npm run dev
```

Open **http://localhost:3000** in your browser. The app answers only on this computer, because it has no login. In a network you trust, `npm run dev -- -H 0.0.0.0` opens it to other devices. To reach it under a domain name, add `GBP_ALLOWED_HOSTS=name.example.com` to `.env`.

### Update from 1.9.6 or earlier

The desktop app updates as usual. A copy that you run from source needs these steps once, because its update button and `git pull` stop with an error. **Copy your database first**: older versions kept it inside the git checkout, where git replaces it.

Stop the app, then run in its folder:

```bash
mkdir ../gbp-backup
cp prisma/dev.db* ../gbp-backup/     # your scans and reviews
git fetch origin
git reset --hard origin/main         # discards your own code changes
cp ../gbp-backup/dev.db* prisma/
npm install
npx prisma db push
npx playwright install chromium
```

Later updates work with the button in the app again.

---

## Privacy & Data Ownership

GBP Rank Tracker runs **100% locally on your machine**:

- All data stored in a local SQLite database on your device
- No external APIs see your keywords, rankings, or business names
- No telemetry, analytics, or tracking of any kind
- No account, login, or subscription required
- No API keys needed
- Your competitive intelligence stays completely private

---

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Desktop Shell | Electron |
| Framework | Next.js (App Router) |
| Frontend | React, Tailwind CSS 4, Framer Motion |
| Maps | Leaflet + OpenStreetMap |
| Charts | Recharts |
| Database | SQLite (Prisma ORM) |
| Browser Automation | Playwright (Chromium) |
| Sentiment | Built-in word-based analysis |
| Auto-Updates | electron-updater + GitHub Releases |
| Export | ExcelJS, jsPDF |

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for full details.

### v1.10.0 — 2026-12-22
**Results You Can Trust**
- Tracking by Place ID, scheduled scans, stopped scans and ZIP grids now work correctly
- Much faster scans, with address and phone number for every business that publishes them
- Delete pins from a grid, resume scans, alerts, webhook settings and white-label PDF reports
- Linux and Intel Mac downloads; every packaged app is started and tested before release
- Ranks are requested for the country being scanned
- Free proxy import removed, because those proxies rarely reach Google Maps

---

### v1.9.6 — 2026-09-30
**Maps**
- Maps use OpenStreetMap tiles, which need no API key

---

### v1.9.5 — 2026-09-19
**Startup and Windows Fixes**
- Fixed the startup crash and the browser installation on Windows

---

### v1.9.4 — 2026-03-22
**Crash Reporting**
- Automatic crash detection: unhandled exceptions, promise rejections, and renderer process crashes are written to a local report in `userData/crash-reports/`
- On the next launch after a crash, a dialog appears offering to report the issue — clicking "Report on GitHub" opens a pre-filled issue in the browser with error, stack trace, and recent logs attached
- User paths and system usernames are scrubbed from all reports before they are shown
- Nothing is sent automatically — user reviews and submits via their own GitHub account

---

### v1.9.3 — 2026-03-22
**Security & Stability**
- Content Security Policy applied to all renderer responses — restricts connections to only trusted origins
- Renderer process runs in OS-level sandbox (`sandbox: true`)
- DevTools inaccessible in production builds
- Window state corruption no longer prevents app from launching
- Windows: Next.js server killed synchronously on quit (prevents orphaned processes)
- Server crash loop capped at 3 restarts before showing an error dialog
- Playwright Chromium download timeout increased to 10 minutes

---

### v1.9.2 — 2026-03-22
**macOS Signing**
- Ad-hoc code signing via `afterSign` hook eliminates the "app is damaged" Gatekeeper error on macOS 13+ without requiring an Apple Developer account

---

### v1.9.1 — 2026-03-22
**Bug Fixes**
- Fixed macOS CI build: removed duplicate `extraResources` entry that caused EEXIST hardlink conflict during packaging
- Fixed Windows CI build: regenerated `icon.ico` as proper ICO format (was a PNG file with incorrect extension, causing rcedit to reject it)
- Fixed GitHub Release workflow: releases now automatically publish after both Mac and Windows builds complete (previously created as drafts)

---

### v1.9.0 — 2026-03-22
**Desktop App Launch**
- Packaged as a native Electron desktop app for macOS and Windows — no Node.js, no terminal, no localhost required
- GitHub Actions CI/CD pipeline builds and publishes Mac DMG + Windows NSIS installer on every release tag
- Auto-update system via `electron-updater` — app checks GitHub Releases on launch and shows in-app notification
- Database stored in OS user data directory (`~/Library/Application Support` on macOS, `%APPDATA%` on Windows) — survives app updates
- Chromium browser downloaded to user data directory on first scan (not bundled, keeps installer size manageable)
- Splash screen shown during app startup while Next.js server initializes
- Single-instance lock prevents multiple app windows opening simultaneously

---

### v1.8.0 — 2026-03-22
**Rebrand: GeoRanker → GBP Rank Tracker**
- Renamed product from GeoRanker to GBP Rank Tracker across entire codebase, UI, and documentation
- Updated all user-facing strings, page titles, sidebar labels, and export filenames
- App version now auto-synced from `package.json` at build time — single source of truth

---

### v1.7.0 — 2026-03-03
**Intelligence Tab Overhaul**
- Replaced Competitors tab with a full Intelligence dashboard
- Added Herfindahl-Hirschman Index (HHI) — market concentration score showing how competitive your local market is
- Added Share of Voice analysis — percentage of grid-point appearances per business
- Added geographic distribution analysis — which quadrants of the grid each competitor dominates
- Added automatic competitor threat scoring based on proximity, frequency, and ranking depth
- Replaced basic competitor list with a comprehensive All Listings table showing every business across all grid points

---

### v1.6.1 — 2026-02-27
**Reliability Fix**
- Fixed address resolver reliability by proxying reverse geocoding through the server instead of the browser (resolved CORS issues with Nominatim)

---

### v1.6.0 — 2026-02-27
**Map Improvements**
- Added MiniMap per grid row for at-a-glance geographic context
- Added address resolution overlay showing street-level location for each grid point
- Added enlarged map modal for detailed inspection of individual grid points

---

### v1.5.0 — 2026-02-27
**History & Scheduling**
- Added timeline bar showing all historical runs for a scan — visualize rank changes over time
- Added one-click in-app update system with auto-restart
- Added schedule management page — view, edit, and cancel all scheduled scans from one place

---

### v1.4.0 — 2026-02-27
**Accuracy Improvements**
- CID-first matching — uses Google's internal Customer ID for business matching instead of name matching (critical accuracy fix)
- Added numbered map markers (1–20) showing exact rank position at each grid point
- Auto-saves CID on first name match so future runs are CID-matched

---

### v1.3.0 — 2026-02-12
**Review Deep Scraping**
- Added source attribution per review (Google Maps direct URL)
- Added CSV export for raw review data
- Improved scroll reliability for businesses with 1000+ reviews

---

### v1.2.0 — 2026-02-11
**Browser Isolation & Accuracy**
- Each grid point now uses a fully isolated browser context (zero cookies, randomized user agent)
- Prevents Google personalization from affecting rank results
- Added one-click install scripts for macOS and Windows

---

### v1.1.0 — 2026-02-10
**Matching & Stability**
- Improved business name normalization — handles abbreviations, punctuation, and suffix variations
- Added accuracy audit mode for debugging match failures
- Isolated browser contexts prevent cross-contamination between grid points

---

## Use Cases

- **Local SEO agencies** — audit client rankings across their entire service area and show geographic blind spots
- **Multi-location businesses** — compare ranking performance across locations and identify underperforming zones
- **Service area businesses (SABs)** — understand exactly where you're visible vs. invisible to potential customers
- **Competitive research** — map out which competitors own which neighborhoods and by how much
- **Before/after SEO audits** — measure the geographic impact of optimization campaigns with hard data
- **Google Business Profile optimization** — identify which areas need more reviews, posts, or citations

---

## Contributing

Contributions are welcome. This is an open-source project and community improvements make it better for everyone.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/your-feature`)
3. Commit your changes (`git commit -m 'Add your feature'`)
4. Push to the branch (`git push origin feature/your-feature`)
5. Open a Pull Request

---

## Data Sources

- Maps, geocoding and city limits: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
- Postal codes: [GeoNames](https://www.geonames.org/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

This project is not affiliated with Google.

---

## License

Distributed under the MIT License. See [LICENSE](LICENSE) for more information.

**Author:** [Danish Mohammed](https://github.com/danishfareed)
**Website:** [vdesignu.com](https://vdesignu.com)

---

## Related Keywords

Google Maps rank tracker, local SEO tool, GBP rank checker, Google Business Profile ranking, local rank grid, geo-grid rank tracker, Google Maps SERP checker, local search rank tracking, hyperlocal SEO tool, Google Maps position checker, GMB ranking tool, local pack tracker, map pack rank checker, Google Maps competitor analysis, local SEO audit tool, Google reviews analyzer, review sentiment analysis, fake review detector, free local SEO software, open source rank tracker, Electron desktop app local SEO, offline rank tracker, Google Maps heatmap tool
