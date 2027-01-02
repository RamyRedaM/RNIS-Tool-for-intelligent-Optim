import { DEFAULT_BAND_TABLES, DEFAULT_SYNONYMS } from '../config/defaults';
import { nrArfcnToFreqMHz } from '../model/bands';
import { bandOfText, isBlankValue, normalizeState, parseCoordinate, techOfBand, techOfText } from '../model/identifiers';
import type { ImportTemplate, Tech } from '../model/types';

/**
 * Column detection for site databases of any layout.
 *
 * The name of a column is only one clue. Each column is also judged by its values, and by how it behaves inside a site:
 * a site code is the same for all cells of a place, an azimuth changes, a cell name never repeats. A column whose values
 * contradict its name is not used. Column order never matters, and a file without a header row works as well.
 */

export interface ColumnProfile {
  index: number;
  header: string;
  nullShare: number;
  distinct: number;
  distinctRatio: number;
  numericShare: number;
  coordShare: number;
  integerShare: number;
  decimalShare: number;
  min: number | null;
  max: number | null;
  /** 5th, 50th and 95th percentile, so a few typing errors do not decide. */
  p5: number;
  p50: number;
  p95: number;
  sampleValues: string[];
  /** Share of places where every cell has the same value, and where every cell has another value. Null when unknown. */
  sameInPlace: number | null;
  differentInPlace: number | null;
  /** Distinct values divided by the number of places. */
  perPlace: number | null;
  values: string[];
  nums: number[];
}

export interface MappingCandidate { field: string; score: number; headerScore: number; valueScore: number; evidence: string }

export interface ColumnMappingDecision {
  columnIndex: number;
  header: string;
  mappedField: string | null;
  confidence: number;
  status: 'accepted' | 'suggested' | 'ambiguous' | 'unmapped';
  reason: string;
  candidates: MappingCandidate[];
  profile: ColumnProfile;
}

export interface LearnOptions {
  tech?: Tech | 'Mixed';
  synonyms?: Record<string, string[]>;
  userSynonyms?: Record<string, string[]>;
  countryBounds?: { latMin: number; latMax: number; lonMin: number; lonMax: number };
  templates?: ImportTemplate[];
  /** File and sheet name, which often contain the technology. */
  context?: string;
}

export interface LearnResult { decisions: ColumnMappingDecision[]; tech: Tech | 'Mixed'; notes: string[]; matchedTemplate?: ImportTemplate; templateMatchType?: 'exact' | 'similar' }

// ---------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------

export function normalizeHeader(raw: string): string {
  const s = String(raw ?? '');
  const clean = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return clean(s.replace(/\(.*?\)/g, ' ').replace(/\[.*?\]/g, ' ')) || clean(s);
}

/** Words of a header. SiteName, site_name and "SITE  NAME" give the same words. */
function words(raw: string): string[] {
  const s = String(raw ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2').replace(/(\d)([A-Za-z])/g, '$1 $2');
  return normalizeHeader(s).split(' ').filter(Boolean);
}

export function jaroWinkler(s1: string, s2: string): number {
  if (s1 === s2) return 1.0;
  const len1 = s1.length, len2 = s2.length;
  if (!len1 || !len2) return 0.0;
  const matchDist = Math.max(0, Math.floor(Math.max(len1, len2) / 2) - 1);
  const s1Matches = new Array<boolean>(len1).fill(false);
  const s2Matches = new Array<boolean>(len2).fill(false);
  let matches = 0;
  for (let i = 0; i < len1; i++) {
    const end = Math.min(i + matchDist + 1, len2);
    for (let j = Math.max(0, i - matchDist); j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = s2Matches[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0.0;
  let t = 0, k = 0;
  for (let i = 0; i < len1; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) t++;
    k++;
  }
  const jaro = (matches / len1 + matches / len2 + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  for (let i = 0; i < Math.min(4, len1, len2) && s1[i] === s2[i]; i++) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** Word patterns, for names that no list can hold completely. Written for the words joined by one space. */
const PATTERNS: Record<string, [RegExp, number][]> = {
  siteCode: [[/^(site|station|location|tower|plot|bts)( (id|code|no|number|ref|key|name))?$/, 0.85], [/\b(site|station|tower)\b.*\b(id|code|no|number|key)\b/, 0.85]],
  siteName: [[/\b(site|station|location|bts|e ?nod ?e? ?b|enodb|enb|gnb|node ?b)\b.*\b(name|desc\w*|title|alias)\b/, 0.85], [/^nom (du )?site$/, 0.9], [/^(address|location|description)$/, 0.45]],
  mrbtsId: [[/\b(mr ?bts|sran|sbts)\b/, 0.9], [/^(node|ne|bts|nodeb)( (id|ref|no|code|number))?$/, 0.8]],
  enbId: [[/\b(e ?nod ?e? ?b|enb|lnbts)\b.*\b(id|no|number)\b/, 0.9], [/^(e ?nod ?e? ?b|enb|lnbts)$/, 0.9]],
  gnbId: [[/\b(g ?nod ?e? ?b|gnb|nrbts)\b.*\b(id|no|number)\b/, 0.9], [/^(g ?nod ?e? ?b|gnb|nrbts)$/, 0.9]],
  rncId: [[/\b(rnc|bsc)\b/, 0.85]],
  cellName: [[/\bcell\b.*\b(name|label|alias)\b/, 0.95], [/\b(name|label)\b.*\bcell\b/, 0.9], [/^(cell|sector) (code|ref)$/, 0.7]],
  localCellId: [[/\b(cell|ln ?cel|nr ?cel|w ?cel|lcr|local cell)\b.*\b(id|no|number|index)\b/, 0.85], [/^(ln|nr|w) ?cell?$/, 0.85], [/^(id|ci)$/, 0.6]],
  eci: [[/\b(eci|ecgi|eutra ?cell? ?id|eutran cell ?id|nci|ncgi|cgi|utran cell ?id|global cell ?id)\b/, 0.95]],
  lat: [[/\blat(itude)?\b/, 0.95], [/^y$/, 0.7]],
  lon: [[/\b(lon|long|lng|longitude)\b/, 0.95], [/^x$/, 0.7]],
  azimuthDeg: [[/\b(azimut\w*|azm?|azi|azim|bearing|orientation)\b/, 0.9]],
  mechTiltDeg: [[/\b(m|mech\w*)\b.*\b(tilt|dt|downtilt)\b/, 0.95], [/\b(tilt|downtilt)\b.*\b(m|mech\w*)\b/, 0.9]],
  elecTiltDeg: [[/\b(e|el|elec\w*|ret)\b.*\b(tilt|dt|downtilt)\b/, 0.95], [/\b(tilt|downtilt)\b.*\b(e|elec\w*|ret)\b/, 0.9]],
  totalTiltDeg: [[/\b(total|tot|t|effective|combined)\b.*\b(tilt|dt|downtilt)\b/, 0.95], [/^(down ?)?tilt$/, 0.8]],
  heightAglM: [[/\b(height|hight|ht|agl|hauteur|altura)\b/, 0.9]],
  antennaModel: [[/\b(ant|antenna|panel)\b.*\b(type|model|name|desc\w*|part)\b/, 0.95], [/^antenna$/, 0.85]],
  beamwidthDeg: [[/\b(beam ?width|hpbw|hbw)\b/, 0.95]],
  band: [[/\bband\b/, 0.8], [/^(bande|frequency|freq)$/, 0.7]],
  carrierLabel: [[/\b(layer|carrier)\b.*\b(name|label)?\b/, 0.7], [/^freq(uency)?$/, 0.65]],
  pci: [[/\b(pci|psc|scrambling|phy(s|sical)? ?cell ?id\w*)\b/, 0.95], [/^(dl |pr?i(mary)? )?sc( \d)?( .*)?$/, 0.75]],
  earfcnDl: [[/\b[eun]?r? ?arfcn\b/, 0.9], [/\b(channel|bcch|centre|center)\b/, 0.6]],
  ssbArfcn: [[/\bssb\b/, 0.95], [/\bgscn\b/, 0.95], [/\b(nr ?)?arfcn\b/, 0.6]],
  tac: [[/\b(tac|lac|tracking area|location area)\b/, 0.95]],
  rsi: [[/\b(rsi|root seq\w*|prach root)\b/, 0.95]],
  dlBwMHz: [[/\b(bw|band ?w(id)?th|ch ?bw)\b/, 0.9]],
  adminState: [[/\b(status|state|on ?air|admin\w*)\b/, 0.75]],
  siteType: [[/\b(site|cell|coverage|solution)\b.*\b(type|category|class)\b/, 0.95], [/\b(indoor|outdoor|ibs)\b/, 0.8]],
  sectorId: [[/\b(sector|sec)\b/, 0.8]],
  tech: [[/\b(tech\w*|rat|network type|generation)\b/, 0.95]],
  cpichDbm: [[/\bcpich\b/, 0.95]],
  pMaxDbm: [[/\b(p ?max|tx ?power|output power|rs ?power)\b/, 0.9]],
  cluster: [[/\bcluster\b/, 0.95]],
  region: [[/\b(region|governorate|emirate|province|zone|district)\b/, 0.9]],
  city: [[/\b(city|town|ville|ciudad)\b/, 0.9]],
};
/** Words that turn a column into something else: "Cell Count" is not a cell, "ObjectSize" is not a site. */
const OTHER_MEANING = new Set(['count', 'config', 'configuration', 'combination', 'boost', 'size', 'date', 'remark', 'remarks', 'comment', 'comments', 'owner', 'vendor', 'ul', 'uplink', 'total', 'number of', 'version', 'priority', 'color', 'colour', 'style', 'phone', 'plan', 'old', 'new', 'previous', 'target']);

/** Words used in cell databases. A misspelt word is read as the nearest one of these. */
const VOCABULARY = ['site', 'cell', 'name', 'code', 'sector', 'band', 'bandwidth', 'beamwidth', 'latitude', 'longitude', 'azimuth', 'height', 'antenna', 'tilt', 'type', 'model', 'status', 'cluster', 'region', 'city', 'technology',
  'mrbts', 'lnbts', 'nrbts', 'wbts', 'lncel', 'nrcel', 'wcel', 'enodeb', 'gnodeb', 'earfcn', 'uarfcn', 'nrarfcn', 'arfcn', 'cpich', 'scrambling', 'tracking', 'location', 'mechanical', 'electrical', 'power', 'channel', 'frequency', 'carrier', 'layer', 'indoor', 'outdoor', 'address', 'object', 'symbol', 'size', 'physical', 'identity', 'number', 'station'];
const KNOWN_WORD = new Set([...VOCABULARY, ...Object.values(DEFAULT_SYNONYMS).flat().flatMap(s => s.split('_')), ...OTHER_MEANING]);
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
function spellWord(w: string): string {
  if (w.length < 3 || KNOWN_WORD.has(w) || /\d/.test(w)) return w;
  const limit = w.length >= 8 ? 2 : 1;
  let best = w, top = limit + 1;
  for (const v of VOCABULARY) { if (Math.abs(v.length - w.length) > limit) continue; const d = editDistance(w, v); if (d < top && (v.length > 3)) { top = d; best = v; } }
  return best;
}

interface NameHit { score: number; by: string; user: boolean }
function scoreNames(header: string, fields: string[], synonyms: Record<string, string[]>, userSynonyms: Record<string, string[]>): Map<string, NameHit> {
  const w = words(header).map(spellWord), spaced = w.join(' '), norm = normalizeHeader(header);
  const compact = words(header).join(''), bare = compact.replace(/\d+$/, '') || compact;
  const out = new Map<string, NameHit>();
  if (!compact || /^column\d+$/.test(compact)) return out;
  const squeeze = (s: string) => normalizeHeader(s).replace(/ /g, '');
  let exact = false;
  for (const f of fields) {
    if (userSynonyms[f]?.some(s => squeeze(s) === compact || normalizeHeader(s) === norm)) { out.set(f, { score: 1, by: 'your earlier choice', user: true }); exact = true; continue; }
    const list = [f, ...(synonyms[f] ?? [])];
    const hit = list.find(s => squeeze(s) === compact) ?? (bare.length >= 3 ? list.find(s => squeeze(s) === bare) : undefined);
    if (hit) { out.set(f, { score: 1, by: `known name "${hit}"`, user: false }); exact = true; }
  }
  const odd = w.filter(x => OTHER_MEANING.has(x));
  for (const f of fields) {
    let best = out.get(f) ?? { score: 0, by: '', user: false };
    for (const [re, sc] of PATTERNS[f] ?? []) {
      if (sc <= best.score || !re.test(spaced)) continue;
      const own = odd.filter(x => re.source.includes(x)).length;
      const s = odd.length > own ? sc * 0.45 : sc;
      if (s > best.score) best = { score: s, by: `name contains "${re.exec(spaced)![0]}"`, user: false };
    }
    // Spelling mistakes. A name that is exactly known for one field is not a misspelling of another
    if (!exact && bare.length >= 4) {
      for (const s of [f, ...(synonyms[f] ?? [])]) {
        const c = squeeze(s);
        if (c.length < 4 || Math.abs(c.length - bare.length) > 2) continue;
        const jw = jaroWinkler(bare, c);
        const sc = jw >= 0.9 ? jw * 0.92 : 0;
        if (sc > best.score) best = { score: sc, by: `similar to "${s}"`, user: false };
      }
    }
    if (best.score > 0) out.set(f, best);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

const NUMBER = /^-?\d+(?:[.,]\d+)?$/;
const toNum = (s: string): number => (NUMBER.test(s) ? Number(s.replace(',', '.')) : NaN);
const MAX_ROWS = 6000;

export function profileColumn(index: number, header: string, rows: string[][], places?: number[][]): ColumnProfile {
  const step = Math.max(1, Math.ceil(rows.length / MAX_ROWS));
  const values: string[] = [], nums: number[] = [], seen = new Set<string>(), sampleValues: string[] = [];
  let total = 0, coords = 0, ints = 0;
  for (let i = 0; i < rows.length; i += step) {
    total++;
    const raw = String(rows[i]?.[index] ?? '').trim();
    if (isBlankValue(raw)) continue;
    values.push(raw);
    if (!seen.has(raw)) { seen.add(raw); if (sampleValues.length < 5) sampleValues.push(raw); }
    const n = toNum(raw);
    if (Number.isFinite(n)) { nums.push(n); if (Number.isInteger(n)) ints++; coords++; } else if (parseCoordinate(raw) !== null) coords++;
  }
  const sorted = [...nums].sort((a, b) => a - b), q = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : NaN);
  let same = 0, different = 0, used = 0;
  for (const g of places ?? []) {
    const v = g.map(r => String(rows[r]?.[index] ?? '').trim()).filter(x => !isBlankValue(x));
    if (v.length < 2) continue;
    used++;
    const d = new Set(v).size;
    if (d === 1) same++; else if (d === v.length) different++;
  }
  const n = Math.max(1, values.length);
  const known = places && used >= 2;
  let all = seen;
  if (known && step > 1) { all = new Set(); for (const g of places!) for (const r of g) { const v = String(rows[r]?.[index] ?? '').trim(); if (!isBlankValue(v)) all.add(v); } }
  return {
    index, header, nullShare: 1 - values.length / Math.max(1, total), distinct: seen.size, distinctRatio: seen.size / n, numericShare: nums.length / n, coordShare: coords / n,
    integerShare: ints / n, decimalShare: (nums.length - ints) / n, min: sorted.length ? sorted[0] : null, max: sorted.length ? sorted[sorted.length - 1] : null, p5: q(0.05), p50: q(0.5), p95: q(0.95),
    sampleValues, sameInPlace: known ? same / used : null, differentInPlace: known ? different / used : null, perPlace: known ? all.size / places!.length : null, values, nums,
  };
}

const share = <T>(xs: T[], test: (x: T) => boolean): number => (xs.length ? xs.filter(test).length / xs.length : 0);
const inside = (p: ColumnProfile, lo: number, hi: number): number => (p.values.length ? p.nums.filter(n => n >= lo && n <= hi).length / p.values.length : 0);

const LTE_BW = [1.4, 3, 5, 10, 15, 20], NR_BW = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 200, 400];
const LTE_RB: Record<number, number> = { 6: 1.4, 15: 3, 25: 5, 50: 10, 75: 15, 100: 20 };
const bwNumber = (v: string): number => { const m = /^(\d+(?:[.,]\d+)?)\s*(m|mhz|k|khz)?$/i.exec(v.trim()); if (!m) return NaN; const n = Number(m[1].replace(',', '.')); return /^k/i.test(m[2] ?? '') ? n / 1000 : n; };

/** Bandwidth columns come in MHz, 0.1 MHz, kHz or resource blocks. The whole column decides, not one value. */
export function bandwidthReader(values: string[], tech: Tech | 'Mixed'): { read: (v: string) => number | null; unit: string } {
  const ns = [...new Set(values.map(bwNumber).filter(Number.isFinite))];
  const table = tech === '5G' ? NR_BW : tech === '4G' || tech === '3G' || tech === '2G' ? LTE_BW : [...new Set([...LTE_BW, ...NR_BW])];
  const fits = (f: (n: number) => number | undefined) => ns.length > 0 && ns.filter(n => { const x = f(n); return x !== undefined && table.some(t => Math.abs(t - x) < 1e-6); }).length / ns.length;
  const options: [string, (n: number) => number | undefined][] = [['MHz', n => n], ['0.1 MHz', n => (n === 14 ? 1.4 : n / 10)], ['kHz', n => n / 1000]];
  // 25, 75 and 6 are never a 4G bandwidth, but they are numbers of resource blocks
  if (tech === '4G' && ns.some(n => n === 75 || n === 25 || n === 6)) options.unshift(['resource blocks', n => LTE_RB[n]]);
  let best = options[0], top = 0;
  for (const o of options) { const s = Number(fits(o[1])); if (s > top + 1e-9) { top = s; best = o; } }
  return { unit: top ? best[0] : 'MHz', read: v => { const n = bwNumber(v); if (!Number.isFinite(n)) return null; return best[1](n) ?? n; } };
}

/** Share of NR channel numbers that sit on the sync raster (TS 38.104 cl. 5.4.3.1). A carrier centre does so only by chance. */
function onSyncRaster(nums: number[]): number {
  const d = [...new Set(nums)].filter(n => n > 100000);
  return share(d, n => {
    const f = nrArfcnToFreqMHz(n);
    if (f === null) return false;
    const near = (x: number) => Math.abs(x - Math.round(x)) < 1e-4;
    if (f >= 24250) return near((f - 24250.08) / 17.28);
    if (f >= 3000) return near((f - 3000) / 1.44);
    return [1, 3, 5].some(m => near((f - m * 0.05) / 1.2));
  });
}
const bands = DEFAULT_BAND_TABLES;
const isUarfcn = (n: number) => bands.umts.some(b => n >= b.uarfcnDlMin && n <= b.uarfcnDlMax);
const isEarfcn = (n: number) => bands.lte.some(b => n >= b.nDlMin && n <= b.nDlMax);
const isGsm = (n: number) => (n >= 0 && n <= 124) || (n >= 512 && n <= 885) || (n >= 975 && n <= 1023);

/** An exact technology word. "UMTS1" or "DCS" in a display column is not one. */
const techWord = (v: string): boolean => /^(2g|gsm|geran|3g|umts|wcdma|4g|lte|e-?utran|lte[ -]?[ft]dd|5g|nr|5g[ -]?nr|nr[ -]?(sa|nsa))$/i.test(v.trim());
const siteTypeWord = (v: string): boolean => /^(in ?door|out ?door|ibs|das|od|id|macro|micro|pico|femto|small ?cell|cow|rooftop|roof top|green ?field|tower|monopole|street ?works?|mobile)\b/i.test(v.trim());

interface Ctx { tech: Tech | 'Mixed'; bounds: NonNullable<LearnOptions['countryBounds']>; starts: Set<string> | null; drawn: boolean }
/** v: how well the values fit, 0 = impossible. own: certainty from the values alone, without any name. */
interface Fit { v: number; own?: number; why?: string }

function fit(p: ColumnProfile, f: string, c: Ctx): Fit {
  const int = p.integerShare, num = p.numericShare, same = p.sameInPlace, diff = p.differentInPlace;
  if (!p.values.length) return { v: 0.16, why: 'the column is empty' };
  const perSite = same === null ? 0.7 : same;
  const varies = same === null ? 0.5 : 1 - same;
  const text = 1 - num;
  const repeatedOnly = p.distinct === 1;
  const coord = (lo: number, hi: number, legal: number, hemi: RegExp): Fit => {
    if (p.coordShare < 0.7) return { v: 0 };
    const fine = share(p.values, v => /\d[.,]\d{3,}|[°'"]|\d+\s+\d+\s+\d+/.test(v));
    // Rounded coordinates such as 24.5 are possible, but then only the name can tell what they are
    const rough = fine < 0.5;
    if (rough && p.decimalShare < 0.3) return { v: 0.05 };
    const marked = share(p.values, v => hemi.test(v) && /\d/.test(v));
    if (marked >= 0.7) return { v: 1, own: 0.97, why: 'coordinates with a direction letter' };
    const vals = p.values.map(v => parseCoordinate(v)).filter((x): x is number => x !== null);
    const near = share(vals, x => x >= lo - 1 && x <= hi + 1), ok = share(vals, x => Math.abs(x) <= legal);
    if (near >= 0.8) return { v: 0.98, own: !rough ? 0.95 : p.decimalShare >= 0.7 && near >= 0.95 ? 0.8 : undefined, why: 'inside the country limits' };
    return ok >= 0.95 ? { v: 0.55, why: 'legal coordinates outside the country limits' } : { v: 0 };
  };
  switch (f) {
    case 'lat': return coord(c.bounds.latMin, c.bounds.latMax, 90, /[NS]\s*$|^\s*[NS]/i);
    case 'lon': return coord(c.bounds.lonMin, c.bounds.lonMax, 180, /[EW]\s*$|^\s*[EW]/i);
    case 'azimuthDeg': {
      if (share(p.values, v => /^omni/i.test(v)) + inside(p, -1, 360) < 0.85 || num < 0.5) return { v: 0 };
      if (repeatedOnly) return { v: 0.5 };
      const round = share(p.nums, n => n % 5 === 0);
      const isBw = p.distinct <= 6 && !p.nums.includes(0);
      const typical = !isBw && share(p.nums, n => n > 90) >= 0.25 && p.p95 >= 180 && p.distinct >= 3 && p.distinct <= 361 && p.decimalShare < 0.3;
      return { v: p.p95 >= 120 ? 0.9 : 0.5, own: typical && round >= 0.6 && varies >= 0.35 ? 0.88 : undefined, why: 'directions from 0 to 360' };
    }
    case 'mechTiltDeg': case 'elecTiltDeg': case 'totalTiltDeg': return num >= 0.7 && inside(p, -20, 30) >= 0.9 ? { v: 0.85 } : { v: 0.05 };
    case 'heightAglM': {
      const n = p.values.map(v => Number(v.replace(/\s*(m|mtr|meters?|metres?)\.?$/i, '').replace(',', '.'))).filter(Number.isFinite);
      return n.length / p.values.length >= 0.7 && share(n, x => x >= 0 && x <= 400) >= 0.95 ? { v: share(n, x => x > 2) > 0.3 ? 0.85 : 0.5 } : { v: 0.05 };
    }
    case 'pci': {
      const max = c.tech === '4G' ? 503 : c.tech === '3G' ? 511 : 1007;
      if (int < 0.9 || inside(p, 0, max) < 0.97) return { v: 0 };
      if (p.distinct < 4 && p.values.length > 30) return { v: 0.16 };
      const wide = p.distinct >= Math.min(60, p.values.length * 0.25) && p.p95 > 150 && p.decimalShare === 0 && share(p.nums, n => n % 5 === 0) < 0.45;
      return { v: wide ? 0.95 : 0.7, own: wide && varies >= 0.5 ? 0.78 : undefined, why: `codes from 0 to ${max}` };
    }
    case 'rsi': return int >= 0.9 && inside(p, 0, 837) >= 0.98 ? { v: p.distinct < 3 && p.values.length > 30 ? 0.3 : 0.85 } : { v: 0 };
    case 'zczc': return int >= 0.9 && inside(p, 0, 15) >= 0.98 ? { v: 0.85 } : { v: 0 };
    case 'earfcnDl': {
      if (int < 0.9) return { v: 0 };
      const few = p.distinct <= Math.max(12, Math.min(80, p.values.length * 0.2));
      if (c.tech === '2G') return share(p.nums, isGsm) >= 0.95 ? { v: 0.85 } : { v: 0.05 };
      if (c.tech !== 'Mixed' && !few) return { v: 0.05 };
      const nr = c.tech === '3G' || c.tech === '4G' ? 0 : share(p.nums, n => n > 100000 && n <= 3279165);
      // One number per site is a node, whatever its size
      if (nr >= 0.95 && (same ?? 0) >= 0.9 && (p.perPlace ?? 0) >= 0.8) return { v: 0.3 };
      if (nr >= 0.95) return onSyncRaster(p.nums) >= 0.9 ? { v: 0.25, why: 'these are SSB positions, not carrier centres' } : { v: 0.95, own: 0.94, why: '5G channel numbers' };
      if (c.tech === '5G') return { v: nr > 0.5 ? 0.6 : 0 };
      const u = share(p.nums, isUarfcn), l = share(p.nums, isEarfcn);
      if (c.tech === '3G') return u >= 0.9 ? { v: 0.95, own: 0.92, why: '3G channel numbers' } : { v: inside(p, 400, 12000) >= 0.95 ? 0.6 : 0 };
      if (c.tech === '4G') return l >= 0.9 ? { v: 0.95, own: p.p50 > 503 && same !== 1 && p.distinct > 1 ? 0.84 : undefined, why: '4G channel numbers' } : { v: inside(p, 0, 70655) >= 0.95 && p.p95 > 20 ? 0.6 : 0 };
      return { v: 0.75 };
    }
    case 'ssbArfcn': {
      const nr = share(p.nums, n => n > 100000 && n <= 3279165);
      if (int >= 0.9 && nr >= 0.95) return onSyncRaster(p.nums) >= 0.9 ? { v: 0.98, own: 0.97, why: 'all values are valid SSB positions' } : { v: 0.3 };
      return int >= 0.9 && p.p5 >= 1500 && p.p95 <= 26639 && c.tech === '5G' ? { v: 0.8, why: 'GSCN numbers' } : { v: 0 };
    }
    case 'dlBwMHz': {
      const ns = p.values.map(bwNumber);
      if (share(ns, Number.isFinite) < 0.7 || p.distinct > 20) return { v: 0 };
      const r = bandwidthReader(p.values, c.tech);
      const ok = share(p.values, v => { const x = r.read(v); return x !== null && [...LTE_BW, ...NR_BW].includes(x); });
      const unit = share(p.values, v => /hz$/i.test(v));
      return ok >= 0.8 ? { v: 0.92, own: unit >= 0.5 ? 0.85 : ok === 1 && p.distinct >= 3 && p.values.length > 50 && varies > 0.1 && (r.unit === '0.1 MHz' || p.nums.includes(15)) ? 0.78 : undefined, why: `bandwidths in ${r.unit}` } : { v: 0.05 };
    }
    case 'mrbtsId': case 'wbtsId': case 'enbId': case 'gnbId': {
      const ids = share(p.values, v => /^(?:[a-z]+[-_ ]?)?\d+$/i.test(v));
      if (ids < 0.9 || p.decimalShare > 0.02) return { v: 0 };
      if (perSite < 0.5 || (repeatedOnly && p.values.length > 30)) return { v: 0.1 };
      return { v: 0.9, own: f === 'mrbtsId' && num > 0.95 && same !== null && same >= 0.9 && (p.perPlace ?? 0) >= 0.85 && p.p50 > 999 ? 0.76 : undefined, why: 'one number per site' };
    }
    case 'rncId': return num >= 0.9 && int >= 0.9 && p.distinct <= 300 && inside(p, 0, 65535) >= 0.98 ? { v: perSite >= 0.5 ? 0.85 : 0.3 } : { v: share(p.values, v => /^(rnc|bsc)/i.test(v)) > 0.8 ? 0.95 : 0 };
    case 'localCellId': {
      if (share(p.values, v => /^(?:[a-z]+[-_ ]?)?\d+$/i.test(v)) < 0.9 || inside(p, 0, 268435455) < 0.5) return { v: 0 };
      if (p.p95 > 65535) return { v: 0.1, why: 'too large for a local cell number' };
      if (diff === null) return { v: 0.75 };
      return diff >= 0.55 ? { v: 0.9, own: p.distinctRatio > 0.9 && p.p50 > 1000 ? 0.7 : undefined, why: 'another number for each cell of a site' } : diff >= 0.25 ? { v: 0.6 } : { v: 0.1, why: 'repeats within a site' };
    }
    case 'eci': return share(p.values, v => /^\d{5,11}$|^\d{3}[- ]?\d{2,3}[- ]\d+([- ]\d+)?$/.test(v)) >= 0.9 && p.distinctRatio > 0.8 ? { v: 0.9 } : { v: 0 };
    case 'cellName': {
      if (text < 0.7) return { v: 0.05 };
      const plain = share(p.values, v => v.length <= 40 && /\d/.test(v));
      if (p.distinctRatio < 0.5) return { v: 0.1 };
      return { v: p.distinctRatio > 0.85 ? 0.95 : 0.6, own: p.distinctRatio > 0.93 && plain > 0.9 && (same ?? 0) < 0.2 ? 0.88 : undefined, why: 'a different name on each row' };
    }
    case 'siteCode': case 'siteName': {
      const code = share(p.values, v => !/\s/.test(v) && v.length <= 24 && /\d/.test(v));
      if (p.decimalShare > 0.05 || perSite < 0.5 || (repeatedOnly && p.values.length > 30)) return { v: 0.1 };
      const starts = c.starts ? share(p.values, v => c.starts!.has(v)) : 0;
      if (f === 'siteName') return num > 0.5 ? { v: 0.05 } : { v: starts >= 0.6 ? 0.45 : code > 0.9 ? 0.55 : 0.9 };
      if (code < 0.8 || perSite < 0.7) return { v: starts >= 0.6 ? 0.8 : 0.3 };
      return { v: 0.97, own: starts >= 0.6 ? 0.97 : text > 0.9 && (p.perPlace ?? 0) >= 0.8 ? 0.8 : undefined, why: starts >= 0.6 ? 'the cell names start with it' : 'one code per site' };
    }
    case 'tac': return int >= 0.9 && inside(p, 0, 16777215) >= 0.98 ? { v: perSite >= 0.6 ? (p.distinct > Math.max(50, p.values.length * 0.5) ? 0.5 : 0.88) : 0.2 } : { v: 0 };
    case 'band': {
      const b = share(p.values, v => bandOfText(v, c.tech) !== null);
      if (b < 0.7 || p.distinct > 40) return { v: 0.05 };
      const worded = share(p.values, v => /[a-z]/i.test(v));
      return { v: 0.97, own: worded > 0.8 ? 0.9 : undefined, why: 'band names' };
    }
    case 'carrierLabel': if (p.distinct <= 12 && share(p.values, v => /^(?:[a-z]{1,8}[ _-]?)\d{1,2}$/i.test(v)) >= 0.9) return { v: 0.5 }; // F1, C2, Carrier 1
      return p.distinct <= 60 && p.distinct > 1 && text > 0.5 && share(p.values, v => bandOfText(v, c.tech) !== null) > 0.6 ? { v: 0.8 } : { v: 0.1 };
    case 'tech': {
      if (share(p.values, techWord) < 0.95) return { v: 0.05, why: 'the values are not technologies' };
      const t = new Set(p.values.map(techOfText));
      // A display column that says GSM on a 5G file is not the technology
      if (c.tech !== 'Mixed' && !(t.size === 1 && t.has(c.tech))) return { v: 0.05, why: 'the values contradict the rest of the file' };
      return { v: 1, own: 0.85, why: 'technology names' };
    }
    case 'adminState': {
      const k = share(p.values, v => normalizeState(v) !== 'Unknown');
      return k < 0.8 ? { v: 0.05 } : { v: text > 0.5 ? 0.95 : p.distinct <= 4 ? 0.5 : 0.05, own: text > 0.9 && k > 0.95 ? 0.76 : undefined, why: 'on air or locked states' };
    }
    case 'siteType': { const k = share(p.values, siteTypeWord); return k >= 0.7 ? { v: 0.97, own: 0.86, why: 'indoor and outdoor types' } : { v: 0.05 }; }
    case 'beamwidthDeg': {
      if (c.drawn) return { v: 0.05, why: 'it belongs to the map symbols, next to a symbol size column' };
      return num >= 0.7 && inside(p, 10, 360) >= 0.9 ? { v: 0.85 } : { v: 0.05 };
    }
    case 'sectorId': return p.distinct <= Math.max(12, p.values.length * 0.1) && share(p.values, v => /^(?:s|sec|sector)?[-_ ]?(?:\d{1,2}|[a-f])$/i.test(v)) >= 0.9 && !(repeatedOnly && p.values.length > 30) ? { v: 0.88 } : { v: 0.05 };
    case 'antennaModel': return text > 0.1 || p.nullShare > 0.5 ? { v: 0.8 } : { v: 0.05 };
    case 'pMaxDbm': return num >= 0.8 && (inside(p, 1, 60) >= 0.9 || inside(p, 100, 600) >= 0.9) ? { v: 0.8 } : { v: 0.05 };
    case 'cpichDbm': return num >= 0.8 && (inside(p, 10, 50) >= 0.9 || inside(p, 100, 500) >= 0.9) ? { v: 0.9 } : { v: 0.05 };
    case 'bsic': return share(p.values, v => /^[0-7]\D?[0-7]$/.test(v.padStart(2, '0'))) >= (p.values.length < 20 ? 0.6 : 0.95) && (p.distinct > 3 || p.values.length < 20) ? { v: 0.85 } : { v: 0.05 };
    case 'region': case 'cluster': case 'city': {
      if (share(p.values, v => normalizeState(v) !== 'Unknown') > 0.7 && p.distinct <= 5) return { v: 0.05 };
      return p.distinct <= Math.max(30, p.values.length * 0.2) && perSite >= 0.5 && p.decimalShare < 0.05 ? { v: 0.85 } : { v: 0.1 };
    }
    case 'plannedRadiusKm': case 'taP95Km': return num >= 0.7 && (p.min ?? -1) >= 0 ? { v: 0.8 } : { v: 0 };
    default: return { v: 0.5 };
  }
}

// ---------------------------------------------------------------------------------------------
// Technology
// ---------------------------------------------------------------------------------------------

const NAME_TECH: [Tech, RegExp][] = [
  ['5G', /\b(5 ?g|nr|nrbts|nr ?cell?|gnb|gnodeb|nr ?arfcn|gscn|ssb|nci|ncgi|nr ?pci)\b/], ['4G', /\b(4 ?g|lte|lnbts|ln ?cell?|enb|enodeb|enodb|earfcn|eutra\w*|eci|ecgi)\b/],
  ['3G', /\b(3 ?g|umts|wcdma|rnc|wbts|w ?cell?|psc|cpich|rac|ura)\b/], ['2G', /\b(2 ?g|gsm|bsc|bsic|trx|tch|maio)\b/],
];

const isNodeNumber = (name: string, nums: number[]): boolean => {
  if (/\b(mrbts|enb|gnb|wbts|bts|site|node|id|eci|nci|cid)\b|enodeb|gnodeb/.test(name)) return true;
  const u = [...new Set(nums)].sort((a, b) => a - b);
  return u.length > 4 && u.slice(1).filter((n, i) => n - u[i] <= 2).length > u.length / 2;
};
export function detectTech(headers: string[], profiles: ColumnProfile[], context = ''): Tech | 'Mixed' {
  const s: Record<Tech, number> = { '2G': 0, '3G': 0, '4G': 0, '5G': 0 };
  const add = (t: Tech | null, n: number) => { if (t) s[t] += n; };
  const ctx = words(context).join(' ');
  for (const [t, re] of NAME_TECH) { if (re.test(ctx)) add(t, 6); add(t, Math.min(6, 2 * headers.filter(h => re.test(words(h).join(' '))).length)); }
  for (const p of profiles) {
    if (!p.values.length) continue;
    const name = words(p.header).join(' ');
    if (p.integerShare >= 0.9 && p.distinct <= 120) {
      if (share(p.nums, n => n > 100000 && n <= 3279165) >= 0.95 && p.distinct <= 40 && p.values.length > p.distinct * 3) { if (!isNodeNumber(name, p.nums)) add('5G', 10); }
      else if (share(p.nums, isUarfcn) >= 0.95 && !(share(p.nums, n => n >= 2937 && n <= 3088) === 1 && !/arfcn/.test(name))) add('3G', /arfcn|freq|channel/.test(name) ? 8 : 4);
      else if (/arfcn/.test(name) && share(p.nums, isEarfcn) >= 0.95) add('4G', 6);
    }
    // Cell names often carry the layer, such as _L18_ or _N78_
    if (p.distinctRatio > 0.8 && p.numericShare < 0.3) for (const [t, re] of [['3G', /[_-]U\d{2}/i], ['4G', /[_-]L\d{2}/i], ['5G', /[_-]NR?\d{2}/i]] as [Tech, RegExp][]) if (share(p.values, v => re.test(v)) >= 0.9) add(t, 4);
    // Names such as U900, L1800, B3 or n78
    if (p.distinct <= 60 && p.numericShare < 0.3) {
      const t = p.values.map(v => (/cc\b|\+\s*[bn]?\d/i.test(v) ? null : techOfBand(v)));
      if (share(t, x => x !== null) >= 0.8) {
        const c = new Map<Tech, number>(); for (const x of t) if (x) c.set(x, (c.get(x) ?? 0) + 1);
        const big = [...c].filter(([, n]) => n / t.length > 0.03);
        if (big.length > 1) return 'Mixed';
        add(big[0]?.[0] ?? null, 9);
      }
    }
  }
  const order = (Object.entries(s) as [Tech, number][]).sort((a, b) => b[1] - a[1]);
  // A column with exact technology words decides, unless the numbers prove something else
  for (const p of profiles) {
    if (!p.values.length || share(p.values, techWord) < 0.95) continue;
    const t = new Set(p.values.map(techOfText));
    if (t.size > 1 && order[0][1] < 15) return 'Mixed';
    if (t.size === 1 && /\b(tech\w*|rat|generation|network type)\b/.test(words(p.header).join(' '))) { const only = [...t][0]; if (only && order[0][1] - s[only] < 10) return only; }
  }
  if (order[0][1] < 2) return 'Mixed';
  return order[1][1] >= 6 && order[1][1] >= order[0][1] * 0.8 ? 'Mixed' : order[0][0];
}

// ---------------------------------------------------------------------------------------------
// Table preparation
// ---------------------------------------------------------------------------------------------

/** Splits "24.1, 54.2" into two columns and joins separate NCC and BCC columns into a BSIC. */
export function prepareTable(headers: string[], rows: string[][]): { headers: string[]; rows: string[][]; notes: string[] } {
  const notes: string[] = [], head = [...headers], make: ((r: string[]) => string)[] = [];
  const sample = rows.slice(0, 500);
  const cell = (r: string[], i: number) => String(r[i] ?? '').trim();
  const PAIR = /^\(?\s*(-?\d{1,3}[.]\d{3,})\s*[,;/ ]\s*(-?\d{1,3}[.]\d{3,})\s*\)?$/;
  const at = headers.findIndex((_, i) => { const v = sample.map(r => cell(r, i)).filter(Boolean); return v.length > 2 && share(v, x => PAIR.test(x)) >= 0.8; });
  if (at >= 0) {
    const lonFirst = /lon.*lat|x.*y/i.test(headers[at]);
    head.push(`${headers[at]} latitude`, `${headers[at]} longitude`);
    make.push(r => PAIR.exec(cell(r, at))?.[lonFirst ? 2 : 1] ?? '', r => PAIR.exec(cell(r, at))?.[lonFirst ? 1 : 2] ?? '');
    notes.push(`"${headers[at]}" holds both coordinates and was split.`);
  }
  const idx = (re: RegExp) => headers.findIndex(h => re.test(normalizeHeader(h)));
  const ncc = idx(/^ncc$/), bcc = idx(/^bcc$/);
  if (ncc >= 0 && bcc >= 0 && idx(/^bsic$/) < 0 && new Set(sample.map(r => cell(r, ncc) + cell(r, bcc))).size > 3) {
    head.push('BSIC'); make.push(r => (cell(r, ncc) !== '' && cell(r, bcc) !== '' ? cell(r, ncc) + cell(r, bcc) : ''));
    notes.push('NCC and BCC were joined to the BSIC.');
  }
  return make.length ? { headers: head, rows: rows.map(r => [...headers.map((_, i) => r[i] ?? ''), ...make.map(f => f(r))]), notes } : { headers, rows, notes };
}

/** Rows that belong to one place, found by coordinates, or by the column that best identifies a site. */
function findPlaces(headers: string[], rows: string[][], profiles: ColumnProfile[], c: Ctx): number[][] | undefined {
  const step = Math.max(1, Math.ceil(rows.length / 20000));
  const group = (key: (r: string[]) => string): number[][] => {
    const m = new Map<string, number[]>();
    for (let i = 0; i < rows.length; i += step) { const k = key(rows[i]); if (!k) continue; const a = m.get(k); if (a) a.push(i); else m.set(k, [i]); }
    return [...m.values()].filter(g => g.length > 1 && g.length <= 200).slice(0, 3000);
  };
  const best = (f: 'lat' | 'lon') => profiles.map(p => ({ p, s: (fit(p, f, c).own ?? fit(p, f, c).v * 0.6) + (scoreNames(headers[p.index], [f], {}, {}).get(f)?.score ?? 0) })).sort((a, b) => b.s - a.s)[0];
  const la = best('lat'), lo = best('lon');
  if (la && lo && la.p !== lo.p && la.s >= 0.9 && lo.s >= 0.9) {
    const g = group(r => { const a = String(r[la.p.index] ?? '').trim(), b = String(r[lo.p.index] ?? '').trim(); return isBlankValue(a) || isBlankValue(b) ? '' : `${a}|${b}`; });
    if (g.length >= 2) return g;
  }
  const code = profiles.filter(p => p.distinct > 1 && p.distinctRatio < 0.7 && p.nullShare < 0.2 && p.decimalShare < 0.05)
    .map(p => ({ p, s: Math.max(0, ...['siteCode', 'mrbtsId', 'siteName'].map(f => scoreNames(headers[p.index], [f], DEFAULT_SYNONYMS, {}).get(f)?.score ?? 0)) })).filter(x => x.s >= 0.8).sort((a, b) => b.s - a.s)[0]?.p;
  const g = code ? group(r => String(r[code.index] ?? '').trim()) : [];
  return g.length >= 2 ? g : undefined;
}

// ---------------------------------------------------------------------------------------------
// Assignment
// ---------------------------------------------------------------------------------------------

/** Best overall pairing of columns and fields (Hungarian method), so one wrong claim cannot push out a better one. */
function assign(score: number[][]): number[] {
  const rows = score.length, cols = score[0]?.length ?? 0, n = Math.max(rows, cols);
  if (!rows || !cols) return [];
  const cost = (i: number, j: number) => (i < rows && j < cols ? -score[i][j] : 0);
  const u = new Array<number>(n + 1).fill(0), v = new Array<number>(n + 1).fill(0), p = new Array<number>(n + 1).fill(0), way = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(n + 1).fill(Infinity), used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost(i0 - 1, j - 1) - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = new Array<number>(rows).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j] - 1 < rows && j - 1 < cols) out[p[j] - 1] = j - 1;
  return out;
}

const LIMIT = 0.55;

export function learnSchema(headers: string[], rows: string[][], options: LearnOptions = {}): LearnResult {
  const synonyms = options.synonyms || DEFAULT_SYNONYMS;
  const userSynonyms = options.userSynonyms || {};
  const bounds = options.countryBounds || { latMin: 22.5, latMax: 26.5, lonMin: 51.0, lonMax: 56.5 };
  const notes: string[] = [];

  // A saved template decides first (same columns, or at least 80% of them)
  const fp = headerFingerprint(headers);
  let matchedTemplate = options.templates?.find(t => t.fingerprint === fp);
  let templateMatchType: LearnResult['templateMatchType'] = matchedTemplate ? 'exact' : undefined;
  if (!matchedTemplate && options.templates?.length) {
    const mine = new Set(headers.map(normalizeHeader));
    let best = 0;
    for (const t of options.templates) {
      const other = new Set(t.headers.map(normalizeHeader));
      const jac = [...mine].filter(h => other.has(h)).length / Math.max(1, new Set([...mine, ...other]).size);
      if (jac >= 0.8 && jac > best) { best = jac; matchedTemplate = t; templateMatchType = 'similar'; }
    }
  }

  const fields = [...new Set([...Object.keys(synonyms), ...Object.keys(PATTERNS)])].filter(f => f !== 'time'); // time belongs to KPI files
  const first = headers.map((h, i) => profileColumn(i, h, rows));
  const tech = options.tech ?? detectTech(headers, first, options.context);
  const ctx: Ctx = { tech, bounds, starts: null, drawn: headers.some(h => /^(object|symbol|icon|style|sector) ?(size|radius|length)$/.test(words(h).map(spellWord).join(' ')) || jaroWinkler(words(h).join(''), 'objectsize') > 0.9) };
  const places = findPlaces(headers, rows, first, ctx);
  const profiles = places ? headers.map((h, i) => profileColumn(i, h, rows, places)) : first;
  const names = profiles.map(p => scoreNames(p.header, fields, synonyms, userSynonyms));
  const cellCol = profiles.map(p => { const f = fit(p, 'cellName', ctx); return { p, s: f.v < 0.5 ? 0 : (f.own ?? 0) + (names[p.index].get('cellName')?.score ?? 0) }; }).sort((a, b) => b.s - a.s)[0];
  if (cellCol?.s) { ctx.starts = new Set(); for (const n of cellCol.p.values) for (let k = 3; k < Math.min(n.length, 40); k++) ctx.starts.add(n.slice(0, k)); }

  // A well-known name that does not fit its values stays unused. Guessing another meaning would be worse
  const clearName = names.map(m => [...m.values()].some(h => h.score >= 0.95));
  const matrix: MappingCandidate[][] = profiles.map((p, i) => fields.map(f => {
    const h = names[i].get(f) ?? { score: 0, by: '', user: false };
    const x = h.score > 0 || p.values.length ? fit(p, f, ctx) : { v: 0 };
    let score = 0;
    if (h.user) score = 1.2;
    else if (x.v > 0.15) {
      score = h.score >= 0.3 ? 0.55 * h.score + 0.45 * x.v : 0;
      if (h.score >= 0.95 && x.v >= 0.5) score = Math.max(score, 0.9 + 0.08 * x.v);
      // Two or three rows are too few to recognise a column without its name
      if (x.own && p.values.length >= 4 && (h.score >= 0.3 || !clearName[i])) score = Math.max(score, 0.82 * x.own + 0.12 * h.score);
      // Of two equal columns the fuller one wins, then the first one
      score -= p.nullShare * 0.08 + i * 1e-5;
    }
    const why = [h.by, x.why && x.v > 0.15 ? x.why : ''].filter(Boolean).join(', ');
    return { field: f, score: Number(Math.max(0, score).toFixed(4)), headerScore: Number(h.score.toFixed(2)), valueScore: Number(x.v.toFixed(2)), evidence: why ? why[0].toUpperCase() + why.slice(1) : '', ...(h.score >= 0.6 && x.v <= 0.15 ? { evidence: `Not used as ${f}: ${x.why ?? 'the values do not fit the name'}` } : {}) };
  }));

  const fromTemplate = new Map<number, string>(), taken = new Set<string>();
  if (matchedTemplate) {
    const tmpl = new Map(Object.entries(matchedTemplate.mapping).map(([h, f]) => [normalizeHeader(h), f]));
    headers.forEach((h, i) => { const f = tmpl.get(normalizeHeader(h)); if (f && !taken.has(f)) { fromTemplate.set(i, f); taken.add(f); } });
  }
  const picks = assign(matrix.map((cands, i) => cands.map(c => (fromTemplate.has(i) || taken.has(c.field) || c.score < LIMIT ? 0 : c.score))));

  const decisions: ColumnMappingDecision[] = headers.map((h, i) => {
    const ranked = [...matrix[i]].sort((a, b) => b.score - a.score);
    const base = { columnIndex: i, header: h, candidates: ranked.filter(c => c.score > 0).slice(0, 5), profile: profiles[i] };
    if (fromTemplate.has(i)) return { ...base, mappedField: fromTemplate.get(i)!, confidence: 1, status: templateMatchType === 'exact' ? 'accepted' as const : 'suggested' as const, reason: `Applied saved template "${matchedTemplate!.name}" (${templateMatchType} header match).` };
    const pick = picks[i] >= 0 && matrix[i][picks[i]].score >= LIMIT && !taken.has(matrix[i][picks[i]].field) ? matrix[i][picks[i]] : null;
    if (!pick) {
      const refused = matrix[i].filter(c => c.evidence.startsWith('Not used')).sort((a, b) => b.headerScore - a.headerScore)[0];
      return { ...base, mappedField: null, confidence: 0, status: 'unmapped' as const, reason: refused?.evidence ?? (ranked[0]?.score >= LIMIT ? `Looks like ${ranked[0].field}, but another column fits better.` : 'Not needed.') };
    }
    const rival = ranked.find(c => c.field !== pick.field);
    const minor = ['siteName', 'carrierLabel', 'region', 'cluster', 'city'].includes(pick.field);
    const unsure = !minor && (pick.score < 0.7 || (rival && pick.score - rival.score < 0.05 && !picks.some((k, j) => j !== i && k >= 0 && matrix[j][k].field === rival.field && matrix[j][k].score >= LIMIT)));
    return { ...base, mappedField: pick.field, confidence: Math.min(1, pick.score), status: unsure ? 'ambiguous' as const : pick.score >= 0.85 ? 'accepted' as const : 'suggested' as const, reason: `${pick.evidence || 'The values fit'}.${unsure ? ' Please check.' : ''}` };
  });

  const settle = (from: string, to: string, when: (d: ColumnMappingDecision) => boolean, note: string) => {
    if (decisions.some(d => d.mappedField === to)) return;
    const d = decisions.find(x => x.mappedField === from && when(x));
    if (d) { d.mappedField = to; d.reason = note; if (d.status === 'ambiguous') d.status = 'suggested'; }
  };
  // A site needs a code. A name column without spaces serves as one.
  settle('siteName', 'siteCode', d => d.profile.values.length > 0 && !d.status.startsWith('unmapped'), 'The only site column, so it identifies the site.');
  const bw = decisions.find(d => d.mappedField === 'dlBwMHz');
  if (bw) { const u = bandwidthReader(bw.profile.values, tech).unit; if (u !== 'MHz') notes.push(`"${bw.header}" is read as ${u} and converted to MHz.`); }
  const ssb = decisions.find(d => d.mappedField === 'ssbArfcn');
  if (ssb && !/ssb|gscn/i.test(ssb.header)) notes.push(`"${ssb.header}" holds SSB positions, not carrier centres, and is compared with the SSB of the dump.`);
  return { decisions, tech, notes, matchedTemplate, templateMatchType };
}

export function headerFingerprint(headers: string[]): string {
  return headers.map(normalizeHeader).sort().join('|');
}
