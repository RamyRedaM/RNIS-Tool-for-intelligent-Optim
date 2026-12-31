<div align="center">

# RF Network Intelligence Studio (RNIS)

**Current Reference Version: `v2.2.0`** · **Project Schema: `v2`** · **Release Date: December 31, 2026**

### [⬇ Download Offline HTML Tool — `RNIS-offline.html` (v2.2.0)](./releases/RNIS-offline.html)

*Single-file, zero-install desktop browser app · Works completely offline · Download and double-click to launch*

<sub>Also archived as versioned snapshot: [`releases/RNIS-v2.2.0.html`](./releases/RNIS-v2.2.0.html) · [View Changelog](./CHANGELOG.md)</sub>

<br />

![Version](https://img.shields.io/badge/Version-v2.2.0-0071E3?style=flat-square)
![Schema](https://img.shields.io/badge/Project%20Schema-v2-1D1D1F?style=flat-square)
![Offline Ready](https://img.shields.io/badge/Offline%20HTML-Ready-248A3D?style=flat-square)
![Tech](https://img.shields.io/badge/2G%20%7C%203G%20%7C%204G%20LTE%20%7C%205G%20NR-0071E3?style=flat-square)
![Privacy](https://img.shields.io/badge/Data%20Privacy-100%25%20Local-515154?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-139%20%2B%20102%20browser-248A3D?style=flat-square)

</div>

---

## Overview

**RF Network Intelligence Studio (RNIS)** is a privacy-first, local-only RF optimization workbench built for RAN engineers and network optimizers. It combines **Cell Site Database (CSDB) decoding**, **Nokia RAML dump parsing**, **parameter correlation**, **OSS KPI analytics**, **spatial problem area detection**, **3GPP rule auditing**, **interactive Google Maps + Offline Vector mapping**, and **KML/KMZ + Excel reporting** into one clean, Apple-inspired interface.

All customer network data stays **strictly on your machine** — no backend uploads, no accounts, and no installations required.

---

## Table of Contents

- [Quick Start](#quick-start)
- [Core Capabilities](#core-capabilities)
- [How to Use the Tool (Step-by-Step)](#how-to-use-the-tool-step-by-step)
- [Supported Input & Output Formats](#supported-input--output-formats)
- [Maps: Google Maps & Offline Vector Mode](#maps-google-maps--offline-vector-mode)
- [Keyboard Shortcuts & Tips](#keyboard-shortcuts--tips)
- [Version Tracking & Release Policy](#version-tracking--release-policy)
- [Local Development & Building](#local-development--building)
- [Optional Google Maps API Setup](#optional-google-maps-api-setup)
- [Verification & Self-Tests](#verification--self-tests)
- [Privacy, Security & Attribution](#privacy-security--attribution)

---

## Quick Start

### Option A — Run the Offline HTML File (Recommended for Optimizers)
1. Click **[Download Offline HTML Tool (`RNIS-offline.html`)](./releases/RNIS-offline.html)** at the top of this page (on GitHub, click **Download raw file**).
2. Double-click the downloaded `.html` file to open it in **Chrome**, **Edge**, **Safari**, or **Firefox**.
3. Click **Load Faulty Demo** to explore a 48-site, 721-cell multi-RAT network immediately, or click **Import Files** to load your own data.

> **Offline Note:** When launched from `file://` or without an internet connection, RNIS automatically switches to the built-in **Offline Vector Map** with zero external network calls. All analytics, parsing, auditing, and KML/XLSX exports work 100% offline.

### Option B — Run the Web App Locally (Developers)
```bash
npm install
npm run dev
```
Open `http://localhost:3000` in your browser.

---

## Core Capabilities

| Module | What It Does |
| :--- | :--- |
| **Import Wizard & Schema Learner** | Auto-detects columns across diverse CSDB layouts (`.xlsx`, `.xlsm`, `.csv`), including DMS coordinates (`25°12'17.28"N`). |
| **Nokia RAML Dump Explorer** | Streaming two-pass XML / `.gz` / `.zip` parser with XXE safety, Parameter Resolver, and `NRCELL` `trackingAreaDN` resolution. |
| **Correlation & Diff Resolver** | Matches CSDB against live RAML dumps by MRBTS ID, CGI, and proximity; lets engineers accept dump values, keep CSDB, or flag diffs. |
| **OSS KPI Analytics** | Recomputes KPI ratios strictly from counters (no flawed averaging of percentages), detects degradation, and ranks worst cells. |
| **Spatial Problem Areas** | Convex-hull clustering that separates true multi-site RF **Areas** from isolated single-site faults or layer-wide issues. |
| **3GPP Rule Audit Packs** | Evaluates LTE, 5G NR, EN-DC, and UMTS checks (PCI/PSC clashes, mod-3, missing/one-way relations, stale external PCI, off-raster GSCN, etc.) with rule-to-KPI linking and auditable exceptions. |
| **Sites Map (Dual Engine)** | Switch instantaneously between **Google Maps** (`Hybrid`, `Roadmap`, `Satellite`, `Terrain`) and the built-in **Offline Vector Canvas** with identical geodesic RF sector rings. |
| **Site 360** | Polar sector diagram, embedded Google Maps location preview, full cell table, and site-scoped rule findings in one view. |
| **Export Centre** | Generates OGC KML 2.2 (Google Earth Pro & Web-safe profiles), multi-sheet Excel (`.xlsx`), formula-safe CSV, anonymised CSDB, and SHA-256 verified `.rnisproj` archives. |
| **Security & Persistence** | IndexedDB crash-recovery autosave, audit log tray, data anonymiser, and optional **AES-256-GCM** encrypted project files (PBKDF2-SHA-256, 600,000 iterations). |

---

## How to Use the Tool (Step-by-Step)

### 1. Explore with Built-In Demo Data (Fastest)
- Open **Home** and click **Load Faulty Demo** (injects realistic PCI collisions, missing azimuths, off-raster GSCN, one-way/stale relations, and a multi-site degraded corridor) or **Load Clean Demo** (baseline network with zero S/D rule findings).
- Sidebar counts update live across **Inventory**, **Dump Explorer**, **Correlation**, **Problem Areas**, and **Rule Audit**.

### 2. Import Your Real Network Files
- Navigate to **Import Wizard**.
- Upload one or more files:
  - **CSDB** (`.xlsx`, `.xlsm`, or `.csv`): Review the auto-mapped columns from the Schema Learner and confirm.
  - **Nokia RAML Dump** (`.xml`, `.gz`, or `.zip`): Parsed incrementally without uploading anything off your computer.
  - **OSS KPI Export** (`.xlsx` or `.csv`): Counter-level ratios are recomputed accurately.
- Commit the import to build the unified canonical site/node/sector/cell model and trigger automatic correlation.

### 3. Inspect Inventory & Live Dump
- **Inventory**: Filter and search across all cells by Site, Cell Name, MRBTS ID, Technology (`2G` / `3G` / `4G LTE` / `5G NR`), Band, PCI/PSC, EARFCN/NR-ARFCN, or TAC/LAC.
- **Dump Explorer**: Browse parsed managed objects (`LNCEL`, `NRCELL`, `LNREL`, etc.) and verify Parameter Resolver mappings.

### 4. Reconcile CSDB vs. Dump Discrepancies
- Open **Correlation** to inspect mismatches (PCI, TAC, EARFCN, Tilt, Azimuth, Admin State, Cell Name).
- For each diff, choose **Accept Dump** (updates the live cell model and marks analysis stale), **Keep CSDB**, or **Flag**.

### 5. Analyse KPIs & Problem Areas
- Open **KPI Analytics** to switch KPIs, review trend charts, and drill into worst-performing cells.
- Open **Problem Areas** to separate true localized clusters (**Area** / **Small group**) from isolated faults. Click any area to jump straight to it on the map.

### 6. Run 3GPP Rule Audit
- Open **Rule Audit** and click **Re-run Analysis** whenever inputs, correlation diffs, or settings change.
- Click any violation to inspect exact evidence, 3GPP references, and recommendations in the right-hand inspector panel.
- Add documented **Rule Exceptions** with reason and 90-day expiry — every exception is recorded in the **Activity & Audit Log**.

### 7. Inspect Sites on the Map & Site 360
- Open **Sites Map** to view every site geographically:
  - Toggle **Google Maps** (`Hybrid`, `Roadmap`, `Satellite`, `Terrain`) or **Offline Vector**.
  - Toggle **Site Pins**, **Sectors**, **Areas**, and **Violations**.
  - Switch ring sizing (**Adaptive**, **Urban 400m**, **Suburban 800m**) and color palettes (**Traffic-light** or **Color-blind safe**).
  - Use **Ruler** to measure geodesic distance between any two points.
  - Upload a custom **GeoJSON** boundary overlay directly from disk.
  - Click any **site pin** to open its summary card and click **Open Site 360**.
- Open **Site 360** to examine the **Polar Sector Diagram** side-by-side with the **Site Location (Google Maps)** preview, full cell parameter table, and site-specific rule findings.

### 8. Export Reports & Save Your Project
- Open **Export Centre** to download:
  - **Google Earth KML 2.2** (Pro or Web-safe profile)
  - **Excel Audit Workbook (`.xlsx`)** (multi-sheet pure-TypeScript export)
  - **Anonymised CSDB (`.csv`)** (strips original site codes and coordinates for safe external sharing)
  - **Encrypted or Plain `.rnisproj` Archive** (full or lite mode, SHA-256 verified manifest)
- Use the top-right **Save** / **Open** buttons anytime to archive or resume a `.rnisproj` workspace.

### 9. Customize Thresholds & Run Self-Tests
- Open **Settings** to change thresholds, KPI definitions, band tables, the Nokia parameter dictionary and the time zone. Then press **Recalculate** in the top bar.
- To use vendor counters, set `vendorBinding` in the KPI catalog, for example `num=COUNTER_A; den=COUNTER_B`.
- Open **Help & Self-Test** and click **Run Golden Self-Test (26 checks)** to verify math, geodesy, parser, and KPI accuracy directly in your browser.

---

## Supported Input & Output Formats

| Direction | Formats | Notes |
| :--- | :--- | :--- |
| **Inputs** | `.xlsx`, `.xlsm`, `.csv` | CSDB site databases & OSS KPI reports (incl. DMS coordinates) |
| **Inputs** | `.xml`, `.gz`, `.zip` | Nokia RAML configuration dumps (streaming, XXE-safe) |
| **Inputs** | `.geojson`, `.json` | Optional map boundary overlays |
| **Inputs** | `.rnisproj` | Plain or AES-256-GCM encrypted RNIS project archives |
| **Outputs** | `.kml` | OGC KML 2.2 (Google Earth Pro & Web-safe profiles) |
| **Outputs** | `.xlsx` | Multi-sheet audit workbook (pure-TS, no Excel needed) |
| **Outputs** | `.csv` | Formula-injection-neutralized & optional anonymised CSDB |
| **Outputs** | `.rnisproj` | Full/Lite ZIP with SHA-256 integrity manifest |

---

## Maps: Google Maps & Offline Vector Mode

- **Online (Hosted Web App with API key):** Defaults to **Google Maps** (`Hybrid` imagery) showing KPI-colored site pins, clickable `InfoWindow` summaries, concentric RF sector rings, problem area hulls, violation lines, and a geodesic ruler.
- **Offline (`file://`, no internet, or no key):** Automatically switches to the **Offline Vector Canvas** with identical RF sector geometry, pan/zoom, hit-testing, hulls, violation lines, ruler, and GeoJSON overlays.
- The downloadable offline file contains no Google Maps code. The toggle appears only in the hosted web app with a key.

---

## Keyboard Shortcuts & Tips

| Shortcut / Action | Behavior |
| :--- | :--- |
| `Ctrl + K` / `Cmd + K` | Focus global search (site, cell, MRBTS ID, PCI) |
| **Mouse Wheel** (Offline Map) | Smooth zoom in/out around map canvas |
| **Click + Drag** (Offline Map) | Pan across the network |
| **Theme Switch (Sun/Moon)** | Instant Light / OLED Dark mode toggle |
| **Activity & Audit Log** (bottom bar) | Expand to inspect timestamped actions and cancel running jobs |

---

## Version Tracking & Release Policy

RNIS uses **Semantic Versioning** (`MAJOR.MINOR.PATCH`) so every future change is easy to trace and compare:

| Version | Schema | Date | Summary | Offline File |
| :--- | :--- | :--- | :--- | :--- |
| **`v2.2.0`** *(current)* | `v2` | 2026-12-31 | Full QA audit: import path rebuilt, 70 planning rules, every setting effective, background worker | [`releases/RNIS-v2.2.0.html`](./releases/RNIS-v2.2.0.html) |
| `v2.1.0` | `v2` | 2026-12-31 | Google Maps in Sites Map & Site 360, Apple-inspired UI system, versioned offline releases, world-class README | [`releases/RNIS-v2.1.0.html`](./releases/RNIS-v2.1.0.html) |
| `v2.0.0` | `v2` | 2026-12-31 | Complete 13-view RNIS workbench, CSDB Schema Learner, Nokia RAML parser, KPI & Area engine, 3GPP rules, KML/XLSX/`.rnisproj` | — |

See full details in **[CHANGELOG.md](./CHANGELOG.md)**.

### Checklist When Bumping a New Version
1. Update `"version"` in `package.json`.
2. Update `RNIS_APP_VERSION` in `src/core/project.ts` (and `RNIS_SCHEMA_VERSION` only for breaking `.rnisproj` changes).
3. Add a new section to `CHANGELOG.md` and update the version badge + download links in `README.md`.
4. Run `npm run build:offline` — this automatically writes `dist/RNIS.html`, `releases/RNIS-v<version>.html`, and updates `releases/RNIS-offline.html`.

---

## Local Development & Building

```bash
# Install dependencies
npm install

# Run development server on http://localhost:3000
npm run dev

# Strict TypeScript check
npm run lint

# Build production web bundle
npm run build

# Build & verify single-file offline HTML + publish to releases/
npm run build:offline

# Run offline verification check on an existing bundle
npm run check:offline
```

---

## Optional Google Maps API Setup

To enable live interactive **Google Maps** when hosting the web app:
1. Copy `.env.example` to `.env`.
2. Set `VITE_GOOGLE_MAPS_API_KEY="YOUR_API_KEY"`.
3. Enable **Maps JavaScript API** on your Google Cloud project and restrict the key to your authorized HTTP referrers before production use ([API Key Restrictions Guide](https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys)).

> If `VITE_GOOGLE_MAPS_API_KEY` is omitted, RNIS still runs fully and automatically uses the **Offline Vector Map**.

---

## Verification & Self-Tests

```bash
npm test                                   # 139 tests on the data path, KPI maths, settings and rules
npm run build:offline                      # builds dist/RNIS.html and checks that it is self-contained
python3 tests/browser/audit.py             # 102 checks in a real browser, opened from file:// (needs Playwright and openpyxl)
```

What they cover:
- Every one of the 70 rules detects its own injected fault, can be switched off, and never reports more than 100% coverage.
- PCI collision, mod 3 and missing neighbours equal an independent brute-force calculation on random networks.
- Every rule parameter and analysis setting changes the result.
- Import order and repeated imports do not change the result.
- Broken, truncated and hostile files produce a message, not a crash.
- Save and open, encryption, and every Google Earth export option.

Known limits:
- Parameter and counter names in the default dictionary are marked by confidence. Check those marked `C (VERIFY)` against your own dump.
- `LTE-IDL-002` and `NR-TDD-002` from the specification are not built. Only Nokia RAML dumps are supported.
- Tested up to a 309 MB dump with 1.19 million objects, and 60,000 cells. Much larger dumps may exceed browser memory, so load only the classes you need.

---

## Privacy, Security & Attribution

- **100% Local Processing:** Your CSDB, RAML dumps, KPI exports, and audit reports are processed inside your browser and are never transmitted to an RNIS backend.
- **No Dynamic Code Execution:** Built without `eval()` or `new Function()`. Spreadsheet text exports neutralize formula-injection characters (`=`, `+`, `-`, `@`).
- **Google Maps Platform Notice:** Live map views use the **Maps JavaScript API** via `@vis.gl/react-google-maps` (`AdvancedMarker` / `Pin` and `InfoWindow`). Usage may incur costs against your Google Cloud billing account and is subject to the [Google Maps Platform Terms of Service](https://cloud.google.com/maps-platform/terms) (including applicable regional terms). Google-sourced code snippets, if any, remain under the Apache 2.0 License.

---

<div align="center">

Maintained for RF & RAN Optimization Teams · **RNIS `v2.2.0`**

</div>
