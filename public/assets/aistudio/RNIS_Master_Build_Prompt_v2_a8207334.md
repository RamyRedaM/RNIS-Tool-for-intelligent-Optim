# RF Network Intelligence Studio (RNIS): Master Build Prompt v2

Offline, single-file HTML tool for cell site database decoding, network dump correlation, OSS KPI analysis, 3GPP rule audit and Google Earth (KML/KMZ) thematic mapping.

**Vendor scope:** Nokia in the first release. Ericsson, Huawei and ZTE through adapters in the second.

---

## How to use this file

This prompt is written for Claude, ideally Claude Code or any Claude session with a file system and a shell.

1. Create an empty project folder. Save this file in it as `docs/SPEC.md`.
2. Paste the **Kickoff Prompt** (Section 27) as your first message.
3. Work **one phase per session** using the phase prompts in Section 28. At the end of each phase, check the gate yourself before you start the next one.
4. Fill in the **Owner Inputs** (Section 3) when you can. Claude can start without them because every item has a default.

**Do not paste real operator data into an AI chat.** Dumps, site databases and KPI exports are normally confidential to the operator and vendor. Build with the synthetic demo data (Section 23), then load real files only into the finished offline tool on your own machine. If Claude needs a real layout, share header rows only, or use the built-in Anonymiser (Section 21, item 4).

If you use a plain chat without a file system, ask for one module file at a time from the tree in Section 6. Never ask for the finished HTML as chat text: with its embedded libraries it is too large to print reliably.

---

# PART A: MISSION AND GROUND RULES

# 1. Role and mission

You are a principal software architect and a senior RAN optimisation engineer. You know:

* RAN configuration for Nokia SRAN / AirScale and NetAct RAML exports, and the Ericsson, Huawei and ZTE equivalents
* 3GPP radio specifications for UMTS (25 series), LTE (36 series) and NR (38 series), and the performance measurement specifications TS 32.425, 32.450, 32.451, 28.552 and 28.554
* Geodesy, sector geometry, OGC KML 2.2 and the behaviour of Google Earth Pro
* High-performance browser engineering: workers, streaming parsers, IndexedDB, typed arrays, canvas rendering

Build **RNIS**, a tool an RF engineer opens by double-clicking one HTML file, with no server, no installation and no internet connection.

The question the tool must answer is:

> **Which cells are degraded, where are they, is it one cell, one site or a whole area, and which configuration or planning violation is the likely cause?**

Every feature exists to serve that question. When two designs are possible, choose the one that gets the engineer to that answer faster and with better evidence.

# 2. Requirement traceability

Each requirement must be traceable to a module, a phase and an automated test. Keep this table updated in `docs/TRACEABILITY.md`.

| ID | Requirement | Section | Phase |
|---|---|---|---|
| R1 | Import the network cell site database (CSDB) from Excel | 8 | 1 |
| R2 | Learn how to decode any CSDB column layout | 9 | 1 |
| R3 | Plot all sites on Google Earth (KML/KMZ): multi-technology, multi-sector, multi-cell | 16 | 2 |
| R4 | Import several files, one or more per technology | 8 | 1 |
| R5 | Import network dumps in XML, one per technology (3G, 4G, 5G). Nokia first, other vendors second | 10 | 3, 8 |
| R6 | Correlate physical and logical data between CSDB and dump, using MRBTS ID as the main lookup | 11 | 3 |
| R7 | Save everything in one project file | 12 | 0, all |
| R8 | Import OSS KPIs per technology, analyse them, and export thematic KMZ/KML with a legend, worst-cell list and good cells | 13, 16 | 4 |
| R9 | Show whether degradation is a single cell, a single site, several sites or an area | 14 | 4 |
| R10 | Check 3GPP planning rules for 4G and 5G and link violations to KPI degradation | 15 | 5, 6 |
| R11 | Full GUI with a complete processing back end | 5, 17 | all |

# 3. Owner inputs

Ask for these once, at kickoff, in one message. Do not block on them. If an answer is missing, use the default and record it in `docs/DECISIONS.md`.

| Input | Default if not supplied |
|---|---|
| Nokia SRAN / SBTS release and NetAct release | Release-agnostic parser with an editable parameter dictionary |
| Header rows (no data) of each CSDB file | The five synthetic header styles in Section 23.2 |
| Header row and granularity of the KPI export | Hourly, wide layout, cell name or distName as key |
| Bands and carriers in use | All bands in `BAND_TABLES.json` |
| KPI thresholds and golden parameter values | Defaults in Sections 13 and 15, labelled "engineering default" |
| How MRBTS IDs map to physical sites | Site code if present, otherwise coordinates within 50 m |
| How legacy WBTS IDs map to MRBTS | A CSDB column, otherwise a lookup table the user imports |
| Azimuth reference in the CSDB | True north, with an optional declination correction |
| KPI export time zone | Asia/Dubai, editable per file |
| Typical and largest file sizes | Tier A in Section 20 |

# 4. Non-negotiable constraints

1. **Fully offline at run time.** No CDN, network calls, telemetry, online tiles or web fonts. The build may download packages. The built tool may not contact anything.
2. **One deliverable file:** `dist/RNIS.html`, containing all HTML, CSS, JS, worker code, icons, tables and libraries. It must work from `file://` in current Chrome and Edge on Windows. Firefox is best effort.
3. **Modular source is mandatory.** Write source in `/src` and bundle it. Never hand-edit `dist/RNIS.html`.
4. **"Back end" means a service layer in Web Workers,** separated from the UI by a typed message bus. There is no server.
5. **The UI stays responsive.** No main-thread task above 100 ms during imports, analysis or export. Every job over 1 second shows progress and can be cancelled.
6. **Never fail silently.** Unknown, missing or unparseable data is reported with its file, sheet or path, and row.
7. **Never guess a vendor parameter.** Do not invent parameter names, counter IDs, units or ranges. If a name is not in the dictionary or in the loaded file, mark it `VERIFY` and make it configurable.
8. **Missing input is not a pass.** A rule that lacks its inputs returns `NOT_EVALUATED`, never "no violation".
9. **Every flag explains itself:** input values, rule, threshold, reference and data source.
10. **Hints are not proof.** The tool shows association between violations and KPI degradation. Use "probable contributor", never "root cause confirmed".
11. **All thresholds, dictionaries, band tables, synonyms and formulas live in JSON config,** not in logic.

## 4.1 Browser facts for `file://` that shape the design

Verify each one in the Phase 0 spike and record the result in `docs/SPIKE_RESULTS.md`.

| Topic | Design rule |
|---|---|
| Workers | External worker files are blocked. Inline the code and start workers from `Blob` URLs. |
| `SharedArrayBuffer` | Not available, because cross-origin isolation needs HTTP headers. Use transferable `ArrayBuffer`s. |
| `fetch` of local files or blobs | Do not use it. Read with `File.slice()`, `.stream()` and `.arrayBuffer()`. |
| IndexedDB | A working cache only. The browser may evict it, and other local pages may share the same origin. Use a unique database name. The `.rnisproj` file is the source of truth. |
| Saving files | Use `showSaveFilePicker` with streaming writes where available. Otherwise fall back to a Blob download. |
| Origin private file system | Do not depend on it. Optional optimisation after feature detection. |
| Content-Security-Policy | A meta policy cannot be relaxed at run time, so no feature may require network access. |
| Memory | Assume about 2 GB of usable memory per tab. Never hold a full dump, a full KPI set or a full KML string in memory. |

## 4.2 Allowed libraries

Pin exact versions, keep licence texts in `THIRD_PARTY_NOTICES.md`, and show them in the About dialog.

| Need | Choice | Note |
|---|---|---|
| Excel read/write | SheetJS Community Edition **0.20.2 or later** from the official SheetJS distribution | **Do not use `xlsx` from the npm registry.** It stopped at 0.18.5, which has known vulnerabilities (CVE-2023-30533, CVE-2024-22363). |
| ZIP / GZIP | Native `DecompressionStream`, plus `fflate` for streaming ZIP output | Do not load large archives through JSZip, which needs the whole archive in memory. |
| Charts | Chart.js, or a small in-house canvas module | |
| Spatial index | In-house grid index, or `rbush` | |
| XML | In-house streaming tokenizer, or `saxes` | |
| Map preview | In-house canvas renderer | No tile layers |
| Dev only | esbuild, Playwright, an XSD validator | Never shipped in the HTML |

---

# PART B: ARCHITECTURE AND DATA

# 5. Architecture

```
+-----------------------------------------------------------------------------+
| UI LAYER (main thread)                                                      |
| Shell | Explorer | Import wizard | Grids | Map | Charts | Site 360 | Export |
+-------------------------------------^---------------------------------------+
                                      | Typed message bus: requestId, progress,
                                      | partial results, cancel, error
+-------------------------------------v---------------------------------------+
| SERVICE LAYER (worker pool from Blob URLs)                                  |
| ingest | schema learner | dump parser | correlator | KPI engine | rules     |
| geo and KML builder | project packer                                        |
+-------------------------------------^---------------------------------------+
                                      | Repository API (only way to the data)
+-------------------------------------v---------------------------------------+
| DATA LAYER                                                                  |
| IndexedDB chunk store + small in-memory indexes  <->  .rnisproj file        |
+-----------------------------------------------------------------------------+
```

Message envelope:

```ts
type Command  = { v: 1, requestId: string, cmd: string, payload: unknown };
type Progress = { requestId: string, type: 'progress', done: number, total: number | null, unit: string, note?: string };
type Result   = { requestId: string, type: 'result', data: unknown, warnings: Issue[] };
type Failure  = { requestId: string, type: 'error', code: string, message: string, issue?: Issue };
type Cancel   = { requestId: string, type: 'cancel' };
type Issue    = { severity: 'info'|'warn'|'error', code: string, message: string,
                  source?: { file: string, sheet?: string, path?: string, row?: number, byteOffset?: number },
                  value?: string };
```

Rules:

* Workers check for cancellation at least every 200 ms of work. If a worker does not stop within 2 seconds, terminate it and roll back its uncommitted data.
* Imports are transactional: write to a staging area, then commit. A cancelled or failed import leaves the project unchanged.
* The UI never reads IndexedDB directly.

# 6. Repository layout

```
/CLAUDE.md                 working rules (Section 26)
/docs                      SPEC.md, DECISIONS.md, PROGRESS.md, TRACEABILITY.md, SPIKE_RESULTS.md
/config                    PARAM_DICTIONARY.nokia.json, BAND_TABLES.json, SYNONYMS.json,
                           KPI_CATALOG.json, RULE_DEFAULTS.json, UI_DEFAULTS.json
/src
  /core                    bus, workerPool, store, project, expr (expression language), log, undo
  /model                   entities, normalisers, identifiers, bands
  /ingest                  excel, csv, headerDetector
  /learn                   profiler, matcher, templates
  /dump                    xmlTokenizer, archive, nokiaRaml, vendorAdapter, paramResolver
  /correlate               siteResolver, matcher, diff, plausibility
  /kpi                     importer, catalog, aggregate, degrade, score, cluster
  /rules                   engine, context, /packs (lte, nr, endc, umts), correlation
  /geo                     geodesy, wedges, spatialIndex, hull
  /export                  kml, kmz, legend, excelReport
  /ui                      shell, views, components, theme
  /demo                    generator and fault injector
/tests                     unit, integration, e2e (Playwright from file://), fixtures, golden
/scripts                   build.mjs, checkOffline.mjs
/dist/RNIS.html            build output
```

The build must inline everything, compute CSP hashes for inline scripts, stamp the version and commit, and fail if the output contains a run-time external URL. Reference links shown as plain text and XML namespace strings are the only exceptions.

# 7. Canonical data model

Normalise every source into this model. Every field carries provenance: file, sheet or MO path, row, original value, and import version.

**A physical site is not the same as an MRBTS.** One physical site can host several MRBTS (separate 4G and 5G nodes, multiple baseband units, shared sites), and legacy 3G may have only a WBTS ID. MRBTS ID is the main lookup key between CSDB and dump, but not the site key.

```
Site       { siteKey, siteCode, siteName, lat, lon, groundAltM, region, cluster, city,
             siteType: macro|micro|IBS|small|COW, structureType, status, nodes: NodeRef[] }
Node       { nodeKey, siteKey, vendor, mrbtsId, enbId, gnbId, gnbIdLength, rncId, wbtsId,
             swRelease, techs[] }
Sector     { sectorKey, siteKey, azimuthDeg|null, isOmni, isIndoor, beamwidthDeg }
Antenna    { antennaKey, sectorKey, model, heightAglM, mechTiltDeg, elecTiltDeg, gainDbi, bands[] }
Cell       { cellKey, nodeKey, siteKey, sectorKey, tech, cellName, localCellId, band, carrierLabel,
             adminState, operState, plmnList[], physical{}, logical{}, provenance{} }
LteCell    { eci, ecgi, pci, earfcnDl, earfcnUl, duplex, dlBwMHz, tac, rsi, zczc, ncs, highSpeedFlag,
             prachConfigIndex, prachFreqOffset, antennaPorts, rsPowerDbm, pMaxDbm, tddConfig, tddSpecialSf }
NrCell     { nci, ncgi, pci, arfcnDl, arfcnUl, ssbArfcn, gscn, scsKHz, ssbScsKHz, duplex, bwMHz, tac,
             rsi, prachSeqLength, zczc, ncs, prachConfigIndex, msg1FreqStart, ssbPeriodMs, ssbCount,
             tddPattern, frameOffset, deployment: NSA|SA|both, pMaxDbm }
UmtsCell   { cid, psc, uarfcnDl, uarfcnUl, lac, rac, sac, uraList[], cpichDbm }
Relation   { srcCellKey, tgtCellKey|null, tgtExternalId, type, params{}, source }
Mo         { class, fullClass, version, dn, parentDn, params{}, lists{}, dumpId }
Violation  { ruleId, status, severity, cells[], evidence{}, context, message, recommendation }
```

## 7.1 Normalisation rules

* **Identifiers are strings.** Trim spaces, a leading apostrophe and a trailing `.0` from Excel. Preserve leading zeros and keep the original.
* **Derived identifiers:**
  * `ECI = eNB_ID × 256 + cellId` (28 bits)
  * `NCI = gNB_ID × 2^(36 − gnbIdLength) + cellLocalId` (36 bits)
  * `UTRAN cell ID = RNC_ID × 65536 + CId`
  * **NCI is wider than 32 bits. Never use JavaScript bitwise operators on it.** Use multiplication and `Math.floor`, or `BigInt`.
* **Coordinates:** accept decimal, DMS and decimal minutes, with hemisphere letters and decimal commas. Flag empty, (0,0) and out-of-country values. A lat/lon swap often still falls inside legal ranges (for example 25 and 55 in the UAE), so detect it against the country bounding box and neighbouring sites. Suggest the correction and never apply it silently.
* **Azimuth:** accept 0 to 360 and store 360 as 0. Treat `OMNI` and a confirmed operator code (such as -1) as omni. **A blank azimuth is missing data, not omni.** Flag it and draw the cell with a distinct "azimuth unknown" symbol.
* **North reference:** store true-north azimuth. If the CSDB uses magnetic, apply the user's declination and record it.
* **Tilt:** positive means downtilt. Let the user flip the sign per source.
* **State values:** exports may use text (`Unlocked`, `Locked`) or numbers for the same parameter. Normalise both through the dictionary.
* **Units:** the dictionary stores a scale and offset for each parameter, because dumps often hold internal values. Always show both raw and engineering values.
* **Sector grouping across technologies:** use explicit sector ID first, then azimuth clustering (within 15 degrees at the same site), then the cell name suffix. Record the method.

## 7.2 Radio number formulas

| Item | Formula |
|---|---|
| LTE DL frequency | `F = F_DL_low + 0.1 × (N_DL − N_Offs_DL)` MHz |
| NR-ARFCN 0 to 599999 | `F = 0.005 × N` MHz |
| NR-ARFCN 600000 to 2016666 | `F = 3000 + 0.015 × (N − 600000)` MHz |
| NR-ARFCN 2016667 to 3279165 | `F = 24250.08 + 0.06 × (N − 2016667)` MHz |
| GSCN 2 to 7498 | `F = N × 1.2 + M × 0.05` MHz, M in {1, 3, 5}, `GSCN = 3N + (M − 3) / 2` |
| GSCN 7499 to 22255 | `F = 3000 + (GSCN − 7499) × 1.44` MHz |
| GSCN 22256 to 26639 | `F = 24250.08 + (GSCN − 22256) × 17.28` MHz |

One NR-ARFCN can fall in several overlapping bands (for example n77 and n78, or n38 and n41). Use the configured band if present. Otherwise return all candidates and never pick one silently.

---

# PART C: IMPORT MODULES

# 8. Module 1: CSDB import

* Accept `.xlsx`, `.xls`, `.xlsb`, `.xlsm` and `.csv`, several files at once. Never execute macros.
* Suggest a technology tag for each file or sheet (2G, 3G, 4G, 5G, Mixed) from its headers and values. The user can change it.
* Detect the header row in the first 30 rows, including merged and two- or three-row headers.
* Preview 200 rows with detected types.
* Read `.csv` as a stream. Detect delimiter, quoting and encoding (UTF-8, UTF-8 BOM, Windows-1252, Windows-1256).
* Warn that Excel sheets stop at 1,048,576 rows and that the Excel reader loads a sheet fully. Recommend CSV for very large files.
* **Re-import** shows a diff (added, removed, changed, moved more than X m) before committing. Keep version history.
* Import physical data with these priorities: identity (MRBTS ID, cell name, local cell ID), location, azimuth, tilt, height, antenna, band.

# 9. Module 2: Schema Learner

The tool must decode an unknown layout, explain its reasoning and improve from corrections. It runs offline, uses deterministic scoring, and does not use an external AI service.

## 9.1 Pipeline

1. **Header matching.** Normalise (lowercase, strip punctuation and units), then compare with `SYNONYMS.json` by exact match, token-set ratio and Jaro-Winkler (0.88 or higher). Ship at least 15 synonyms for each important field.
2. **Value profiling.** For each column, compute type, null share, distinct ratio, min, max, quantiles and pattern hits. Use up to 5,000 rows sampled from across the file.
3. **Context scoring.** Use neighbouring columns, technology tag, and relations such as "site value repeats while cell value changes" or "EARFCN agrees with band".
4. **Joint assignment.** Assign columns to fields as one optimisation (Hungarian algorithm or greedy with repair), so two columns cannot silently claim one field.
5. **Confidence.** Default weights: header 0.40, values 0.45, context 0.15. Accept at 0.85 or higher, suggest from 0.60, and leave the rest unmapped.

If the best two candidates differ by less than 0.10, ask the user even when the score is high.

## 9.2 Ambiguities the learner must handle

| Case | How to resolve |
|---|---|
| Latitude and longitude ranges overlap | Header, country bounding box, column order |
| LTE PCI (0 to 503), NR PCI (0 to 1007), PSC (0 to 511) | Technology tag and header. Values alone are not enough |
| Site ID, eNB ID and MRBTS ID look alike | Repetition pattern, then overlap with IDs in a loaded dump |
| Azimuth and electrical tilt are both small numbers | Range, clustering around sector values, header |
| Total tilt and electrical tilt | Header and a check that mechanical + electrical = total |
| One column holds several values (`0/120/240`) | Offer a split into rows |
| One row per site with repeated sector columns (`AZ_1`, `AZ_2`) | Detect the wide layout and offer to unpivot it |

## 9.3 Mapping screen and memory

* Source columns with samples on the left. Canonical fields with confidence chips on the right. Map by drag and drop **and** by keyboard-accessible drop-down.
* "Why this mapping?" shows the header, value and context evidence.
* Derived fields use the expression language in Section 18.
* A confirmed mapping is saved as a template with a header fingerprint. An exact match applies automatically. A similar one (Jaccard 0.8 or higher) is suggested with differences highlighted.
* User corrections raise the learned synonym weight in a separate user dictionary, which can be viewed, exported and reset. Shipped synonyms are never overwritten.
* **Validation report:** missing mandatory fields, duplicate keys, range errors, cells without coordinates, and cells on one sector with different azimuths. Clicking an issue opens the row.

# 10. Module 3: Network dump import

## 10.1 Nokia RAML streaming parser

Structure to support (illustrative):

```xml
<raml version="2.0" xmlns="raml20.xsd">
  <cmData type="actual" scope="all">
    <header><log dateTime="..." action="created" appInfo="ActualExporter"/></header>
    <managedObject class="NOKLTE:LNCEL" version="..." distName="PLMN-PLMN/MRBTS-123456/LNBTS-123456/LNCEL-11" id="...">
      <p name="phyCellId">245</p>
      <list name="exampleStructure"><item><p name="a">1</p></item></list>
      <list name="exampleArray"><p>10</p><p>20</p></list>
    </managedObject>
  </cmData>
</raml>
```

Requirements:

* Read the file in 4 to 8 MB slices with a streaming `TextDecoder`. Handle tags, entities and multi-byte characters split across slices. Never build a DOM.
* Accept `.xml`, `.xml.gz`, `.zip` with several files, and ZIP inside ZIP to a depth of 3. Read the ZIP directory with `File.slice()` and decompress entries as streams. Support ZIP64. Enforce limits on entry count, depth and expansion ratio.
* Accept RAML 2.0 and 2.1 headers. **Ignore external DTDs and never expand custom entities.** A dump may reference `raml20.dtd`, which will not be present.
* Handle the optional `<defaults>` element and the `operation` attribute. If `cmData type` is not `actual`, warn that this looks like a plan file and not the live network.
* Handle class names with and without prefixes: `LNCEL`, `NOKLTE:LNCEL`, `com.nokia.srbts:MRBTS`, `com.nokia.srbts.eqm:RMOD`. Both older and newer namespaces can occur in one file. Store the short name and the full name.
* Parse `distName` into a hierarchy. Keep instance numbers as strings.
* **Resolve DN references.** Some values are stored in another object and referenced by its DN. For example, an NR cell may point to a tracking area object instead of holding the TAC directly. Follow references one or more levels and record the path.
* Recover from malformed XML at the next `<managedObject` and log the byte offset.

**Two-pass import, to control memory:**

1. **Census pass:** count objects per class, list software versions, dates and technologies, and detect which key classes exist.
2. **Load pass:** load key classes by default. The user can tick more. Non-loaded classes stay listed with counts, and the user can load them later from the same file.

Store objects as columnar chunks per class, not as one record per parameter.

Merge several dumps by DN. If the same DN appears twice with different values, keep the newest by header `dateTime`, keep the older value in history, and flag the conflict. If a dump has no date, ask the user which is newer.

## 10.2 Key object classes

Treat this as a seed list. **The census of the user's own dump decides what exists.** Names differ between releases, so never fail when a class is absent.

| Area | Classes |
|---|---|
| Common and hardware | MRBTS, EQM / APEQM, CABINET, SMOD, BBMOD, RMOD, ANTL, ALD, RETU, MNL, LCELL, CHANNELGROUP, CHANNEL, TNL and IP objects |
| 4G | LNBTS, LNCEL, LNCEL_FDD, LNCEL_TDD, SIB, LNADJ, LNADJL, LNREL, IRFIM, LNHOIF, UFFIM, LNHOW, GFIM, LNHOG, REDRT, CAREL, LNADJGNB, LNRELGNBCELL, MODPR, MOPR |
| 5G | NRBTS, NRCELL, NRCELLGRP, NRDU, tracking area object, NRREL, NR and LTE neighbour objects, NR frequency and handover profiles, X2 and Xn objects |
| 3G | RNC, WBTS, WCEL, ADJS, ADJI, ADJG, ADJL, HOPS, HOPI, FMCS, FMCI, WNBTS, WNCEL |

For 3G, the RNC export (RNC/WBTS/WCEL) holds the radio cell parameters, while WNBTS and WNCEL describe the 3G part of an SRAN node. Import both when available and link WBTS to MRBTS as described in Section 11.

## 10.3 Parameter dictionary

`PARAM_DICTIONARY.nokia.json` maps canonical fields to candidates. Each entry has this shape:

```json
{ "field": "lte.zczc", "candidates": [
  { "class": "LNCEL_FDD", "param": "prachCS", "scale": 1, "offset": 0, "enum": null,
    "confidence": "C", "note": "Configuration index, not Ncs. Convert with the Ncs table." } ],
  "releaseFrom": null, "releaseTo": null, "userVerified": false }
```

Confidence: **A** = confirmed by the user on their release. **B** = seen in public material. **C** = expected from practice, must be verified. Ship nothing as A.

| Canonical field | Candidate parameters | Trap to handle |
|---|---|---|
| LTE PCI | `LNCEL.phyCellId` | |
| LTE cell ID | `LNCEL.lcrId`, `LNCEL.eutraCelId` | The `LNCEL-x` instance number is not guaranteed to equal the cell ID |
| LTE TAC | `LNCEL.tac` | |
| LTE EARFCN | `LNCEL_FDD.earfcnDL`, `earfcnUL`, `LNCEL_TDD.earfcn` | In older releases these can sit directly on LNCEL |
| LTE bandwidth | `dlChBw`, `ulChBw`, `chBw` (TDD) | Often stored in 0.1 MHz units |
| LTE root sequence | `rootSeqIndex` | |
| LTE cyclic shift | `prachCS` | **An index (0 to 15), not the Ncs value.** Index 12 means Ncs 119 |
| LTE PRACH time/frequency | `prachConfIndex`, `prachFreqOff`, `prachHsFlag` | Needed to judge real PRACH collisions |
| LTE power | `pMax` | Check scale (0.1 dB is common) |
| LTE thresholds | `threshold1`, `threshold2InterFreq`, `threshold2a`, `threshold3`, `threshold3a`, `a3Offset`, `hysA3Offset`, `a3TimeToTrigger` | RSRP thresholds are normally stored relative to -140 dBm: stored 21 means -119 dBm |
| NR PCI | `NRCELL.physCellId` | |
| NR carrier | `NRCELL.nrarfcn`, `nrarfcnDl`, `nrarfcnUl` | TDD and FDD use different names |
| NR bandwidth | `NRCELL.chBw`, separate DL and UL variants for FDD | Verify enum or MHz |
| NR SSB position | `NRCELL.gscn` | **A special value may mean automatic selection.** Then the SSB frequency is unknown from the dump and rules must not assume it |
| NR root sequence and PRACH | `prachRootSequenceIndex`, `prachConfigurationIndex`, `msg1FrequencyStart` | Root range depends on preamble length |
| NR TAC | `fiveGsTac`, possibly through `trackingAreaDN` | Follow the DN reference |
| NR SSB period and count | `NRCELLGRP.ssBurstSetPeriod`, `numberOfTransmittedSsBlocks` | Cell-to-group mapping is needed |
| gNB ID and length | On NRBTS or MRBTS | Verify class and name |
| NR TDD pattern | Verify | Show as unmapped until confirmed |
| UMTS | `WCEL.PriScrCode`, `UARFCN`, `LAC`, `RAC`, `SAC`, `CId` | Capitalisation varies |
| RET tilt | `RETU` angle parameter | Often in 0.1 degree units |

Provide a **Parameter Resolver** screen. It shows, for each canonical field, which candidate was found, how many cells it covers, sample raw and converted values, and whether they pass a plausibility check. The user can choose another parameter and mark it verified.

## 10.4 Vendor adapter interface

Define it in Phase 3 with Nokia as the only implementation. Phase 8 adds the others without changing the core.

```ts
interface VendorAdapter {
  id: 'nokia' | 'ericsson' | 'huawei' | 'zte';
  formats: string[];
  detect(firstBytes: Uint8Array, fileName: string): { confidence: number, format: string };
  census(source: ByteSource, onProgress, cancel): Promise<Census>;
  load(source: ByteSource, classes: string[], sink: MoSink, onProgress, cancel): Promise<LoadStats>;
  toCanonical(repo: MoRepository, dict: ParamDictionary): AsyncIterable<CanonicalRecord>;
}
```

| Vendor | Formats to plan for | Identity path (VERIFY on real exports) |
|---|---|---|
| Ericsson | 3GPP Bulk CM XML (TS 32.615, root `bulkCmConfigDataFile`) from ENM or OSS-RC, with vendor attributes inside `VsDataContainer` | `SubNetwork / MeContext / ManagedElement / ENodeBFunction / EUtranCellFDD`, `GNBDUFunction / NRCellDU`. LTE PCI = `physicalLayerCellIdGroup × 3 + physicalLayerSubCellId` |
| Huawei | GExport XML, northbound CM XML, CFGMML text | NE name, eNodeB function, local cell ID. Separate gNodeB cell and DU cell objects |
| ZTE | Bulk CM XML in the 3GPP style, plus vendor Excel or XML exports | SubNetwork, ME, function, cell |

# 11. Module 4: Correlation engine

## 11.1 Resolve sites first

1. Group nodes into physical sites by site code. If it is missing, use coordinates within 50 m.
2. Attach each MRBTS from the dump to a site through the CSDB MRBTS ID.
3. Attach legacy WBTS through a CSDB column, an imported lookup table, or a confirmed name match, in that order.
4. List unresolved nodes. Never drop them.

## 11.2 Match cells

| Priority | Key | Confidence |
|---|---|---|
| 1 | MRBTS ID + technology + local cell ID | 1.00 |
| 2 | ECGI, NCGI or UTRAN CGI | 1.00 |
| 3 | eNB or gNB ID + cell ID | 0.98 |
| 4 | Normalised cell name, unique on both sides | 0.95 |
| 5 | MRBTS ID + carrier + PCI or PSC | 0.80, needs review |
| 6 | Fuzzy cell name (0.90 or higher) at the same site | Suggestion only |

Matching is one to one. If two keys disagree, mark it as a **key conflict** and show both candidates.

## 11.3 Outcome buckets

* Matched and consistent
* Matched with discrepancies
* In CSDB only (planned, dismantled, or dump incomplete)
* In dump only (live but missing from the CSDB)
* Key conflict or ambiguous

If the dump contains no object at all for a node, label it "node not in dump scope". Do not report it as missing from the network.

## 11.4 Checks

* **Field differences:** PCI/PSC, TAC/LAC, carrier, bandwidth, cell ID, cell name, state, electrical tilt, cells per sector. Each has a tolerance (for example 0.5 degree for tilt).
* **Hardware path:** cell to LCELL to CHANNEL to antenna port to RMOD. Compare it with the CSDB sector where the data exists.
* **Plausibility:** relation distance, missing near neighbours, and cells on one sector with different azimuths.
* **Swap suspicion (hint only):** the strongest handover neighbours of a sector lie mainly in the direction of another sector at the same site. Requires per-relation handover counts.
* Actions: accept dump value, keep CSDB value, or flag. All are written to the audit log and can be undone. The original import is never altered.

**Site 360** shows one site with all technologies, sectors and cells: physical beside logical values, KPIs, violations, neighbours and history.

# 12. Module 5: Project file

`.rnisproj` is a ZIP written as a stream:

```
manifest.json          schemaVersion, appVersion, created, modified, author, file list, SHA-256 of each part
config/                templates, dictionaries, thresholds, rule profiles, views
csdb/                  source rows and canonical records, by import version
dump/<dumpId>/         metadata, census, columnar class chunks
kpi/<tech>/            columnar chunks by day, catalog version
results/               correlation, clusters, rules, with a hash of the inputs used
audit/log.ndjson
```

* Save, Save As, recent projects, and autosave to IndexedDB every 2 minutes and after each job. Offer recovery after a crash.
* **Full save** includes everything. **Lite save** omits raw dump objects and raw KPI rows but keeps canonical data and results.
* Verify hashes on open. If one part is damaged, open the rest and report the loss.
* Migrate older `schemaVersion` files with tested, one-way steps. Refuse newer versions with a clear message.
* Optional password protection with WebCrypto: AES-256-GCM in chunks with unique nonces, and PBKDF2-SHA-256 with a random salt and at least 600,000 iterations. State clearly that a lost password cannot be recovered.
* Mark results as **stale** when any input or threshold changes after they were computed.

---

# PART D: ANALYSIS

# 13. Module 6: OSS KPI import and analysis

## 13.1 Import

* CSV (streamed, plain or gzip) and XLSX, several files and days, tagged by technology.
* Reuse the Schema Learner to find the time column, object key, granularity, and KPI or counter columns.
* Support wide layout (one column per KPI) and long layout (KPI name and value). Handle percentages stored as 0 to 1 or 0 to 100, and confirm the choice with the user.
* Ask for the time zone. Show duplicates, gaps, and the share of KPI rows that matched a network cell. **List unmatched rows. Never drop them silently.**
* Missing is not zero. Keep `null`, and keep "0 attempts" separate from "no data".

## 13.2 KPI catalog

Each entry has: ID, name, technology, family, formula, numerator, denominator, unit, direction, good/warning/bad thresholds, minimum samples, weight, aggregation method and reference.

**Ratios are recomputed from summed counters.** Never average percentages. If only a ratio was imported, weight it by attempts. If no attempts exist, use a simple mean and label it "unweighted".

Use 3GPP measurement names as neutral placeholders and let the user bind them to vendor counters or imported KPI columns. **Do not ship vendor counter IDs from memory.** Leave the binding empty until the user maps it.

| Tech | KPI | Neutral formula |
|---|---|---|
| LTE | RRC setup success rate | `100 × RRC.ConnEstabSucc / RRC.ConnEstabAtt` |
| LTE | E-RAB setup success rate | `100 × ERAB.EstabInitSuccNbr / ERAB.EstabInitAttNbr` |
| LTE | S1 signalling success rate | `100 × S1SIG.ConnEstabSucc / S1SIG.ConnEstabAtt` |
| LTE | E-RAB drop rate | abnormal releases / all releases |
| LTE | Handover success rate, by type | successes / attempts |
| LTE | PRB utilisation, throughput, CQI, RSSI per PRB, availability | Direct or derived |
| LTE | VoLTE setup, drop and packet loss | QCI 1 variants |
| NR SA | PDU session setup success rate | `100 × SM.PDUSessionSetupSucc / SM.PDUSessionSetupReq` |
| NR SA | RRC setup success rate, handover success rate | successes / attempts |
| NR | UE throughput | `DRB.UEThpDl`, `DRB.UEThpUl` |
| NR | PRB utilisation | `RRU.PrbTotDl`, `RRU.PrbTotUl` |
| NR NSA | SgNB addition success, abnormal release, PSCell change | Vendor counters |
| UMTS | RRC and RAB setup, CS and PS drop, soft and inter-frequency handover, RTWP | Vendor counters |

Confirm measurement names against TS 32.425 and TS 28.552 when writing the catalog. In EN-DC, RRC setup is measured on the LTE side, so do not report NR RRC success for NSA-only cells.

Starting thresholds, labelled "engineering default, not 3GPP", all editable:

| KPI | Good | Warning | Bad | Minimum samples |
|---|---|---|---|---|
| LTE RRC setup SR | 99.5% or higher | 98.5 to 99.5% | below 98.5% | 100 attempts |
| LTE E-RAB setup SR | 99.5% or higher | 98.5 to 99.5% | below 98.5% | 100 attempts |
| LTE E-RAB drop rate | 0.3% or lower | 0.3 to 1.0% | above 1.0% | 100 releases |
| LTE intra-frequency HOSR | 98.5% or higher | 97 to 98.5% | below 97% | 100 attempts |
| NR SgNB addition SR | 98.5% or higher | 97 to 98.5% | below 97% | 100 attempts |
| NR abnormal release rate | 0.5% or lower | 0.5 to 1.5% | above 1.5% | 100 releases |
| DL PRB utilisation, busy hour | 70% or lower | 70 to 85% | above 85% | none |
| Cell availability | 99.9% or higher | 99 to 99.9% | below 99% | none |

## 13.3 Aggregation

* Time: hour, day, week, cell busy hour, network busy hour, custom range. Space: cell, sector, site, cluster, region, carrier layer, technology.
* Exclude planned maintenance windows if the user supplies them.
* Percentages are never summed. Percentiles are never averaged across cells.

## 13.4 Degradation detection

A cell and KPI pair is **degraded** when it has enough samples and meets at least one enabled detector:

1. **Absolute:** worse than the bad threshold.
2. **Relative:** worse than its own baseline by X% (same weekday and hour, median of the previous 4 weeks, or the best available period).
3. **Statistical:** robust z-score above 3, using median and MAD, with a floor on MAD to avoid false alarms on flat series.

**Persistence** (degraded in at least N of the last M periods, default 3 of 7 days) separates *chronic*, *new*, *intermittent* and *recovered*. For low-volume ratios, use the Wilson interval so 1 failure in 3 attempts is not reported as a 33% failure rate.

## 13.5 Worst Cell Score

Rank by user impact as well as percentage.

```
severity_k = 0 at or better than Good, 0.5 at Bad, rising linearly to 1.0 at Critical
impact_k   = min(1, log10(1 + F_k) / log10(1 + P95_k))
WCS        = 100 × Σ(w_k × severity_k × impact_k) / Σ(w_k)      over KPIs with valid data
```

* `F_k` is the failure count. For KPIs without failures (throughput, PRB, interference), use affected users or traffic volume.
* `P95_k` is the 95th percentile of `F_k` across cells of that technology. If it is 0, set impact to 0.
* `Critical` is an extra configurable threshold per KPI.
* Show each KPI's contribution. If the available weight is under 50%, mark the score "partial data" and list it separately.
* Provide Top-N overall and per KPI, per technology, with Pareto charts and chronic and new filters.

# 14. Spatial classification: cell, site or area?

This answers R9. **Cluster sites, not cells.** Three degraded cells on one site share one coordinate, so clustering cells with a minimum of 3 points would report every fully degraded site as an "area".

1. Reduce degraded cells to one point per physical site.
2. Run DBSCAN on site points, with a minimum of 3 sites. Default radius: 1.5 × the median distance to the third-nearest site for that density class, limited to between 0.5 and 8 km. The user can override it.
3. For each cluster, compute the convex hull, buffered by 200 m, and the **degraded share**: degraded sites ÷ all sites with KPI data inside the hull. In a dense network, a cluster with 3 degraded sites among 40 healthy ones is not an area problem.
4. Classify in this order:

| Class | Default test | What to check first |
|---|---|---|
| **Layer-wide** | At least 30% of a carrier layer degraded on the same KPI, in at least 3 separate clusters or regions | Software, feature or parameter rollout |
| **Area** | Cluster of 3 or more sites with a degraded share of at least 40% | Transport, core, power, external interference, TDD sync, area parameters |
| **Small group** | Two neighbouring sites, or a cluster below the degraded share test | Mutual interference, neighbours, shared transport hop |
| **Single site** | At least 2 sectors, or at least 2 technologies, degraded on one site | Site hardware, power, transport, GPS or sync |
| **Single sector** | Several carriers on one sector | Antenna, feeder, RET, obstruction, sector swap |
| **Single cell** | One cell only | Cell parameters, PCI or RSI, neighbours, radio module |

For each group, report sites, cells, dominant KPI, onset time, common factors (TAC, carrier, software version, RNC, transport hub if known) with their share inside and outside the group, and a suggested check list. Flag simultaneous onset (within one hour).

# 15. Module 7: Planning rule engine

## 15.1 What counts as a violation

Not every planning rule is a 3GPP requirement. Label every rule with its **basis**, so the report stays defensible in front of a customer:

| Basis | Meaning | Example |
|---|---|---|
| **S** Standard limit | A value outside a range or raster defined by 3GPP | PCI above 503 in LTE |
| **D** Derived from the standard | Legal values, but the specified physics creates a conflict | PCI mod 3 clash |
| **E** Engineering practice | Planning guidance | Missing neighbour |
| **O** Operator or vendor policy | Golden values and vendor limits | Threshold templates |

## 15.2 Rule contract

```js
{
  id: 'LTE-PCI-002', version: 1, tech: '4G', category: 'PCI', basis: 'D',
  severity: 'critical', title: 'PCI collision', reference: 'TS 36.211 clause 6.11',
  scope: 'pair', requires: ['lte.pci', 'lte.earfcnDl', 'site.lat', 'site.lon'],
  params: { maxDistanceKm: 5 },
  evaluate(ctx) { /* pure function, returns Violation[] */ },
  kpiImpact: ['LTE_RRC_SR', 'LTE_HOSR', 'LTE_ERAB_DROP'],
  recommendation: '...'
}
```

* Each rule returns `PASS`, `VIOLATION`, `NOT_APPLICABLE` or `NOT_EVALUATED` with a reason. The summary shows coverage: "evaluated on 4,812 of 5,000 cells, 188 without root sequence".
* Two neighbour contexts, always labelled: **configured** (relations in the dump) and **geometric** (co-channel cells near each other that face each other).
* **Geometric neighbour:** same technology and SSB or DL carrier, within `min(maxDistance, 3 × local inter-site distance)`, and each cell inside the other's main lobe (beamwidth / 2 + 30 degrees). Omni and indoor cells need distance only, with a separate indoor limit.
* Severity rises when the pair is configured as neighbours, close, and facing each other.
* Group repeated symmetric pairs into one finding.
* Rule profiles (for example "Operator golden rules") can be saved, imported, exported and compared.
* Accepted exceptions need a reason and expiry date. They stay visible in the report.

## 15.3 LTE rule pack

| ID | Basis | Check | Logic | Reference |
|---|---|---|---|---|
| LTE-PCI-001 | S | PCI range | 0 to 503 | 36.211 cl. 6.11 |
| LTE-PCI-002 | D | PCI collision | Same PCI and carrier on neighbours | 36.211 cl. 6.11 |
| LTE-PCI-003 | D | PCI confusion | One cell has two or more neighbours with the same PCI and carrier | 36.300 |
| LTE-PCI-004 | D | PCI mod 3 | Same PSS on co-sited or facing cells. Also CRS overlap for 2 or more ports in time-aligned cells | 36.211 cl. 6.10.1, 6.11.1 |
| LTE-PCI-005 | D | PCI mod 6 | CRS frequency shift clash for 1-port cells | 36.211 cl. 6.10.1.2 |
| LTE-PCI-006 | D | UL DMRS group | Compare the effective sequence group, `(PCI mod 30 + delta_ss) mod 30`, not only PCI mod 30. Not applicable when group hopping separates the cells | 36.211 cl. 5.5.1.3 |
| LTE-RSI-001 | S | Root sequence range | 0 to 837 (formats 0 to 3), 0 to 137 (format 4) | 36.211 cl. 5.7.2 |
| LTE-RSI-002 | D | Root sequence overlap | Compare all roots each cell uses (Section 15.7), modulo 838. Real conflict only if PRACH time and frequency resources also overlap | 36.211 cl. 5.7.2 |
| LTE-RSI-003 | D | Ncs against cell range | Supported radius must cover the planned or measured radius | 36.211 Table 5.7.2-2 |
| LTE-RSI-004 | D | High-speed flag | Neighbours mix restricted and unrestricted sets. The simple root count is invalid for the restricted set, so use its own formula or return `NOT_EVALUATED` | 36.211 cl. 5.7.2 |
| LTE-TAC-001 | E | TAC consistency | Cells at one site with different TACs, and isolated TAC islands | 23.401 |
| LTE-ID-001 | S | Identity | eNB ID up to 1,048,575 for macro (20 bits), cell ID 0 to 255, unique ECI per PLMN | 36.413 |
| LTE-FRQ-001 | S | EARFCN and bandwidth | EARFCN in band, carrier edges in band, bandwidth allowed for the band | 36.101 Tables 5.7.3-1, 5.6.1-1 |
| LTE-FRQ-002 | D | Carrier overlap | Co-sited carriers whose spectrum partially overlaps | 36.101 |
| LTE-TDD-001 | D | TDD alignment | Neighbours on the same or adjacent TDD carrier use different UL/DL or special subframe settings | 36.211 cl. 4.2 |
| LTE-NBR-001 | E | Missing neighbour | Strong geometric neighbour with no relation. Skip if ANR is active and handover counts show no demand | Practice |
| LTE-NBR-002 | E | One-way relation | A to B exists, B to A does not | Practice |
| LTE-NBR-003 | E | Far relation | Distance above the limit for the band and area | Practice |
| LTE-NBR-004 | O | Relation count | None, or above the vendor limit | Vendor |
| LTE-NBR-005 | D | Stale external data | PCI, TAC or carrier stored for the target differs from the target's real configuration | Practice |
| LTE-NBR-006 | E | Handover blocked | Strong neighbour with handover not allowed or blacklisted | Practice |
| LTE-MOB-001 | S/O | A3 offset, hysteresis, time to trigger | Legal values (S). Effective margin outside the policy range (O) | 36.331 cl. 5.5.4.4 |
| LTE-MOB-002 | E | Offset symmetry | Sum of cell individual offsets A to B and B to A outside the limit | 36.331 |
| LTE-MOB-003 | D | A1 and A2 order | **The A1 stop threshold must be at or above the A2 start threshold.** Otherwise measurements start and stop in a loop or never stop | 36.331 cl. 5.5.4.2, 5.5.4.3 |
| LTE-MOB-004 | D | Coverage threshold order | Blind redirect < A5 threshold 1 < A2 inter-frequency start <= A1 stop | 36.331, vendor guide |
| LTE-MOB-005 | E | A5 pair | Target threshold 2 not lower than serving threshold 1, unless a load or priority policy explains it | 36.331 cl. 5.5.4.6 |
| LTE-IDL-001 | S/O | Reselection | Legal ranges (qRxLevMin -140 to -44 dBm), threshold consistency | 36.304, 36.331 |
| LTE-IDL-002 | D | Priority conflict | Two cells give contradictory priorities for the same carriers and cause reselection loops | 36.304 cl. 5.2.4 |
| LTE-PWR-001 | O | Power consistency | Unequal power between sectors of one site and carrier, or above radio module capability | 36.104, vendor |
| LTE-PHY-001 | E | Overshooting | Timing advance 95th percentile above X × local inter-site distance. Without TA data, use far relations with real handover traffic and mark it a hint | Practice |

## 15.4 NR rule pack

| ID | Basis | Check | Logic | Reference |
|---|---|---|---|---|
| NR-PCI-001 | S | PCI range | 0 to 1007 | 38.211 cl. 7.4.2.1 |
| NR-PCI-002 | D | PCI collision | Same PCI and SSB frequency on neighbours | 38.211 cl. 7.4.2 |
| NR-PCI-003 | D | PCI confusion | Two or more neighbours with the same PCI and SSB frequency | 38.300 |
| NR-PCI-004 | D | PCI mod 3 | Same PSS on co-sited or facing cells with the same SSB frequency | 38.211 cl. 7.4.2.2 |
| NR-PCI-005 | D | PCI mod 4 | Same **PBCH DM-RS** frequency shift. Low severity by default. This does not apply to PDSCH DM-RS, whose position does not depend on PCI | 38.211 cl. 7.4.3.1 |
| NR-PCI-006 | D | UL sequence group | Compare **effective** IDs mod 30 for PUCCH, SRS and transform-precoded PUSCH. PCI is only the default when no specific ID is configured | 38.211 cl. 6.3.2.2, 6.4.1 |
| NR-RSI-001 | S | Root sequence range | 0 to 837 (length 839), 0 to 137 (length 139). Use the matching table for lengths 571 and 1151 | 38.211 cl. 6.3.3.1 |
| NR-RSI-002 | D | Root sequence overlap | As LTE, with the correct modulo, plus PRACH time and frequency overlap | 38.211 cl. 6.3.3.1 |
| NR-RSI-003 | D | Ncs against cell range | Use the subcarrier spacing and sequence length of the format | 38.211 Tables 6.3.3.1-5 to -7 |
| NR-FRQ-001 | S | Carrier raster | NR-ARFCN allowed for band and raster step. Channel edges in band | 38.104 cl. 5.4.2 |
| NR-FRQ-002 | S | Bandwidth and SCS | Combination allowed for the band | 38.104 Table 5.3.5-1 |
| NR-FRQ-003 | S | SSB raster | GSCN allowed for the band and step, for SA cells and any cell used for initial access. For NSA-only cells, off-raster SSB is information, not a violation | 38.104 Table 5.4.3.3-1 |
| NR-FRQ-004 | D | SSB inside carrier | The 20 SSB resource blocks lie inside the carrier | 38.104 cl. 5.4.3 |
| NR-FRQ-005 | E | SSB consistency | Cells on one carrier layer in one area use different SSB frequencies, which turns intra-frequency measurement into inter-frequency | 38.300 |
| NR-TDD-001 | D | TDD pattern | Neighbours on the same or adjacent carrier use different pattern, special slot or frame offset | 38.213 cl. 11.1, 38.331 |
| NR-TDD-002 | D | LTE and NR TDD coexistence | UL/DL overlap between co-area LTE TDD and NR TDD carriers in the same or adjacent spectrum | Practice, regulator sync framework |
| NR-ID-001 | S | gNB ID and NCI | ID length 22 to 32 bits, value fits, local ID fits in the remaining bits, NCI unique per PLMN | 38.413 |
| NR-ID-002 | O | gNB ID length policy | Mixed lengths in the network | Operator |
| NR-TAC-001 | S/E | 5GS TAC | 24-bit range (S), site consistency and islands (E) | 23.003, 23.501 |
| NR-SSB-001 | S | SSB period | 5, 10, 20, 40, 80 or 160 ms | 38.331 |
| NR-SSB-002 | E | SSB period and beam set | Neighbours on one layer differ, or measurement windows do not cover the SSB burst | 38.331 |
| NR-BWP-001 | S | BWP | BWP lies inside the carrier and uses an allowed SCS | 38.211 cl. 4.4.5 |
| NR-NBR-001 to 006 | E | Neighbours | Missing, one-way, far, count, stale external data, handover blocked | Practice |
| NR-MOB-001 | S/O | Event parameters | A3, A5 and time-to-trigger legal values and policy window | 38.331 cl. 5.5.4 |
| NR-MOB-002 | D | A1 and A2 order | As LTE-MOB-003 | 38.331 cl. 5.5.4.2, 5.5.4.3 |
| NR-PWR-001 | O | Power consistency | Between sectors of one site and carrier | 38.104, vendor |

## 15.5 EN-DC and UMTS packs

| ID | Basis | Check | Logic | Reference |
|---|---|---|---|---|
| ENDC-001 | E | Anchor missing | NSA NR cell with no LTE anchor relation from co-sited or overlapping cells | 37.340 |
| ENDC-002 | D | NR PCI confusion at the anchor | One LTE cell has two or more NR neighbours with the same PCI and SSB frequency | 37.340 |
| ENDC-003 | D | Stale NR data on LTE | NR PCI, SSB frequency or cell ID stored at the LTE side differs from the NR cell | Practice |
| ENDC-004 | O | B1 threshold | NR addition threshold outside policy, or inconsistent between anchors in one cluster | 36.331 cl. 5.5.4.7 |
| ENDC-005 | E | Release and add loop | NR release threshold not lower than the addition threshold | 38.331, 36.331 |
| ENDC-006 | E | Azimuth deviation | NR and anchor sector differ by more than 30 degrees | Practice |
| UMTS-PSC-001 | S | PSC range | 0 to 511 | 25.213 |
| UMTS-PSC-002 | D | PSC collision or confusion | Same PSC and UARFCN on neighbours or on two neighbours of one cell | 25.331 |
| UMTS-FRQ-001 | S | UARFCN | Valid for the band | 25.104 |
| UMTS-LAC-001 | E | LAC and RAC consistency | Site mix and islands | Practice |
| UMTS-NBR-001 | S/E | Neighbour lists | More than 32 intra, inter or GSM entries (S). Missing or one-way (E) | 25.331 |

## 15.6 Band tables

Create `BAND_TABLES.json` from the 3GPP specifications: TS 36.101 for LTE, TS 38.104 for NR and TS 25.104 for UMTS. Record specification version, table and extraction date for each row. **Do not fill gaps from memory.** If a source is not reachable during the build, mark the row `unverified`, and rules that need it return `NOT_EVALUATED`.

Seed values for NR, taken from a published copy of TS 38.101-1 (recheck against the current release):

| Band | DL NR-ARFCN range (step) | SSB SCS | GSCN range (step) |
|---|---|---|---|
| n1 | 422000 to 434000 (20) | 15 kHz | 5279 to 5419 (1) |
| n3 | 361000 to 376000 (20) | 15 kHz | 4517 to 4693 (1) |
| n7 | 524000 to 538000 (20) | 15 kHz | 6554 to 6718 (1) |
| n8 | 185000 to 192000 (20) | 15 kHz | 2318 to 2395 (1) |
| n20 | 158200 to 164200 (20) | 15 kHz | 1982 to 2047 (1) |
| n28 | 151600 to 160600 (20) | 15 kHz | 1901 to 2002 (1) |
| n40 | 460000 to 480000 (20) | 30 kHz | 5762 to 5989 (1) |
| n41 | 499200 to 537999 (3), 499200 to 537996 (6) | 15 / 30 kHz | 6246 to 6717 (3) / 6252 to 6714 (3) |
| n77 | 620000 to 680000 (1 or 2) | 30 kHz | 7711 to 8329 (1) |
| n78 | 620000 to 653333 (1), 620000 to 653332 (2) | 30 kHz | 7711 to 8051 (1) |
| n79 | 693334 to 733333 (1), 693334 to 733332 (2) | 30 kHz | Take from the specification: more than one raster applies |

Rasters were extended in later releases, so the tables must accept several entries per band.

Seed values for LTE downlink (`F_DL_low`, `N_Offs_DL`, range):

| Band | F_DL_low MHz | N_Offs_DL | N_DL range |
|---|---|---|---|
| 1 | 2110 | 0 | 0 to 599 |
| 3 | 1805 | 1200 | 1200 to 1949 |
| 7 | 2620 | 2750 | 2750 to 3449 |
| 8 | 925 | 3450 | 3450 to 3799 |
| 20 | 791 | 6150 | 6150 to 6449 |
| 28 | 758 | 9210 | 9210 to 9659 |
| 38 | 2570 | 37750 | 37750 to 38249 |
| 40 | 2300 | 38650 | 38650 to 39649 |
| 41 | 2496 | 39650 | 39650 to 41589 |
| 42 | 3400 | 41590 | 41590 to 43589 |

## 15.7 PRACH mathematics

```
preamblesPerRoot = floor(L / Ncs)          when Ncs > 0
                 = 1                       when Ncs = 0
rootsNeeded      = ceil(64 / preamblesPerRoot)
rootsUsed        = { (RSI + i) mod M : i = 0 .. rootsNeeded − 1 }
                   L = 839: M = 838        L = 139: M = 138
maxRadiusKm      = ((Ncs − guard) × T_seq / L − delaySpread) / 6.671
                   T_seq = 800 µs for L = 839 at 1.25 kHz
                   guard = 2 samples and delaySpread = 5.2 µs by default, both editable
```

These hold for the **unrestricted** set. The logical root index wraps around, so ranges near the end overlap with index 0. Compare sets of roots, not only start indexes.

Ncs by zero correlation zone index, L = 839 at 1.25 kHz, unrestricted:

| Index | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Ncs | 0 | 13 | 15 | 18 | 22 | 26 | 32 | 38 | 46 | 59 | 76 | 93 | 119 | 167 | 279 | 419 |
| Roots | 64 | 1 | 2 | 2 | 2 | 2 | 3 | 3 | 4 | 5 | 6 | 8 | 10 | 13 | 22 | 32 |
| Max radius km | n/a | 0.79 | 1.08 | 1.51 | 2.08 | 2.65 | 3.51 | 4.37 | 5.51 | 7.37 | 9.80 | 12.23 | 15.94 | 22.80 | 38.81 | 58.82 |

The preamble format also limits the radius. Report the smaller of the two limits. Take the NR short-sequence table (L = 139) from TS 38.211 Table 6.3.3.1-7.

## 15.8 Linking violations to KPI degradation

For each rule X and KPI K, build a 2 × 2 table of cells: with and without X, degraded and not degraded on K.

```
lift = P(X | degraded on K) / P(X | all evaluated cells)
```

* Count only cells where the rule was evaluated **and** the KPI had enough samples.
* Show lift with the four counts, a confidence interval, and Fisher's exact test, with Benjamini-Hochberg correction across all pairs. Hide results with fewer than 5 cells in the "violation and degraded" group.
* Compare like with like: allow stratification by carrier, area type and load.
* Mark a violation as **probable contributor** only if the KPI is in its `kpiImpact` list, the cell or a first-tier neighbour carries it, and the KPI is degraded.
* Where dump history exists, compare KPIs before and after a parameter change. This is stronger evidence than lift.

Diagnostic patterns to ship as editable hints:

| KPI pattern | Look for |
|---|---|
| Low handover success to one target | PCI confusion, stale external data, one-way relation, blocked handover |
| Low RRC or random access success with normal load | Root sequence overlap, Ncs too small, uplink interference |
| Low RRC success with high PRB or user load | Capacity, admission limits |
| High UL noise over several neighbouring sites | External interference, TDD misalignment, PIM if one site or band only |
| High drop rate with high timing advance | Overshooting, missing neighbour |
| Low CQI with normal RSRP and low load | PCI mod 3 or pilot overlap, overlapping coverage |
| Low SgNB addition success | Anchor relation, NR PCI confusion, B1 threshold, X2 or Xn state |
| Availability drop on many sites at once | Transport or power |

---

# PART E: GOOGLE EARTH EXPORT AND MAP

# 16. Module 8: Geometry and KML/KMZ

## 16.1 Target viewer

| Viewer | Support |
|---|---|
| **Google Earth Pro (desktop)** | Primary target. Full feature set. |
| **Google Earth on web and mobile** | Secondary "Web-safe" export profile. Google's published import guide lists no support for screen overlays and limits one import to 10,000 features (20,000 per project). |

In the Web-safe profile, replace the screen legend with a legend placemark and a folder name containing the class ranges, drop `TimeSpan` and `Region`, and split the export by area so no file exceeds the feature limit. Show the expected feature count and file size before export and warn when a limit is exceeded. Keep the limits in config, because Google may change them.

## 16.2 Sector geometry

* Use the geodesic destination formula with a mean earth radius of 6,371,008.8 m. At these distances the spherical error is negligible.
* Sector shapes span the beamwidth (default 65 degrees) with an arc point every 5 degrees. Omni and indoor cells are circles.
* **Multi-carrier default is ring mode.** Each carrier on a sector is its own ring segment, so all are visible and clickable. Wedges that share an apex always overlap, so plain wedges are allowed only when one carrier per sector is shown.
* Ring order: low bands outside, high bands inside. Order is fixed across the network, and empty slots stay empty so the same ring always means the same layer.
* Default outer radius: 400 m urban, 800 m suburban, 1,500 m rural. **Adaptive radius:** 45% of the distance to the nearest site, limited to 80 to 1,500 m.
* The shape is a symbol, not predicted coverage. Say so in the legend.
* Several technologies on one sector: choose rings per technology group, or separate folders the user can toggle.
* Polygons: `longitude,latitude,altitude` order, closed ring, counterclockwise. Use `clampToGround`, or a small relative altitude step per ring if surfaces flicker.

## 16.3 Document structure

```
Document: RNIS / <project> / <period>
  Styles (shared, one per class; StyleMap for highlight)
  ScreenOverlay: legend            ScreenOverlay: title block
  Folder: Sites                    by region and cluster
  Folder: 2G / 3G / 4G / 5G        one subfolder per band and carrier
  Folder: KPI <name> <period>
      Top N worst cells            thick outline, numbered 1..N
      Bad | Warning | Good | No data
  Folder: Problem areas            hull polygon + centre pin with summary, by class (Section 14)
  Folder: Rule violations          per rule, lines between offending pairs
  Folder: Neighbours               optional, for selected cells
  Folder: Database issues          CSDB only, dump only, key conflicts
```

* One placemark per cell with a `MultiGeometry` (polygon plus label point), so shape and label share one balloon and the feature count stays low.
* Balloon: site, cell, physical values, logical values, KPI with class and sample count, score, violations and data sources. Simple HTML table with inline styles and no scripts. Also write `ExtendedData`.
* No per-placemark styles. Use shared `styleUrl`.
* KML colour is `aabbggrr`. Default fill opacity about 70%.
* "No data" is grey and "not enough samples" is hatched or outlined. Neither may look like "Good".
* Optional `TimeSpan` per day for animation. Warn that it multiplies the feature count.
* For large exports, tile into nested KML files inside the KMZ, loaded by `NetworkLink` with `Region` and `Lod`.

## 16.4 Thematic classes and legend

* Class methods: catalog thresholds (default), quantiles, equal interval, Jenks.
* Palettes: traffic light, a colour-blind-safe alternative, sequential, diverging. Worst cells also differ by outline and number, not only colour.
* Legend PNG from canvas at 2× resolution: KPI, period, technology, class colours with ranges **and cell counts**, threshold source, aggregation, and the Top-N list (rank, cell, value, samples). If N exceeds 15, show the first 15 and refer to the folder.
* Position by fractions: bottom-left legend, top-left title.

## 16.5 Packaging and options

* KMZ: `doc.kml` at the root, `files/` for images. Write it as a stream. Also offer plain KML. Plain KML cannot carry the legend image reliably, so include the legend as a placemark.
* Scope: whole network, region, cluster, current filter, lasso, pasted site list. Options: technologies, bands, layers, KPI, period, Top-N, label template, radius mode, viewer profile, split rule.
* Escape all text for XML and strip illegal control characters. Validate against the OGC KML 2.2 schema in the test suite and run a light structural check at run time.

## 16.6 Internal map

A canvas map with pan, zoom, hover, click to Site 360, lasso, ruler, search and neighbour lines. No online tiles. The user can load an offline GeoJSON boundary or coastline file. It uses the **same geometry and class code as the KML export**, so both always look the same.

---

# PART F: USER INTERFACE

# 17. GUI specification

## 17.1 Design direction

A professional engineering console: dense but calm, map and data first. System fonts, tabular numerals for figures, light and dark themes, neutral greys with one configurable accent colour. Colour is reserved for status and data. Do not use vendor or operator logos or branding. Support 1366 × 768 and wider. Meet WCAG 2.1 AA contrast and full keyboard use.

## 17.2 Layout

* **Top bar:** project and save state, global search (Ctrl+K), technology filter, period, theme, settings.
* **Left sidebar:** data sources with status, network tree, saved views, exports.
* **Workspace:** tabs. **Right panel:** details of the selection. **Bottom tray:** running jobs and log.
* Filters are global. A cell selected in a grid is highlighted on the map and in charts.

## 17.3 Views

| View | Must contain |
|---|---|
| Home | Guided steps for a new user (CSDB, dump, KPI, analyse, export), headline counts, data quality, top problem areas |
| Import wizard | Files, technology, sheet and header, mapping, validation, commit |
| Inventory | Virtualised grid: column chooser, filters, grouping, conditional format, copy, Excel export |
| Dump explorer | Class tree, parameter grid, distribution, outliers against the majority value, compare two dumps, Parameter Resolver |
| Correlation | Outcome buckets, difference grid, accept, keep, flag |
| KPI analytics | Trends, Top-N, Pareto, distribution, hour-by-day heatmap, before and after |
| Problem areas | Section 14 groups with map, common factors and check list |
| Rule audit | Profile, run, coverage, results by category, pair drill-down, KPI link, exceptions |
| Map | Layers, theme, lasso, ruler, neighbours |
| Site 360 | Polar sector diagram, cell cards, KPIs, violations, neighbours, history |
| Export centre | KMZ/KML, Excel reports, CSV |
| Settings | Every config file through an editor with validation and reset |
| Help | User guide, rule reference, self-test, demo project, about |

Every view has a designed empty, loading, partial-data and error state. Empty states say what to import next. Destructive actions ask for confirmation. Mapping and correction actions support undo and redo.

## 17.4 Primary workflow to optimise

From the thematic map: click a red area, see "Area: 6 sites, HOSR, started Tuesday 14:00", open the cells ranked by score, see the violations linked to that KPI, open one PCI pair on the map, read the evidence and recommendation, then export the area as KMZ and Excel. **No more than 6 clicks.** Test this path end to end.

# 18. Expression language

Used for derived columns, KPI formulas and custom rules. Write a tokenizer, a parser to an AST, and an interpreter. Never use `eval` or `new Function`.

```
expr    := or ;             or   := and { "OR" and } ;      and := not { "AND" not } ;
not     := [ "NOT" ] cmp ;  cmp  := add [ ("="|"!="|"<"|"<="|">"|">=") add ] ;
add     := mul { ("+"|"-"|"&") mul } ;                      mul := unary { ("*"|"/") unary } ;
unary   := [ "-" ] primary ;
primary := number | string | field | func "(" [ expr { "," expr } ] ")" | "(" expr ")" ;
field   := "[" text "]" | identifier { "." identifier } ;
```

* Functions: `SUM AVG MIN MAX COUNT PCTL DIV IF ISNULL COALESCE ABS ROUND LOG10 LEFT RIGHT MID LEN UPPER TRIM CONCAT SPLIT REGEX LOOKUP TONUMBER`.
* Null propagates. Division by zero returns null, never 0 or Infinity.
* Limit expression length, depth and run time. Run `REGEX` in a worker with a timeout, because a bad pattern can hang the page.
* Errors show the position and a plain message.

---

# PART G: QUALITY

# 19. Reports

Excel reports: network audit (summary, one sheet per category, coverage, exceptions), worst cells, correlation differences, problem areas, neighbour proposals. Each has a cover sheet with project, period, inputs, thresholds and tool version.

**Prevent spreadsheet formula injection:** write imported text as string cells, and in CSV prefix values starting with `=`, `+`, `-` or `@` unless they are valid numbers.

The tool proposes changes in a report. It **does not generate configuration files for loading into a live network** in this release.

# 20. Performance and scale

| | Tier A (must pass) | Tier B (stretch) |
|---|---|---|
| Sites / cells | 5,000 / 60,000 | 50,000 / 300,000 |
| Dump, uncompressed | 1 GB | 3 GB |
| KPI rows | 10 million | 50 million |
| CSDB import | 20 s | 60 s |
| 1 GB dump, key classes | 4 min | 3 min |
| Full rule run | 45 s | 2 min |
| KMZ export, all cells | 30 s | 90 s |
| Peak memory | 1.5 GB | 2.5 GB |

* Reference machine: 8-core laptop, 16 GB RAM, current Chrome. Record the real test machine with every result.
* Report measured numbers. If a budget is missed, say by how much and why. Never claim an unmeasured result.
* Pool size: `min(6, hardwareConcurrency − 1)`, at least 1. Fewer workers for memory-heavy jobs.
* KPI data: one `Float32Array` chunk per KPI and day, with counters as `Float64Array` so large sums stay exact. Load only the chunks needed.
* Write IndexedDB in large binary chunks, not one record per row.
* Use a spatial index for all neighbour work. No all-pairs loops.

# 21. Security and privacy

1. CSP in a meta tag: `default-src 'none'; script-src 'sha256-...' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'`. Adjust only if the spike proves it necessary, and record why.
2. Insert imported text with `textContent`. Escape separately for HTML, XML, CSV and Excel.
3. Treat every imported file as hostile: limits on archive expansion, XML depth, attribute length and cell length. Block `__proto__`, `constructor` and `prototype` as keys, and use `Map` or null-prototype objects.
4. **Anonymiser:** exports a structurally identical copy of a CSDB, dump or KPI file with consistent fake names and IDs and shifted coordinates. State that a layout can still reveal a network, so the user should review it before sharing.
5. The About dialog states that data stays on the machine and that project files are unencrypted unless a password is set.

# 22. Data quality

Score each source from 0 to 100 for completeness, validity, uniqueness and consistency. Always show the reasons behind the score. Each analysis states the share of data it could use, for example "Based on 92% of cells: 5% have no KPI, 3% have no coordinates".

# 23. Demo data and fault injection

## 23.1 Generator

Built into Help, seeded and reproducible. Default: 500 sites around 25.2048, 55.2708, on a jittered grid with urban and suburban density, 3 sectors, 2G, 3G, LTE 800/1800/2600 and NR n78, one Nokia-style RAML file per technology (3G, 4G, 5G), CSDB files per technology, and 14 days of hourly KPIs with a realistic daily pattern. Use invented operator, site and cell names. Include some sites with two MRBTS and some legacy WBTS.

Produce a **clean** network that passes all rules, and a **faulty** one with a machine-readable list of what was injected.

## 23.2 Header styles

Five CSDB styles: clean English, heavy abbreviations, multi-row merged headers, one row per site with repeated sector columns, and misleading headers with DMS coordinates. **Keep two more styles out of development** and use them only for the final accuracy test, so the learner is not measured on what it was tuned on.

## 23.3 Injected faults

At least 3 of each: PCI collision, confusion and mod 3; root overlap including wrap-around at 837; Ncs too small; missing, one-way, far and stale neighbours; A1 below A2; TDD mismatch; invalid GSCN; EN-DC anchor missing; NR PCI confusion at the anchor; TAC island; swapped lat/lon; blank azimuth; wrong azimuth; each correlation bucket; one degraded cell, one sector, one site, one area of 6 sites, one layer-wide issue; and one healthy dense area with 3 scattered bad sites that must **not** be classed as an area.

# 24. Tests

## 24.1 Golden values

These were calculated independently of the code. The implementation must match them.

| Test | Input | Expected |
|---|---|---|
| ECI | eNB 123456, cell 11 | 31604747 |
| NCI | gNB 123456, length 22, cell 1 | 2022703105 |
| NCI | gNB 123456, length 24, cell 1 | 505675777 |
| UTRAN cell ID | RNC 301, CId 12345 | 19738681 |
| EARFCN | 1300 / 6300 / 2850 | B3 1815.0 / B20 806.0 / B7 2630.0 MHz |
| NR-ARFCN | 428000 | 2140.000 MHz |
| NR-ARFCN | 518598 | 2592.990 MHz |
| NR-ARFCN | 636666 | 3549.990 MHz |
| NR-ARFCN | 2079167 | 28000.080 MHz |
| GSCN | 5279 | 2112.05 MHz, SSB ARFCN 422410 |
| GSCN | 6312 | 2524.95 MHz, SSB ARFCN 504990 |
| GSCN | 7711 | 3305.28 MHz, SSB ARFCN 620352 |
| GSCN | 7880 | 3548.64 MHz, SSB ARFCN 636576 |
| Roots needed | L 839, Ncs 13 / 46 / 119 / 0 | 1 / 4 / 10 / 64 |
| Roots needed | L 139, Ncs 13 / 46 | 7 / 22 |
| Root wrap | RSI 834, 10 roots | 834, 835, 836, 837, 0, 1, 2, 3, 4, 5 |
| Threshold | Stored RSRP 21, offset -140 | -119 dBm |
| KML colour | `#C92A2A`, alpha byte `b3` | `b32a2ac9` |
| DMS | 25°12'17.28"N | 25.2048 |
| Destination | 25.2048, 55.2708, azimuth 0, 400 m | 25.2083973, 55.2708000 |
| Destination | same, azimuth 90 | 25.2047999, 55.2747758 |
| Destination | same, azimuth 240 | 25.2030013, 55.2673569 |
| WCS | KPI 1: w 3, severity 0.8, F 250, P95 1000. KPI 2: w 2, severity 0.3, F 40, P95 400 | 45.82 |
| Lift | X on 30 of 100 degraded cells and 60 of 1,000 cells overall | 5.0 |

## 24.2 Suites

* **Unit** for all pure functions. **Property tests** for parsers: the same XML cut at random byte positions gives the same result.
* **Integration:** generate, import, correlate, analyse, export and reopen.
* **End to end:** Playwright opens `dist/RNIS.html` from `file://` with the network disabled and any request treated as a failure.
* **KML:** schema validation, ring closure, coordinate order, and every `styleUrl` resolves.
* **Hostile input:** truncated XML, ZIP bomb, entity expansion, script in a cell name, formula in a site name, prototype keys.
* **Self-test in the app** runs the golden values and shows pass or fail.

# 25. Definition of done

* [ ] Opens from `file://` in Chrome and Edge with zero network requests
* [ ] Imports CSDB files for all technologies. Mapping accuracy is at least 95% on the development styles and at least 90% on the two held-out styles, with **no wrong mapping auto-accepted** for site ID, MRBTS ID, latitude, longitude or azimuth
* [ ] A saved template is applied on re-import
* [ ] Dumps parse as streams. The Parameter Resolver shows coverage. All correlation buckets match the injected truth
* [ ] KMZ opens in Google Earth Pro with technologies, sectors and carriers all visible and separately clickable, with working balloons
* [ ] Thematic KMZ shows classes, legend with counts, numbered worst cells and good cells
* [ ] Every injected case in Section 14 is classified correctly, including the false-area case
* [ ] The rule engine finds 100% of injected faults **and reports zero S and D findings on the clean network**
* [ ] Rules with missing inputs report `NOT_EVALUATED`
* [ ] A project saves, reopens identically, and passes its integrity check
* [ ] Tier A budgets are measured and recorded. All long jobs can be cancelled
* [ ] All documentation is delivered: README, USER_GUIDE, RULES_REFERENCE, CHANGELOG, THIRD_PARTY_NOTICES

---

# PART H: WORKING WITH CLAUDE

# 26. CLAUDE.md

Create this file in the project root during Phase 0:

```markdown
# RNIS working rules
- Spec: docs/SPEC.md. Read only the sections named in the current phase prompt.
- At session start read docs/PROGRESS.md and docs/DECISIONS.md. At session end update both.
- Edit /src only. Build: npm run build. Test: npm test. E2E: npm run e2e.
- Run-time code makes no network calls. Heavy work runs in workers.
- Never invent vendor parameter names, counter IDs, units or 3GPP table values. Mark VERIFY.
- Missing inputs give NOT_EVALUATED, never PASS.
- Write the failing test first for calculations, parsers and rules.
- Never weaken, skip or delete a test to make it pass. Report the failure.
- A phase is complete only when its gate commands were run. Paste the real output.
- Do not start the next phase. Stop at the gate and wait.
- No real operator data in the repository, tests or logs.
```

# 27. Kickoff prompt

```text
Read docs/SPEC.md in full. You are the lead engineer for RNIS as described there.

In this first session:
1. Tell me, in no more than 15 lines, how you understand the product and the three biggest technical risks.
2. List any contradiction or gap you find in the spec and propose a resolution for each.
3. Ask me the Owner Inputs from Section 3 in one message. If I do not answer an item, use its default and record it in docs/DECISIONS.md.
4. Then carry out Phase 0 only, and stop at its gate.
```

# 28. Phase prompts

Paste one at a time. Each phase must keep earlier tests green. Every phase ends with the same report: what was built, the gate output, measured performance, known gaps, and items marked VERIFY.

## Phase 0: Spike and skeleton

```text
Implement Phase 0. Read Sections 4, 5, 6, 12, 17.1, 17.2, 21, 26.

First the spike: from file:// in Chromium, prove Blob workers, IndexedDB, DecompressionStream (gzip and deflate-raw), streaming save, WebCrypto and the CSP. Record results in docs/SPIKE_RESULTS.md. If something fails, propose the alternative before continuing.

Then build: repository, build script, offline check, CLAUDE.md, message bus with progress and cancel, worker pool, repository API, project create/save/open with hashes, app shell with themes, job tray and log, expression language, and the self-test runner.

Gate: npm test and npm run e2e pass. dist/RNIS.html opens from file:// with zero requests. An empty project saves and reopens. A dummy 10-second worker job shows progress and cancels within 2 seconds while the UI stays responsive.
```

## Phase 1: CSDB import and Schema Learner

```text
Implement Phase 1. Read Sections 7, 8, 9, 17.3, 18, 22, 23.1, 23.2, 24.1.

Build the CSDB part of the demo generator first, then import, header detection, learner, mapping screen, templates, validation report, normalisers, version diff and the Inventory grid.

Gate: identifier, coordinate and frequency golden values pass. Mapping accuracy meets Section 25 on the development styles. Re-import applies the template and shows a correct diff. The 60,000-cell import is timed.
```

## Phase 2: Geometry, map and KMZ

```text
Implement Phase 2. Read Section 16, and 17.3 for Map, Site 360 and Export centre.

Build geodesy, ring geometry, adaptive radius, shared map and KML rendering, KML/KMZ writer, balloons, labels, folders, both viewer profiles, export options, the canvas map and the polar diagram.

Gate: KML passes schema validation. Geodesy golden values pass. Give me three KMZ files (small, full demo, web-safe) and a manual checklist for Google Earth Pro. Wait for my visual confirmation.
```

## Phase 3: Nokia dump and correlation

```text
Implement Phase 3. Read Sections 7, 10, 11, 23.3.

Build the RAML demo generator, streaming tokenizer, archive reader, two-pass import, DN references, parameter dictionary, Parameter Resolver, Dump explorer, VendorAdapter with the Nokia implementation, site resolver, cell matcher, difference checks, actions with audit log, and Site 360 updates.

Gate: random-chunk property tests pass. All buckets match the injected truth. Multi-MRBTS sites and legacy WBTS resolve correctly. Time and peak memory for a generated 1 GB dump are reported.
```

## Phase 4: KPI engine, problem areas and thematic maps

```text
Implement Phase 4. Read Sections 13, 14, 16.4, 17.3.

Build KPI import, catalog and binding screen, aggregation, detectors, Worst Cell Score, analytics view, spatial classification, Problem areas view, thematic map, legend and thematic KMZ.

Gate: ratio-from-counters, WCS and null-handling tests pass. Every injected spatial case is classified correctly, including the false-area case. Give me the thematic KMZ with legend, Top-N and problem areas to check in Google Earth Pro.
```

## Phase 5: Rule engine and LTE pack

```text
Implement Phase 5. Read Sections 15.1, 15.2, 15.3, 15.6, 15.7, 19, 23.3.

Build the engine, configured and geometric neighbour contexts, spatial index, coverage reporting, profiles, exceptions, the full LTE pack, band tables with provenance, the Rule audit view, the violation KML layer and the Excel report.

Gate: 100% of injected LTE faults found. Zero S and D findings on the clean network. PRACH golden values pass. Rules with removed inputs return NOT_EVALUATED.
```

## Phase 6: NR, EN-DC, UMTS and KPI link

```text
Implement Phase 6. Read Sections 15.4, 15.5, 15.6, 15.8, 17.4.

Build the NR, EN-DC and UMTS packs, the violation-to-KPI analysis, diagnostic hints, neighbour proposals, and the end-to-end primary workflow.

Gate: 100% of injected faults found, clean network clean. Lift golden value and statistics tests pass. The primary workflow is completed in 6 clicks or fewer by an automated test.
```

## Phase 7: Hardening and documentation

```text
Implement Phase 7. Read Sections 19 to 25.

Tune performance, add hostile-input tests, crash recovery, project encryption, anonymiser, accessibility, keyboard shortcuts, and all documentation. Run the held-out header styles once and report the result honestly.

Gate: every line of Section 25 with evidence, or a clear statement of what is not met.
```

## Phase 8: Multi-vendor

```text
Implement Phase 8. Read Section 10.4.

Add Ericsson, then Huawei, then ZTE adapters, each with census, dictionary, synthetic fixture and tests. Mixed-vendor projects must correlate, including neighbour relations between vendors. Do not change the core model without asking.

Gate: each adapter passes the same contract test suite as Nokia. All unconfirmed parameter names are listed as VERIFY.
```

# 29. When something is wrong

Use this prompt instead of describing the symptom loosely:

```text
Defect in RNIS <version>.
Steps: <what I did>. Expected: <...>. Actual: <...>. Log export: <attach, anonymised>.
Reproduce it with a failing test using synthetic data. Explain the cause in two or three sentences. Fix it with the smallest change. Run the full suite and show the output.
```

---

# Appendix A: References

Check the current release before you extract tables.

| Topic | Source |
|---|---|
| LTE physical channels, PCI, PRACH | 3GPP TS 36.211 |
| LTE RRC, idle mode, bands | TS 36.331, 36.304, 36.101, 36.104 |
| NR physical channels, PCI, PRACH, SSB | TS 38.211, 38.213 |
| NR RRC, idle mode, bands and rasters | TS 38.331, 38.304, 38.104, 38.101-1, 38.101-2 |
| Architecture and identities | TS 23.003, 23.401, 23.501, 36.300, 38.300, 37.340, 36.413, 38.413 |
| UMTS | TS 25.104, 25.213, 25.331 |
| Performance measurements and KPIs | TS 32.425, 32.450, 32.451, 28.552, 28.554 |
| Bulk CM XML | TS 32.615 |
| 3GPP archive | https://www.3gpp.org/ftp/Specs/ |
| ETSI copies of 3GPP specifications | https://www.etsi.org/standards |
| KML reference | https://developers.google.com/kml/documentation/kmlreference |
| Google Earth web KML limits | https://support.google.com/earth/community-guide/307322063/google-earth-kml-import-guide |
| SheetJS security advisory | https://cdn.sheetjs.com/advisories/CVE-2024-22363.html |
| Public Nokia RAML parsers, for structure only (check licences before reusing code) | https://github.com/bodastage/boda-nokiacmdataparser, https://github.com/paulmataruso/nokia-xml-explorer |

Vendor parameter and counter reference guides sit behind customer portals. Use the edition that matches your network release, under your own access rights, to confirm every item marked VERIFY.

# Appendix B: Main corrections from version 1

| Version 1 | Version 2 | Why |
|---|---|---|
| A2 start must be above A1 stop | A1 stop at or above A2 start | The original order was reversed and would have flagged correct networks |
| Event B1 at TS 36.331 clause 5.5.4.15 | Clause 5.5.4.7 | Wrong clause |
| PCI mod 4 affects PDSCH DM-RS | PBCH DM-RS only | PDSCH DM-RS position does not depend on PCI |
| Site key = MRBTS ID | Physical site holds one or more nodes. MRBTS stays the lookup key | Sites can have several MRBTS |
| DBSCAN on cells, minimum 3 | DBSCAN on sites, plus degraded share | One 3-sector site would have been called an area |
| Blank azimuth = omni | Blank = missing | Would hide database errors |
| Wedges with staggered radius "do not overlap" | Ring segments | Wedges with a common apex always overlap |
| `prachCS` listed as a root sequence field | Separate index, converted to Ncs | Different parameter with a different meaning |
| JSZip for large files, SheetJS unversioned | Native streams, SheetJS 0.20.2 or later | Memory limits and known vulnerabilities |
| Online map toggle that relaxes the CSP | Removed | A meta policy cannot be changed at run time, and the tool must be offline |
| Optional `/src`, assistant prints full files | Modular source and build script are mandatory | A single file with embedded libraries is too large to generate reliably |
| Fault detection measured by recall only | Recall plus zero S and D false findings on a clean network | A tool that flags everything would have passed |
| No status for missing data | `NOT_EVALUATED` and coverage | Missing data looked like compliance |
