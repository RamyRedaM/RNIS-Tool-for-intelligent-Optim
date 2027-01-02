# Changelog

All notable changes to **RF Network Intelligence Studio (RNIS)** are documented in this file.

The format follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html):
- **MAJOR** (`X.0.0`): Incompatible `.rnisproj` schema changes or major workflow overhauls.
- **MINOR** (`2.X.0`): New features, views, rule packs, or map/export capabilities (backwards-compatible).
- **PATCH** (`2.1.X`): Bug fixes, accuracy improvements, UI polish, and documentation updates.

---

## [v2.8.1] - 2027-01-02

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.8.1.html` · **Online Map Edition:** `releases/RNIS-v2.8.1-online-map.html`

### Fixed
- The technology filter and the search in the top bar had no effect in Problem Areas, Rule Audit, Correlation and Dump Explorer, and the search had none on the offline map. They now work there, and a line says how many rows are shown.
- Recalculating a project that was saved as "lite" deleted its KPI results. They are now kept.
- Settings accepted wrong values in band tables, Nokia parameters, synonyms, patterns and parts of the KPI catalog. Each section is now checked, and the message names the entry.
- A column with carrier labels such as `F1` was refused, even with a known name.

### Added
- Undo for a decision in Correlation.
- Settings say when an edit has not been applied yet.
- Escape closes the SON change queue.
- Test scripts for every input, for random scenarios and for random use of the screen.

### Removed
- Settings that never changed a result: the KPI field `warning` (the Warning class is the range between Good and Bad), `releaseFrom`, `releaseTo`, `fUlLow` and `nOffsUl`. Older projects open without them.

---

## [v2.8.0] - 2027-01-02

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.8.0.html` · **Online Map Edition:** `releases/RNIS-v2.8.0-online-map.html`

### Added
- Data check in the site database import, with 28 checkpoints for rows, text, numbers, coordinates, bands and repetitions.
- Clear errors are corrected, doubtful ones are suggested, and findings without a safe correction are listed for review. Each correction can be switched off.
- **Correction list (CSV)** with the row, the column, and the value before and after.
- The corrections are written to the import notes and the import result. Row numbers still refer to the original file.

### Changed
- Coordinates without a decimal point are read when only one position fits the country limits.

### Fixed
- Node numbers in the range of 5G channels could turn a small 4G file into a file with several technologies.

---

## [v2.7.0] - 2027-01-02

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.7.0.html` · **Online Map Edition:** `releases/RNIS-v2.7.0-online-map.html`

### Added
- Smart import of site databases. Each column is judged by its values, by its behaviour within a site and by its name. Order does not matter, misspelt and unknown names are accepted, and a file without a header row works.
- The import screen says what was recognised, why a column is used or not, and what should be checked.
- Fields for the SSB channel, the global cell ID and the CPICH power.
- Site codes of several databases are joined into one place, with the setting **Group site codes of one place within**.
- Every useful sheet of a workbook is offered for import.

### Fixed
- The technology of a file was taken from a display column, so a 5G file could be read as 3G.
- 4G bandwidths in 0.1 MHz, kHz or resource blocks were read as MHz.
- 3G cells with the same cell number under two RNCs were merged.
- A cell that matched only by name could take the partner of a cell with the exact global identity.
- Bands with several spellings counted as different bands.
- `#N/A` and similar placeholders were read as values.
- The map compared every site with all sites within 15 km, which took many seconds in a dense city.

### Changed
- The default indoor neighbour distance is 0.1 km instead of 0.5 km. Saved projects keep their own value.

---

## [v2.6.0] - 2027-01-02

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.6.0.html` · **Online Map Edition:** `releases/RNIS-v2.6.0-online-map.html`

### Added
- Compact storage for dump objects. Each distinct text is kept once, so large dumps of several technologies load together.
- Notes after the import and in Correlation: cells that exist twice, and cells without a carrier object.
- Browser test with a large synthetic dump (`tests/browser/large_dump.py`).

### Fixed
- Large dumps could use all the memory of the browser tab and close it. Saving such a project failed too.
- 5G cell states were read with the 4G order. For `NRCELL`, 0 is locked, 1 is shutting down and 2 is unlocked.
- A cell listed under two controllers or nodes was shown once, without a warning. Both copies are now listed, and the one in service is used for matching, rules and SON.
- The 5G band, SSB channel, TDD frame and tracking area reference are read from `freqBandIndicatorNR`, `gscnOrSsPbchArfcn`, `arfcnSsbPbch`, `tddFrameStructure` and `trackingAreaDN`.
- A 4G cell without `LNCEL_FDD` or `LNCEL_TDD` was called FDD. Its duplex mode is now unknown.
- `a3TimeToTrigger` is a code, so 8 means 320 ms. It is written back as a code in plan files.

### Changed
- Full project files store dump objects in a compact part. Older versions of the tool open such a file without the dump objects. Files from older versions open as before.

---

## [v2.5.1] - 2027-01-01

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.5.1.html` · **Online Map Edition:** `releases/RNIS-v2.5.1-online-map.html`

### Added
- Apache 2.0 license, with Contributing and License sections in the README.

### Changed
- Crimson red top bar and sidebar, and the RNIS logo in the top bar and on the Home screen.
- All README screenshots show the new design.

### Fixed
- The online map edition was not rebuilt with the new design.
- `releases/RNIS-v2.5.0.html` was replaced by a build with the new design under the same version number. It is again the original v2.5.0 file.
- `bun.lock` listed `express` packages that the tool does not use, so an install with `--frozen-lockfile` failed.

### Unchanged
- Calculations, rules, KPIs, SON functions and the project file format.

---

## [v2.5.0] - 2026-12-31

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.5.0.html` · **Online Map Edition:** `releases/RNIS-v2.5.0-online-map.html`

### Added
- Online map edition with Google satellite, hybrid, road and terrain background. It starts offline, asks for your own API key, and may contact only Google.
- The key stays in the browser tab, or on the computer if you choose so. It is never saved in a project, and the build stops if a key is found in a file.
- Large networks draw the visible area only, degraded sites first.

### Fixed
- A click on a sector in the Google map selected the cell and cleared it again.
- When Google could not be reached, the map stayed empty without a message.
- An error in the Google map closed the whole tool.

### Unchanged
- The offline file still contains no Google code and blocks every connection.

---

## [v2.4.0] - 2026-12-31

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.4.0.html`

### Added
- **Optimization Framework** in Rule Audit: 64 default checkpoints for 2G, 3G, 4G and 5G, with bottlenecks, core KPIs and levers.
- Thresholds, names, next steps and cell shares can be edited on the screen. Own checkpoints can be added, and defaults restored.
- Manual checkpoints with review state and note, saved with the project.
- 36 KPIs, including the first set for 2G. The new 3G, 4G and 5G KPIs have weight 0 in the Worst Cell Score.
- 4 GSM rules: BCCH reuse, same BCCH and BSIC, channel range, LAC consistency. New rule parameter for the BCCH reuse distance.
- Checkpoints in the Excel report and as CSV.
- README: step-by-step guide with 18 pictures, and `tests/browser/screenshots.py` to refresh them.

### Fixed
- Inventory, Site 360 and the side panel showed no BSIC, BCCH or LAC for 2G cells.

### Changed
- Rule Audit opens on the Optimization Framework instead of the findings.
- Older projects get the new checkpoints and KPIs when opened. Their own thresholds stay.
- The demo networks contain data for the new KPIs and three more injected faults.

---

## [v2.3.0] - 2026-12-31

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.3.0.html`

First documented release of the SON screen (20 functions), after an audit of every function and setting. Run SON functions again in projects saved with an earlier build.

### Added
- SON screen with approval, change queue, and export to plan XML, rollback XML, Excel and CSV.
- 2G cells in the site database import, with BCCH, BSIC and LAC.
- Result marked as old when the data or the settings change after a run.
- 27 automated tests for SON, and SON in the browser audit.

### Fixed: plan file
- **The plan XML used internal cell keys as object addresses, and texts such as "3 dB" as values.** It now contains only objects from the loaded dump, with real distName, class, version and raw value. Do not use plan files from earlier builds.
- Text with two hyphens made the XML invalid.
- Contradicting changes to one relation were not detected, and the same change could be queued twice.

### Fixed: results
- All functions used the site database values instead of the live dump values.
- Without their input data, five functions reported "0 problems" and the baseline comparison crashed.
- "After" figures were fixed to 0. They are now measured again on the planned network.
- Automatic planning ignored the root sequences of live cells.
- Mobility tuning used the A3 offset, or an assumed value, as the current neighbour offset.
- Missing values were replaced: cyclic shift 8, handover success 100%, RTWP -102 dBm, anchor load 0%, no users.
- Neighbour functions stopped silently at 120, 40, 30 and 20 results, and added only one direction.
- Cleanup proposed deletion of far relations without handover statistics.
- BCCH planning proposed channels the operator may not own. It now uses channels in use, or your own list. BSIC is checked.
- Energy saving counted the free capacity of one anchor several times and ignored bandwidth.
- Load balancing never checked whether the target has free capacity.
- Site drafts and IPsec proposals contained invented IP addresses, area codes and carriers.
- Baseline comparison ignored root sequence, area code and removed cells.
- Feed files: "Too Late" could be read as the target cell and "Site Code" as code usage. Cleared alarms counted as active, and several days of one relation were not added up.
- PCI and PRACH planning now handle 60,000 cells.

### Fixed: other
- `bun.lock` did not match `package.json`, so a strict install failed.
- The Export Centre said that the tool never creates plan files.
- `releases/RNIS-v2.2.0.html` is again the file of the 2.2.0 release. It had been overwritten by a later build.

---

## [v2.2.0] - 2026-12-31

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.2.0.html`

Result of a full QA audit. Projects saved with v2.1.0 open normally and are recalculated.

### Fixed: import
- Excel files written by programs other than Excel (for example openpyxl) could not be read.
- Only the first file was used when several files, or a zip with several dumps, were chosen.
- Loading a 5G dump after a 4G dump marked all 4G cells as unmatched. Correlation is now per technology and is rebuilt from all loaded dumps.
- Site databases with one row per site lost two of every three cells.
- Bandwidth, site type, power, eNB, gNB and RNC ID, and NR PRACH columns were mapped but ignored.
- Missing bands were invented (B3 or n78). They are now derived from the carrier, or stay Unknown.
- KPI counters, distName, ECI and NCI keys, long layouts, time zones and dd.mm.yyyy dates did not work. Sample counts were always 100.
- Importing a file twice created duplicate relations and KPI points.
- Data quality scores were estimated. They are now measured.

### Fixed: analysis
- 16 of 25 rule parameters had no effect (8 were never read, 8 were not passed on when recalculating). All of them now change the result, and invalid values are refused.
- 38 rules were added, for a total of 70. Coverage counts cells and can no longer exceed 100%.
- Without neighbour data, "missing neighbour" reported false findings. It now shows NOT_EVALUATED.
- The onset of a problem area was a fixed text. It is now read from the KPI series.
- One site could appear both in an area and as a single-site problem.
- KPI formula, aggregation and trend detectors in the catalog are now used.
- Accepted findings expire on their expiry date.

### Fixed: output and interface
- The Google Earth legend listed worst cells of the overall score, not of the KPI shown. The worst-cell folder was missing.
- Exports silently dropped rows above fixed limits. They are now complete, or state the limit.
- The anonymiser used a fixed coordinate shift that could be reversed. The offset is now random for each export.
- Saving an encrypted project from the top bar wrote it unencrypted.
- The map was stretched, and fixed to the UAE when choosing its first view.

### Added
- Background worker with progress and cancel, project name, KPI period, recalculation button, coordinate swap correction, rule on and off switches, exception reason and expiry.
- Google Earth filters by technology, region, cluster, band and KPI class, plus neighbour lines.
- Content security policy, production React build, and no Google Maps code in the offline file.
- `npm test` and a browser audit script.

---

## [v2.1.0] — 2026-12-31

**Project Schema Version:** `v2` · **Offline Bundle:** `releases/RNIS-v2.1.0.html`

### Added
- **Interactive Google Maps in Sites Map**: Added live `@vis.gl/react-google-maps` view with Hybrid, Roadmap, Satellite, and Terrain styles, KPI-colored site pins (`AdvancedMarker`), click-to-inspect site `InfoWindow` cards with **Open Site 360** navigation, RF sector ring polygons, problem area hulls, violation pair lines, geodesic distance ruler, and **Fit All Sites** control.
- **Site 360 Location Preview**: Added an embedded Google Maps site location card alongside the Polar Sector Diagram with map style switching and **View on Sites Map** navigation.
- **Automatic Offline Fallback**: Preserved the built-in HTML5 Canvas **Offline Vector Map** as a toolbar toggle and automatic fallback when offline, opened via `file://`, or when no Maps API key is configured.
- **Versioned Offline Release Packaging**: `npm run build:offline` now publishes both `releases/RNIS-v<version>.html` and `releases/RNIS-offline.html` alongside `dist/RNIS.html`.
- **Canonical Reference Versioning**: Synced tool version (`v2.1.0`) across `package.json`, `src/core/project.ts`, TopBar, Sidebar, HomeView, HelpView, README, and CHANGELOG.
- **World-Class README**: Added comprehensive usage documentation, format reference, keyboard shortcuts, architecture overview, and direct offline HTML download link.

### Changed
- **Apple-Inspired Design System**: Redesigned the entire interface using Apple.com / Apple Human Interface Guidelines cool neutral tones (`#F5F5F7` light canvas, `#000000` OLED dark canvas, `#1D1D1F` surfaces), Apple Action Blue (`#0071E3` / `#2997FF`), translucent frosted-glass navigation bar, offline-safe SF Pro system typography, `rounded-2xl` single-elevation cards, pill primary CTAs, and macOS-style scrollbars.
- **Sites Map Attribution Placement**: Positioned the compact legend card above the Google logo so map attribution remains completely unobstructed.
- **InfoWindow Spacing**: Improved spacing and width in site pin popovers for crisp tabular alignment.

### Fixed
- Added `@types/google.maps` ambient types in `tsconfig.json` for zero-error strict TypeScript linting.
- Updated `scripts/checkOffline.mjs` to distinguish the optional `@vis.gl/react-google-maps` dynamic loader from blocking external tags while preserving strict offline self-containment checks.

---

## [v2.0.0] — 2026-12-31

**Project Schema Version:** `v2`

### Added
- Initial complete 13-view **RF Network Intelligence Studio (RNIS)** browser workbench and single-file offline HTML tool.
- **CSDB Schema Learner** supporting `.xlsx`, `.xlsm`, and `.csv` with DMS coordinate parsing and synonym matching.
- **Nokia RAML Streaming Parser** supporting `.xml`, `.gz`, and `.zip` with XXE protection and `NRCELL` `trackingAreaDN` resolution.
- **CSDB ↔ Dump Correlation** with diff resolution and live parameter updates.
- **OSS KPI Analytics Engine** with counter recomputation (no raw ratio averaging), threshold classification, and worst-cell ranking.
- **Spatial Problem Area Classifier** separating true localized RF Areas from isolated or layer-wide issues (verified with false-area regression test).
- **3GPP Rule Audit Packs** (LTE, 5G NR, EN-DC, UMTS) with rule-KPI linking and time-bound exceptions.
- **Export Centre**: OGC KML 2.2 (Google Earth Pro & Web-safe profiles), pure-TypeScript multi-sheet Excel (`.xlsx`), formula-injection-safe CSV, anonymised CSDB export, and SHA-256 verified `.rnisproj` archives with optional AES-256-GCM encryption.
- **26-Check Golden Self-Test Suite** and 11 automated `node:test` integration suites.
