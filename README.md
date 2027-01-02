<div align="center">

<img src="./src/assets/images/rnis_cat_logo_badge.jpg" alt="RNIS — Red Attacking Cat Logo" width="152" height="152" style="border-radius: 28px;" />

<br />

# RF Network Intelligence Studio (RNIS)

**Local-First, Zero-Install RF & RAN Optimization Workbench for 2G · 3G · 4G LTE · 5G NR**

**Current Reference Version:** `v2.8.1` · **Project Schema:** `v2` · **Release Date:** January 2, 2027 · **License:** [Apache 2.0](./LICENSE)

<br />

### [⬇ Download Offline HTML Tool — `RNIS-offline.html` (v2.8.1)](./releases/RNIS-offline.html)

*Single-file desktop browser application · Zero installation · 100% offline · Double-click to launch*

<sub>
  <a href="./releases/RNIS-v2.8.1.html">Archived Snapshot (<code>v2.8.1</code>)</a> ·
  <a href="./releases/RNIS-online-map.html">Online Map Edition (Google Satellite)</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="./LICENSE">Apache 2.0 License</a>
</sub>

<br />
<br />

![Version](https://img.shields.io/badge/Version-v2.8.1-C8102E?style=flat-square)
![Schema](https://img.shields.io/badge/Project%20Schema-v2-640716?style=flat-square)
![License](https://img.shields.io/badge/License-Apache%202.0-990F24?style=flat-square)
![Offline Ready](https://img.shields.io/badge/Offline%20HTML-Ready-248A3D?style=flat-square)
![Tech](https://img.shields.io/badge/2G%20%7C%203G%20%7C%204G%20LTE%20%7C%205G%20NR-0071E3?style=flat-square)
![Privacy](https://img.shields.io/badge/Data%20Privacy-100%25%20Local-1D1D1F?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-272%20%2B%20160%20browser-248A3D?style=flat-square)

</div>

---

## Overview

**RF Network Intelligence Studio (RNIS)** is an open-source, privacy-first, local-only RF optimization workbench engineered for RAN optimizers and network planning teams. It unifies **Cell Site Database (CSDB) decoding**, **Nokia RAML dump parsing**, **parameter correlation**, **OSS KPI analytics**, **spatial problem area detection**, **3GPP rule auditing**, a **2G–5G optimization framework**, **20 SON planning functions**, **interactive Google Maps + Offline Vector mapping**, and **KML/KMZ, XML & Excel reporting** inside a crisp **Marketing Crimson Red & Apple-inspired Light / OLED Dark** interface.

All customer network data stays **strictly on your machine** — no backend uploads, no accounts, no telemetry, and no installation required.

```text
  ┌───────────────────────── Local Browser Only (Zero Uploads) ─────────────────────────┐
  │                                                                                      │
  │  INPUTS              CORE ENGINE (Web Worker)             WORKBENCHES & OUTPUTS      │
  │  ──────              ────────────────────────             ─────────────────────      │
  │  • CSDB (.xlsx/.csv) ──► Schema Learner & Normalizer ──►  Inventory & Dump Explorer  │
  │  • Nokia RAML (.xml) ──► Streaming XXE-Safe Parser   ──►  Correlation & Diffs        │
  │  • OSS KPIs / Cntrs  ──► Counter Ratio & Trend Eng.  ──►  KPI Analytics & Areas      │
  │  • SON Feeds         ──► 74 Rules + 64 Checkpoints   ──►  Rule Audit & 20 SON Tools  │
  │  • GeoJSON / .rnisproj   20 SON Solvers & Plan Gen.  ──►  Sites Map / Site 360       │
  │                                                       ──►  Plan/Rollback XML, KML,   │
  │  All state persisted locally via IndexedDB + optional      XLSX, CSV, .rnisproj      │
  │  AES-256-GCM encrypted .rnisproj ZIP archives.                                       │
  └──────────────────────────────────────────────────────────────────────────────────────┘
```

---

## Table of Contents

- [Overview](#overview)
- [What Is New](#what-is-new)
- [Quick Start](#quick-start)
- [Core Capabilities](#core-capabilities)
- [How to Use the Tool (Step-by-Step)](#how-to-use-the-tool-step-by-step)
- [Optimization Framework](#optimization-framework)
- [SON Planning](#son-planning)
- [Supported Input & Output Formats](#supported-input--output-formats)
- [Maps: Google Maps & Offline Vector Mode](#maps-google-maps--offline-vector-mode)
- [Keyboard Shortcuts & Tips](#keyboard-shortcuts--tips)
- [Version Tracking & Release Policy](#version-tracking--release-policy)
- [Local Development & Building](#local-development--building)
- [Optional Google Maps API Setup](#optional-google-maps-api-setup)
- [Simulations & Test Results](#simulations--test-results)
- [Roadmap & Progress](#roadmap--progress)
- [Privacy, Security & Attribution](#privacy-security--attribution)
- [Contributing](#contributing)
- [License](#license)

---

## What Is New

![Optimization Framework in Rule Audit](./docs/screenshots/09-optimization-framework.png)

| Version | New features |
| :--- | :--- |
| **v2.8.1** | **Full QA audit:** the technology filter and the search in the top bar now work on every result screen, decisions can be undone, every settings section is checked before it is applied, and settings without any effect are gone. No change to the calculations. |
| **v2.8.0** | **Data check after the smart import:** 28 checkpoints look for spaces, misspelt values, text in number columns, impossible values, wrong coordinates and repeated rows. Clear errors are corrected, doubtful ones are suggested, and every change is listed. |
| **v2.7.0** | **Smart import of site databases:** columns are recognised by their contents and their name, in any order, with other or misspelt names, and even without a header row. Site codes of 3G, 4G and 5G databases are joined into one place. Faster map. |
| **v2.6.0** | **Large dumps:** 3G, 4G and 5G dumps load together without closing the browser tab. Better reading of 5G cells, cells listed under two controllers stay visible, and notes explain what a dump does not contain. |
| **v2.5.1** | **New crimson design** with the RNIS logo in both editions, new screenshots, and the Apache 2.0 license. No change to the calculations. |
| **v2.5.0** | **Google satellite background** in Sites Map and Site 360, in a separate online map edition with your own API key. The offline file is unchanged and still contacts nobody. |
| **v2.4.0** | **Optimization Framework:** 64 checkpoints for 2G, 3G, 4G and 5G with editable thresholds, own checkpoints and manual reviews. 36 new KPIs, including the first 2G set. 4 GSM rules. Checkpoints in Excel and CSV. |
| **v2.3.0** | **SON planning:** 20 functions with approval queue, plan XML with real object addresses, and rollback XML. 2G cells in the site database import. |
| **v2.2.0** | Full QA audit: rebuilt import, 70 rules, background worker with progress and cancel, large dumps. |

All changes are listed in [CHANGELOG.md](./CHANGELOG.md).

---

## Quick Start

### Option A — Run the Offline HTML File (Recommended for Optimizers)
1. Click **[Download Offline HTML Tool (`RNIS-offline.html`)](./releases/RNIS-offline.html)** at the top of this page (on GitHub, click **Download raw file**).
2. Double-click the downloaded `.html` file to open it in **Chrome** or **Edge**. Safari and Firefox have not been tested yet.
3. Click **Load Faulty Demo** to explore a 48-site, 757-cell multi-RAT network immediately, or click **Import Files** to load your own data.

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
| **Smart Import Wizard** | Recognises the columns of any CSDB layout (`.xlsx`, `.xlsm`, `.csv`) by their contents and names, in any order, including files without a header row and DMS coordinates (`25°12'17.28"N`). |
| **Nokia RAML Dump Explorer** | Streaming two-pass XML / `.gz` / `.zip` parser with XXE safety, Parameter Resolver, and `NRCELL` `trackingAreaDN` resolution. |
| **Correlation & Diff Resolver** | Matches CSDB against live RAML dumps by MRBTS ID, CGI, and proximity; lets engineers accept dump values, keep CSDB, or flag diffs. |
| **OSS KPI Analytics** | Calculates KPI ratios from summed counters when counters are loaded, detects degradation, and ranks worst cells. |
| **Spatial Problem Areas** | Convex-hull clustering that separates true multi-site RF **Areas** from isolated single-site faults or layer-wide issues. |
| **3GPP Rule Audit Packs** | 74 rules. Evaluates LTE, 5G NR, EN-DC, UMTS, and GSM checks (PCI/PSC clashes, mod-3, missing/one-way relations, stale external PCI, off-raster GSCN, etc.) with rule-to-KPI linking and auditable exceptions. |
| **Optimization Framework** | 64 editable checkpoints for 2G to 5G: bottlenecks, core KPIs and levers, with status, affected cells and next step. |
| **SON Planning** | 20 functions for planning, neighbours, PCI, PRACH, BCCH, mobility, load, energy and faults. Approved changes become a plan XML with a rollback file. |
| **Sites Map (Dual Engine)** | Switch instantaneously between **Google Maps** (`Hybrid`, `Roadmap`, `Satellite`, `Terrain`) and the built-in **Offline Vector Canvas** with identical geodesic RF sector rings. |
| **Site 360** | Polar sector diagram, embedded Google Maps location preview, full cell table, and site-scoped rule findings in one view. |
| **Export Centre** | Generates OGC KML 2.2 (Google Earth Pro & Web-safe profiles), multi-sheet Excel (`.xlsx`), formula-safe CSV, anonymised CSDB, and SHA-256 verified `.rnisproj` archives. |
| **Security & Persistence** | IndexedDB crash-recovery autosave, audit log tray, data anonymiser, and optional **AES-256-GCM** encrypted project files (PBKDF2-SHA-256, 600,000 iterations). |

---

## How to Use the Tool (Step-by-Step)

The pictures show the built-in demo network and the synthetic sample files in [`tests/fixtures`](./tests/fixtures). To follow along without your own data, do step 1, press **Load Faulty Demo**, and continue with step 5.

### Step 1: Open the tool
1. Open `RNIS-offline.html`. Nothing is installed or uploaded.
2. Press **Load Faulty Demo** to explore, or **Import Files** to use your own data.

![Home screen with the demo buttons and the workflow guide](./docs/screenshots/01-home.png)

### Step 2: Import the site database
1. Open **Import Wizard**, tab **CSDB (Excel/CSV)**, and choose one or more files.
2. Read the line **Recognised as**. It shows the technology, the number of columns used, and the columns you should check.
3. Correct a field in the list if needed. The tool remembers your choice for the next file.
4. Look at the **Data check**. Clear errors are already corrected. Tick the suggestions you agree with, and untick a correction you do not want.
5. Press **Import**. Save a template if you receive the same layout again.

**What the importer accepts**

| In your file | What happens |
| :--- | :--- |
| Any column order, extra columns, other or misspelt names | Each column is judged by its values, by its behaviour within a site, and by its name |
| No header row | Site, cell name, coordinates, azimuth, PCI, band and carrier are recognised by their values. Choose the others, such as tilt and height, in the list |
| A name that does not fit the values, for example a technology column that holds display styles | The column is not used, and the reason is shown |
| Bandwidth in MHz, 0.1 MHz, kHz or resource blocks | Converted to MHz |
| `U 900`, `U-900`, `LTE 1800`, `n3 FDD` | One spelling per band: `U900`, `B3`, `n3` |
| `#N/A`, `-`, `NULL` | Treated as blank |
| 5G channel column with SSB positions | Compared with the SSB in the dump, not with the carrier centre |
| ECI or UTRAN cell ID instead of node and cell | Split into node and cell |
| Latitude and longitude in one column | Split |
| One code per technology for the same place, for example `ABC123` and `ABCL123` | Joined into one place within 300 m. Change the distance in **Settings, Rule Parameters**. 0 switches it off |
| Several sheets in one workbook | Each sheet with cells is offered for import, lists are left out |

![Site database import with the suggested field for each column](./docs/screenshots/02-import-site-database.png)

**What the data check does**

Every value is compared with the rest of its column, with the other cells of its site, and with physical limits. Your file is never changed, and **Correction list (CSV)** shows each row with the value before and after.

| Checkpoint | Example | Result |
| :--- | :--- | :--- |
| Spaces and invisible characters, also inside codes | `" ABC123 "`, `ABC 123` | Corrected |
| One value written in several ways, or misspelt | `OUTDOOR`, `Outdor` | Set to the usual spelling of the column |
| Placeholders, text in a number column | `#N/A`, `see note` | Blank |
| Numbers with units, decimal commas or letters | `35 m`, `3,5`, `12O` | `35`, `3.5`, `120` |
| Impossible values | PCI 777 in 4G, bandwidth 170 MHz | Blank |
| Coordinates: exchanged, without decimal point, blank, or more than 2 km from the site | | Corrected from the same row or the same site |
| Band name that does not exist | | Set from the channel number |
| Totals, empty rows, repeated headers and repeated rows | | Left out |
| Azimuth with an extra zero, area code with an extra digit, description behind a site code, cell 100 m to 2 km from its site | `1200`, `10001` | **Suggestion**, applied only when you tick it |
| Band against channel, unknown channel or state, one cell with different values, one name for two cells, sites without a clear position | | **To review**, never changed |

![Data check with corrections, suggestions and findings to review](./docs/screenshots/20-data-check.png)

### Step 3: Load the Nokia dump
1. Change to the tab **Nokia RAML Dump** and choose `.xml`, `.gz` or `.zip` files.
2. Keep the selected classes, or tick others, and press **Load Classes**.

![Dump import with the list of object classes](./docs/screenshots/03-import-dump.png)

### Step 4: Import the KPIs
1. Change to the tab **OSS KPIs** and choose the export file.
2. Check time, cell and KPI columns. Counters are recognised by name, or can be bound in **Settings, KPI Catalog**.
3. Set time zone and percent scale, then press **Import KPIs**.

![KPI import with the use of each column](./docs/screenshots/04-import-kpis.png)

### Step 5: Check the inventory
1. Open **Inventory** and use the search and the technology filter in the top bar.
2. Click a cell to see its parameters, KPIs and findings on the right.
3. Export the filtered list as CSV or Excel. **Dump Explorer** shows the raw objects behind it.

![Cell inventory](./docs/screenshots/05-inventory.png)

### Step 6: Resolve differences between database and dump
1. Open **Correlation** and select **Matched with discrepancies**.
2. For each difference choose **Accept dump**, **Keep CSDB** or **Flag**.
3. Press **Recalculate** in the top bar.

![Correlation with one PCI difference](./docs/screenshots/06-correlation.png)

### Step 7: Analyse KPIs and worst cells
1. Open **KPI Analytics**, choose a KPI and the period.
2. Read trend, status distribution and the ranked worst cells. Click a cell for details.

![KPI trend, status distribution and worst cells](./docs/screenshots/07-kpi-analytics.png)

### Step 8: Separate areas from single faults
1. Open **Problem Areas**. An **Area** is a real cluster, the others are single sites or cells.
2. Read the start time, the common factors and the first checks, or press **Inspect on Map**.

![Problem areas with common factors and first checks](./docs/screenshots/08-problem-areas.png)

### Step 9: Work through the optimization checkpoints
1. Open **Rule Audit**. The first tab is the **Optimization Framework**. Click a technology tile to filter.
2. Start with **Act**, then **Watch**. Open a checkpoint to see the affected cells, and to record a review and a note.
3. Press **Edit thresholds** to enter your own targets, add checkpoints or restore the defaults. Press **Save thresholds**.

![Editing the thresholds of the checkpoints](./docs/screenshots/10-edit-thresholds.png)

### Step 10: Review the rule findings
1. Open the tab **Findings** and filter by rule, severity, technology or basis.
2. Click a finding for evidence, reference and recommendation.
3. Press **Accept** to record an exception with reason and expiry date. **Rule Coverage** shows what was evaluated and switches rules on or off.

![Rule findings with evidence](./docs/screenshots/11-rule-findings.png)

### Step 11: Plan corrections with SON
1. Open **SON** and choose a function. **SON Feeds** loads handover statistics, hourly profiles and alarms where a function needs them.

![SON functions with their data readiness](./docs/screenshots/12-son-functions.png)

2. Set the parameters and press **Run**. Compare before and after, then approve the changes you want and press **Queue Approved**.

![PCI proposal with before and after](./docs/screenshots/13-son-proposal.png)

3. Open **Change Queue** and export **Plan XML** and **Rollback**, or Excel and CSV. Validate the plan in your network manager before activation.

![Change queue with the export buttons](./docs/screenshots/14-change-queue.png)

### Step 12: Look at the network on the map
1. Open **Sites Map**. Choose sector size and palette, and switch areas and violations on or off. For satellite imagery see [Maps](#maps-google-maps--offline-vector-mode).
2. Measure distances with **Ruler**, or load a **GeoJSON** boundary.

![Offline vector map with a problem area](./docs/screenshots/15-sites-map.png)

3. Open **Site 360** for the sector diagram, all cells and all findings of one site.

![Site 360 with sector diagram and cell table](./docs/screenshots/16-site-360.png)

### Step 13: Export reports and save the project
1. Open **Export Centre** for Google Earth KML or KMZ, the Excel report, worst cells, or an anonymised site list.
2. Save the project as `.rnisproj`, with a password if you want it encrypted. **Open** in the top bar loads it again.

![Export Centre](./docs/screenshots/17-export-centre.png)

### Step 14: Adjust the settings
1. Open **Settings** for rule parameters, KPI catalog, checkpoints, band tables, Nokia parameters and time zone. Press **Apply Changes**, then **Recalculate**.
2. Open **Help & Self-Test** and press **Run Golden Self-Test** to run the 26 built-in checks in your browser.

![Rule parameters in Settings](./docs/screenshots/18-settings.png)

---

## Optimization Framework

**Rule Audit** opens with a checklist for 2G, 3G, 4G and 5G: primary bottlenecks, core KPIs and high-leverage levers, 64 checkpoints in total.

| Status | Meaning |
| :--- | :--- |
| **Act / Watch** | The network value is past its limit, or too many cells are |
| **Good** | Evaluated without a problem |
| **No data** | No KPI or rule result to judge from. Never counted as good |
| **Manual check** | No data source, for example DSS trade-offs. Record your result and a note |

A lever follows its checkpoints: **Use now**, **Consider** or **Not needed**.

**Edit it to your targets.** Press **Edit thresholds** to change the Good, Bad and Critical limits of each KPI, and the share of cells for Watch and Act. You can also rename, switch off or add checkpoints, and restore the defaults. Everything is saved with the project. **Settings, Checkpoints** holds the same list as JSON, to copy it into another project.

**Data.** Import KPI columns with the KPI name as header, for example `GSM Call Setup SR`, or choose the KPI for each column in the Import Wizard. To calculate from counters, set `vendorBinding` in the KPI Catalog.

> All default limits are engineering values, not 3GPP limits. The new 3G, 4G and 5G KPIs have weight 0, so the Worst Cell Score stays comparable. Raise the weight in the KPI Catalog to include them.

---

## SON Planning

The **SON** screen holds 20 planning functions. Each one lists its inputs, proposes changes with a reason, and changes nothing by itself.

| Group | Functions |
| :--- | :--- |
| Planning | New site draft, eNB and gNB automatic planning, new and changed cell detection |
| Neighbours | ANR, 5G anchors and IPsec check, LTE to 3G and 2G, LTE cleanup and blacklist |
| Codes and frequencies | PCI and PSC reuse (all, LTE, 5G), PRACH (all, LTE, 5G), BCCH and BSIC |
| Mobility and load | LTE mobility robustness, 3G load balancing |
| Diagnostics | Crossed antennas, energy saving, 5G sleeping cells |

**Additional files** (SON Feeds menu, CSV or Excel)

| Feed | Required columns | Optional columns |
| :--- | :--- | :--- |
| Handover statistics | Source cell, target cell, HO attempts | Successes, too late, too early, ping-pong, inter-frequency, date or period days |
| Hourly profiles | Cell name, time, one load column | DL PRB, RRC users, SgNB users, traffic, RTWP, DL power, code usage |
| Alarms | Cell name | Title, severity, start time, cleared time, maintenance |

**From proposal to plan**
1. Run a function, approve the rows you want, and press **Queue Approved**.
2. Open **Change Queue**. Conflicting changes block the XML export until you remove one of them.
3. Export **Plan XML** and **Rollback**, or Excel and CSV for the full list.

The XML holds only approved changes to objects that exist in your loaded dump, with their real distName and raw value. New sites, new neighbours and recommendations are in Excel and CSV only, because their object IDs come from the operator. The XML is a draft: validate it in your network manager before activation.

---

## Supported Input & Output Formats

| Direction | Formats | Notes |
| :--- | :--- | :--- |
| **Inputs** | `.xlsx`, `.xlsm`, `.csv` | CSDB site databases & OSS KPI reports (incl. DMS coordinates) |
| **Inputs** | `.csv`, `.xlsx` | SON feeds: handover statistics, hourly profiles, alarms |
| **Inputs** | `.xml`, `.gz`, `.zip` | Nokia RAML configuration dumps (streaming, XXE-safe) |
| **Inputs** | `.geojson`, `.json` | Optional map boundary overlays |
| **Inputs** | `.rnisproj` | Plain or AES-256-GCM encrypted RNIS project archives |
| **Outputs** | `.kml` | OGC KML 2.2 (Google Earth Pro & Web-safe profiles) |
| **Outputs** | `.xlsx` | Multi-sheet audit workbook (pure-TS, no Excel needed) |
| **Outputs** | `.xml` | SON plan and rollback drafts (Nokia RAML 2.0) |
| **Outputs** | `.csv` | Formula-injection-neutralized & optional anonymised CSDB |
| **Outputs** | `.rnisproj` | Full/Lite ZIP with SHA-256 integrity manifest |

---

## Maps: Google Maps & Offline Vector Mode

| File | Map background | Internet |
| :--- | :--- | :--- |
| [`RNIS-offline.html`](./releases/RNIS-offline.html) | Plain background, sectors only | None. Every connection is blocked |
| [`RNIS-online-map.html`](./releases/RNIS-online-map.html) | The same, plus Google satellite, hybrid, road and terrain | Google Maps only, and only after you switch it on |

Both files have the same functions and open the same projects.

### Switch on the satellite background
1. In the [Google Cloud console](https://console.cloud.google.com/google/maps-apis) create a project with billing, enable **Maps JavaScript API**, and create an API key. Google may charge for map views.
2. Protect the key: limit it to **Maps JavaScript API** and set a daily quota. Do not set a website restriction, because it does not work for a file opened from disk.
3. Open `RNIS-online-map.html`, load your project, go to **Sites Map** and press **Satellite (Google)**.
4. Enter the key. It stays in this browser tab, or on this computer if you tick **Remember on this computer**. It is never written into a project file or report.

![Window for the Google Maps API key in the online map edition](./docs/screenshots/19-satellite-key.png)

**What Google sees:** the area you view and your internet address. Site names, KPIs and parameters are not sent. Check that this is allowed for your network. **Offline Vector** switches Google off again.

**Large networks:** above 400 sites or 3,000 sectors in view, degraded ones are drawn first, and a note tells you to zoom in.

**No map?** Check the connection and firewall, then that the API and billing are enabled. Without a key you can always export a **KMZ** and open it in Google Earth Pro.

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
| **`v2.8.1`** *(current)* | `v2` | 2027-01-02 | Full QA audit: filters on every screen, undo, stricter settings | [`releases/RNIS-v2.8.1.html`](./releases/RNIS-v2.8.1.html), [online map](./releases/RNIS-v2.8.1-online-map.html) |
| `v2.8.0` | `v2` | 2027-01-02 | Data check of imported site databases | [`releases/RNIS-v2.8.0.html`](./releases/RNIS-v2.8.0.html), [online map](./releases/RNIS-v2.8.0-online-map.html) |
| `v2.7.0` | `v2` | 2027-01-02 | Smart import of any site database layout, one place per site, faster map | [`releases/RNIS-v2.7.0.html`](./releases/RNIS-v2.7.0.html), [online map](./releases/RNIS-v2.7.0-online-map.html) |
| `v2.6.0` | `v2` | 2027-01-02 | Compact storage for large dumps, corrected reading of 5G and duplicate cells, dump notes | [`releases/RNIS-v2.6.0.html`](./releases/RNIS-v2.6.0.html), [online map](./releases/RNIS-v2.6.0-online-map.html) |
| `v2.5.1` | `v2` | 2027-01-01 | Crimson design and logo in both editions, Apache 2.0 license | [`releases/RNIS-v2.5.1.html`](./releases/RNIS-v2.5.1.html), [online map](./releases/RNIS-v2.5.1-online-map.html) |
| `v2.5.0` | `v2` | 2026-12-31 | Online map edition with Google satellite background | [`releases/RNIS-v2.5.0.html`](./releases/RNIS-v2.5.0.html), [online map](./releases/RNIS-v2.5.0-online-map.html) |
| `v2.4.0` | `v2` | 2026-12-31 | Optimization Framework: 64 editable checkpoints for 2G to 5G, 36 new KPIs, 4 GSM rules | [`releases/RNIS-v2.4.0.html`](./releases/RNIS-v2.4.0.html) |
| `v2.3.0` | `v2` | 2026-12-31 | SON planning (20 functions) audited and corrected, plan and rollback XML with real addresses, 2G import | [`releases/RNIS-v2.3.0.html`](./releases/RNIS-v2.3.0.html) |
| `v2.2.0` | `v2` | 2026-12-31 | Full QA audit: import path rebuilt, 70 planning rules, every setting effective, background worker | [`releases/RNIS-v2.2.0.html`](./releases/RNIS-v2.2.0.html) |
| `v2.1.0` | `v2` | 2026-12-31 | Google Maps in Sites Map & Site 360, Apple-inspired UI system, versioned offline releases, world-class README | [`releases/RNIS-v2.1.0.html`](./releases/RNIS-v2.1.0.html) |
| `v2.0.0` | `v2` | 2026-12-31 | Complete 13-view RNIS workbench, CSDB Schema Learner, Nokia RAML parser, KPI & Area engine, 3GPP rules, KML/XLSX/`.rnisproj` | — |

See full details in **[CHANGELOG.md](./CHANGELOG.md)**.

### Checklist When Bumping a New Version
1. Update `"version"` in `package.json`.
2. Update `RNIS_APP_VERSION` in `src/core/project.ts` (and `RNIS_SCHEMA_VERSION` only for breaking `.rnisproj` changes).
3. Add a new section to `CHANGELOG.md` and update the version badge + download links in `README.md`.
4. Run `npm run build:offline` — this automatically writes `dist/RNIS.html`, `releases/RNIS-v<version>.html`, and updates `releases/RNIS-offline.html`.
5. Run `npm run build:online-map` for the online map edition.
6. Run `python3 tests/browser/screenshots.py` to refresh the pictures in this file (needs Playwright and Pillow).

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

# Build the online map edition
npm run build:online-map
```

---

## Optional Google Maps API Setup

For a hosted web version, users can type their own key as described in [Maps](#maps-google-maps--offline-vector-mode). To build a key into your own hosted version:
1. Copy `.env.example` to `.env` and set `VITE_GOOGLE_MAPS_API_KEY="YOUR_API_KEY"`.
2. Restrict the key to your website and to Maps JavaScript API ([key restrictions guide](https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys)). A built-in key is visible to everybody who can open the page.

The two files in `releases/` never contain a key, and the build stops if one is found.

---

## Simulations & Test Results

Results for `v2.8.1` on 2027-01-02. All data in this repository is synthetic.

| Suite | Result |
| :--- | :--- |
| Automated tests (`npm test`) | 272 of 272 passed |
| Browser audit, opened from `file://` in Chromium | 160 of 160 passed |
| Online map edition, with a stand-in for Google | 22 of 22 passed |
| Large synthetic dump: 50,000 cells, 700 parameters each, 1.4 GB (`tests/browser/large_dump.py`) | 4 of 4 passed |
| Built-in self-test (**Help & Self-Test**) | 26 of 26 passed |

### Simulation 0: every input changes its output

| Scenario | Result |
| :--- | :--- |
| Every field of every KPI, checkpoint, band, dictionary entry and column synonym changed one by one | Every field changes a result |
| Every option of the import wizard, the export, the settings and the top bar, used on the screen | Every option changes a result |
| Same inputs in v2.7.0 and v2.8.1, 8 settings sets on 5 networks | 559 of 559 results identical |
| 417 random networks with random settings and damaged data | No crash, same result twice, totals agree |
| 2,170 random actions on the screen | No error |
| Wrong values in every settings section | Refused with a reason |

### Simulation 1: demo networks

| | Clean demo | Faulty demo |
| :--- | ---: | ---: |
| Sites / cells | 48 / 756 | 48 / 757 |
| Neighbour and EN-DC relations | 4,552 | 4,486 |
| KPI values (7 days) | 68,544 | 68,544 |
| Rule findings | 0 | 34 (8 critical, 23 major, 3 minor) |
| CSDB and dump | 720 matched, 36 GSM cells without a dump | 718 matched, 36 GSM cells without a dump, 1 different, 1 only in CSDB, 1 only in dump |
| Problem areas | 0 | 1 area of 6 sites, 1 single site, 2 single cells |

The faulty demo contains 20 injected faults, and all of them are detected:

| Category | Injected faults | Detected by |
| :--- | :--- | :--- |
| PCI | Collision, confusion, co-sited mod 3 | `LTE-PCI-002`, `LTE-PCI-003`, `LTE-PCI-004` |
| PRACH | Root overlap through the wrap from 837 to 0, Ncs too small for the cell radius | `LTE-RSI-002`, `LTE-RSI-003` |
| Mobility | A1 below A2, mixed TAC on one site | `LTE-MOB-003`, `LTE-TAC-001` |
| Neighbours | One-way, handover forbidden, outdated stored PCI | `LTE-NBR-002`, `LTE-NBR-006`, `LTE-NBR-005` |
| 5G and EN-DC | GSCN off the raster, missing LTE anchor | `NR-FRQ-003`, `ENDC-001` |
| Correlation | Wrong PCI in CSDB, planned cell not on air, live cell missing from CSDB | Correlation screen |
| 2G and 3G | Same and adjacent BCCH, SDCCH congestion, code tree nearly full | `GSM-BCH-001`, checkpoints `2G-B2` and `3G-B2` |
| Data quality | Swapped latitude and longitude, blank azimuth | Site 360, inventory and map |

### Simulation 2: complete import of files

Two site databases (Excel and CSV), a zip with a 4G and a 5G Nokia-format dump, and a KPI counter file. The files are in [`tests/fixtures`](./tests/fixtures).

| Step | Result |
| :--- | :--- |
| Site database | 12 sites, 72 cells |
| Dump correlation | 71 matched, 1 with a different PCI, 1 only in the dump |
| KPI counters | 2,268 KPI values, 1 row with an unknown cell reported |
| Worst cell | `AUH003_L18_2`, the cell with the injected RRC failure |
| Problem area | 4 of 4 affected sites, start time 2026-12-28 05:00 UTC, as injected |

### Simulation 3: rules, settings and robustness

| Scenario | Result |
| :--- | :--- |
| One fault for each of the 74 rules | Every rule finds its fault and can be switched off |
| Brute-force comparison on 6 random networks of 180 cells | PCI collision, mod 3 and missing neighbours identical |
| Rule parameters changed one by one | 31 of 31 change the result |
| Different import order, repeated import, repeated analysis | Same result |
| 40 randomly damaged dumps, empty, cut and oversized files | Message shown, no crash |

### Simulation 4: size

| Scenario | Time on a two-core test machine |
| :--- | ---: |
| Import and analysis of 60,000 cells | about 15 s |
| 309 MB dump with 1.19 million objects and 54,000 cells | 57 s |

### Simulation 5: SON planning

| Scenario | Result |
| :--- | :--- |
| 20 functions, each setting changed on its own | Every setting changes the result |
| Missing inputs | Every function reports what is missing. None shows "0 problems" |
| PCI and root counts on 8 random networks of 120 cells | Identical to a brute-force count, before and after the plan |
| Plan XML applied to the dump, then checked with the rule audit | PCI collision, PCI confusion, root overlap and Ncs findings go to 0 |
| Rollback XML applied afterwards | Every value restored |
| 60,000 cells | 0.2 to 23 s per function |

### Simulation 6: Optimization Framework

| Scenario | Result |
| :--- | :--- |
| Network value and cell share of every KPI | Equal to a direct calculation from the raw counters |
| Each KPI limit changed on its own | Status changes at once, without a new analysis |
| No data, rules switched off, or a technology not loaded | Never shown as good |
| Clean demo / faulty demo | 0 checkpoints flagged / all injected faults flagged |

### Run the simulations yourself

```bash
npm test
npm run build:offline
python3 tests/browser/online_map.py
python3 tests/browser/audit.py    # needs Playwright and openpyxl
python3 tests/browser/inputs.py            # every option of the export, settings and top bar
python3 tests/browser/import_options.py    # every option of the import wizard
python3 tests/browser/random_use.py 1 150  # random use, with seed and seconds
node --import tsx tests/random-scenarios.ts 1 120
```

### Known limits

- Nokia parameter and counter names differ between releases. Check them against your own files, and start with those marked `C (VERIFY)`.
- Firefox and Safari have not been tested. The online map edition was tested with a stand-in for Google, not with live imagery.
- Rules `LTE-IDL-002` and `NR-TDD-002` are not built. Only Nokia RAML dumps are supported.
- The plan XML has been tested only with the tool's own importer and synthetic dumps, not with NetAct. Validate it there before you activate anything.
- 2G cells come from the site database only. 2G dump objects are not read.
- Dump objects are kept in compact storage. If a very large dump still exceeds the browser memory, load only the classes you need.

---

## Roadmap & Progress

Status on 2027-01-02, version `v2.8.1`.

| | Done | Started | Needs real files | Not started | Total |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **Planned features (1 to 14)** | 1 | 2 | 1 | 10 | 14 |
| **Foundation work, not numbered** | 7 | 0 | 0 | 0 | 7 |

**Next:** feature 1. The Nokia parameter names and KPI counters must be checked with a real dump and KPI export before results are used on a live network.

✅ Done · 🟡 Started · 📂 Needs real files · ⬜ Not started

| Release | # | Feature | Status | Progress |
| :--- | ---: | :--- | :--- | :--- |
| **2.2** | | Full QA audit: import, correlation, KPI, areas, rules, exports | ✅ Done | See [CHANGELOG](./CHANGELOG.md) |
| | | 74 rules, including 4 for GSM | ✅ Done | `LTE-IDL-002` and `NR-TDD-002` remain open |
| | | Background worker with progress and cancel | ✅ Done | |
| **2.3** | | 20 SON planning functions with approval queue, plan XML and rollback XML | ✅ Done | See [SON Planning](#son-planning) |
| **2.4** | | Optimization Framework with editable checkpoints for 2G to 5G | ✅ Done | 64 checkpoints, 36 KPIs, see [Optimization Framework](#optimization-framework) |
| | | Step-by-step guide with pictures | ✅ Done | Pictures are taken by a script |
| **2.5** | | Google satellite background in a separate online map edition | ✅ Done | Live imagery still to be confirmed with a real key |
| **2.6** | | Large dumps in compact storage | ✅ Done | Tested with a synthetic dump of 1.4 GB |
| | | 5G states, band, SSB channel and TDD frame, duplicate cells, dump notes | ✅ Done | Shown after the import and in Correlation |
| **2.7** | | Smart import of any site database layout | ✅ Done | Tested with shuffled, renamed, misspelt and missing column names |
| | | One place for the site codes of all technologies | ✅ Done | Shown in Site 360 |
| | | Faster map for dense networks | ✅ Done | |
| **2.8** | | Data check of imported site databases | ✅ Done | Tested with one invented error per checkpoint |
| | | Full QA audit of every input and function | ✅ Done | Scripts are in `tests` |
| **2.9** | 1 | Check the Nokia dictionary and KPI counters with real files | 📂 Needs real files | Verify function is ready in Dump Explorer |
| | 2 | Compare two dumps and link changes to KPI drops | ⬜ Not started | SON can already compare PCI, root sequence and area code with a saved baseline |
| | 3 | Golden parameter audit from an Excel template | ⬜ Not started | Checkpoints cover KPIs and rules, not parameter targets |
| | 4 | Accept or keep many correlation differences at once | ⬜ Not started | |
| | 5 | Automatic tests on GitHub for each change | 🟡 Started | 272 unit and 160 browser checks are written, the GitHub workflow is missing |
| | 6 | KPI baseline by hour and weekday | ⬜ Not started | |
| | 7 | Handover KPIs per neighbour relation | ⬜ Not started | SON reads handover statistics per relation, but KPI Analytics does not show them yet |
| | 8 | Overshooting, crossed feeder and sleeping cell detection | 🟡 Started | Crossed feeder and 5G sleeping cell work in SON with imported feeds. Overshooting rule `LTE-PHY-001` works if a timing advance column is imported |
| | 9 | Troubleshooting tree with evidence for each worst cell | ⬜ Not started | Checkpoints give a next step per topic, not per cell |
| | 10 | PCI and root sequence proposals | ✅ Done | In SON, with plan and rollback XML |
| **3.0** | 11 | Huawei, Ericsson and ZTE dumps | ⬜ Not started | |
| | 12 | On-disk storage for very large dumps | ⬜ Not started | Less urgent since the compact storage in 2.6 |
| | 13 | Drive test and MDT overlay from CSV | ⬜ Not started | |
| | 14 | Congestion forecast from PRB load | ⬜ Not started | |

---

## Privacy, Security & Attribution

- **100% Local Processing:** Your CSDB, RAML dumps, KPI exports, and audit reports are processed inside your browser and are never transmitted to an RNIS backend.
- **No Dynamic Code Execution:** Built without `eval()` or `new Function()`. Spreadsheet text exports neutralize formula-injection characters (`=`, `+`, `-`, `@`).
- **Google Maps Platform Notice:** Live map views use the **Maps JavaScript API** via `@vis.gl/react-google-maps` (`AdvancedMarker` / `Pin` and `InfoWindow`). Usage may incur costs against your Google Cloud billing account and is subject to the [Google Maps Platform Terms of Service](https://cloud.google.com/maps-platform/terms) (including applicable regional terms). Google-sourced code snippets, if any, remain under the Apache 2.0 License.

## Contributing

Contributions, bug reports, real-world anonymised parameter/counter dictionary confirmations, and pull requests are welcome! Before submitting a PR:

1. Run `npm test` (unit, rule, checkpoint, and SON solver checks).
2. Run `npm run lint` and `npm run build:offline` (ensures zero external leaks in the standalone offline HTML).
3. Update `CHANGELOG.md` and `README.md` if adding user-visible features or changing a version number.

All contributions are accepted under the **Apache License 2.0**.

---

## License

This project is open source software licensed under the **[Apache License, Version 2.0](./LICENSE)**.

```text
Copyright 2026 RF Network Intelligence Studio (RNIS) Contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

---

<div align="center">

<img src="./src/assets/images/rnis_cat_logo_badge.jpg" alt="RNIS" width="40" height="40" style="border-radius: 10px;" />

<br />

Maintained for RF & RAN Optimization Teams · **RNIS `v2.8.1`** · Licensed under **Apache 2.0**

</div>
