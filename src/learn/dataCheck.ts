import type { RnisConfig } from '../config/defaults';
import { haversineMeters } from '../geo/geodesy';
import { earfcnToFreqMHz, nrArfcnCandidateBands } from '../model/bands';
import { bandOfText, checkCoordinateBounds, isBlankValue, normalizeState, parseCoordinate, techOfText } from '../model/identifiers';
import type { Tech } from '../model/types';
import { bandwidthReader } from './learner';
import type { RecognisedSheet } from './recognise';

/**
 * Checkpoints for the contents of a site database, after its columns are known and before it is imported.
 *
 * A value is judged against the rest of its own column, against the other cells of its site, and against physical limits.
 * Clear cases are corrected and every correction is listed. Uncertain cases are only shown, or wait as a suggestion.
 * The file itself is never changed.
 */

export type CheckKind =
  /** Corrected unless the user switches it off. */
  | 'fix'
  /** A likely correction that the user has to switch on. */
  | 'suggest'
  /** Shown only. There is no safe correction. */
  | 'look';

export interface Correction { row: number; col: number; from: string; to: string }
export interface DataCheck {
  id: string;
  title: string;
  kind: CheckKind;
  /** Cells or rows that the checkpoint found. */
  found: number;
  active: boolean;
  corrections: Correction[];
  /** Rows that are left out, as positions in the original rows. */
  removed: number[];
  /** Findings without a correction. */
  remarks: { row: number; col: number; value: string; why: string }[];
}
export interface CheckedSheet { rows: string[][]; rowIndex: number[]; checks: DataCheck[]; corrected: number; removedRows: number }

const NUMERIC = new Set(['lat', 'lon', 'azimuthDeg', 'mechTiltDeg', 'elecTiltDeg', 'totalTiltDeg', 'heightAglM', 'beamwidthDeg', 'pci', 'rsi', 'zczc', 'earfcnDl', 'ssbArfcn', 'tac', 'pMaxDbm', 'cpichDbm', 'plannedRadiusKm', 'taP95Km']);
const WORDS = ['siteType', 'adminState', 'tech', 'band', 'carrierLabel', 'cluster', 'region', 'city', 'antennaModel'];
const IDS = ['siteCode', 'cellName', 'mrbtsId', 'enbId', 'gnbId', 'wbtsId', 'eci', 'localCellId'];
const INVISIBLE = /[\u0000-\u001f\u007f\u00a0\u00ad\u2000-\u200f\u2028-\u202f\u205f\u2060\u3000\ufeff]/;

/** Removes invisible characters, line breaks, and spaces at the ends or in pairs. */
export const tidyText = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u00a0\u2000-\u200a\u2028-\u202f\u205f\u3000]/g, ' ').replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '').replace(/ {2,}/g, ' ').trim();

/** Reads 24,5 / 1 300 / "35 m" / 120° / 1.2E+05 / 300.0 / 12O (letter O) as a plain number. Null when it is no number. */
export function plainNumber(raw: string, coordinate = false): string | null {
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return coordinate ? raw : raw.replace(/^(-?\d+)\.0+$/, '$1');
  if (coordinate) return parseCoordinate(raw) !== null || /^-?\d+$/.test(raw) ? raw : null;
  let s = raw.replace(/\s*(?:m|mtr|meters?|metres?|km|deg|degrees?|°|º|dbm?|mhz)\.?$/i, '').replace(/^[+'’`"]+|['’`"]+$/g, '').trim();
  if (/^-?\d{1,3}(?:[ ,]\d{3})+$/.test(s) && !/^-?\d{1,2},\d{3}$/.test(s)) s = s.replace(/[ ,]/g, '');
  s = s.replace(/^(-?\d+),(\d+)$/, '$1.$2');
  if (/^-?\d(?:\.\d+)?e\+?\d+$/i.test(s)) s = String(Number(s));
  // O, l and I typed for 0 and 1, only when most of the value is digits
  if (/\d/.test(s) && /[OoIl]/.test(s) && /^-?[\dOoIl.]+$/.test(s) && s.replace(/[^\d]/g, '').length >= s.length / 2) s = s.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
  return /^-?\d+(?:\.\d+)?$/.test(s) ? s.replace(/^(-?\d+)\.0+$/, '$1') : null;
}

/** One letter missing, added, changed or swapped. A different digit is a different value, never a typing error. */
function oneLetterApart(a: string, b: string): boolean {
  const x = a.toLowerCase(), y = b.toLowerCase();
  if (x === y) return false;
  if (x.replace(/\D/g, '') !== y.replace(/\D/g, '') || Math.abs(x.length - y.length) > 1 || Math.min(x.length, y.length) < 4) return false;
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  const rest = (p: string, q: string) => p === q;
  return rest(x.slice(i + 1), y.slice(i + 1)) || rest(x.slice(i), y.slice(i + 1)) || rest(x.slice(i + 1), y.slice(i)) || (x[i] === y[i + 1] && x[i + 1] === y[i] && rest(x.slice(i + 2), y.slice(i + 2)));
}

const tally = (xs: Iterable<string>): Map<string, number> => { const m = new Map<string, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return m; };
const top = (m: Map<string, number>): [string, number] => [...m].reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0] as [string, number]);

export function checkData(sheet: Pick<RecognisedSheet, 'rows' | 'rowIndex' | 'headers' | 'decisions' | 'tech'>, config: RnisConfig, choice: Record<string, boolean> = {}): CheckedSheet {
  const col = new Map<string, number>();
  for (const d of sheet.decisions) if (d.mappedField && !col.has(d.mappedField)) col.set(d.mappedField, d.columnIndex);
  const used = [...col.entries()];
  const rows = sheet.rows.map(r => sheet.headers.map((_, i) => String(r[i] ?? '')));
  const gone = new Set<number>();
  const checks: DataCheck[] = [];
  const at = (r: number, f: string): string => { const c = col.get(f); return c === undefined ? '' : rows[r][c]; };
  const live = function* (): Generator<number> { for (let r = 0; r < rows.length; r++) if (!gone.has(r)) yield r; };
  const column = (f: string): string[] => { const c = col.get(f), out: string[] = []; if (c !== undefined) for (const r of live()) if (rows[r][c] !== '') out.push(rows[r][c]); return out; };

  const check = (id: string, title: string, kind: CheckKind, find: (c: { fix: (row: number, col: number, to: string) => void; drop: (row: number) => void; remark: (row: number, col: number, why: string) => void }) => void) => {
    const ch: DataCheck = { id, title, kind, found: 0, active: kind !== 'look' && (choice[id] ?? kind === 'fix'), corrections: [], removed: [], remarks: [] };
    find({
      fix: (row, c, to) => { if (rows[row][c] !== to) ch.corrections.push({ row, col: c, from: rows[row][c], to }); },
      drop: (row) => ch.removed.push(row),
      remark: (row, c, why) => ch.remarks.push({ row, col: c, value: rows[row][c], why }),
    });
    ch.found = ch.corrections.length + ch.removed.length + ch.remarks.length;
    if (ch.active) { for (const x of ch.corrections) rows[x.row][x.col] = x.to; for (const r of ch.removed) gone.add(r); }
    checks.push(ch);
  };
  const techOf = (r: number): Tech | 'Mixed' => techOfText(at(r, 'tech')) ?? sheet.tech;

  // ---- Rows ----------------------------------------------------------------------------------
  check('junk-rows', 'Rows that are no cells (empty, totals, repeated header)', 'fix', ({ drop }) => {
    const ids = IDS.filter(f => col.has(f));
    for (const r of live()) {
      const head = used.filter(([, c]) => tidyText(rows[r][c]).toLowerCase() === tidyText(sheet.headers[c]).toLowerCase() && rows[r][c].trim()).length;
      if ((ids.length && ids.every(f => isBlankValue(tidyText(at(r, f))))) || head >= Math.max(3, used.length * 0.5) || /^(grand )?total\b/i.test(tidyText(at(r, ids[0] ?? 'siteCode')))) drop(r);
    }
  });

  // ---- Text ----------------------------------------------------------------------------------
  check('spaces', 'Spaces at the ends, double spaces and invisible characters', 'fix', ({ fix }) => {
    for (const [, c] of used) for (const r of live()) { const v = rows[r][c]; if (v && (v !== v.trim() || INVISIBLE.test(v) || v.includes('  '))) fix(r, c, tidyText(v)); }
  });
  check('inner-spaces', 'Spaces inside codes, names and numbers of a column that has none', 'fix', ({ fix }) => {
    for (const [f, c] of used) {
      if (!IDS.includes(f) && !['rncId', 'tac', 'pci', 'earfcnDl', 'ssbArfcn'].includes(f)) continue;
      const v = column(f), spaced = v.filter(x => /\s/.test(x)).length;
      if (!spaced || spaced > v.length * 0.05) continue;
      // Only a code broken by a space, such as "ABC 123". Words after a code are a description
      for (const r of live()) if (/^[A-Za-z]{0,6}[\d_-]*(?:\s[\d_-]+[A-Za-z]?)+$|^(?:[A-Za-z]{1,6}\s)[\d]+[\w-]*$/.test(rows[r][c])) fix(r, c, rows[r][c].replace(/\s/g, ''));
    }
  });
  check('placeholders', 'Placeholders such as #N/A, - or NULL', 'fix', ({ fix }) => {
    for (const [, c] of used) for (const r of live()) if (rows[r][c] !== '' && isBlankValue(rows[r][c])) fix(r, c, '');
  });
  check('spelling', 'The same value written in several ways', 'fix', ({ fix }) => {
    for (const f of WORDS) {
      const c = col.get(f); if (c === undefined) continue;
      // Separators between two digits can carry a meaning (1-2 is not 12)
      const key = (v: string) => v.toLowerCase().replace(/(\d)[\s_.-]+(?=\d)/g, '$1|').replace(/[\s_.-]+/g, '');
      const groups = new Map<string, Map<string, number>>();
      for (const [v, n] of tally(column(f))) { const k = key(v); const g = groups.get(k) ?? new Map<string, number>(); g.set(v, n); groups.set(k, g); }
      const to = new Map<string, string>();
      for (const g of groups.values()) if (g.size > 1) { const [best] = top(g); for (const v of g.keys()) if (v !== best) to.set(v, best); }
      if (to.size) for (const r of live()) { const t = to.get(rows[r][c]); if (t !== undefined) fix(r, c, t); }
    }
  });
  check('misspelt', 'Rare misspelling of a common value', 'fix', ({ fix }) => {
    for (const f of WORDS) {
      const c = col.get(f); if (c === undefined || f === 'antennaModel' || f === 'band' || f === 'carrierLabel') continue;
      const m = tally(column(f)), total = [...m.values()].reduce((a, b) => a + b, 0), to = new Map<string, string>();
      for (const [v, n] of m) {
        if (n > Math.max(2, total * 0.002)) continue;
        const near = [...m].filter(([w, k]) => k >= n * 50 && k >= 20 && oneLetterApart(v, w)).sort((a, b) => b[1] - a[1])[0];
        if (near) to.set(v, near[0]);
      }
      if (to.size) for (const r of live()) { const t = to.get(rows[r][c]); if (t !== undefined) fix(r, c, t); }
    }
  });

  // ---- Numbers -------------------------------------------------------------------------------
  const omni = (f: string, v: string) => f === 'azimuthDeg' && /^omni/i.test(v);
  const numberColumns = used.filter(([f]) => NUMERIC.has(f)).filter(([f, c]) => { let n = 0, ok = 0; for (const r of live()) { const v = rows[r][c]; if (v === '') continue; n++; if (omni(f, v) || plainNumber(v, f === 'lat' || f === 'lon') !== null) ok++; } return n > 0 && ok / n >= 0.5; });
  check('number-format', 'Numbers with units, decimal commas, separators or letters (12O, 35 m, 1 300)', 'fix', ({ fix }) => {
    for (const [f, c] of numberColumns) for (const r of live()) {
      const v = rows[r][c]; if (v === '' || omni(f, v)) continue;
      const n = plainNumber(v, f === 'lat' || f === 'lon');
      if (n !== null && n !== v) fix(r, c, n);
    }
  });
  check('text-in-numbers', 'Text in a number column', 'fix', ({ fix }) => {
    for (const [f, c] of numberColumns) for (const r of live()) { const v = rows[r][c]; if (v !== '' && !omni(f, v) && plainNumber(v, f === 'lat' || f === 'lon') === null) fix(r, c, ''); }
  });
  check('extra-zero', 'Azimuth with an extra zero (1200 for 120)', 'suggest', ({ fix }) => {
    const c = col.get('azimuthDeg'); if (c === undefined) return;
    for (const r of live()) { const n = Number(rows[r][c]); if (rows[r][c] !== '' && n > 360 && n <= 3600 && n % 10 === 0) fix(r, c, String(n / 10)); }
  });

  // ---- Coordinates ---------------------------------------------------------------------------
  const la = col.get('lat'), lo = col.get('lon');
  const point = (r: number): { lat: number; lon: number } | null => { if (la === undefined || lo === undefined) return null; const lat = parseCoordinate(rows[r][la]), lon = parseCoordinate(rows[r][lo]); return lat === null || lon === null ? null : { lat, lon }; };
  check('decimal-point', 'Coordinates that lost their decimal point', 'fix', ({ fix }) => {
    const b = config.countryBounds;
    for (const [c, lo_, hi] of [[la, b.latMin, b.latMax], [lo, b.lonMin, b.lonMax]] as const) if (c !== undefined) for (const r of live()) {
      const m = /^(-?)(\d{6,})$/.exec(rows[r][c]); if (!m) continue;
      const hit = [1, 2, 3].map(k => `${m[1]}${m[2].slice(0, k)}.${m[2].slice(k)}`).filter(v => Number(v) >= lo_ && Number(v) <= hi);
      if (hit.length === 1) fix(r, c, hit[0]);
    }
  });
  check('swapped', 'Latitude and longitude exchanged', 'fix', ({ fix }) => {
    let all = 0; const bad: number[] = [];
    for (const r of live()) { const p = point(r); if (!p) continue; all++; if (checkCoordinateBounds(p.lat, p.lon, config.countryBounds).swapSuggested) bad.push(r); }
    // When most rows are affected the columns are mapped the wrong way round, which the mapping has to solve
    if (bad.length <= all * 0.2) for (const r of bad) { const a = rows[r][la!], b = rows[r][lo!]; fix(r, la!, b); fix(r, lo!, a); }
  });
  check('limits', 'Values outside the possible range', 'fix', ({ fix }) => {
    const limits: Record<string, (n: number, r: number) => boolean> = {
      lat: n => Math.abs(n) <= 90 && n !== 0, lon: n => Math.abs(n) <= 180 && n !== 0, azimuthDeg: n => n >= -1 && n <= 360, mechTiltDeg: n => Math.abs(n) <= 30, elecTiltDeg: n => Math.abs(n) <= 30, totalTiltDeg: n => Math.abs(n) <= 45,
      heightAglM: n => n >= 0 && n <= 600, beamwidthDeg: n => n > 0 && n <= 360, rsi: n => n >= 0 && n <= 837, zczc: n => n >= 0 && n <= 15, tac: n => n >= 0 && n <= 16777215, earfcnDl: n => n >= 0 && n <= 3279165, ssbArfcn: n => n >= 0 && n <= 3279165,
      pci: (n, r) => n >= 0 && Number.isInteger(n) && n <= ({ '2G': 1007, '3G': 511, '4G': 503, '5G': 1007, Mixed: 1007 })[techOf(r)], pMaxDbm: n => n >= -10 && n <= 600, cpichDbm: n => n >= -10 && n <= 500,
    };
    for (const [f, c] of numberColumns) { const ok = limits[f]; if (ok) for (const r of live()) { const v = rows[r][c]; if (v === '' || omni(f, v)) continue; const n = f === 'lat' || f === 'lon' ? parseCoordinate(v) : Number(v); if (n === null || (Number.isFinite(n) && !ok(n, r))) fix(r, c, ''); } }
  });
  const bySite = new Map<string, number[]>();
  const regroup = () => { bySite.clear(); for (const r of live()) { const k = at(r, 'siteCode').toUpperCase(); if (!k) continue; const a = bySite.get(k); if (a) a.push(r); else bySite.set(k, [r]); } };
  regroup();
  const split: number[] = [];
  /** A cell can be a few hundred metres from its site (remote radio heads, large buildings), but not several kilometres. */
  const FAR_M = 2000, near: { row: number; from: number }[] = [];
  check('site-position', 'Cell placed more than 2 km away from most cells of its site', 'fix', ({ fix }) => {
    if (la === undefined || lo === undefined) return;
    for (const g of bySite.values()) {
      const spots: { lat: number; lon: number; rows: number[] }[] = [];
      for (const r of g) { const p = point(r); if (!p) continue; const s = spots.find(x => haversineMeters(x.lat, x.lon, p.lat, p.lon) <= 100); if (s) s.rows.push(r); else spots.push({ ...p, rows: [r] }); }
      if (spots.length < 2) continue;
      spots.sort((a, b) => b.rows.length - a.rows.length);
      const n = spots.reduce((a, s) => a + s.rows.length, 0), main = spots[0];
      if (main.rows.length >= 2 && main.rows.length / n >= 0.6) for (const s of spots.slice(1)) for (const r of s.rows) { if (haversineMeters(s.lat, s.lon, main.lat, main.lon) <= FAR_M) { near.push({ row: r, from: main.rows[0] }); continue; } fix(r, la, rows[main.rows[0]][la]); fix(r, lo, rows[main.rows[0]][lo]); }
      else split.push(...spots.slice(1).flatMap(s => s.rows));
    }
  });
  check('site-near', 'Cell placed 100 m to 2 km away from most cells of its site', 'suggest', ({ fix }) => { for (const x of near) { fix(x.row, la!, rows[x.from][la!]); fix(x.row, lo!, rows[x.from][lo!]); } });
  check('missing-position', 'Blank coordinates, filled from the same site', 'fix', ({ fix }) => {
    if (la === undefined || lo === undefined) return;
    for (const g of bySite.values()) { const good = g.find(r => point(r)); if (good !== undefined) for (const r of g) if (!point(r)) { fix(r, la, rows[good][la]); fix(r, lo, rows[good][lo]); } }
  });
  check('site-split', 'Sites with several positions and no clear majority', 'look', ({ remark }) => { for (const r of split) remark(r, la!, 'other cells of this site are more than 100 m away'); });
  check('outside-country', 'Positions outside the country limits', 'look', ({ remark }) => {
    let n = 0, out: number[] = [];
    for (const r of live()) { const p = point(r); if (!p) continue; n++; if (!checkCoordinateBounds(p.lat, p.lon, config.countryBounds).valid) out.push(r); }
    // A whole network elsewhere means that the country limits in Settings need a change
    if (out.length > n * 0.5) out = out.slice(0, 1);
    for (const r of out) remark(r, la!, `outside ${config.countryBounds.latMin} to ${config.countryBounds.latMax}, ${config.countryBounds.lonMin} to ${config.countryBounds.lonMax}`);
  });

  // ---- Values that must agree with each other ------------------------------------------------
  const bc = col.get('band'), cc = col.get('earfcnDl') ?? col.get('ssbArfcn');
  const carrierBands = (n: number, t: Tech | 'Mixed'): string[] => (t === '4G' ? [earfcnToFreqMHz(n, config.bands.lte)?.band ?? ''] : t === '5G' ? nrArfcnCandidateBands(n, config.bands.nr).map(b => b.band) : t === '3G' ? [config.bands.umts.find(b => n >= b.uarfcnDlMin && n <= b.uarfcnDlMax)?.band ?? ''] : []).filter(Boolean);
  const clash: number[] = [];
  check('band-name', 'Band name that is no band, set from the channel number', 'fix', ({ fix }) => {
    if (bc === undefined || cc === undefined) return;
    const usual = new Map<string, Map<string, number>>(), odd: number[] = [];
    let n = 0;
    for (const r of live()) {
      if (rows[r][bc] === '' || rows[r][cc] === '') continue;
      const t = techOf(r), name = bandOfText(rows[r][bc], t), from = carrierBands(Number(rows[r][cc]), t);
      if (!from.length) continue;
      n++;
      if (name === null) odd.push(r); else if (!from.includes(name)) clash.push(r);
      else { const k = `${t}|${rows[r][cc]}`; const m = usual.get(k) ?? new Map<string, number>(); m.set(rows[r][bc], (m.get(rows[r][bc]) ?? 0) + 1); usual.set(k, m); }
    }
    if (odd.length > n * 0.05) return; // this file has its own way to name bands
    for (const r of odd) { const m = usual.get(`${techOf(r)}|${rows[r][cc]}`); if (m) fix(r, bc, top(m)[0]); }
  });
  check('band-channel', 'Band and channel number contradict each other', 'look', ({ remark }) => { for (const r of clash) remark(r, bc!, `channel ${rows[r][cc!]} is ${carrierBands(Number(rows[r][cc!]), techOf(r)).join('/')}`); });
  check('channel', 'Channel numbers that belong to no known band', 'look', ({ remark }) => {
    const c = col.get('earfcnDl'); if (c === undefined) return;
    const odd: number[] = []; let n = 0;
    for (const r of live()) { const t = techOf(r); if (rows[r][c] === '' || t === 'Mixed' || t === '2G') continue; n++; if (!carrierBands(Number(rows[r][c]), t).length) odd.push(r); }
    if (odd.length <= n * 0.05) for (const r of odd) remark(r, c, 'not in the band tables');
  });
  check('bandwidth', 'Bandwidths that do not exist', 'fix', ({ fix }) => {
    const c = col.get('dlBwMHz'); if (c === undefined) return;
    const legal = new Set([1.4, 3, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 200, 400]);
    const read = bandwidthReader(column('dlBwMHz'), sheet.tech).read, bad: number[] = []; let n = 0;
    for (const r of live()) { if (rows[r][c] === '') continue; n++; const v = read(rows[r][c]); if (v === null || !legal.has(v)) bad.push(r); }
    if (bad.length <= n * 0.05) for (const r of bad) fix(r, c, '');
  });
  check('code-length', 'TAC or LAC with one digit too many', 'suggest', ({ fix }) => {
    const c = col.get('tac'); if (c === undefined) return;
    const m = tally(column('tac')), total = [...m.values()].reduce((a, b) => a + b, 0);
    const byLength = tally([...m].flatMap(([v, n]) => Array<string>(n).fill(String(v.length)))), [len, count] = top(byLength), L = Number(len);
    if (count / total < 0.95 || L < 2) return;
    const to = new Map<string, string[]>();
    for (const [v, n] of m) { if (v.length !== L + 1) continue; const near = [...new Set(Array.from(v, (_, i) => v.slice(0, i) + v.slice(i + 1)))].map(x => [x, m.get(x) ?? 0] as const).filter(([, k]) => k > n * 5).sort((a, b) => b[1] - a[1]); if (near.length) to.set(v, near.map(x => x[0])); }
    // The code of the other cells of the site comes first, then the most common one
    if (to.size) for (const r of live()) { const t = to.get(rows[r][c]); if (t) { const site = new Set((bySite.get(at(r, 'siteCode').toUpperCase()) ?? []).map(x => rows[x][c])); fix(r, c, t.find(x => site.has(x)) ?? t[0]); } }
  });
  check('name-format', 'Description behind a site code', 'suggest', ({ fix }) => {
    // Site codes only. A cell name with a description can be the name in the network
    const c = col.get('siteCode');
    if (c !== undefined) {
      const v = column('siteCode'), odd = v.filter(x => /[\s:;,/\\()*?!]/.test(x)).length;
      if (!odd || odd > v.length * 0.1) return;
      for (const r of live()) { if (!/[\s:;,/\\()*?!]/.test(rows[r][c])) continue; const code = /^[A-Za-z]{1,8}[-_]?\d{2,}[A-Za-z]?(?=[\s:;,/\\()*?!_-]|$)/.exec(rows[r][c])?.[0]; if (code) fix(r, c, code); }
    }
  });
  check('state', 'Cell states that are not understood', 'look', ({ remark }) => {
    const c = col.get('adminState'); if (c === undefined) return;
    for (const r of live()) if (rows[r][c] !== '' && normalizeState(rows[r][c]) === 'Unknown') remark(r, c, 'not a known state');
  });

  // ---- Repetitions ---------------------------------------------------------------------------
  const identity = (r: number) => [at(r, 'tech'), at(r, 'siteCode').toUpperCase(), at(r, 'mrbtsId') || at(r, 'enbId') || at(r, 'gnbId'), at(r, 'rncId'), at(r, 'localCellId') || at(r, 'cellName').toUpperCase(), col.has('localCellId') ? '' : at(r, 'sectorId')].join('|');
  const conflicts: number[] = [];
  const perCell = (at0: number) => Boolean(at(at0, 'localCellId') || at(at0, 'cellName'));
  check('repeated-rows', 'Rows listed twice with the same values', 'fix', ({ drop }) => {
    const first = new Map<string, number>();
    for (const r of live()) {
      if (!perCell(r)) continue;
      const k = identity(r), f = first.get(k);
      if (f === undefined) { first.set(k, r); continue; }
      if (used.every(([, c]) => rows[r][c] === rows[f][c])) drop(r); else conflicts.push(r);
    }
  });
  check('conflicting-rows', 'The same cell listed twice with different values (the later row is used)', 'look', ({ remark }) => {
    const c = col.get('cellName') ?? col.get('localCellId'); if (c === undefined) return;
    for (const r of conflicts) remark(r, c, 'an earlier row has other values');
  });
  check('repeated-names', 'One cell name used for different cells', 'look', ({ remark }) => {
    const c = col.get('cellName'); if (c === undefined || !col.has('localCellId')) return;
    const first = new Map<string, string>();
    for (const r of live()) { const n = rows[r][c].toUpperCase(); if (!n) continue; const k = `${at(r, 'localCellId')}|${at(r, 'siteCode').toUpperCase()}|${at(r, 'mrbtsId')}`, f = first.get(n); if (f === undefined) first.set(n, k); else if (f !== k) remark(r, c, 'another cell has this name'); }
  });
  check('name-site', 'Cell name that does not belong to its site code', 'look', ({ remark }) => {
    const c = col.get('cellName'), s = col.get('siteCode'); if (c === undefined || s === undefined) return;
    const odd: number[] = []; let n = 0;
    for (const r of live()) { if (!rows[r][c] || !rows[r][s]) continue; n++; if (!rows[r][c].toUpperCase().startsWith(rows[r][s].toUpperCase())) odd.push(r); }
    // Only a rule when nearly all names follow it
    if (odd.length <= n * 0.05) for (const r of odd) remark(r, c, `site code ${rows[r][s]}`);
  });

  const keep = [...live()];
  return {
    rows: keep.map(r => rows[r]), rowIndex: keep.map(r => sheet.rowIndex?.[r] ?? r), checks,
    corrected: checks.reduce((a, c) => a + (c.active ? c.corrections.length : 0), 0), removedRows: gone.size,
  };
}

/** One sentence per checkpoint that changed something, for the import log. */
export function describeChecks(x: CheckedSheet): string[] {
  return x.checks.filter(c => c.active && (c.corrections.length || c.removed.length)).map(c => `${c.title}: ${c.corrections.length ? `${c.corrections.length.toLocaleString('en-US')} value(s) corrected` : ''}${c.corrections.length && c.removed.length ? ', ' : ''}${c.removed.length ? `${c.removed.length.toLocaleString('en-US')} row(s) left out` : ''}.`);
}
