# Changelog

All notable changes to **RF Network Intelligence Studio (RNIS)** are documented in this file.

The format follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html):
- **MAJOR** (`X.0.0`): Incompatible `.rnisproj` schema changes or major workflow overhauls.
- **MINOR** (`2.X.0`): New features, views, rule packs, or map/export capabilities (backwards-compatible).
- **PATCH** (`2.1.X`): Bug fixes, accuracy improvements, UI polish, and documentation updates.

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
