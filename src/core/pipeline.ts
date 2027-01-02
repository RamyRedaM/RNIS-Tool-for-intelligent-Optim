import type { RnisConfig, KpiCatalogEntry } from '../config/defaults';
import { correlateCells } from '../correlate/correlator';
import { buildParamResolver, extractDumpEntities, mergeManagedObjects } from '../dump/nokiaRaml';
import { analyzeKpis, type KpiOptions } from '../kpi/kpiEngine';
import { classifyProblemAreas } from '../kpi/spatialCluster';
import { haversineMeters } from '../geo/geodesy';
import { earfcnToFreqMHz, gscnToFreqMHz, nrArfcnCandidateBands, nrArfcnToFreqMHz } from '../model/bands';
import { bandwidthReader } from '../learn/learner';
import { bandOfText, checkCoordinateBounds, computeEci, computeNciString, computeUtranCellId, isBlankValue, normalizeAzimuth, normalizeId, normalizeNodeId, normalizeState, normalizeTilt, parseCoordinate, techOfBand, techOfText } from '../model/identifiers';
import type { Cell, CorrelationRecord, DataQualityScore, DumpMetadata, Issue, KpiSeriesPoint, LteParams, ManagedObject, NrParams, ProjectState, Site, SiteType, Tech, UmtsParams } from '../model/types';
import { activeExceptionFor, computeRuleKpiLinks, countFindings, evaluateRules } from '../rules/engine';
import { evaluateExpression, exprFields } from './expr';
import { uid } from './security';

/**
 * The analysis pipeline as pure functions: files in, project out.
 * The browser runs these in a worker and the tests run them directly, so both use identical code.
 */

export type Progress = (done: number, total: number, note: string) => void;
const quiet: Progress = () => {};

// ---------------------------------------------------------------------------------------------
// CSDB
// ---------------------------------------------------------------------------------------------

export interface CsdbStage {
  fileName: string;
  sheetName?: string;
  headers: string[];
  dataRows: string[][];
  /** Excel row number of the first data row, for traceability. */
  firstDataRow: number;
  /** For split site rows: which source row each cell row came from. */
  rowIndex?: number[];
  /** column index -> canonical field */
  mapping: Record<number, string>;
  tech: Tech | 'Mixed';
  flipTilt?: boolean;
  /** What the data check corrected before the import, one sentence per checkpoint. */
  cleaned?: string[];
}

export interface ImportReport { added: number; updated: number; skipped: number; moved: number; grouped: number; issues: Issue[]; quality: DataQualityScore }

const SECTOR_SUFFIX = /[_\s-]?(?:s|sec|sector)?[_\s-]?([1-9])$/i;

/** Turn one row per site with AZ_1, AZ_2, AZ_3 into one row per sector. */
export function unpivotWideRows(headers: string[], rows: string[][]): { headers: string[]; rows: string[][]; rowIndex: number[]; sectors: number } | null {
  const stems = new Map<string, Map<number, number>>();
  headers.forEach((h, i) => {
    const m = SECTOR_SUFFIX.exec(h.trim());
    if (!m || !/[_\s-](?:s|sec|sector)?[_\s-]?[1-9]$/i.test(h.trim())) return;
    const stem = h.trim().slice(0, m.index).trim();
    if (!stem) return;
    const s = stems.get(stem) ?? new Map<number, number>();
    s.set(Number(m[1]), i);
    stems.set(stem, s);
  });
  const groups = [...stems.entries()].filter(([, cols]) => cols.size >= 2);
  if (groups.length < 2) return null;
  const sectorNos = [...new Set(groups.flatMap(([, c]) => [...c.keys()]))].sort((a, b) => a - b);
  const used = new Set(groups.flatMap(([, c]) => [...c.values()]));
  const fixed = headers.map((_, i) => i).filter(i => !used.has(i));
  const outHeaders = [...fixed.map(i => headers[i]), 'Sector ID', ...groups.map(([stem]) => stem)];
  const outRows: string[][] = [];
  const rowIndex: number[] = [];
  rows.forEach((r, src) => { for (const n of sectorNos) {
    const vals = groups.map(([, c]) => (c.has(n) ? String(r[c.get(n)!] ?? '').trim() : ''));
    if (vals.every(v => v === '')) continue; // this site has fewer sectors
    outRows.push([...fixed.map(i => r[i] ?? ''), String(n), ...vals]);
    rowIndex.push(src);
  } });
  return { headers: outHeaders, rows: outRows, rowIndex, sectors: sectorNos.length };
}

export const parseTech = techOfText;

function parseSiteType(raw: string): { siteType: SiteType; isIndoor: boolean } {
  const s = raw.toLowerCase();
  if (/ibs|indoor|in-building|\bdas\b/.test(s)) return { siteType: 'IBS', isIndoor: true };
  if (/small|pico|femto/.test(s)) return { siteType: 'small', isIndoor: false };
  if (/micro/.test(s)) return { siteType: 'micro', isIndoor: false };
  if (/\bcow\b|mobile|temporary/.test(s)) return { siteType: 'COW', isIndoor: false };
  return { siteType: 'macro', isIndoor: false };
}

/** The channel number proves the band. The text of the file is used when there is none, in one spelling per band. */
function bandLabel(raw: string, tech: Tech, carrier: number | null, config: RnisConfig): string {
  const text = raw.trim(), named = bandOfText(text, tech);
  let fromCarrier: string | undefined;
  if (carrier !== null) {
    if (tech === '4G') fromCarrier = earfcnToFreqMHz(carrier, config.bands.lte)?.band;
    if (tech === '5G') fromCarrier = nrArfcnCandidateBands(carrier, config.bands.nr).map(b => b.band).join('/') || undefined;
    if (tech === '2G') fromCarrier = carrier >= 512 && carrier <= 885 ? 'DCS1800' : carrier <= 124 || (carrier >= 975 && carrier <= 1023) ? 'GSM900' : undefined;
    if (tech === '3G') fromCarrier = config.bands.umts.find(b => carrier >= b.uarfcnDlMin && carrier <= b.uarfcnDlMax)?.band;
  }
  // Several 5G bands overlap, so there the name is more precise
  return (tech === '5G' ? named ?? fromCarrier : fromCarrier ?? named) ?? (text || 'Unknown');
}

/** ABC-1234 and ABCL1234 are one place: same number, same letters except the mark of the technology. */
function sameSiteNumber(a: string, b: string): boolean {
  const cut = (s: string) => /^([A-Z]*)[-_ ]?0*(\d{2,})([A-Z]?)$/.exec(s.toUpperCase());
  const x = cut(a), y = cut(b);
  if (!x || !y || x[2] !== y[2] || x[3] !== y[3]) return false;
  const letters = (s: string) => s.replace(/(NR|LTE|[GULNX])$/, '');
  return x[1] === y[1] || letters(x[1]) === letters(y[1]) || x[1] === letters(y[1]) || y[1] === letters(x[1]);
}

/** Problems that must be fixed on the mapping screen before a commit makes sense. */
export function checkMapping(mapping: Record<number, string>, headers: string[]): { blocking: string[]; warnings: string[] } {
  const blocking: string[] = [], warnings: string[] = [];
  const by = new Map<string, string[]>();
  for (const [i, f] of Object.entries(mapping)) if (f) by.set(f, [...(by.get(f) ?? []), headers[Number(i)]]);
  for (const [f, hs] of by) if (hs.length > 1) blocking.push(`${hs.join(' and ')} are both mapped to ${f}. Keep one.`);
  if (!by.has('siteCode') && !by.has('cellName') && !by.has('mrbtsId')) blocking.push('Map at least a site ID, MRBTS ID or cell name.');
  if (!by.has('lat') || !by.has('lon')) warnings.push('Latitude or longitude is not mapped, so these cells will not appear on the map.');
  if (!by.has('azimuthDeg')) warnings.push('Azimuth is not mapped, so facing-cell checks cannot run.');
  if (!by.has('mrbtsId') && !by.has('enbId') && !by.has('gnbId') && !by.has('wbtsId') && !by.has('rncId') && !by.has('eci')) warnings.push('No node ID is mapped, so matching with the dump relies on cell names.');
  return { blocking, warnings };
}

const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '')) as Partial<T>;

export function importCsdb(project: ProjectState, stage: CsdbStage, config: RnisConfig, progress: Progress = quiet): { project: ProjectState; report: ImportReport } {
  const col = new Map<string, number>();
  for (const [i, f] of Object.entries(stage.mapping)) if (f) col.set(f, Number(i));
  const issues: Issue[] = (stage.cleaned ?? []).map(message => ({ severity: 'info', code: 'DATA_CHECK', message: `${stage.fileName}: ${message}`, source: { file: stage.fileName, sheet: stage.sheetName } }));
  const bad = { coord: 0, azimuth: 0, value: 0, dup: 0 };
  const note = (row: number, code: string, message: string, value?: string) => {
    if (issues.length < 500) issues.push({ severity: 'warn', code, message, source: { file: stage.fileName, sheet: stage.sheetName, row }, value });
  };

  const sites = project.sites.map(s => ({ ...s, nodes: [...s.nodes] }));
  const nodes = [...project.nodes];
  const sectors = [...project.sectors];
  const cells = [...project.cells];
  const siteByCode = new Map(sites.flatMap(s => [s.siteCode, ...(s.aliases ?? [])].map(code => [code.toUpperCase(), s] as const)));
  // Databases often use another code per technology for the same place
  const groupM = config.ruleParams.siteGroupDistanceM ?? 0;
  const tile = (v: number) => Math.floor(v / 0.005);
  const byTile = new Map<string, Site[]>();
  const place = (s: Site) => { if (s.lat === null || s.lon === null) return; const k = `${tile(s.lat)}|${tile(s.lon)}`; const a = byTile.get(k); if (a) a.push(s); else byTile.set(k, [s]); };
  const techsAt = new Map<string, Set<Tech>>();
  for (const c of cells) { const t = techsAt.get(c.siteKey); if (t) t.add(c.tech); else techsAt.set(c.siteKey, new Set([c.tech])); }
  if (groupM > 0) sites.forEach(place);
  const findPlace = (code: string, lat: number, lon: number, tech: Tech, indoor: boolean): Site | undefined => {
    const near: { s: Site; d: number }[] = [];
    const reach = Math.min(4, Math.ceil(groupM / 500));
    for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) for (const s of byTile.get(`${tile(lat) + a}|${tile(lon) + b}`) ?? []) {
      const d = haversineMeters(lat, lon, s.lat!, s.lon!);
      if (d <= groupM && !techsAt.get(s.siteKey)?.has(tech)) near.push({ s, d });
    }
    const named = near.filter(x => [x.s.siteCode, ...(x.s.aliases ?? [])].some(k => sameSiteNumber(k, code))).sort((a, b) => a.d - b.d)[0];
    if (named) return named.s;
    const exact = near.filter(x => x.d <= 5 && (x.s.siteType === 'IBS') === indoor);
    return exact.length === 1 ? exact[0].s : undefined;
  };
  let grouped = 0;
  const siteByMrbts = new Map(sites.flatMap(s => s.nodes.filter(n => n.mrbtsId).map(n => [n.mrbtsId!, s] as const)));
  const nodeKeys = new Set(nodes.map(n => n.nodeKey));
  const sectorIdx = new Map(sectors.map((s, i) => [s.sectorKey, i]));
  const cellIdx = new Map(cells.map((c, i) => [c.cellKey, i]));
  const seenThisFile = new Set<string>();
  let added = 0, updated = 0, skipped = 0, moved = 0;
  const importVersion = project.sources.filter(s => s.type === 'csdb').length + 1;

  const text = (row: string[], f: string): string => { const i = col.get(f); const v = i === undefined ? '' : String(row[i] ?? '').trim(); return isBlankValue(v) ? '' : v; };
  const rowTech = (row: string[]): Tech => {
    const said = techOfText(text(row, 'tech'));
    if (said || stage.tech !== 'Mixed') return said ?? (stage.tech as Tech);
    const ch = Number(text(row, 'earfcnDl') || NaN);
    return techOfBand(text(row, 'band')) ?? techOfText(text(row, 'band')) ?? (ch > 100000 || text(row, 'ssbArfcn') ? '5G' : null) ?? techOfText(text(row, 'cellName')) ?? '4G';
  };
  const bwValues = new Map<Tech, string[]>();
  if (col.has('dlBwMHz')) for (const row of stage.dataRows) { const v = text(row, 'dlBwMHz'); if (v) { const t = rowTech(row), a = bwValues.get(t); if (a) a.push(v); else bwValues.set(t, [v]); } }
  const bwRead = new Map([...bwValues].map(([t, v]) => [t, bandwidthReader(v, t).read]));

  stage.dataRows.forEach((row, r) => {
    if (r % 2000 === 0) progress(r, stage.dataRows.length, `Reading ${stage.fileName}`);
    const rowNo = stage.firstDataRow + (stage.rowIndex?.[r] ?? r);
    const val = (f: string): string => text(row, f);
    const numOf = (f: string, integer = false): number | null => {
      const v = val(f);
      if (v === '') return null;
      const n = Number(v.replace(/\s*(?:m|mtr|meters?|metres?|km|deg|degrees?|°|dbm?)$/i, '').replace(/^(-?\d+),(\d+)$/, '$1.$2'));
      if (!Number.isFinite(n) || (integer && !Number.isInteger(n))) { bad.value++; note(rowNo, 'BAD_NUMBER', `${f}: "${v}" is not a valid ${integer ? 'whole ' : ''}number.`, v); return null; }
      return n;
    };

    const tech = rowTech(row);
    const mrbtsId = normalizeNodeId(val('mrbtsId'));
    const wbtsId = normalizeNodeId(val('wbtsId'));
    // A global cell ID holds the node and the cell: eNB x 256 + cell, or RNC x 65536 + cell
    const global = val('eci').split(/[^\d]+/).filter(Boolean), gid = global.length === 1 ? Number(global[0]) : NaN;
    const enbId = normalizeNodeId(val('enbId')) || (tech === '4G' && gid > 255 && gid < 2 ** 28 ? String(Math.floor(gid / 256)) : tech === '4G' && global.length >= 4 ? global[global.length - 2] : '');
    const gnbId = normalizeNodeId(val('gnbId'));
    const ownRnc = normalizeNodeId(val('rncId')) || (tech === '3G' && gid > 65535 ? String(Math.floor(gid / 65536)) : '');
    const nameRaw = val('cellName');
    const known = mrbtsId ? siteByMrbts.get(mrbtsId) : undefined;
    const siteCode = normalizeId(val('siteCode')) || known?.siteCode || mrbtsId || wbtsId || enbId || gnbId || nameRaw;
    if (!siteCode) { skipped++; note(rowNo, 'NO_IDENTITY', 'Row has no site, node or cell identity and was skipped.'); return; }

    const nodeId = mrbtsId || (tech === '3G' ? wbtsId : '') || (tech === '5G' ? gnbId : enbId) || wbtsId;
    const lat = parseCoordinate(val('lat')), lon = parseCoordinate(val('lon'));
    const hasCoord = lat !== null && lon !== null;
    const chk = checkCoordinateBounds(lat, lon, config.countryBounds);
    const legal = hasCoord && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
    if (!chk.valid && (col.has('lat') || col.has('lon'))) { bad.coord++; note(rowNo, 'COORDINATE', `${siteCode}: ${chk.issue}.`, `${val('lat')}, ${val('lon')}`); }
    const type = parseSiteType(val('siteType'));

    let site = siteByCode.get(siteCode.toUpperCase());
    if (!site && groupM > 0 && legal) {
      site = findPlace(siteCode, lat, lon, tech, type.isIndoor);
      if (site) { site.aliases = [...(site.aliases ?? []), siteCode]; siteByCode.set(siteCode.toUpperCase(), site); grouped++; }
    }
    const isAlias = Boolean(site) && site!.siteCode.toUpperCase() !== siteCode.toUpperCase();
    if (!site) {
      site = {
        siteKey: `SITE:${siteCode}`, siteCode, siteName: val('siteName') || siteCode, lat: legal ? lat : null, lon: legal ? lon : null,
        region: val('region'), cluster: val('cluster'), city: val('city'), siteType: type.siteType, nodes: [],
        swapSuggested: chk.swapSuggested, coordIssue: col.has('lat') ? chk.issue : undefined,
      };
      sites.push(site);
      siteByCode.set(siteCode.toUpperCase(), site);
      if (groupM > 0) place(site);
    } else if (isAlias) {
      // Another code of a known place. It adds information, but does not move or rename the place
      for (const f of ['region', 'cluster', 'city'] as const) if (!site[f] && val(f)) site[f] = val(f);
    } else {
      // A newer file updates the site. Blank values never erase existing data.
      if (legal) {
        if (site.lat !== null && site.lon !== null && !seenThisFile.has(`S|${site.siteKey}`) && (Math.abs(site.lat - lat) > 1e-4 || Math.abs(site.lon - lon) > 1e-4)) { moved++; note(rowNo, 'SITE_MOVED', `${siteCode} moved from ${site.lat}, ${site.lon} to ${lat}, ${lon}.`); }
        if (!seenThisFile.has(`S|${site.siteKey}`) || site.lat === null) { site.lat = lat; site.lon = lon; site.swapSuggested = chk.swapSuggested; site.coordIssue = chk.issue; }
      }
      for (const f of ['siteName', 'region', 'cluster', 'city'] as const) if (val(f)) site[f] = val(f);
      if (val('siteType')) site.siteType = type.siteType;
    }
    seenThisFile.add(`S|${site.siteKey}`);
    const techs = techsAt.get(site.siteKey);
    if (techs) techs.add(tech); else techsAt.set(site.siteKey, new Set([tech]));

    const nodeKey = `NODE:${tech === '3G' && wbtsId && !mrbtsId ? `WBTS_${wbtsId}` : nodeId || siteCode}`;
    if (nodeId) {
      const ref = site.nodes.find(n => n.nodeKey === nodeKey);
      if (!ref) site.nodes.push({ nodeKey, mrbtsId: mrbtsId || undefined, wbtsId: wbtsId || undefined, techs: [tech] });
      else if (!ref.techs.includes(tech)) ref.techs = [...ref.techs, tech];
      if (mrbtsId) siteByMrbts.set(mrbtsId, site);
      if (!nodeKeys.has(nodeKey)) { nodeKeys.add(nodeKey); nodes.push({ nodeKey, siteKey: site.siteKey, vendor: 'nokia', mrbtsId: mrbtsId || undefined, wbtsId: wbtsId || undefined, enbId: enbId || undefined, gnbId: gnbId || undefined, techs: [tech], source: 'csdb' }); }
    }

    const az = normalizeAzimuth(val('azimuthDeg').replace(/\s*(?:°|deg|degrees?)$/i, ''), config.azimuthDeclinationDeg);
    if (az.missing && col.has('azimuthDeg') && !type.isIndoor) { bad.azimuth++; note(rowNo, 'AZIMUTH', `${nameRaw || siteCode}: ${az.issue}.`, val('azimuthDeg')); }

    const sectorId = val('sectorId').replace(/^(?:sector|sec|s)[-_ ]?(?=\w)/i, '') || /(?:^|[_-])(?:s|sec)?([1-9])$/i.exec(nameRaw)?.[1] || (az.azimuthDeg !== null ? `A${Math.round(az.azimuthDeg / 15) * 15 % 360}` : '1');
    const cellName = nameRaw || `${siteCode}_${tech}_${val('band') || val('carrierLabel') || 'C'}_${sectorId}`;
    const carrier = numOf('earfcnDl', true);
    const ssbRaw = tech === '5G' ? numOf('ssbArfcn', true) : null;
    const ssbGscn = ssbRaw !== null && ssbRaw >= 2 && ssbRaw <= 26639 ? ssbRaw : null;
    const ssbArfcn = ssbGscn !== null ? gscnToFreqMHz(ssbGscn)?.ssbArfcn ?? null : ssbRaw;
    const ownCell = normalizeNodeId(val('localCellId')) || (tech === '4G' && gid > 255 && gid < 2 ** 28 ? String(gid % 256) : tech === '4G' && global.length >= 4 ? global[global.length - 1] : tech === '3G' && gid > 65535 ? String(gid % 65536) : '');
    const lcr = ownCell || (nameRaw ? `N:${nameRaw}` : `${val('band') || carrier || 'C'}-${sectorId}`);
    const pci = numOf('pci', true);
    const rsi = numOf('rsi', true), zczc = numOf('zczc', true);
    const bwText = val('dlBwMHz'), bw = bwText ? bwRead.get(tech)!(bwText) : null;
    if (bwText && bw === null) { bad.value++; note(rowNo, 'BAD_NUMBER', `dlBwMHz: "${bwText}" is not a bandwidth.`, bwText); }
    // Above 60 the value can only be in tenths of a dBm
    const dbm = (f: string) => { const v = numOf(f); return v !== null && v > 60 ? v / 10 : v; };
    const pMax = dbm('pMaxDbm'), cpich = dbm('cpichDbm');
    const tac = normalizeId(val('tac')) || null;
    // Kilometres. Values above 120 can only be metres.
    const km = (f: string) => { const v = numOf(f); return v === null ? null : v > 120 ? v / 1000 : v; };
    const plannedRadiusKm = km('plannedRadiusKm'), taP95Km = km('taP95Km');
    const band = bandLabel(val('band'), tech, carrier ?? ssbArfcn, config);
    let cellKey = `${tech}:${nodeId || siteCode}:${lcr}`;
    // The same cell number under two RNCs is two cells, for example while a site is being moved
    const first = tech === '3G' && ownRnc ? cells[cellIdx.get(cellKey) ?? -1] : undefined;
    let duplicateOf: string | undefined;
    if (first?.umts?.rncId && first.umts.rncId !== ownRnc && (cellIdx.has(`${cellKey}@RNC-${ownRnc}`) || seenThisFile.has(`C|${cellKey}`))) { duplicateOf = cellKey; cellKey = `${cellKey}@RNC-${ownRnc}`; }

    const sectorKey = `${site.siteKey}:S${sectorId}`;
    const beam = numOf('beamwidthDeg') || 65;
    const sector = { sectorKey, siteKey: site.siteKey, sectorId, azimuthDeg: az.azimuthDeg, isOmni: az.isOmni, isIndoor: type.isIndoor, beamwidthDeg: beam, groupingMethod: (val('sectorId') ? 'explicit' : nameRaw ? 'suffix' : 'azimuth') as 'explicit' | 'suffix' | 'azimuth' };
    const si = sectorIdx.get(sectorKey);
    if (si === undefined) { sectorIdx.set(sectorKey, sectors.length); sectors.push(sector); } else if (az.azimuthDeg !== null) sectors[si] = sector;

    const eci = enbId || mrbtsId ? computeEci(enbId || mrbtsId, lcr) : NaN;
    const lte: LteParams | undefined = tech === '4G' ? { pci, earfcnDl: carrier, dlFreqMHz: carrier !== null ? earfcnToFreqMHz(carrier, config.bands.lte)?.freqMHz ?? null : null, tac, rsi, zczc, dlBwMHz: bw, pMaxDbm: pMax, plannedRadiusKm, enbId: enbId || mrbtsId || undefined, eci: Number.isFinite(eci) ? String(eci) : undefined } : undefined;
    const nr: NrParams | undefined = tech === '5G' ? { pci, arfcnDl: carrier, dlFreqMHz: carrier !== null ? nrArfcnToFreqMHz(carrier) : null, tac, rsi, zczc, bwMHz: bw, pMaxDbm: pMax, plannedRadiusKm, gnbId: gnbId || mrbtsId || undefined, ssbArfcn, gscn: ssbGscn ?? undefined, nci: Number.isFinite(gid) ? String(gid) : undefined } : undefined;
    const rncId = ownRnc;
    const ucid = rncId ? computeUtranCellId(rncId, lcr) : NaN;
    const umts: UmtsParams | undefined = tech === '3G' ? { psc: pci, uarfcnDl: carrier, lac: tac, cid: /^\d+$/.test(lcr) ? lcr : undefined, rncId: rncId || undefined, utranCellId: Number.isFinite(ucid) ? String(ucid) : undefined, cpichDbm: cpich } : undefined;

    // BSIC is written as NCC and BCC, for example 25 or 2-5
    const bsic = /^([0-7])\D?([0-7])$/.exec(val('bsic').padStart(val('bsic') ? 2 : 0, '0'));
    if (tech === '2G' && val('bsic') && !bsic) { bad.value++; note(rowNo, 'BAD_NUMBER', `bsic: "${val('bsic')}" is not a valid BSIC (two digits from 0 to 7).`, val('bsic')); }
    const gsm: Cell['gsm'] = tech === '2G' ? { bcch: carrier, bsicNcc: bsic ? +bsic[1] : null, bsicBcc: bsic ? +bsic[2] : null, lac: tac, ci: /^\d+$/.test(lcr) ? lcr : null, bscId: rncId || undefined, band } : undefined;

    const next: Cell = {
      cellKey, duplicateOf, nodeKey, siteKey: site.siteKey, sectorKey, tech, cellName, localCellId: ownCell, band, carrierLabel: val('carrierLabel') || band,
      adminState: normalizeState(val('adminState')), operState: 'Unknown', plmnList: [], azimuthDeg: az.azimuthDeg, isOmni: az.isOmni, isIndoor: type.isIndoor, beamwidthDeg: beam,
      mechTiltDeg: normalizeTilt(val('mechTiltDeg'), stage.flipTilt), elecTiltDeg: normalizeTilt(val('elecTiltDeg'), stage.flipTilt), totalTiltDeg: normalizeTilt(val('totalTiltDeg'), stage.flipTilt),
      heightAglM: numOf('heightAglM'), antennaModel: val('antennaModel'), mrbtsId: mrbtsId || undefined, wbtsId: wbtsId || undefined, siteCode, lat: site.lat, lon: site.lon,
      cluster: site.cluster, region: site.region, city: site.city, siteType: site.siteType, source: 'csdb', taP95Km, lte, nr, umts, gsm,
      provenance: { csdb: { file: stage.fileName, sheet: stage.sheetName, row: rowNo, importVersion } },
    };
    const at = cellIdx.get(cellKey);
    if (at === undefined) { cellIdx.set(cellKey, cells.length); cells.push(next); added++; }
    else {
      if (seenThisFile.has(`C|${cellKey}`)) { bad.dup++; note(rowNo, 'DUPLICATE_CELL', `${cellName} appears twice in the file. The later row was used.`); } else updated++;
      const old = cells[at];
      cells[at] = {
        ...old, ...defined(next), azimuthDeg: col.has('azimuthDeg') ? next.azimuthDeg : old.azimuthDeg, isOmni: col.has('azimuthDeg') ? next.isOmni : old.isOmni,
        adminState: next.adminState === 'Unknown' ? old.adminState : next.adminState, band: next.band === 'Unknown' ? old.band : next.band,
        // Fields missing from this file keep their earlier values
        lte: next.lte ? { ...old.lte, ...defined(next.lte) } : old.lte, nr: next.nr ? { ...old.nr, ...defined(next.nr) } : old.nr, umts: next.umts ? { ...old.umts, ...defined(next.umts) } : old.umts, gsm: next.gsm ? { ...old.gsm, ...defined(next.gsm) } : old.gsm,
        source: old.source === 'dump' || old.source === 'both' ? 'both' : 'csdb', provenance: { ...old.provenance, ...next.provenance },
      };
    }
    seenThisFile.add(`C|${cellKey}`);
  });

  // Site changes apply to every cell of the site, including other technologies
  const siteByKey = new Map(sites.map(s => [s.siteKey, s]));
  const finalCells = cells.map(c => {
    const s = siteByKey.get(c.siteKey);
    return s && (c.lat !== s.lat || c.lon !== s.lon || c.region !== s.region || c.cluster !== s.cluster || c.city !== s.city || c.siteType !== s.siteType)
      ? { ...c, lat: s.lat, lon: s.lon, region: s.region, cluster: s.cluster, city: s.city, siteType: s.siteType } : c;
  });

  const n = Math.max(1, stage.dataRows.length);
  const node = (['mrbtsId', 'enbId', 'gnbId', 'wbtsId', 'rncId', 'eci'] as const).find(f => col.has(f)) ?? 'mrbtsId';
  const wanted = ['siteCode', 'cellName', node, 'localCellId', 'lat', 'lon', 'azimuthDeg', 'pci', !col.has('earfcnDl') && col.has('ssbArfcn') ? 'ssbArfcn' : 'earfcnDl'];
  const filled = wanted.map(f => stage.dataRows.filter(r => text(r, f) !== '').length / n);
  const pct = (x: number) => Math.round(100 * Math.max(0, Math.min(1, x)));
  const completeness = pct(filled.reduce((a, b) => a + b, 0) / wanted.length);
  const validity = pct(1 - (bad.coord + bad.azimuth + bad.value) / (n * 3));
  const uniqueness = pct(1 - bad.dup / n);
  const conflictSectors = new Map<string, Set<number>>();
  for (const c of finalCells) if (c.azimuthDeg !== null && seenThisFile.has(`C|${c.cellKey}`)) conflictSectors.set(c.sectorKey, (conflictSectors.get(c.sectorKey) ?? new Set()).add(c.azimuthDeg));
  const mixed = [...conflictSectors.values()].filter(s => s.size > 1).length;
  const consistency = pct(1 - mixed / Math.max(1, conflictSectors.size));
  const missing = wanted.filter((_, i) => filled[i] < 0.5);
  const reasons = [
    missing.length ? `Mostly empty or not mapped: ${missing.join(', ')}.` : '', bad.coord ? `${bad.coord} row(s) with coordinate problems.` : '', bad.azimuth ? `${bad.azimuth} row(s) without a valid azimuth.` : '',
    bad.value ? `${bad.value} invalid number(s).` : '', bad.dup ? `${bad.dup} duplicate cell row(s).` : '', mixed ? `${mixed} sector(s) with different azimuths.` : '', skipped ? `${skipped} row(s) skipped.` : '', moved ? `${moved} site(s) moved.` : '', grouped ? `${grouped} site code(s) were joined with another code of the same place.` : '',
  ].filter(Boolean);
  const quality: DataQualityScore = { source: 'CSDB', completeness, validity, uniqueness, consistency, overall: Math.round((completeness + validity + uniqueness + consistency) / 4), reasons: reasons.length ? reasons : ['No problems found.'] };

  const now = new Date().toISOString();
  const next: ProjectState = {
    ...project, sites, nodes, sectors, cells: finalCells, isDirty: true, resultsStale: true, modified: now,
    sources: [...project.sources, { id: uid('src'), type: 'csdb', fileName: stage.fileName, tech: stage.tech, rowsOrObjects: added + updated, importedAt: now, version: importVersion, warnings: issues, quality }],
  };
  return { project: recorrelate(next, config), report: { added, updated, skipped, moved, grouped, issues, quality } };
}

/** Swap latitude and longitude of a site after the user confirms the suggestion. */
export function applyCoordinateSwap(project: ProjectState, siteKey: string, config: RnisConfig): ProjectState {
  const site = project.sites.find(s => s.siteKey === siteKey);
  if (!site || site.lat === null || site.lon === null) return project;
  const lat = site.lon, lon = site.lat;
  const chk = checkCoordinateBounds(lat, lon, config.countryBounds);
  return {
    ...project, isDirty: true, resultsStale: true,
    sites: project.sites.map(s => (s.siteKey === siteKey ? { ...s, lat, lon, swapSuggested: chk.swapSuggested, coordIssue: chk.issue } : s)),
    cells: project.cells.map(c => (c.siteKey === siteKey ? { ...c, lat, lon } : c)),
  };
}

// ---------------------------------------------------------------------------------------------
// Dump and correlation
// ---------------------------------------------------------------------------------------------

export function importDump(project: ProjectState, mos: ManagedObject[], metas: DumpMetadata[], config: RnisConfig, progress: Progress = quiet): ProjectState {
  const dates: Record<string, string> = {};
  for (const d of [...project.dumps, ...metas]) dates[d.dumpId] = d.dateTime;
  progress(1, 3, 'Merging managed objects');
  const { merged, conflicts } = mergeManagedObjects(project.mos, mos, dates);
  const now = new Date().toISOString();
  const count = new Map<string, number>();
  for (const m of mos) count.set(m.dumpId, (count.get(m.dumpId) ?? 0) + 1);
  progress(2, 3, 'Matching with the site database');
  return recorrelate({
    ...project, mos: merged, dumps: [...project.dumps, ...metas], paramResolver: buildParamResolver(merged, config.paramDictionaryNokia), isDirty: true, resultsStale: true, modified: now,
    sources: [...project.sources, ...metas.map((d, i) => ({ id: uid('src'), type: 'dump' as const, fileName: d.fileName, tech: 'Mixed' as const, rowsOrObjects: count.get(d.dumpId) ?? 0, importedAt: now, version: project.sources.length + i + 1, warnings: [...d.warnings, ...(i === 0 ? conflicts : [])] }))],
  }, config);
}

/**
 * Rebuild everything that depends on both the CSDB and the dumps: matches, live parameters, dump-only cells and relations.
 * It always starts from the full set of loaded dumps, so import order does not matter.
 */
export function recorrelate(project: ProjectState, config: RnisConfig): ProjectState {
  if (!project.mos.length) return project;
  const { dumpCells, dumpRelations, notes } = extractDumpEntities(project.mos, config.paramDictionaryNokia, config);
  const dumpByKey = new Map(dumpCells.map(d => [d.cellKey, d]));
  const csdb = project.cells.filter(c => c.source !== 'dump').map(c => ({ ...c, dumpLogical: undefined, source: 'csdb' as const } as Cell));

  const records = correlateCells(csdb, dumpCells, { tiltToleranceDeg: config.ruleParams.tiltToleranceDeg });
  // Keep earlier decisions as long as the same difference still exists
  const decided = new Map<string, CorrelationRecord['diffs'][number]['resolution']>();
  for (const c of project.correlations) for (const d of c.diffs) if (d.resolution) decided.set(`${c.cellKey}|${d.field}|${d.csdbValue}|${d.dumpValue}`, d.resolution);
  const toCell = new Map<string, string>();
  const dumpOf = new Map<string, Cell>();
  for (const r of records) {
    r.diffs = r.diffs.map(d => ({ ...d, resolution: decided.get(`${r.cellKey}|${d.field}|${d.csdbValue}|${d.dumpValue}`) }));
    if (r.dumpCellKey && r.cellKey && r.bucket !== 'dump_only') { toCell.set(r.dumpCellKey, r.cellKey); dumpOf.set(r.cellKey, dumpByKey.get(r.dumpCellKey)!); }
  }

  const siteByMrbts = new Map<string, Site>();
  for (const s of project.sites) for (const n of s.nodes) {
    if (n.mrbtsId) siteByMrbts.set(`M${n.mrbtsId}`, s);
    if (n.wbtsId) siteByMrbts.set(`W${n.wbtsId}`, s);
  }
  const sites = [...project.sites];
  const cells: Cell[] = csdb.map(c => {
    const d = dumpOf.get(c.cellKey);
    if (!d) return c;
    return {
      ...c, source: 'both' as const, band: c.band === 'Unknown' ? d.band : c.band, localCellId: d.localCellId || c.localCellId, operState: d.operState,
      adminState: c.adminState === 'Unknown' ? d.adminState : c.adminState, dumpLogical: { lte: d.lte, nr: d.nr, umts: d.umts, adminState: d.adminState }, provenance: { ...c.provenance, ...d.provenance },
    };
  });
  // Of a cell listed under two controllers, the one that the dump confirms is the one in service
  const byKey = new Map(cells.map(c => [c.cellKey, c]));
  for (const c of cells) {
    const main = c.duplicateOf ? byKey.get(c.duplicateOf) : undefined;
    if (main && c.source === 'both' && main.source !== 'both') { c.duplicateOf = undefined; main.duplicateOf = c.cellKey; }
  }
  const have = new Set(cells.map(c => c.cellKey));
  const sectorSeen = new Map(project.sectors.map(s => [s.sectorKey, s]));
  for (const r of records) {
    if (r.bucket !== 'dump_only' || !r.dumpCellKey) continue;
    const d = dumpByKey.get(r.dumpCellKey)!;
    if (have.has(d.cellKey)) continue;
    have.add(d.cellKey);
    let site = siteByMrbts.get(`M${d.mrbtsId}`) ?? siteByMrbts.get(`W${d.wbtsId}`);
    if (!site) {
      const code = d.mrbtsId ? `MRBTS-${d.mrbtsId}` : `WBTS-${d.wbtsId}`;
      site = sites.find(s => s.siteCode === code);
      if (!site) { site = { siteKey: `SITE:${code}`, siteCode: code, siteName: code, lat: null, lon: null, region: '', cluster: '', city: '', siteType: 'macro', nodes: [{ nodeKey: d.nodeKey, mrbtsId: d.mrbtsId, wbtsId: d.wbtsId, techs: [d.tech] }], coordIssue: 'Not in the CSDB, so there are no coordinates' }; sites.push(site); }
      siteByMrbts.set(d.mrbtsId ? `M${d.mrbtsId}` : `W${d.wbtsId}`, site);
    }
    cells.push({ ...d, siteKey: site.siteKey, siteCode: site.siteCode, sectorKey: `${site.siteKey}:LIVE-${d.localCellId}`, lat: site.lat, lon: site.lon, region: site.region, cluster: site.cluster, city: site.city, siteType: site.siteType });
    r.siteCode = site.siteCode;
  }
  const resolve = (k: string | null) => (k === null ? null : toCell.get(k) ?? k);
  const relations = [
    ...project.relations.filter(r => r.source !== 'dump'),
    ...dumpRelations.map(r => ({ ...r, srcCellKey: resolve(r.srcCellKey)!, tgtCellKey: resolve(r.tgtCellKey) })),
  ];
  const liveSites = new Set(cells.map(c => c.siteKey));
  return { ...project, cells, sites: sites.filter(s => !s.coordIssue?.startsWith('Not in the CSDB') || liveSites.has(s.siteKey)), sectors: [...sectorSeen.values()], relations, correlations: records, dumpNotes: notes };
}

/** Correlation field name -> parameter key inside lte, nr or umts. */
const FIELD_KEYS: Record<string, { lte?: keyof LteParams; nr?: keyof NrParams; umts?: keyof UmtsParams }> = {
  PCI: { lte: 'pci', nr: 'pci' }, TAC: { lte: 'tac', nr: 'tac' }, RSI: { lte: 'rsi', nr: 'rsi' }, 'EARFCN DL': { lte: 'earfcnDl' }, 'NR-ARFCN': { nr: 'arfcnDl' }, 'SSB ARFCN': { nr: 'ssbArfcn' },
  'BW (MHz)': { lte: 'dlBwMHz', nr: 'bwMHz' }, PSC: { umts: 'psc' }, LAC: { umts: 'lac' }, UARFCN: { umts: 'uarfcnDl' },
};

export function resolveDiff(project: ProjectState, corId: string, field: string, action: 'accepted_dump' | 'kept_csdb' | 'flagged' | 'reopened', config: RnisConfig): ProjectState {
  const rec = project.correlations.find(c => c.id === corId);
  const diff = rec?.diffs.find(d => d.field === field);
  if (!rec || !diff) return project;
  const correlations = project.correlations.map(c => (c.id !== corId ? c : { ...c, diffs: c.diffs.map(d => (d.field === field ? { ...d, resolution: action === 'reopened' ? undefined : action } : d)) }));
  const cells = project.cells.map(cell => {
    if (cell.cellKey !== rec.cellKey) return cell;
    const kept = new Set(cell.keptCsdbKeys ?? []);
    const k = FIELD_KEYS[field];
    const key = String(k?.lte ?? k?.nr ?? k?.umts ?? field);
    if (action === 'kept_csdb') kept.add(key); else kept.delete(key);
    let next: Cell = { ...cell, keptCsdbKeys: [...kept] };
    // Undo puts the database value back when the dump value had replaced it
    const undo = action === 'reopened' && diff.resolution === 'accepted_dump';
    if (action !== 'accepted_dump' && !undo) return next;
    const v = undo ? diff.csdbValue : diff.dumpValue;
    if (k?.lte && next.lte) next = { ...next, lte: { ...next.lte, [k.lte]: v } };
    if (k?.nr && next.nr) next = { ...next, nr: { ...next.nr, [k.nr]: v } };
    if (k?.umts && next.umts) next = { ...next, umts: { ...next.umts, [k.umts]: v } };
    if (field === 'EARFCN DL' && next.lte) { const i = earfcnToFreqMHz(Number(v), config.bands.lte); next = { ...next, band: i?.band ?? next.band, lte: { ...next.lte, dlFreqMHz: i?.freqMHz ?? null } }; }
    if (field === 'NR-ARFCN' && next.nr) next = { ...next, nr: { ...next.nr, dlFreqMHz: nrArfcnToFreqMHz(Number(v)) } };
    if (field === 'Cell Name') next = { ...next, cellName: String(v) };
    if (field === 'Admin State') next = { ...next, adminState: normalizeState(v) };
    if (field.startsWith('Electrical Tilt')) next = { ...next, elecTiltDeg: Number(v) };
    return next;
  });
  return {
    ...project, correlations, cells, isDirty: true, resultsStale: true,
    auditLog: [...project.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'CORR_RESOLVED', detail: `${rec.csdbCellName ?? rec.cellKey} ${field}: ${action} (CSDB ${diff.csdbValue}, dump ${diff.dumpValue})`, target: rec.cellKey, previousValue: String(diff.csdbValue), newValue: String(action === 'accepted_dump' ? diff.dumpValue : diff.csdbValue) }],
  };
}

/** Cells as the rule audit sees them: CSDB plus live dump values, following the source chosen in Settings. */
export function auditCells(cells: Cell[], config: RnisConfig): Cell[] {
  const live = config.analysis.logicalSource === 'dump';
  const mix = <T extends object>(base: T | undefined, dump: T | undefined, kept: Set<string>): T | undefined => {
    if (!dump) return base;
    if (!base) return dump;
    const d = Object.fromEntries(Object.entries(defined(dump)).filter(([k]) => !kept.has(k)));
    // The other source still fills gaps
    return (live ? { ...base, ...d } : { ...dump, ...defined(base) }) as T;
  };
  return cells.map(c => {
    if (!c.dumpLogical) return c;
    const kept = new Set(c.keptCsdbKeys ?? []);
    return { ...c, lte: mix(c.lte, c.dumpLogical.lte, kept), nr: mix(c.nr, c.dumpLogical.nr, kept), umts: mix(c.umts, c.dumpLogical.umts, kept), gsm: mix(c.gsm, c.dumpLogical.gsm, kept) };
  });
}

// ---------------------------------------------------------------------------------------------
// KPI
// ---------------------------------------------------------------------------------------------

export type KpiRole = 'ignore' | 'time' | 'hour' | 'key' | 'kpiName' | 'kpiValue' | 'samples' | 'counter' | `value:${string}`;
export interface KpiStage {
  fileName: string; headers: string[]; dataRows: string[][]; firstDataRow: number;
  /** One role per column. A "counter" column feeds KPI formulas by its header name. */
  roles: KpiRole[];
  percentScale: '0-100' | '0-1'; timeZone: string; dateOrder: 'auto' | 'DMY' | 'MDY'; tech: Tech | 'Mixed';
}
export interface KpiReport { points: number; matchedRows: number; unmatchedRows: number; badTimes: number; duplicates: number; kpis: string[]; unusedCounters: string[]; missing: { kpi: string; needs: string[] }[] }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** "num=M8013C5; den=M8013C17+M8013C18" replaces the neutral 3GPP counter names with vendor counters. */
export function kpiBinding(k: KpiCatalogEntry): { num: string; den: string; value: string } {
  const get = (n: string) => new RegExp(`(?:^|;)\\s*${n}\\s*=\\s*([^;]+)`, 'i').exec(k.vendorBinding ?? '')?.[1].trim() ?? '';
  return { num: get('num') || k.numerator, den: get('den') || k.denominator, value: get('value') };
}

export function suggestKpiRoles(headers: string[], rows: string[][], catalog: KpiCatalogEntry[]): KpiRole[] {
  const counters = new Set(catalog.flatMap(k => { const b = kpiBinding(k); return [b.num, b.den, k.numerator && k.denominator ? '' : k.formula].filter(Boolean).flatMap(e => { try { return exprFields(e); } catch { return []; } }); }).map(norm));
  const roles: KpiRole[] = headers.map(() => 'ignore');
  const sample = (i: number) => rows.slice(0, 50).map(r => String(r[i] ?? '').trim()).filter(Boolean);
  headers.forEach((h, i) => {
    const n = norm(h);
    if (counters.has(n)) { roles[i] = 'counter'; return; }
    const k = catalog.find(x => n === norm(x.id) || n === norm(x.name) || (kpiBinding(x).value && n === norm(kpiBinding(x).value)));
    if (k) { roles[i] = `value:${k.id}`; return; }
    if (/^(kpi|counter|measurement|indicator)(name|id)?$/.test(n)) roles[i] = 'kpiName';
    else if (/^(value|kpivalue|countervalue|result)$/.test(n)) roles[i] = 'kpiValue';
    else if (/^(samples|attempts|numsamples)$/.test(n)) roles[i] = 'samples';
    else if (/^m\d+c\d+$/.test(n)) roles[i] = 'counter';
  });
  const timeI = headers.findIndex((h, i) => roles[i] === 'ignore' && /period.?start|timestamp|date|time|day/i.test(h) && sample(i).some(v => parseKpiTime(v, 'auto', 'UTC') !== null));
  if (timeI >= 0) roles[timeI] = 'time';
  const hourI = headers.findIndex((h, i) => roles[i] === 'ignore' && /^hour$/i.test(h.trim()));
  if (hourI >= 0) roles[hourI] = timeI >= 0 ? 'hour' : 'ignore';
  // Prefer a real cell column over site or controller names
  const score = (h: string) => (/(lncel|nrcel|wcel).*name|cell.?name/i.test(h) ? 5 : /cell.*(dn|dist)|dist.?name|^dn$/i.test(h) ? 4 : /\b(ecgi|eci|cgi|nci|ncgi)\b/i.test(h) ? 3 : /cell|lncel|nrcel|wcel/i.test(h) ? 2 : /name|object/i.test(h) ? 1 : 0);
  let best = -1;
  headers.forEach((h, i) => { if (roles[i] === 'ignore' && score(h) > 0 && (best < 0 || score(h) > score(headers[best]))) best = i; });
  if (best >= 0) roles[best] = 'key';
  return roles;
}

const tzCache = new Map<string, number>();
/** Offset of a named time zone at a local wall-clock time, in minutes. */
function tzOffsetMin(localMs: number, timeZone: string): number {
  const key = `${timeZone}|${Math.floor(localMs / 3600000)}`;
  const hit = tzCache.get(key);
  if (hit !== undefined) return hit;
  const at = (utc: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utc)).map(x => [x.type, x.value]));
    return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utc) / 60000;
  };
  let off = at(localMs);
  off = at(localMs - off * 60000);
  if (tzCache.size > 50000) tzCache.clear();
  tzCache.set(key, off);
  return off;
}

export function isValidTimeZone(tz: string): boolean { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }

/** Parse the date formats found in OSS exports and return a UTC ISO time, or null. */
export function parseKpiTime(raw: string, order: 'auto' | 'DMY' | 'MDY', timeZone: string): string | null {
  const s = raw.trim();
  let y = 0, mo = 0, d = 0, h = 0, mi = 0, se = 0;
  if (/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)$/.test(s)) { const t = Date.parse(s); return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 19) + 'Z'; }
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?.*)?$/.exec(s);
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; h = +(m[4] ?? 0); mi = +(m[5] ?? 0); se = +(m[6] ?? 0); }
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[T\s]+(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*(AM|PM)?.*)?$/i.exec(s))) {
    const a = +m[1], b = +m[2];
    const mdy = order === 'MDY' || (order === 'auto' && b > 12 && a <= 12);
    d = mdy ? b : a; mo = mdy ? a : b; y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; h = +(m[4] ?? 0); mi = +(m[5] ?? 0); se = +(m[6] ?? 0);
    if (/pm/i.test(m[7] ?? '') && h < 12) h += 12; if (/am/i.test(m[7] ?? '') && h === 12) h = 0;
  } else if ((m = /^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; h = +(m[4] ?? 0); mi = +(m[5] ?? 0); }
  else return null;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59) return null;
  const local = Date.UTC(y, mo - 1, d, h, mi, se);
  if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return null; // for example 31 February
  return new Date(local - tzOffsetMin(local, timeZone) * 60000).toISOString().slice(0, 19) + 'Z';
}

export function buildCellLookup(cells: Cell[]): (key: string) => Cell | undefined {
  const map = new Map<string, Cell | null>();
  const add = (k: string | undefined, c: Cell) => { if (!k) return; const n = k.toUpperCase().replace(/\s+/g, ''); const o = map.get(n); map.set(n, o === undefined || o === c ? c : null); }; // null = ambiguous
  for (const c of cells) {
    add(c.cellName, c); add(c.cellKey, c); add(c.lte?.eci, c); add(c.nr?.nci, c); add(c.umts?.utranCellId, c);
    add(c.dumpLogical?.lte?.eci, c); add(c.dumpLogical?.nr?.nci, c); add(c.provenance.dump?.path, c);
    const path = c.provenance.dump?.path;
    if (path) add(path.replace(/^PLMN-[^/]+\//, ''), c);
  }
  return (key) => map.get(key.toUpperCase().replace(/\s+/g, '')) ?? map.get(key.toUpperCase().replace(/\s+/g, '').replace(/^PLMN-[^/]+\//, '')) ?? undefined;
}

export function importKpi(project: ProjectState, stage: KpiStage, config: RnisConfig, progress: Progress = quiet): { project: ProjectState; report: KpiReport } {
  const roleIdx = (r: KpiRole) => stage.roles.indexOf(r);
  const keyI = roleIdx('key'), timeI = roleIdx('time'), hourI = roleIdx('hour'), sampI = roleIdx('samples'), nameI = roleIdx('kpiName'), valI = roleIdx('kpiValue');
  if (keyI < 0) throw new Error('Choose the column that identifies the cell (cell name, distName, ECI or NCI).');
  if (timeI < 0) throw new Error('Choose the date or time column. Without it, trends and onset cannot be calculated.');
  if (!isValidTimeZone(stage.timeZone)) throw new Error(`"${stage.timeZone}" is not a known time zone. Example: Asia/Dubai.`);
  const lookup = buildCellLookup(project.cells);
  let order = stage.dateOrder;
  if (order === 'auto') {
    const parts = stage.dataRows.map(r => /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(String(r[timeI] ?? '').trim())).filter(Boolean) as RegExpExecArray[];
    order = parts.some(p => +p[2] > 12) ? 'MDY' : 'DMY'; // one order for the whole file, never row by row
  }
  const parseNum = (raw: unknown): number | null => {
    const s = String(raw ?? '').trim().replace(/%$/, '').trim();
    if (s === '' || /^(n\/?a|null|nan|-|#div\/0!?)$/i.test(s)) return null; // missing is not zero
    const v = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s.replace(/^(-?\d+),(\d+)$/, '$1.$2');
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  // Counter columns are available to formulas by header name, in any spelling of separators
  const counterCols = stage.roles.map((r, i) => ({ r, i })).filter(x => x.r === 'counter').map(x => ({ i: x.i, name: stage.headers[x.i], n: norm(stage.headers[x.i]) }));
  const byNorm = new Map(counterCols.map(c => [c.n, c]));
  const used = new Set<number>();
  const missing: KpiReport['missing'] = [];
  type Derived = { k: KpiCatalogEntry; num?: string; den?: string; value?: string; fields: { name: string; i: number }[] };
  const derived: Derived[] = [];
  const directCols = stage.roles.map((r, i) => ({ r, i })).filter(x => x.r.startsWith('value:')).map(x => ({ id: x.r.slice(6), i: x.i }));
  for (const k of config.kpiCatalog) {
    if (directCols.some(d => d.id === k.id) || !counterCols.length) continue;
    const b = kpiBinding(k);
    const exprs = k.numerator && k.denominator ? [b.num, b.den] : [b.value || k.formula];
    let fields: string[] = [];
    try { fields = [...new Set(exprs.flatMap(exprFields))]; } catch { missing.push({ kpi: k.id, needs: ['a valid formula'] }); continue; }
    const cols = fields.map(f => ({ name: f, c: byNorm.get(norm(f)) }));
    const lack = cols.filter(c => !c.c).map(c => c.name);
    if (lack.length) { if (lack.length < fields.length) missing.push({ kpi: k.id, needs: lack }); continue; }
    cols.forEach(c => used.add(c.c!.i));
    derived.push({ k, num: k.numerator && k.denominator ? b.num : undefined, den: k.numerator && k.denominator ? b.den : undefined, value: k.numerator && k.denominator ? undefined : exprs[0], fields: cols.map(c => ({ name: c.name, i: c.c!.i })) });
  }
  if (!derived.length && !directCols.length && (nameI < 0 || valI < 0)) throw new Error('No column could be linked to a KPI. Assign at least one KPI value or counter column. Vendor counters can be bound in Settings, KPI Catalog, field "vendorBinding".');

  const byId = new Map(config.kpiCatalog.map(k => [k.id, k]));
  const findKpi = (n: string) => config.kpiCatalog.find(k => norm(k.id) === norm(n) || norm(k.name) === norm(n));
  const seen = new Map<string, KpiSeriesPoint>();
  const keyOf = (p: KpiSeriesPoint) => `${p.ts}|${p.kpiId}|${p.cellKey}`;
  for (const p of project.kpiRawPoints) seen.set(keyOf(p), p);
  const unmatched: ProjectState['unmatchedKpiRows'] = [];
  const kpis = new Set<string>();
  let matchedRows = 0, badTimes = 0, duplicates = 0, points = 0;
  const put = (p: KpiSeriesPoint) => { const k = keyOf(p); if (seen.has(k)) duplicates++; seen.set(k, p); points++; kpis.add(p.kpiId); };
  const timeCache = new Map<string, string | null>();

  stage.dataRows.forEach((row, r) => {
    if (r % 5000 === 0) progress(r, stage.dataRows.length, `Reading ${stage.fileName}`);
    const key = String(row[keyI] ?? '').trim();
    const cell = key ? lookup(key) : undefined;
    if (!cell) { unmatched.push({ file: stage.fileName, row: stage.firstDataRow + r, cellKey: key, reason: key ? 'No single matching cell in the inventory' : 'Empty cell identity' }); return; }
    const hour = hourI >= 0 ? /\d{1,2}/.exec(String(row[hourI] ?? ''))?.[0] : undefined;
    const rawT = `${String(row[timeI] ?? '').trim()}${hour !== undefined ? ` ${hour.padStart(2, '0')}:00` : ''}`;
    let ts = timeCache.get(rawT);
    if (ts === undefined) { ts = parseKpiTime(rawT, order, stage.timeZone); timeCache.set(rawT, ts); }
    if (ts === null) { badTimes++; unmatched.push({ file: stage.fileName, row: stage.firstDataRow + r, cellKey: key, reason: `Unreadable time "${rawT}"` }); return; }
    matchedRows++;
    const samples = sampI >= 0 ? parseNum(row[sampI]) : null;
    const direct = (k: KpiCatalogEntry | undefined, id: string, raw: unknown) => {
      const v = parseNum(raw);
      if (v === null || (k && k.tech !== cell.tech)) return;
      put({ ts: ts!, cellKey: cell.cellKey, kpiId: id, value: k?.unit === '%' && stage.percentScale === '0-1' ? v * 100 : v, samples });
    };
    for (const c of directCols) direct(byId.get(c.id), c.id, row[c.i]);
    if (nameI >= 0 && valI >= 0) { const nm = String(row[nameI] ?? '').trim(); const k = findKpi(nm); if (k) direct(k, k.id, row[valI]); }
    for (const d of derived) {
      if (d.k.tech !== cell.tech) continue;
      const env = Object.fromEntries(d.fields.map(f => [f.name, parseNum(row[f.i])]));
      if (d.value !== undefined) { const v = evaluateExpression(d.value, env); if (typeof v === 'number') put({ ts, cellKey: cell.cellKey, kpiId: d.k.id, value: d.k.unit === '%' && stage.percentScale === '0-1' ? v * 100 : v, samples }); continue; }
      const num = evaluateExpression(d.num!, env), den = evaluateExpression(d.den!, env);
      if (typeof num !== 'number' || typeof den !== 'number') continue;
      put({ ts, cellKey: cell.cellKey, kpiId: d.k.id, value: den > 0 ? Number(((100 * num) / den).toFixed(4)) : null, num, den, samples: den });
    }
  });
  const now = new Date().toISOString();
  const total = Math.max(1, stage.dataRows.length);
  return {
    project: {
      ...project, kpiRawPoints: [...seen.values()], unmatchedKpiRows: [...project.unmatchedKpiRows.filter(u => u.file !== stage.fileName), ...unmatched], isDirty: true, resultsStale: true, modified: now,
      sources: [...project.sources, { id: uid('src'), type: 'kpi', fileName: stage.fileName, tech: stage.tech, rowsOrObjects: points, importedAt: now, version: project.sources.length + 1, warnings: [], quality: { source: 'OSS KPIs', completeness: Math.round((100 * matchedRows) / total), validity: Math.round(100 * (1 - badTimes / total)), uniqueness: Math.round(100 * (1 - duplicates / Math.max(1, points))), consistency: 100, overall: Math.round((100 * matchedRows) / total), reasons: [unmatched.length ? `${unmatched.length} row(s) could not be used.` : 'All rows matched a cell.'] } }],
    },
    report: { points, matchedRows, unmatchedRows: unmatched.length, badTimes, duplicates, kpis: [...kpis], unusedCounters: counterCols.filter(c => !used.has(c.i)).map(c => c.name), missing },
  };
}

// ---------------------------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------------------------

export function kpiOptions(config: RnisConfig): KpiOptions {
  const { persistenceMinN, persistenceWindowM, relativeDropPct, robustZThreshold } = config.ruleParams;
  return { persistenceMinN, persistenceWindowM, relativeDropPct, robustZThreshold, detectors: config.analysis.detectors, periodDays: config.analysis.periodDays, timeZone: config.defaultTimeZone };
}

/** Every result is rebuilt from the loaded data and the current settings. */
export function runAnalysis(project: ProjectState, config: RnisConfig, progress: Progress = quiet): ProjectState {
  progress(0, 4, 'Matching CSDB and dump');
  const p = recorrelate(project, config);
  progress(1, 4, 'Calculating KPIs');
  // A project saved without raw data keeps its KPI results. There is nothing to calculate them from
  const keep = !p.kpiRawPoints.length && p.kpiSummaries.length > 0;
  const kpi = keep ? { summaries: p.kpiSummaries, worstCells: p.worstCells } : analyzeKpis(p.cells, p.kpiRawPoints, config.kpiCatalog, kpiOptions(config));
  progress(2, 4, 'Classifying problem areas');
  const areas = keep ? p.problemAreas : classifyProblemAreas(p.sites, p.cells, kpi.summaries, config.kpiCatalog, config.ruleParams, p.kpiRawPoints);
  progress(3, 4, 'Checking planning rules');
  const rules = evaluateRules(p.sites, auditCells(p.cells, config), p.relations, config, p.ruleExceptions);
  const links = computeRuleKpiLinks(rules.violations, kpi.summaries, config.kpiCatalog, 5, rules.cellsByRule);
  const now = new Date().toISOString();
  progress(4, 4, 'Done');
  return {
    ...p, kpiSummaries: kpi.summaries, worstCells: kpi.worstCells, problemAreas: areas, violations: rules.violations, ruleSummaries: rules.summaries, ruleKpiLinks: links,
    paramResolver: p.mos.length ? buildParamResolver(p.mos, config.paramDictionaryNokia) : p.paramResolver, resultsStale: false, isDirty: true, modified: now,
    auditLog: [...p.auditLog, { id: uid('aud'), ts: now, action: 'ANALYSIS_RUN', detail: `${countFindings(rules.summaries)} rule findings, ${areas.length} problem areas, ${links.length} rule and KPI links.` }],
  };
}

/** Apply the current exceptions to existing results without a full recalculation. */
export function applyExceptions(project: ProjectState): ProjectState {
  const violations = project.violations.map(v => {
    const e = activeExceptionFor(v.ruleId, v.cells, project.ruleExceptions);
    return { ...v, excepted: Boolean(e), exceptionReason: e?.reason, exceptionExpiry: e?.expiryDate };
  });
  const active = new Map<string, number>(), waived = new Map<string, number>();
  for (const v of violations) { const m = v.excepted ? waived : active; m.set(v.ruleId, (m.get(v.ruleId) ?? 0) + 1); }
  const ruleSummaries = project.ruleSummaries.map(s => {
    const n = (active.get(s.ruleId) ?? 0) + (s.notListed ?? 0);
    const status = s.status === 'VIOLATION' || s.status === 'PASS' ? (n ? 'VIOLATION' as const : 'PASS' as const) : s.status;
    return { ...s, status, violationCount: n, exceptedCount: waived.get(s.ruleId) ?? 0 };
  });
  return { ...project, violations, ruleSummaries, isDirty: true };
}
