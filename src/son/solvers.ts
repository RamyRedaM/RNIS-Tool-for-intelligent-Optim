import { DEFAULT_CONFIG, type RnisConfig } from '../config/defaults';
import { uid } from '../core/security';
import { extractTransportLinks } from '../dump/nokiaRaml';
import { secondCopies } from '../model/identifiers';
import { angleDiffDeg, bearingDegrees } from '../geo/geodesy';
import { bandApproxFreqMHz, prachMaxRadiusKm, prachRootsNeeded, zczcToNcs } from '../model/bands';
import type { BaselineSnapshot, Cell, HourlyCellProfile, NeighborHoStat, ProjectState, Relation, SonChangeItem, SonFunctionId, SonRunResult, SonRunSummaryMetric } from '../model/types';
import { SON_FUNCTION_BY_ID, ensureSonState, evaluateSonReadiness } from './catalog';
import { DumpIndex, distM, effectiveProject, facing, groupBy, located, neighbourhood, relationMap, sameSector, sonDataKey, sonRunKey } from './context';

/**
 * Deterministic SON planning functions for 2G, 3G, 4G and 5G. They run the same way in the worker, on the page and in tests.
 *
 * Rules for every function:
 * - Work on the values the audit uses (live dump values first), not on the raw CSDB values.
 * - Never invent an input or a "previous value". A cell without the needed data is counted and reported, not treated as good.
 * - "After" figures are measured again on the planned network. They are never assumed to be zero.
 */

type Policy = Record<string, string | number | boolean>;
type Change = Omit<SonChangeItem, 'id' | 'runId' | 'functionId' | 'approvalStatus'>;
type Outcome = { changes: Change[]; metrics: SonRunSummaryMetric[]; notes: string[]; chartData?: SonRunResult['chartData'] };

export const MAX_STORED_CHANGES = 5000;
const NO_ADDRESS = 'A new object needs an ID from the operator, so it is not part of the plan XML.';
const ADVICE = 'This is a recommendation to work on, not a parameter change.';
const codeOfCell = (c: Cell) => c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? c.gsm?.bcch ?? null;
const rsiOfCell = (c: Cell) => c.lte?.rsi ?? c.nr?.rsi ?? null;
const areaOfCell = (c: Cell) => c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? c.gsm?.lac ?? null;
const cmp = (label: string, before: number, after: number): SonRunSummaryMetric => ({ label, before, after, delta: String(after - before), good: after <= before });
const same = (label: string, v: string | number): SonRunSummaryMetric => ({ label, before: v, after: v });
const cellTarget = (c: Cell) => ({ tech: c.tech, targetType: 'cell' as const, targetKey: c.cellKey, targetName: c.cellName, siteKey: c.siteKey });
const relTarget = (a: Cell, b: Cell) => ({ tech: a.tech, targetType: 'relation' as const, targetKey: `${a.cellKey}->${b.cellKey}`, targetName: `${a.cellName} → ${b.cellName}`, siteKey: a.siteKey });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Save the current identities, so that a later import can be compared with them. */
export function captureBaselineSnapshot(project: ProjectState, label?: string, config: RnisConfig = DEFAULT_CONFIG): BaselineSnapshot {
  const now = new Date().toISOString();
  return {
    id: uid('base'), label: label?.trim() || `Snapshot ${now.slice(0, 16).replace('T', ' ')}`, capturedAt: now,
    cells: effectiveProject(project, config).cells.map((c) => ({ siteKey: c.siteKey, cellKey: c.cellKey, cellName: c.cellName, tech: c.tech, band: c.band, pciOrPscOrBcch: codeOfCell(c), rsi: rsiOfCell(c), tacOrLac: areaOfCell(c) })),
  };
}

// ---------------------------------------------------------------------------------------------
// PCI and scrambling code planning
// ---------------------------------------------------------------------------------------------

interface CodeItem { cell: Cell; carrier: string; code: number | null; maxCode: number; field: string; locked: boolean }
interface CodeOpts { reuseDistKm: number; mod3: boolean; mod4: boolean; mod6: boolean; maxRetunes: number }
interface CodeCount { collision: number; confusion: number; mod3: number; extra: number }

function planCodes(items: CodeItem[], relations: Relation[], dump: DumpIndex, o: CodeOpts) {
  const maxM = o.reuseDistKm * 1000;
  const rel = relationMap(relations);
  const itemOf = new Map(items.map((i) => [i.cell.cellKey, i]));
  const code = new Map(items.map((i) => [i.cell.cellKey, i.code ?? -1]));
  const groups = new Map([...groupBy(items, (i) => i.carrier)].map(([k, g]) => [k, { g, nb: neighbourhood(g.map((i) => i.cell), rel) }]));
  const usesMod3 = (i: CodeItem) => o.mod3 && i.cell.tech !== '3G'; // modulo rules belong to PCI, not to scrambling codes

  /** Neighbours a cell reports: configured relations and its own site, on one carrier. */
  const reported = (key: string, siteOf: Cell | undefined, carrier: string): Set<string> => {
    const out = new Set<string>();
    for (const k of rel.get(key) ?? []) if (itemOf.get(k)?.carrier === carrier) out.add(k);
    if (siteOf) for (const c of groups.get(carrier)!.nb.site(siteOf)) out.add(c.cellKey);
    out.delete(key);
    return out;
  };

  const measure = (): CodeCount => {
    const n: CodeCount = { collision: 0, confusion: 0, mod3: 0, extra: 0 };
    for (const [carrier, { g, nb }] of groups) {
      for (const [k, bucket] of groupBy(g, (i) => String(code.get(i.cell.cellKey)))) {
        if (k === '-1') continue;
        for (let i = 0; i < bucket.length; i++) for (let j = i + 1; j < bucket.length; j++) {
          const a = bucket[i].cell, b = bucket[j].cell;
          if (a.siteKey === b.siteKey || rel.get(a.cellKey)?.has(b.cellKey) || distM(a, b) <= maxM) n.collision++;
        }
      }
      for (const i of g) {
        for (const c of nb.site(i.cell)) {
          if (c.cellKey < i.cell.cellKey) continue;
          const x = code.get(i.cell.cellKey)!, y = code.get(c.cellKey)!;
          if (x < 0 || y < 0) continue;
          if (usesMod3(i) && x % 3 === y % 3) n.mod3++;
          if (o.mod4 && x % 4 === y % 4) n.extra++;
          if (o.mod6 && x % 6 === y % 6) n.extra++;
        }
      }
      const servers = new Set(g.flatMap((i) => [...(rel.get(i.cell.cellKey) ?? [])]));
      for (const s of servers) {
        const seen = new Map<number, number>();
        for (const k of reported(s, itemOf.get(s)?.carrier === carrier ? itemOf.get(s)!.cell : undefined, carrier)) { const v = code.get(k)!; if (v >= 0) seen.set(v, (seen.get(v) ?? 0) + 1); }
        for (const c of seen.values()) n.confusion += c - 1;
      }
    }
    return n;
  };

  /** Conflicts per possible code for one cell. Hard conflicts decide, soft ones only break ties. */
  const table = (it: CodeItem) => {
    const { nb } = groups.get(it.carrier)!;
    const c = it.cell, size = it.maxCode + 1;
    const direct = new Float64Array(size), closeness = new Float64Array(size), confuse = new Float64Array(size), soft3 = [0, 0, 0];
    const site = nb.site(c).map((x) => code.get(x.cellKey)!).filter((v) => v >= 0);
    for (const x of nb.near(c, maxM)) {
      const v = code.get(x.cellKey)!;
      if (v < 0) continue;
      const d = distM(c, x);
      direct[v]++; closeness[v] += d <= maxM ? 1 - d / Math.max(1, maxM) : 0.5;
      if (usesMod3(it) && x.siteKey !== c.siteKey && d <= 2400 && facing(c, x)) soft3[v % 3]++;
    }
    const seen = new Set<string>([c.cellKey]);
    for (const s of rel.get(c.cellKey) ?? []) for (const k of reported(s, itemOf.get(s)?.carrier === it.carrier ? itemOf.get(s)!.cell : undefined, it.carrier)) {
      if (seen.has(k)) continue; seen.add(k);
      const v = code.get(k)!; if (v >= 0) confuse[v]++;
    }
    const mods = (v: number) => site.reduce((s, x) => s + (usesMod3(it) && x % 3 === v % 3 ? 10 : 0) + (o.mod4 && x % 4 === v % 4 ? 1 : 0) + (o.mod6 && x % 6 === v % 6 ? 1 : 0), 0);
    return {
      hard: (v: number) => (v < 0 ? Infinity : direct[v] * 1e6 + confuse[v] * 1e3 + mods(v)),
      soft: (v: number) => closeness[v] * 100 + soft3[v % 3] + (c.tech === '5G' ? site.filter((x) => x % 30 === v % 30).length * 0.5 : 0),
      why: (v: number) => (v < 0 ? ['has no code yet'] : [direct[v] ? `shares it with ${plural(direct[v], 'cell')} within ${o.reuseDistKm} km or in its neighbour list` : '', confuse[v] ? 'a neighbour already reports the same code' : '', mods(v) >= 10 ? 'same mod 3 as another sector of the site' : mods(v) ? 'same mod 4 or mod 6 as another sector of the site' : ''].filter(Boolean)),
    };
  };

  const before = measure();
  const queue = items.filter((i) => !i.locked).map((it) => ({ it, h: table(it).hard(code.get(it.cell.cellKey)!) })).filter((x) => x.h > 0).sort((a, b) => b.h - a.h || a.it.cell.cellKey.localeCompare(b.it.cell.cellKey));
  const changes: Change[] = [];
  let skipped = 0, stuck = 0;
  for (const { it } of queue) {
    const cur = code.get(it.cell.cellKey)!;
    const t = table(it), h = t.hard(cur);
    if (h === 0) continue; // solved by an earlier change
    if (changes.length >= o.maxRetunes) { skipped++; continue; }
    let best = cur, bh = h, bs = Infinity;
    const start = (cur + 1) % (it.maxCode + 1);
    for (let s = 0; s <= it.maxCode; s++) {
      const v = (start + s) % (it.maxCode + 1), vh = t.hard(v);
      if (vh > bh || vh >= h) continue;
      const vs = t.soft(v);
      if (vh < bh || vs < bs) { best = v; bh = vh; bs = vs; }
    }
    if (best === cur) { stuck++; continue; }
    code.set(it.cell.cellKey, best);
    changes.push({
      ...cellTarget(it.cell), action: 'UPDATE', ...dump.field(it.cell, it.field, it.code, best),
      previousValue: cur < 0 ? 'not set' : String(cur), proposedValue: String(best), rollbackValue: cur < 0 ? 'not set' : String(cur),
      reason: `${cur < 0 ? 'The cell' : `Code ${cur}`}: ${t.why(cur).join('; ')}.${bh > 0 ? ' The new code reduces the conflict but does not remove it.' : ''}`,
      confidence: bh > 0 ? 'C' : h >= 1e6 ? 'A' : 'B', impactScore: h >= 1e6 ? 92 : h >= 1e3 ? 80 : 70,
    });
  }
  return { changes, before, after: measure(), skipped, stuck, hasRelations: rel.size > 0 };
}

const codeField = (c: Cell) => (c.tech === '4G' ? { carrier: `4G:${c.lte?.earfcnDl ?? c.band}`, code: c.lte?.pci ?? null, maxCode: 503, field: 'lte.pci' }
  : c.tech === '5G' ? { carrier: `5G:${c.nr?.ssbArfcn ?? c.nr?.arfcnDl ?? c.band}`, code: c.nr?.pci ?? null, maxCode: 1007, field: 'nr.pci' }
    : { carrier: `3G:${c.umts?.uarfcnDl ?? c.band}`, code: c.umts?.psc ?? null, maxCode: 511, field: 'umts.psc' });

// ---------------------------------------------------------------------------------------------
// PRACH root sequences
// ---------------------------------------------------------------------------------------------

interface Prach { cell: Cell; L: 839 | 139; mod: number; rsi: number; origRsi: number | null; z: number; origZ: number; radius: number | null; cfg?: number | null; f?: number | null; locked: boolean }
const rangesOverlap = (a: number, na: number, b: number, nb: number, mod: number) => (((b - a) % mod) + mod) % mod < na || (((a - b) % mod) + mod) % mod < nb;

function planPrach(cells: Cell[], relations: Relation[], dump: DumpIndex, o: { reuseDistKm: number; upsize: boolean; locked: (c: Cell) => boolean }): Outcome {
  const maxM = o.reuseDistKm * 1000;
  const rel = relationMap(relations);
  let noData = 0, highSpeed = 0, noRadius = 0, shortSeq = 0;
  const items: Prach[] = [];
  for (const c of cells) {
    const p = c.tech === '5G' ? c.nr : c.lte;
    const L = c.tech === '5G' ? c.nr?.prachSeqLength : 839;
    const locked = o.locked(c);
    if (p?.zczc === null || p?.zczc === undefined || (L !== 839 && L !== 139) || zczcToNcs(p.zczc, L) === null || ((p.rsi === null || p.rsi === undefined) && locked)) { noData++; continue; }
    if (c.lte?.highSpeedFlag) { highSpeed++; continue; }
    const radius = p.plannedRadiusKm ?? null;
    if (!radius) noRadius++; else if (L === 139) shortSeq++;
    items.push({ cell: c, L, mod: L === 839 ? 838 : 138, rsi: p.rsi ?? -1, origRsi: p.rsi ?? null, z: p.zczc, origZ: p.zczc, radius, cfg: p.prachConfigIndex, f: c.lte?.prachFreqOffset ?? c.nr?.msg1FreqStart, locked });
  }
  const byKey = new Map(items.map((i) => [i.cell.cellKey, i]));
  const groups = [...groupBy(items, (i) => `${i.cell.tech}:${i.L}:${i.cell.lte?.earfcnDl ?? i.cell.nr?.arfcnDl ?? i.cell.band}`).values()].map((g) => ({ g, nb: neighbourhood(g.map((i) => i.cell), rel) }));
  const roots = (i: Prach) => prachRootsNeeded(i.L, zczcToNcs(i.z, i.L)!);
  const known = (v: unknown) => v !== null && v !== undefined;
  const separated = (a: Prach, b: Prach) => known(a.cfg) && known(b.cfg) && known(a.f) && known(b.f) && (a.cfg !== b.cfg || a.f !== b.f);
  const clash = (a: Prach, b: Prach) => a.rsi >= 0 && b.rsi >= 0 && !separated(a, b) && rangesOverlap(a.rsi, roots(a), b.rsi, roots(b), a.mod);
  const overlaps = () => { let n = 0; for (const { g, nb } of groups) for (const a of g) for (const c of nb.near(a.cell, maxM)) if (a.cell.cellKey < c.cellKey && clash(a, byKey.get(c.cellKey)!)) n++; return n; };
  const range = (i: Prach, z = i.z) => { const n = zczcToNcs(z, 839); return n === null ? null : n <= 0 ? Infinity : prachMaxRadiusKm(n) ?? 0; };
  const undersized = (i: Prach) => i.L === 839 && Boolean(i.radius) && (range(i) ?? Infinity) < i.radius!;
  const countSmall = () => items.filter(undersized).length;

  const before = { ov: overlaps(), small: countSmall() };
  const changes: Change[] = [];
  let noRoot = 0;
  if (o.upsize) for (const i of items) {
    if (i.locked || !undersized(i)) continue;
    let z = i.z + 1;
    while (z <= 15 && !((range(i, z) ?? 0) >= i.radius!)) z++;
    if (z > 15) continue;
    const was = range(i)!;
    i.z = z;
    changes.push({
      ...cellTarget(i.cell), action: 'UPDATE', ...dump.field(i.cell, i.cell.tech === '5G' ? 'nr.zczc' : 'lte.zczc', i.origZ, z), previousValue: String(i.origZ), proposedValue: String(z), rollbackValue: String(i.origZ),
      reason: `The cyclic shift supports ${was} km, but the planned radius is ${i.radius} km. The larger value needs ${plural(roots(i), 'root')}.`, confidence: 'A', impactScore: 86,
    });
  }
  for (const { g, nb } of groups) for (const a of g) {
    if (a.locked) continue;
    const others = [...nb.near(a.cell, maxM)].map((c) => byKey.get(c.cellKey)!).filter((b) => b.rsi >= 0 && !separated(a, b));
    if (a.rsi >= 0 && !others.some((b) => clash(a, b))) continue;
    const used = new Uint8Array(a.mod);
    for (const b of others) for (let k = 0, n = roots(b); k < n; k++) used[(b.rsi + k) % a.mod] = 1;
    const n = roots(a);
    const free = (r: number) => { for (let k = 0; k < n; k++) if (used[(r + k) % a.mod]) return false; return true; };
    let next = -1;
    for (let r = 0; r + n <= a.mod && next < 0; r += n) if (free(r)) next = r;
    for (let r = 0; r < a.mod && next < 0; r++) if (free(r)) next = r;
    if (next < 0) { noRoot++; continue; }
    const prev = a.origRsi === null ? 'not set' : String(a.origRsi);
    a.rsi = next;
    changes.push({
      ...cellTarget(a.cell), action: 'UPDATE', ...dump.field(a.cell, a.cell.tech === '5G' ? 'nr.rsi' : 'lte.rsi', a.origRsi, next), previousValue: prev, proposedValue: String(next), rollbackValue: prev,
      reason: a.origRsi === null ? `No root sequence is set. ${next} is free within ${o.reuseDistKm} km.` : `Its ${plural(n, 'root')} overlap with a neighbour within ${o.reuseDistKm} km (counted modulo ${a.mod}).`, confidence: 'A', impactScore: 88,
    });
  }
  const after = { ov: overlaps(), small: countSmall() };
  return {
    changes,
    metrics: [cmp('Root Overlaps', before.ov, after.ov), cmp('Undersized Ncs', before.small, after.small), same('Cells Evaluated', items.length), { label: 'Changes Proposed', before: 0, after: changes.length }],
    notes: [
      `Evaluated ${plural(items.length, 'cell')} on ${plural(groups.length, 'carrier')}.`,
      noData ? `${plural(noData, 'cell')} not evaluated: root sequence, zero correlation zone or sequence length is missing.` : '',
      highSpeed ? `${plural(highSpeed, 'high-speed cell')} not evaluated: restricted sets need a different calculation.` : '',
      noRadius ? `The cell radius was not checked for ${plural(noRadius, 'cell')} without a planned radius.` : '', shortSeq ? `The cell radius was not checked for ${plural(shortSeq, 'cell')} with sequence length 139.` : '',
      noRoot ? `${plural(noRoot, 'cell')} found no free root sequence. Use a shorter reuse distance or separate PRACH in time or frequency.` : '', !o.upsize && before.small ? 'Automatic Ncs increase is off.' : '',
    ].filter(Boolean),
    chartData: { kind: 'bars', title: 'PRACH conflicts', labels: ['Root Overlaps', 'Undersized Ncs'], seriesA: [before.ov, before.small], seriesB: [after.ov, after.small], seriesALabel: 'Before', seriesBLabel: 'After' },
  };
}

// ---------------------------------------------------------------------------------------------
// The functions
// ---------------------------------------------------------------------------------------------

interface Ctx {
  p: ProjectState; config: RnisConfig; dump: DumpIndex; byKey: Map<string, Cell>;
  num: (k: string) => number; bool: (k: string) => boolean; text: (k: string) => string;
}

function asc({ p, num, bool, text }: Ctx): Outcome {
  const siteCode = text('siteCode').toUpperCase();
  const lat = num('lat'), lon = num('lon'), sectors = Math.round(num('sectors'));
  const exists = p.sites.some((s) => [s.siteCode, ...(s.aliases ?? [])].some((k) => k.toUpperCase() === siteCode));
  const pool = ensureSonState(p).ascPool;
  const free = (start: number, used: (string | undefined | null)[]) => { const s = new Set(used.filter(Boolean).map(Number)); let n = start; while (s.has(n)) n++; return n; };
  const mrbts = free(pool.mrbtsIdNext, [...p.nodes.map((n) => n.mrbtsId), ...p.cells.map((c) => c.mrbtsId)]);
  const enb = free(pool.enbIdNext, p.cells.map((c) => c.lte?.enbId)), gnb = free(pool.gnbIdNext, p.cells.map((c) => c.nr?.gnbId));
  const wbts = free(pool.wbtsIdNext, [...p.nodes.map((n) => n.wbtsId), ...p.cells.map((c) => c.wbtsId)]);
  const pseudo = { siteKey: `NEW:${siteCode}`, cellKey: 'NEW', lat, lon } as Cell;
  const TODO = 'to be assigned';
  const changes: Change[] = [{
    tech: 'Multi', targetType: 'site', targetKey: `SITE:${siteCode}`, targetName: siteCode, action: 'CREATE', moClass: 'MRBTS', parameter: 'site data', previousValue: exists ? 'site code already exists' : 'none',
    proposedValue: `MRBTS=${mrbts}; LAT=${lat}; LON=${lon}; IP and VLAN: ${TODO}`, rollbackValue: 'remove the draft', planBlock: NO_ADDRESS,
    reason: exists ? `Site ${siteCode} already exists in the project. Check whether this is an extension.` : 'New site. The IDs are not used in the loaded data. Check them against your own number ranges.', confidence: exists ? 'C' : 'B', impactScore: 95,
  }];
  const notes: string[] = [];
  const techs: string[] = [];
  const plan = (tech: Cell['tech'], flag: string, node: string, moClass: string, suffix: string, delta: number, size: number, codeName: string, carrierName: string) => {
    if (!bool(flag)) return;
    techs.push(tech);
    // The nearest cell of the same technology is the template: real carrier, area code and cyclic shift instead of invented ones
    const all = p.cells.filter((c) => c.tech === tech && located(c)).map((c) => ({ c, d: distM(pseudo, c) })).sort((a, b) => a.d - b.d);
    const t = all[0]?.c;
    const carrierOf = (c: Cell) => c.lte?.earfcnDl ?? c.nr?.arfcnDl ?? c.umts?.uarfcnDl ?? null;
    const near = all.filter((x) => x.d <= 4000 && (tech === '2G' || !t || carrierOf(x.c) === carrierOf(t))).map((x) => x.c);
    if (!t) notes.push(`No ${tech} cell is loaded, so its carrier and area code stay open.`);
    const used = new Set(near.map(codeOfCell).filter((v): v is number => v !== null));
    const channels = tech === '2G' ? [...new Set(p.cells.filter((c) => c.tech === '2G' && c.band === t?.band).map((c) => c.gsm?.bcch).filter((v): v is number => v !== null && v !== undefined))].sort((a, b) => a - b) : [];
    const seq = tech === '5G' ? t?.nr?.prachSeqLength : 839;
    const L = tech !== '2G' && tech !== '3G' && (seq === 839 || seq === 139) ? seq : null;
    const z = t?.lte?.zczc ?? t?.nr?.zczc ?? null;
    const ncs = L && z !== null ? zczcToNcs(z, L) : null;
    const need = L && ncs !== null ? prachRootsNeeded(L, ncs) : 0;
    const mod = L === 139 ? 138 : 838;
    const taken = near.map((c) => { const r = rsiOfCell(c), cz = c.lte?.zczc ?? c.nr?.zczc ?? null; const n = L && cz !== null ? zczcToNcs(cz, L) : null; return r !== null && L && n !== null ? { r, n: prachRootsNeeded(L, n) } : null; }).filter((x): x is { r: number; n: number } => x !== null);
    for (let s = 0; s < sectors; s++) {
      let code: number | null = null;
      if (tech === '2G') code = channels.find((ch) => ![...used].some((u) => Math.abs(u - ch) <= 1)) ?? null;
      else for (let v = 0; v < size && code === null; v++) if (!used.has(v) && (tech === '3G' || v % 3 === s % 3)) code = v;
      if (code !== null) used.add(code);
      let rsi: number | null = null;
      if (need) for (let r = 0; r + need <= mod && rsi === null; r += need) if (!taken.some((x) => rangesOverlap(r, need, x.r, x.n, mod))) rsi = r;
      if (rsi !== null) taken.push({ r: rsi, n: need });
      const carrier = t ? carrierOf(t) : null;
      changes.push({
        tech, targetType: 'cell', targetKey: `NEW:${tech}:${siteCode}:${s + 1}`, targetName: `${siteCode}_${suffix}_S${s + 1}`, action: 'CREATE', moClass, parameter: 'cell data', previousValue: 'none',
        proposedValue: [node, `LCR=${delta + s}`, tech === '2G' ? '' : `${carrierName}=${carrier ?? TODO}`, `${codeName}=${code ?? TODO}`, tech === '4G' || tech === '5G' ? `RSI=${rsi ?? TODO}` : '', `${tech === '4G' || tech === '5G' ? 'TAC' : 'LAC'}=${(t && areaOfCell(t)) ?? TODO}`, `AZ=${Math.round((360 / sectors) * s)}`].filter(Boolean).join('; '),
        rollbackValue: 'remove the draft', planBlock: NO_ADDRESS, reason: t ? `${codeName} is not used by ${plural(near.length, `${tech} cell`)} within 4 km. Carrier and area code follow ${t.cellName}, the nearest ${tech} cell.` : `No ${tech} cell is loaded for comparison.`,
        confidence: t && code !== null ? 'B' : 'C', impactScore: 85,
      });
    }
  };
  plan('2G', 'include2g', 'BSC=to be assigned', 'BTS', 'G', 1, 0, 'BCCH', '');
  plan('3G', 'include3g', `WBTS=${wbts}`, 'WCEL', 'U', 1, 512, 'PSC', 'UARFCN');
  plan('4G', 'include4g', `eNB=${enb}`, 'LNCEL', 'L', 21, 504, 'PCI', 'EARFCN');
  plan('5G', 'include5g', `gNB=${gnb}`, 'NRCELL', 'N', 101, 1008, 'PCI', 'NR-ARFCN');
  return {
    changes, notes: [`Drafted ${techs.join(', ') || 'no technology'} for ${siteCode} with ${plural(sectors, 'sector')}.`, ...notes],
    metrics: [{ label: 'Site Code', before: exists ? 'Exists' : 'New', after: siteCode, good: !exists }, { label: 'RATs Created', before: 0, after: techs.length }, { label: 'Draft Objects', before: 0, after: changes.length }, { label: 'MRBTS ID', before: 'Unassigned', after: mrbts }],
  };
}

function codes(fnId: SonFunctionId, { p, dump, num, bool, text }: Ctx): Outcome {
  const auto = fnId === 'enb_auto_plan' || fnId === 'gnb_auto_plan';
  const techs = fnId === 'pci_reuse' ? ['3G', '4G', '5G'] : fnId === 'enb_auto_plan' || fnId === 'pci_reuse_lte' ? ['4G'] : ['5G'];
  const notes: string[] = [];
  let targets = new Set<string>();
  if (auto) {
    const wanted = text('targetFilter').split(/[,;\s]+/).map((s) => s.toUpperCase()).filter(Boolean);
    const withTech = new Set(p.cells.filter((c) => techs.includes(c.tech)).map((c) => c.siteCode.toUpperCase()));
    targets = new Set(wanted.length ? wanted.filter((s) => withTech.has(s)) : [...new Set(p.sites.flatMap((s) => [s.siteCode, ...(s.aliases ?? [])]).map((s) => s.toUpperCase()))].filter((s) => withTech.has(s)).slice(-3));
    const unknown = wanted.filter((s) => !withTech.has(s));
    if (unknown.length) notes.push(`Not found with ${techs[0]} cells: ${unknown.slice(0, 10).join(', ')}.`);
    notes.push(targets.size ? `Planned ${plural(targets.size, 'site')}: ${[...targets].slice(0, 10).join(', ')}. All other cells stay as they are.` : 'No site was planned.');
  }
  const cells = p.cells.filter((c) => techs.includes(c.tech));
  const items: CodeItem[] = cells.map((c) => ({ cell: c, ...codeField(c), locked: auto && !targets.has(c.siteCode.toUpperCase()) }));
  const noCode = items.filter((i) => i.code === null && !(auto && !i.locked)).length;
  const res = planCodes(items.filter((i) => i.code !== null || (auto && !i.locked)), p.relations, dump, {
    reuseDistKm: num('reuseDistKm'), mod3: bool('enforceMod3'), mod4: fnId === 'pci_opt_5g' && bool('enforceMod4'), mod6: fnId === 'pci_reuse_lte' && bool('enforceMod6'), maxRetunes: auto ? Infinity : num('maxRetunes'),
  });
  const changes = [...res.changes];
  const { before: b, after: a } = res;
  if (auto) {
    const pr = planPrach(cells, p.relations, dump, { reuseDistKm: num('reuseDistKm'), upsize: true, locked: (c) => !targets.has(c.siteCode.toUpperCase()) });
    changes.push(...pr.changes); notes.push(...pr.notes.slice(1).map((n) => `PRACH: ${n}`));
  } else notes.push(`Evaluated ${plural(items.length - noCode, 'cell')} with a reuse distance of ${num('reuseDistKm')} km.`);
  if (noCode) notes.push(`${plural(noCode, 'cell')} without a code not evaluated.`);
  if (!res.hasRelations) notes.push('Confusion was not evaluated, because no neighbour relations are loaded.');
  if (res.skipped) notes.push(`${plural(res.skipped, 'cell')} still in conflict: the limit of ${num('maxRetunes')} retunes was reached.`);
  if (res.stuck) notes.push(`${plural(res.stuck, 'cell')} found no better code.`);
  if (changes.length > 1) notes.push('The "after" figures are valid only if all proposals are applied together.');
  const extra = fnId === 'pci_opt_5g' ? 'mod 4' : fnId === 'pci_reuse_lte' ? 'mod 6' : '';
  return {
    changes, notes,
    metrics: [cmp('Collisions', b.collision, a.collision), res.hasRelations ? cmp('Confusions', b.confusion, a.confusion) : same('Confusions', 'n/a'), cmp('mod 3 Clashes', b.mod3, a.mod3), { label: 'Changes Proposed', before: 0, after: changes.length }],
    chartData: { kind: 'bars', title: 'Code conflicts', labels: ['Collisions', 'Confusions', 'mod 3', ...(extra ? [extra] : [])], seriesA: [b.collision, b.confusion, b.mod3, ...(extra ? [b.extra] : [])], seriesB: [a.collision, a.confusion, a.mod3, ...(extra ? [a.extra] : [])], seriesALabel: 'Before', seriesBLabel: 'After' },
  };
}

function bcch({ p, num, bool, text }: Ctx): Outcome {
  const maxM = num('reuseDistKm') * 1000, guard = bool('avoidAdjacent') ? 1 : 0;
  const cells = p.cells.filter((c) => c.tech === '2G' && c.gsm?.bcch !== null && c.gsm?.bcch !== undefined);
  const list = text('allowedArfcn');
  const allowed = new Set<number>();
  for (const m of list.matchAll(/(\d+)(?:\s*-\s*(\d+))?/g)) for (let i = +m[1]; i <= Math.min(+(m[2] ?? m[1]), 1023); i++) allowed.add(i);
  const rel = new Map<string, Set<string>>();
  const ch = new Map(cells.map((c) => [c.cellKey, c.gsm!.bcch!])), bcc = new Map(cells.map((c) => [c.cellKey, c.gsm!.bsicBcc ?? null]));
  const groups = [...groupBy(cells, (c) => c.band).values()].map((g) => ({ g, nb: neighbourhood(g, rel), use: (allowed.size ? [...allowed] : [...new Set(g.map((c) => c.gsm!.bcch!))]).sort((x, y) => x - y) }));
  const sameId = (a: Cell, b: Cell) => ch.get(a.cellKey) === ch.get(b.cellKey) && a.gsm!.bsicNcc !== null && a.gsm!.bsicNcc !== undefined && a.gsm!.bsicNcc === b.gsm!.bsicNcc && bcc.get(a.cellKey) !== null && bcc.get(a.cellKey) === bcc.get(b.cellKey);
  const count = () => {
    let co = 0, adj = 0, id = 0;
    for (const { g, nb } of groups) for (const a of g) {
      for (const b of nb.near(a, maxM)) if (a.cellKey < b.cellKey) { const d = Math.abs(ch.get(a.cellKey)! - ch.get(b.cellKey)!); if (d === 0) co++; else if (d === 1) adj++; }
      for (const b of nb.near(a, maxM * 3)) if (a.cellKey < b.cellKey && sameId(a, b)) id++;
    }
    return { co, adj, id };
  };
  const before = count();
  const changes: Change[] = [];
  let stuck = 0;
  const block = 'The 2G object address is held by the BSC and is not in the loaded data.';
  for (const { g, nb, use } of groups) for (const c of g) {
    const cur = ch.get(c.cellKey)!;
    const near = [...nb.near(c, maxM)].map((x) => ch.get(x.cellKey)!);
    const clean = (v: number) => near.every((n) => Math.abs(n - v) > guard);
    if (!clean(cur)) {
      const next = use.find(clean);
      if (next === undefined) stuck++;
      else {
        ch.set(c.cellKey, next);
        changes.push({ ...cellTarget(c), action: 'UPDATE', moClass: 'BTS', parameter: 'BCCH ARFCN', previousValue: String(cur), proposedValue: String(next), rollbackValue: String(cur), planBlock: block, reason: `Same${guard ? ' or adjacent' : ''} BCCH channel within ${num('reuseDistKm')} km. The new channel comes from ${allowed.size ? 'your channel list' : 'the BCCH channels already used in this band'}.`, confidence: 'A', impactScore: 85 });
      }
    }
  }
  for (const { g, nb } of groups) for (const c of g) {
    const near = [...nb.near(c, maxM * 3)];
    if (!near.some((x) => sameId(c, x))) continue;
    const taken = new Set(near.filter((x) => ch.get(x.cellKey) === ch.get(c.cellKey) && x.gsm!.bsicNcc === c.gsm!.bsicNcc).map((x) => bcc.get(x.cellKey)));
    const cur = bcc.get(c.cellKey)!, next = [0, 1, 2, 3, 4, 5, 6, 7].find((v) => !taken.has(v));
    if (next === undefined) { stuck++; continue; }
    bcc.set(c.cellKey, next);
    changes.push({ ...cellTarget(c), action: 'UPDATE', moClass: 'BTS', parameter: 'BSIC (BCC)', previousValue: String(cur), proposedValue: String(next), rollbackValue: String(cur), planBlock: block, reason: `Another cell within ${num('reuseDistKm') * 3} km has the same BCCH and BSIC, so phones and handovers can mix them up.`, confidence: 'B', impactScore: 78 });
  }
  const after = count();
  return {
    changes,
    metrics: [cmp('Co-Channel Clashes', before.co, after.co), cmp('Adjacent Clashes', before.adj, after.adj), cmp('Same BCCH and BSIC', before.id, after.id), { label: 'Retunes Proposed', before: 0, after: changes.length }],
    notes: [`Evaluated ${plural(cells.length, 'GSM cell')}.`, allowed.size ? `Only your ${allowed.size} channels were used.` : 'Only BCCH channels already in use were considered. Enter your channel list to allow others.', 'Traffic channels are not in the data and were not checked.', guard ? '' : 'Adjacent channels are counted but not changed.', stuck ? `${plural(stuck, 'cell')} found no clean channel or BSIC.` : ''].filter(Boolean),
    chartData: { kind: 'bars', title: 'BCCH conflicts', labels: ['Co-channel', 'Adjacent', 'BCCH and BSIC'], seriesA: [before.co, before.adj, before.id], seriesB: [after.co, after.adj, after.id], seriesALabel: 'Before', seriesBLabel: 'After' },
  };
}

const relClass = (a: Cell, b: Cell): string => (a.tech === '4G' ? (b.tech === '4G' ? 'LNREL' : 'LNRELGNBCELL') : a.tech === '5G' ? 'NRREL'
  : a.tech === '3G' ? (b.tech === '2G' ? 'ADJG' : a.umts?.uarfcnDl === b.umts?.uarfcnDl ? 'ADJS' : 'ADJI') : b.tech === '2G' ? 'ADCE' : 'ADJW');

function anr({ p, byKey, num, bool }: Ctx): Outcome {
  const maxM = num('maxDistKm') * 1000, limit = Math.round(num('maxPerCell'));
  const have = new Set(p.relations.filter((r) => r.tgtCellKey).map((r) => `${r.srcCellKey}|${r.tgtCellKey}`));
  const added = new Map<string, number>();
  const room = (c: Cell) => (added.get(c.cellKey) ?? 0) < limit;
  const changes: Change[] = [];
  const add = (a: Cell, b: Cell, reason: string, confidence: 'A' | 'B', impactScore: number) => {
    have.add(`${a.cellKey}|${b.cellKey}`); added.set(a.cellKey, (added.get(a.cellKey) ?? 0) + 1);
    const d = distM(a, b), cls = relClass(a, b);
    changes.push({ ...relTarget(a, b), action: 'CREATE', moClass: cls, parameter: 'neighbour', previousValue: 'missing', proposedValue: `Add ${cls}${Number.isFinite(d) ? ` (${Math.round(d)} m)` : ''}`, rollbackValue: 'delete the relation', planBlock: NO_ADDRESS, reason, confidence, impactScore });
  };
  let oneWay = 0, oneWayLeft = 0, missing = 0, missingLeft = 0;
  for (const r of p.relations) {
    const src = byKey.get(r.srcCellKey), tgt = r.tgtCellKey ? byKey.get(r.tgtCellKey) : undefined;
    if (!src || !tgt || r.type === 'ENDC' || r.type === 'LNRELGNBCELL' || r.blocked || have.has(`${tgt.cellKey}|${src.cellKey}`)) continue;
    oneWay++;
    if (!bool('addReciprocal') || !room(tgt)) { oneWayLeft++; continue; }
    add(tgt, src, `${src.cellName} has this neighbour, but the way back is missing.`, 'A', 84);
  }
  // Nearest pairs first, so that a limit per cell drops the least useful ones. Both directions are added together.
  const pairs: { a: Cell; b: Cell; d: number }[] = [];
  const rel = new Map<string, Set<string>>();
  for (const g of groupBy(p.cells.filter(located), (c) => `${c.tech}:${c.band}`).values()) {
    const nb = neighbourhood(g, rel);
    for (const a of g) for (const b of nb.within(a, maxM)) if (a.cellKey < b.cellKey && a.siteKey !== b.siteKey && !(have.has(`${a.cellKey}|${b.cellKey}`) || have.has(`${b.cellKey}|${a.cellKey}`)) && facing(a, b)) pairs.push({ a, b, d: distM(a, b) });
  }
  pairs.sort((x, y) => x.d - y.d || x.a.cellKey.localeCompare(y.a.cellKey));
  for (const { a, b, d } of pairs) {
    missing++;
    if (!room(a) || !room(b)) { missingLeft++; continue; }
    const why = `The cells face each other at ${Math.round(d)} m on the same band and have no relation.`;
    add(a, b, why, 'B', 76); add(b, a, why, 'B', 76);
  }
  return {
    changes,
    metrics: [cmp('Missing Reciprocal', oneWay, oneWayLeft), cmp('Missing Facing Pairs', missing, missingLeft), { label: 'Existing Relations', before: p.relations.length, after: p.relations.length + changes.length }, { label: 'Adds Proposed', before: 0, after: changes.length }],
    notes: [`Found ${plural(oneWay, 'one-way relation')} and ${plural(missing, 'facing pair')} without a relation within ${num('maxDistKm')} km.`, p.relations.length ? '' : 'No relations are loaded, so existing neighbours cannot be excluded. Load the dump first.', oneWayLeft && !bool('addReciprocal') ? 'Return relations are switched off.' : '', missingLeft || (oneWayLeft && bool('addReciprocal')) ? `The limit of ${limit} additions per cell left the farthest ones out.` : ''].filter(Boolean),
  };
}

function anr5g({ p, num, bool, text }: Ctx): Outcome {
  const maxM = num('maxDistKm') * 1000;
  const nr = p.cells.filter((c) => c.tech === '5G');
  const lteBySite = groupBy(p.cells.filter((c) => c.tech === '4G'), (c) => c.siteKey);
  const anchored = new Set(p.relations.filter((r) => r.type === 'ENDC' || r.type === 'LNRELGNBCELL').map((r) => r.tgtCellKey));
  const have = new Set(p.relations.filter((r) => r.tgtCellKey).map((r) => `${r.srcCellKey}|${r.tgtCellKey}`));
  const changes: Change[] = [];
  let endc = 0, endcLeft = 0, saOnly = 0, nrnr = 0, ipsec = 0;
  for (const n of nr) {
    if (n.nr?.deployment === 'SA') { saOnly++; continue; }
    if (anchored.has(n.cellKey)) continue;
    endc++;
    const site = lteBySite.get(n.siteKey) ?? [];
    const pool = site.some((l) => sameSector(l, n)) ? site.filter((l) => sameSector(l, n)) : site;
    const a = [...pool].sort((x, y) => (y.lte?.dlBwMHz ?? 0) - (x.lte?.dlBwMHz ?? 0) || x.cellKey.localeCompare(y.cellKey))[0];
    if (!a) { endcLeft++; continue; }
    changes.push({ ...relTarget(a, n), tech: 'ENDC', action: 'CREATE', moClass: 'LNRELGNBCELL', parameter: 'EN-DC neighbour', previousValue: 'no LTE anchor', proposedValue: `Add LNRELGNBCELL (PCI ${n.nr?.pci ?? 'unknown'})`, rollbackValue: 'delete the relation', planBlock: NO_ADDRESS, reason: `No LTE cell points to this 5G cell. ${a.cellName} covers ${sameSector(a, n) ? 'the same sector' : 'the same site'}.`, confidence: sameSector(a, n) ? 'A' : 'B', impactScore: 94 });
  }
  for (const g of groupBy(nr.filter(located), (c) => String(c.nr?.ssbArfcn ?? c.nr?.arfcnDl ?? c.band)).values()) {
    const nb = neighbourhood(g, new Map());
    for (const a of g) for (const b of nb.within(a, maxM)) if (a.siteKey !== b.siteKey && !have.has(`${a.cellKey}|${b.cellKey}`) && facing(a, b)) {
      nrnr++;
      changes.push({ ...relTarget(a, b), action: 'CREATE', moClass: 'NRREL', parameter: 'neighbour', previousValue: 'missing', proposedValue: `Add NRREL (${Math.round(distM(a, b))} m)`, rollbackValue: 'delete the relation', planBlock: NO_ADDRESS, reason: 'The 5G cells face each other and this direction has no relation.', confidence: 'B', impactScore: 76 });
    }
  }
  const links = [...ensureSonState(p).transportLinks, ...extractTransportLinks(p.mos)];
  if (bool('enableIpsec')) {
    const covered = new Set(links.filter((t) => t.ipsecEnabled).map((t) => t.srcNodeKey));
    const anyKnown = links.some((t) => t.linkType === 'IPSEC' || t.ipsecEnabled);
    for (const [node, cs] of groupBy(nr, (c) => c.nodeKey)) {
      if (covered.has(node)) continue;
      ipsec++;
      changes.push({ tech: '5G', targetType: 'transport', targetKey: `IPSEC:${node}`, targetName: `gNB ${node.replace('NODE:', '')} (${cs[0].siteCode})`, siteKey: cs[0].siteKey, action: 'CONFIGURE_IPSEC', moClass: 'IPSEC', parameter: 'tunnel data', previousValue: anyKnown ? 'no IPsec found' : 'unknown', proposedValue: `profile=${text('ikeProfile')}; localIp=<OPERATOR_IP>; peerIp=<SECURITY_GATEWAY_IP>; certRef=<OPERATOR_CERT_ALIAS>`, rollbackValue: 'remove the tunnel', planBlock: NO_ADDRESS, reason: anyKnown ? 'Other nodes have IPsec in the loaded data, this one does not.' : 'The loaded data has no IPsec information. Check whether a tunnel is needed.', confidence: anyKnown ? 'B' : 'C', impactScore: anyKnown ? 80 : 40 });
    }
  }
  return {
    changes,
    metrics: [cmp('Missing LTE-NR', endc, endcLeft), cmp('Missing NR-NR', nrnr, 0), { label: 'IPSec Checks', before: 0, after: ipsec }, { label: 'Total Actions', before: 0, after: changes.length }],
    notes: [`Checked ${plural(nr.length, '5G cell')}.`, saOnly ? `${plural(saOnly, 'standalone cell')} need no LTE anchor.` : '', endcLeft ? `${plural(endcLeft, '5G cell')} have no LTE cell on the same site.` : '', p.relations.length ? '' : 'No relations are loaded, so existing neighbours cannot be excluded.'].filter(Boolean),
  };
}

function irat({ p, dump, num, bool }: Ctx): Outcome {
  const maxM = num('maxDistKm') * 1000;
  const lte = p.cells.filter((c) => c.tech === '4G');
  const have = new Set(p.relations.filter((r) => r.tgtCellKey).map((r) => `${r.srcCellKey}|${r.tgtCellKey}`));
  const changes: Change[] = [];
  let unresolved = 0;
  const run = (tech: '3G' | '2G', cls: string) => {
    const cells = p.cells.filter((c) => c.tech === tech);
    const nb = neighbourhood(cells, new Map());
    let n = 0, none = 0;
    for (const l of lte) {
      const site = nb.near(l, 0);
      const t = [...site].filter((c) => c.siteKey === l.siteKey && sameSector(l, c)).sort((a, b) => a.cellKey.localeCompare(b.cellKey))[0]
        ?? nb.within(l, maxM).filter((c) => c.siteKey !== l.siteKey && facing(l, c)).sort((a, b) => distM(l, a) - distM(l, b) || a.cellKey.localeCompare(b.cellKey))[0];
      if (!t) { none++; continue; }
      if (have.has(`${l.cellKey}|${t.cellKey}`)) continue;
      const existing = dump.children(l.provenance.dump?.path, cls).length;
      if (existing) unresolved++;
      n++;
      const d = distM(l, t);
      changes.push({
        ...relTarget(l, t), action: 'CREATE', moClass: cls, parameter: 'neighbour', previousValue: existing ? `${plural(existing, cls)} in the dump, target not identified` : dump.loaded ? 'missing' : 'unknown (no dump loaded)',
        proposedValue: tech === '3G' ? `Add UARFCN ${t.umts?.uarfcnDl ?? 'unknown'}, PSC ${t.umts?.psc ?? 'unknown'}` : `Add BCCH ${t.gsm?.bcch ?? 'unknown'}, BSIC ${t.gsm?.bsicNcc ?? '?'}${t.gsm?.bsicBcc ?? '?'}, LAC ${t.gsm?.lac ?? 'unknown'}`,
        rollbackValue: 'delete the relation', planBlock: NO_ADDRESS, reason: t.siteKey === l.siteKey ? `Same sector on ${tech}, for fallback when LTE coverage ends.` : `Nearest facing ${tech} cell at ${Math.round(d)} m, for fallback when LTE coverage ends.`, confidence: existing || !dump.loaded ? 'C' : t.siteKey === l.siteKey ? 'A' : 'B', impactScore: existing ? 40 : tech === '3G' ? 80 : 76,
      });
    }
    return { n, none, total: cells.length };
  };
  const w = bool('includeWcdma') ? run('3G', 'LNRELW') : null, g = bool('includeGsm') ? run('2G', 'LNRELG') : null;
  return {
    changes,
    metrics: [{ label: 'LTE-WCDMA Adds', before: 0, after: w?.n ?? 0 }, { label: 'LTE-GSM Adds', before: 0, after: g?.n ?? 0 }, same('3G Cells Available', p.cells.filter((c) => c.tech === '3G').length), same('2G Cells Available', p.cells.filter((c) => c.tech === '2G').length)],
    notes: [`Checked ${plural(lte.length, 'LTE cell')}. One target per LTE cell and technology is proposed.`, w?.none ? `${plural(w.none, 'LTE cell')} have no 3G cell in the sector or within ${num('maxDistKm')} km.` : '', g?.none ? `${plural(g.none, 'LTE cell')} have no 2G cell in the sector or within ${num('maxDistKm')} km.` : '', unresolved ? `${plural(unresolved, 'proposal')} may already exist, because the dump has relations with targets the tool cannot identify.` : ''].filter(Boolean),
  };
}

function cleanup({ p, byKey, dump, num }: Ctx): Outcome {
  const days = num('noHoDays'), farM = num('farDistKm') * 1000, minSr = num('minHoSrPct'), minAtt = num('minAttempts');
  const stat = new Map(ensureSonState(p).neighborHoStats.map((s) => [`${s.srcCellKey}|${s.tgtCellKey}`, s]));
  const changes: Change[] = [];
  let black = 0, stale = 0, far = 0, unknown = 0, shortPeriod = 0, kept = 0;
  const rels = p.relations.filter((r) => r.type === 'LNREL');
  for (const r of rels) {
    const src = byKey.get(r.srcCellKey), tgt = r.tgtCellKey ? byKey.get(r.tgtCellKey) : undefined;
    if (!src || !tgt || r.blocked) continue;
    const st = stat.get(`${r.srcCellKey}|${r.tgtCellKey}`);
    const att = st?.hoAttempts ?? r.hoAttempts, ok = st ? st.hoSuccesses : r.hoSuccesses;
    const sr = att && ok !== undefined ? (100 * ok) / att : null;
    const d = distM(src, tgt), period = r.noHoDays ?? st?.periodDays ?? null;
    if (att === undefined) unknown++;
    const mo = dump.relation(r);
    const noMo = 'This relation did not come from a dump, so its object address is unknown.';
    const del = mo ? { plan: { dn: mo.dn, moClass: mo.fullClass || mo.class, version: mo.version, operation: 'delete' as const, deletedParams: mo.params } } : { planBlock: noMo };
    const base = { ...relTarget(src, tgt), moClass: 'LNREL' };
    if (sr !== null && att! >= minAtt && sr < minSr) {
      black++;
      const raw = mo?.params.handoverAllowed;
      const next = raw === 'allowed' ? 'forbidden' : raw === '0' ? '1' : raw === 'true' ? 'false' : undefined;
      changes.push({ ...base, action: 'BLACKLIST', parameter: 'handoverAllowed', previousValue: 'allowed', proposedValue: 'forbidden', rollbackValue: 'allowed', reason: `Only ${sr.toFixed(1)}% of ${att} handover attempts succeed (limit ${minSr}%). Check the target for a fault before blocking it.`, confidence: 'A', impactScore: 91,
        ...(mo && next ? { plan: { dn: mo.dn, moClass: mo.fullClass || mo.class, version: mo.version, operation: 'update' as const, param: { name: 'handoverAllowed', raw: next, rollbackRaw: raw! } } } : { planBlock: mo ? 'The dump has no readable handoverAllowed value for this relation.' : noMo }) });
    } else if (att === 0 && period !== null && period >= days) {
      stale++;
      changes.push({ ...base, action: 'DELETE', parameter: 'relation', previousValue: 'configured, no handover', proposedValue: 'delete', rollbackValue: 'create the relation again', reason: `No handover attempt in ${period} days (limit ${days}).`, confidence: 'A', impactScore: 68, ...del });
    } else if (Number.isFinite(d) && d > farM && (att === undefined || att < 5)) {
      far++;
      if (att === undefined) changes.push({ ...base, action: 'CHECKLIST', parameter: 'relation', previousValue: 'configured', proposedValue: 'check handover statistics', rollbackValue: 'none', planBlock: ADVICE, reason: `${(d / 1000).toFixed(2)} km apart (limit ${num('farDistKm')} km). Handover statistics are missing, so it cannot be deleted safely.`, confidence: 'C', impactScore: 45 });
      else changes.push({ ...base, action: 'DELETE', parameter: 'relation', previousValue: 'configured', proposedValue: 'delete', rollbackValue: 'create the relation again', reason: `${(d / 1000).toFixed(2)} km apart (limit ${num('farDistKm')} km) with only ${plural(att, 'handover attempt')}.`, confidence: 'B', impactScore: 74, ...del });
    } else { kept++; if (att === 0) shortPeriod++; }
  }
  return {
    changes,
    metrics: [{ label: 'Blacklist Targets', before: 0, after: black }, { label: 'Stale Zero-HO', before: 0, after: stale }, { label: 'Far Relations', before: 0, after: far }, same('Relations Kept', kept)],
    notes: [`Checked ${plural(rels.length, 'LTE relation')}.`, unknown ? `${plural(unknown, 'relation')} without handover statistics: only the distance was checked.` : '', shortPeriod ? `${plural(shortPeriod, 'relation')} without handovers kept, because the observed period is unknown or shorter than ${days} days.` : ''].filter(Boolean),
  };
}

function mro({ p, byKey, dump, num, bool }: Ctx): Outcome {
  const step = num('maxStepDb'), limit = num('earlyLateThresh');
  const cio = new Map(p.relations.filter((r) => r.type === 'LNREL' && r.tgtCellKey).map((r) => [`${r.srcCellKey}|${r.tgtCellKey}`, r.cioDb ?? null]));
  const n = { late: 0, early: 0, pp: 0, inter: 0, skippedInter: 0, noCauses: 0 };
  const changes: Change[] = [];
  const perCell = new Map<string, { cell: Cell; kind: 'pp' | 'inter'; carrier: number | null; events: number; names: string[] }>();
  const note = (cell: Cell, kind: 'pp' | 'inter', carrier: number | null, events: number, name: string) => {
    const k = `${kind}|${cell.cellKey}|${carrier}`, x = perCell.get(k);
    if (x) { x.events += events; x.names.push(name); } else perCell.set(k, { cell, kind, carrier, events, names: [name] });
  };
  for (const s of ensureSonState(p).neighborHoStats) {
    const a = byKey.get(s.srcCellKey), b = byKey.get(s.tgtCellKey);
    if (!a || !b || a.tech !== '4G' || b.tech !== '4G') continue;
    if (s.tooLate === undefined && s.tooEarly === undefined && s.pingPong === undefined) { n.noCauses++; continue; }
    const inter = s.interFreq ?? (a.lte?.earfcnDl !== b.lte?.earfcnDl);
    const late = s.tooLate ?? 0, early = s.tooEarly ?? 0, pp = s.pingPong ?? 0;
    if (Math.max(late, early, pp) < limit) continue;
    if (inter && !bool('includeInterFreq')) { n.skippedInter++; continue; }
    if (pp > late && pp > early) { n.pp++; note(a, 'pp', null, pp, b.cellName); continue; }
    const isLate = late >= early;
    if (isLate) n.late++; else n.early++;
    if (inter && isLate) { n.inter++; note(a, 'inter', b.lte?.earfcnDl ?? null, late, b.cellName); continue; }
    const prev = cio.get(`${a.cellKey}|${b.cellKey}`) ?? null, delta = isLate ? step : -step;
    const next = prev === null ? null : Math.max(-24, Math.min(24, prev + delta));
    changes.push({
      ...relTarget(a, b), action: 'UPDATE', moClass: 'LNREL', parameter: 'cellIndOffNeigh', previousValue: prev === null ? 'not in the data' : `${prev} dB`, proposedValue: next === null ? `${delta > 0 ? '+' : ''}${delta} dB from the current value` : `${next} dB`, rollbackValue: prev === null ? 'the current value' : `${prev} dB`,
      planBlock: 'The raw coding of cellIndOffNeigh is not verified for your release, so set it by hand.', reason: isLate ? `${late} handovers were too late. A higher offset starts them earlier.` : `${early} handovers were too early. A lower offset delays them.`, confidence: prev === null ? 'B' : 'A', impactScore: isLate ? 88 : 85,
    });
  }
  for (const x of perCell.values()) {
    const c = x.cell, names = `${x.names.slice(0, 3).join(', ')}${x.names.length > 3 ? ` and ${x.names.length - 3} more` : ''}`;
    if (x.kind === 'pp') {
      const prev = c.lte?.hysA3Db ?? null, next = prev === null ? null : Math.min(15, prev + 1);
      changes.push({ ...cellTarget(c), action: 'UPDATE', ...(prev !== null && next !== null ? dump.field(c, 'lte.hysA3Db', prev, next) : { moClass: 'LNCEL', parameter: 'hysA3Offset', planBlock: 'The current value is not in the data.' }), previousValue: prev === null ? 'not in the data' : `${prev} dB`, proposedValue: next === null ? '+1 dB from the current value' : `${next} dB`, rollbackValue: prev === null ? 'the current value' : `${prev} dB`, reason: `${x.events} ping-pong handovers with ${names}. The hysteresis applies to all neighbours of the cell.`, confidence: 'B', impactScore: 79 });
    } else {
      // The threshold sits in the LNHOIF object of the target carrier. Raw 0..97 means -140 dBm plus the value.
      const objs = dump.children(c.provenance.dump?.path, 'LNHOIF');
      const mo = objs.find((m) => Number(m.params.eutraCarrierInfo) === x.carrier && m.params.threshold3InterFreq !== undefined);
      const raw = mo ? Number(mo.params.threshold3InterFreq) : NaN;
      const ok = Number.isInteger(raw) && raw >= 0 && raw <= 97, nextRaw = Math.min(97, raw + step);
      changes.push({ ...cellTarget(c), action: 'UPDATE', moClass: 'LNHOIF', parameter: `threshold3InterFreq (EARFCN ${x.carrier ?? 'unknown'})`, previousValue: ok ? `${raw - 140} dBm` : 'not in the data', proposedValue: ok ? `${nextRaw - 140} dBm` : `+${step} dB from the current value`, rollbackValue: ok ? `${raw - 140} dBm` : 'the current value', reason: `${x.events} late handovers to another carrier (${names}). A higher serving threshold starts them earlier.`, confidence: ok ? 'A' : 'B', impactScore: 86,
        ...(ok ? { plan: { dn: mo!.dn, moClass: mo!.fullClass || mo!.class, version: mo!.version, operation: 'update' as const, param: { name: 'threshold3InterFreq', raw: String(nextRaw), rollbackRaw: String(raw) } } } : { planBlock: 'The dump has no LNHOIF object with this threshold for the target carrier.' }) });
    }
  }
  return {
    changes,
    metrics: [{ label: 'Too-Late Pairs', before: 0, after: n.late }, { label: 'Too-Early Pairs', before: 0, after: n.early }, { label: 'Ping-Pong Pairs', before: 0, after: n.pp }, { label: 'Inter-Freq Late Pairs', before: 0, after: n.inter }],
    notes: [`Checked ${plural(ensureSonState(p).neighborHoStats.length, 'handover pair')} with a step of ${step} dB.`, n.noCauses ? `${plural(n.noCauses, 'pair')} without too-late, too-early or ping-pong counts not evaluated.` : '', n.skippedInter ? `${plural(n.skippedInter, 'inter-frequency pair')} skipped by your setting.` : '', 'Change one step at a time and check the KPIs again.'].filter(Boolean),
    chartData: { kind: 'bars', title: 'LTE handover problems', labels: ['Too late', 'Too early', 'Ping-pong', 'Late, other carrier'], seriesA: [n.late, n.early, n.pp, n.inter], seriesALabel: 'Pairs' },
  };
}

/** Mean of the three busiest samples. A daily average would hide the busy hour. */
const busy = (v: number[]): number | null => { if (!v.length) return null; const t = [...v].sort((a, b) => b - a).slice(0, 3); return t.reduce((a, b) => a + b, 0) / t.length; };
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function mlb({ p, num }: Ctx): Outcome {
  const high = num('highLoadPct'), low = num('lowLoadPct'), rtwpMax = num('maxRtwpDbm');
  const prof = groupBy(ensureSonState(p).hourlyProfiles, (h) => h.cellKey);
  const load = (c: Cell): number | null => { const h = prof.get(c.cellKey) ?? []; const v = [busy(h.map((x) => x.dlPowerPct).filter(isNum)), busy(h.map((x) => x.codeUtilPct).filter(isNum)), busy(h.map((x) => x.prbDlPct).filter(isNum))]; const u = (c.tech === '3G' ? v.slice(0, 2) : v.slice(2)).filter(isNum); return u.length ? Math.max(...u) : null; };
  const bySite = groupBy(p.cells.filter((c) => c.tech === '3G' || c.tech === '4G'), (c) => c.siteKey);
  const changes: Change[] = [];
  let checked = 0, withTarget = 0, noData = 0;
  for (const c of p.cells) {
    if (c.tech !== '3G') continue;
    const h = prof.get(c.cellKey) ?? [];
    const pw = busy(h.map((x) => x.dlPowerPct).filter(isNum)), code = busy(h.map((x) => x.codeUtilPct).filter(isNum)), rtwp = busy(h.map((x) => x.rtwpDbm).filter(isNum));
    if (pw === null && code === null && rtwp === null) { noData++; continue; }
    checked++;
    const causes = [pw !== null && pw >= high ? `DL power ${pw.toFixed(0)}%` : '', code !== null && code >= high ? `codes ${code.toFixed(0)}%` : '', rtwp !== null && rtwp > rtwpMax ? `uplink noise ${rtwp.toFixed(1)} dBm` : ''].filter(Boolean);
    if (!causes.length) continue;
    const partners = (bySite.get(c.siteKey) ?? []).filter((x) => x !== c && sameSector(x, c) && (x.tech === '4G' || x.umts?.uarfcnDl !== c.umts?.uarfcnDl)).map((x) => ({ x, l: load(x) }));
    const good = partners.filter((q) => q.l !== null && q.l < low).sort((a, b) => a.l! - b.l!)[0];
    if (good) withTarget++;
    const unknown = partners.filter((q) => q.l === null).length;
    changes.push({
      ...cellTarget(c), action: 'CHECKLIST', moClass: 'WCEL', parameter: 'load balancing', previousValue: `busy hours: ${causes.join(', ')}`,
      proposedValue: good ? `Move load to ${good.x.cellName} (${good.x.tech} ${good.x.band}, ${good.l!.toFixed(0)}% busy)` : unknown ? `Import the load of ${plural(unknown, 'co-sector cell')} first` : partners.length ? 'No co-sector cell has free capacity. Plan more capacity' : 'No co-sector cell found. Plan more capacity',
      rollbackValue: 'restore the current offsets', planBlock: ADVICE, reason: `Above the limit in the three busiest hours (load ${high}%, noise ${rtwpMax} dBm).${good ? ` The target is below ${low}%.` : ''}${rtwp !== null && rtwp > rtwpMax && (pw ?? 0) < high && (code ?? 0) < high ? ' Only the noise is high, so check for interference first.' : ''}`, confidence: good ? 'A' : 'B', impactScore: good ? 84 : 70,
    });
  }
  return {
    changes, metrics: [{ label: 'Congested 3G Cells', before: 0, after: changes.length }, { label: 'With Free Neighbour', before: 0, after: withTarget }, same('Cells Profiled', checked), same('Limits (high / target)', `${high}% / ${low}%`)],
    notes: [`Checked ${plural(checked, '3G cell')} in their three busiest hours.`, noData ? `${plural(noData, '3G cell')} without load data not evaluated.` : ''].filter(Boolean),
  };
}

function cad({ p, byKey, num }: Ctx): Outcome {
  const minHo = num('minHoAttempts'), minGain = num('minConfidencePct');
  const bySrc = groupBy(ensureSonState(p).neighborHoStats, (s) => s.srcCellKey);
  const groups = groupBy(p.cells.filter((c) => c.tech !== '5G' && !c.isOmni && !c.isIndoor && c.azimuthDeg !== null && located(c)), (c) => `${c.siteKey}|${c.tech}|${c.band}|${c.lte?.earfcnDl ?? c.umts?.uarfcnDl ?? ''}`);
  const changes: Change[] = [];
  const chart: { l: string; a: number; b: number }[] = [];
  let checked = 0, few = 0, other = 0;
  for (const g of groups.values()) {
    if (g.length !== 3) { other++; continue; }
    const use = g.map((c) => (bySrc.get(c.cellKey) ?? []).map((s) => ({ s, t: byKey.get(s.tgtCellKey) })).filter((x): x is { s: NeighborHoStat; t: Cell } => Boolean(x.t && located(x.t) && x.t.siteKey !== c.siteKey)));
    const total = use.flat().reduce((a, x) => a + x.s.hoAttempts, 0);
    if (total < minHo) { few++; continue; }
    checked++;
    const az = g.map((c) => c.azimuthDeg!);
    const score = (order: number[]) => { let w = 0, s = 0; g.forEach((c, i) => { for (const { s: st, t } of use[i]) { s += Math.cos((angleDiffDeg(az[order[i]], bearingDegrees(c.lat!, c.lon!, t.lat!, t.lon!)) * Math.PI) / 180) * st.hoAttempts; w += st.hoAttempts; } }); return w ? s / w : 0; };
    const base = score([0, 1, 2]);
    const best = [[0, 2, 1], [1, 0, 2], [2, 1, 0], [1, 2, 0], [2, 0, 1]].map((o) => ({ o, s: score(o) })).sort((a, b) => b.s - a.s)[0];
    const gain = Math.round(((best.s - base) / 2) * 100);
    if (gain < minGain) continue;
    const show = (order: number[]) => g.map((c, i) => `${c.cellName}: ${az[order[i]]}°`).join(', ');
    chart.push({ l: `${g[0].siteCode} ${g[0].band}`, a: Math.round((base + 1) * 50), b: Math.round((best.s + 1) * 50) });
    changes.push({ tech: g[0].tech, targetType: 'site', targetKey: `${g[0].siteKey}|${g[0].tech}|${g[0].band}`, targetName: `${g[0].siteCode} ${g[0].tech} ${g[0].band}`, siteKey: g[0].siteKey, action: 'CHECKLIST', moClass: 'ANTENNA', parameter: 'sector wiring', previousValue: show([0, 1, 2]), proposedValue: `Check on site: ${show(best.o)}`, rollbackValue: 'none', planBlock: ADVICE, reason: `Handover directions fit ${gain}% better if ${g.filter((_, i) => best.o[i] !== i).map((c) => c.cellName).join(' and ')} are swapped (${total} attempts). A wrong azimuth in the database gives the same picture.`, confidence: gain >= 30 ? 'A' : 'B', impactScore: Math.min(99, 60 + gain) });
  }
  return {
    changes, metrics: [same('Groups Checked', checked), { label: 'Suspected Swaps', before: 0, after: changes.length, good: !changes.length }, same('Too Few Handovers', few), same('Not 3 Sectors', other)],
    notes: [`Compared handover directions with the azimuths of ${plural(checked, 'group')} of three sectors.`, few ? `${plural(few, 'group')} have fewer than ${minHo} handover attempts and were not evaluated.` : ''].filter(Boolean),
    chartData: chart.length ? { kind: 'bars', title: 'Fit of handover directions', labels: chart.slice(0, 8).map((c) => c.l), seriesA: chart.slice(0, 8).map((c) => c.a), seriesB: chart.slice(0, 8).map((c) => c.b), seriesALabel: 'Database', seriesBLabel: 'After swap', unit: '%' } : undefined,
  };
}

function ncdo({ p, byKey, bool }: Ctx): Outcome {
  const base = ensureSonState(p).baselineSnapshot!;
  const old = new Map(base.cells.map((b) => [b.cellKey, b]));
  const out = new Set(p.relations.map((r) => r.srcCellKey));
  const changes: Change[] = [];
  let fresh = 0, drift = 0, gone = 0;
  const differs = (a: unknown, b: unknown) => a !== null && a !== undefined && b !== null && b !== undefined && String(a) !== String(b);
  for (const c of p.cells) {
    const b = old.get(c.cellKey);
    if (!b) {
      fresh++;
      const tasks = [bool('requireCoords') && !located(c) ? 'add coordinates' : '', bool('requireNeighbors') && !out.has(c.cellKey) ? 'add neighbours (run ANR)' : '', codeOfCell(c) === null ? 'plan PCI, PSC or BCCH' : 'check PCI, PSC or BCCH', c.tech === '4G' || c.tech === '5G' ? 'check PRACH' : '', 'watch KPIs for 72 hours'].filter(Boolean);
      changes.push({ ...cellTarget(c), action: 'CHECKLIST', moClass: c.tech === '4G' ? 'LNCEL' : c.tech === '5G' ? 'NRCELL' : c.tech === '3G' ? 'WCEL' : 'BTS', parameter: 'new cell', previousValue: 'not in the baseline', proposedValue: tasks.join(', '), rollbackValue: 'none', planBlock: ADVICE, reason: `New since "${base.label}".`, confidence: 'A', impactScore: 86 });
      continue;
    }
    const diffs = [[c.tech === '2G' ? 'BCCH' : c.tech === '3G' ? 'PSC' : 'PCI', b.pciOrPscOrBcch, codeOfCell(c)], ['RSI', b.rsi, rsiOfCell(c)], [c.tech === '4G' || c.tech === '5G' ? 'TAC' : 'LAC', b.tacOrLac, areaOfCell(c)]].filter(([, x, y]) => differs(x, y));
    if (!diffs.length) continue;
    drift++;
    changes.push({ ...cellTarget(c), action: 'CHECKLIST', moClass: 'AUDIT', parameter: 'changed identity', previousValue: diffs.map(([n, x]) => `${n}=${x}`).join(', '), proposedValue: `${diffs.map(([n, , y]) => `${n}=${y}`).join(', ')}: check neighbours that store the old value`, rollbackValue: 'none', planBlock: ADVICE, reason: `Changed since "${base.label}".`, confidence: 'A', impactScore: 72 });
  }
  for (const b of base.cells) if (!byKey.has(b.cellKey)) {
    gone++;
    changes.push({ tech: b.tech, targetType: 'cell', targetKey: b.cellKey, targetName: b.cellName, action: 'CHECKLIST', moClass: 'AUDIT', parameter: 'removed cell', previousValue: 'in the baseline', proposedValue: 'confirm the removal and delete relations to it', rollbackValue: 'none', planBlock: ADVICE, reason: `Missing since "${base.label}".`, confidence: 'A', impactScore: 75 });
  }
  return { changes, metrics: [{ label: 'New Cells', before: 0, after: fresh }, { label: 'Changed Cells', before: 0, after: drift }, { label: 'Removed Cells', before: 0, after: gone }, { label: 'Cells', before: base.cells.length, after: p.cells.length }], notes: [`Compared ${plural(p.cells.length, 'cell')} with "${base.label}" (PCI, PSC or BCCH, root sequence and area code).`] };
}

const freqOf = (c: Cell) => c.lte?.dlFreqMHz ?? c.nr?.dlFreqMHz ?? bandApproxFreqMHz(c.band, c.tech);
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

function energy({ p, num }: Ctx): Outcome {
  const sleep = num('sleepPrbPct'), wake = num('wakePrbPct'), minHours = num('minSleepHours');
  const son = ensureSonState(p);
  const alarmed = new Set(son.alarms.filter((a) => a.active).map((a) => a.cellKey));
  // Highest load seen in each hour of the day, null where the file has no value
  const hours = new Map<string, (number | null)[]>();
  const days = new Set<string>();
  const sum = Array<number>(24).fill(0), cnt = Array<number>(24).fill(0);
  for (const h of son.hourlyProfiles) {
    if (!isNum(h.prbDlPct)) continue;
    const t = Number(h.ts.slice(11, 13));
    let a = hours.get(h.cellKey); if (!a) hours.set(h.cellKey, (a = Array<number | null>(24).fill(null)));
    a[t] = Math.max(a[t] ?? 0, h.prbDlPct); days.add(h.ts.slice(0, 10)); sum[t] += h.prbDlPct; cnt[t]++;
  }
  const changes: Change[] = [];
  const skip = { alarm: 0, anchor: 0, data: 0, load: 0, bw: 0 };
  let saved = 0, candidates = 0;
  const bySite = groupBy(p.cells.filter((c) => c.tech === '4G' || c.tech === '5G'), (c) => c.siteKey);
  for (const site of bySite.values()) {
    const extra = new Map<string, number[]>(); // load already moved to each anchor
    const asleep = new Set<string>();
    for (const c of [...site].sort((a, b) => freqOf(b) - freqOf(a) || a.cellKey.localeCompare(b.cellKey))) {
      const mine = hours.get(c.cellKey);
      if (!mine || c.adminState === 'Locked' || c.adminState === 'ShuttingDown') continue;
      // The lowest LTE frequency of the sector stays on and carries the coverage
      const anchor = site.filter((x) => x.tech === '4G' && x !== c && sameSector(x, c) && freqOf(x) < freqOf(c) && x.adminState !== 'Locked' && !asleep.has(x.cellKey)).sort((a, b) => freqOf(a) - freqOf(b))[0];
      if (!anchor) { if (site.some((x) => x !== c && sameSector(x, c) && freqOf(x) > freqOf(c))) continue; skip.anchor++; continue; }
      candidates++;
      if (c.nr?.deployment === 'SA') { skip.anchor++; continue; }
      if (alarmed.has(c.cellKey) || alarmed.has(anchor.cellKey)) { skip.alarm++; continue; }
      const theirs = hours.get(anchor.cellKey);
      if (!theirs) { skip.data++; continue; }
      const bwC = c.lte?.dlBwMHz ?? c.nr?.bwMHz, bwA = anchor.lte?.dlBwMHz;
      if (!bwC || !bwA) { skip.bw++; continue; }
      const add = extra.get(anchor.cellKey) ?? Array<number>(24).fill(0);
      const total = (h: number) => theirs[h]! + add[h] + (mine[h]! * bwC) / bwA;
      const ok = Array.from({ length: 24 }, (_, h) => mine[h] !== null && theirs[h] !== null && mine[h]! <= sleep && total(h) <= wake);
      let start = 0, len = ok.every(Boolean) ? 24 : 0;
      if (!len) for (let i = 0, run = 0; i < 48; i++) { run = ok[i % 24] ? run + 1 : 0; if (run > len) { len = run; start = (i - run + 1) % 24; } }
      if (len < minHours) { skip.load++; continue; }
      let peak = 0;
      for (let k = 0; k < len; k++) { const h = (start + k) % 24; peak = Math.max(peak, total(h)); }
      for (let k = 0; k < len; k++) { const h = (start + k) % 24; add[h] += (mine[h]! * bwC) / bwA; }
      extra.set(anchor.cellKey, add); asleep.add(c.cellKey); saved += len;
      changes.push({
        ...cellTarget(c), action: 'SCHEDULE', moClass: c.tech === '5G' ? 'NRCELL' : 'LNCEL', parameter: 'sleep window', previousValue: 'always on', proposedValue: len === 24 ? 'SLEEP 00:00-24:00 (24h/day)' : `SLEEP ${hh(start)}-${hh((start + len) % 24)} (${len}h/day)`, rollbackValue: 'remove the schedule', planBlock: 'Energy saving features have their own configuration in the network manager.',
        reason: `Load never above ${sleep}% in these hours. ${anchor.cellName} (${anchor.band}) reaches at most ${peak.toFixed(0)}% with the moved traffic (limit ${wake}%).`, confidence: days.size >= 7 ? 'A' : days.size >= 2 ? 'B' : 'C', impactScore: Math.min(95, 55 + len * 4),
      });
    }
  }
  return {
    changes,
    metrics: [{ label: 'Cells That Can Sleep', before: 0, after: changes.length }, { label: 'Cell-Hours Saved / Day', before: 0, after: saved, good: saved > 0 }, same('Cells Checked', candidates), same('Days of Data', days.size)],
    notes: ['Hours are those of the profile file.', days.size < 7 ? `Only ${plural(days.size, 'day')} of data. Use at least 7 days, including a weekend, before you set a schedule.` : '', skip.load ? `${plural(skip.load, 'cell')} too busy, or their anchor would exceed ${wake}%.` : '', skip.data || skip.bw ? `${plural(skip.data + skip.bw, 'cell')} not evaluated: anchor load or bandwidth is missing.` : '', skip.anchor ? `${plural(skip.anchor, 'cell')} have no lower LTE layer in the sector, or work standalone.` : '', skip.alarm ? `${plural(skip.alarm, 'cell')} skipped because of active alarms.` : '', 'Moved load is scaled by bandwidth and assumes the same spectral efficiency on both layers.'].filter(Boolean),
    chartData: { kind: 'hourly', title: 'Average load per hour and sleep limit', labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}h`), seriesA: sum.map((s, h) => (cnt[h] ? Number((s / cnt[h]).toFixed(1)) : 0)), seriesB: Array(24).fill(sleep), seriesALabel: 'Load (%)', seriesBLabel: 'Sleep limit (%)', unit: '%' },
  };
}

function sleeping({ p, num }: Ctx): Outcome {
  const need = num('zeroHours'), busyUsers = num('neighborBusyUsers');
  const son = ensureSonState(p);
  const prof = groupBy(son.hourlyProfiles, (h) => h.cellKey);
  const alarms = groupBy(son.alarms.filter((a) => a.active), (a) => a.cellKey);
  const latest = son.hourlyProfiles.reduce((m, h) => (h.ts > m ? h.ts : m), '');
  const users = (h: HourlyCellProfile, tech: string) => (tech === '5G' ? h.sgnbUsers ?? h.rrcUsers : h.rrcUsers);
  const bySite = groupBy(p.cells.filter((c) => c.tech === '4G'), (c) => c.siteKey);
  const nr = p.cells.filter((c) => c.tech === '5G');
  const n = { sleeping: 0, check: 0, maint: 0, alarm: 0, noData: 0, old: 0, quiet: 0 };
  const changes: Change[] = [];
  for (const c of nr) {
    const h = [...(prof.get(c.cellKey) ?? [])].sort((a, b) => a.ts.localeCompare(b.ts));
    if (!h.length) { n.noData++; continue; }
    if (h.at(-1)!.ts < latest) { n.old++; continue; } // its counters stopped, which is not the same as zero traffic
    const zero: string[] = [];
    for (let i = h.length - 1; i >= 0; i--) {
      const u = users(h[i], '5G'), t = h[i].trafficMb;
      if (!isNum(u) && !isNum(t)) break; // no value is not zero
      if ((isNum(u) && u > 0) || (isNum(t) && t > 0.01)) break;
      if (zero.length && Date.parse(zero.at(-1)!) - Date.parse(h[i].ts) > 3600_000) break; // gap in the data
      zero.push(h[i].ts);
    }
    if (zero.length < need) continue;
    const al = alarms.get(c.cellKey) ?? [];
    if (c.adminState === 'Locked' || c.adminState === 'ShuttingDown' || al.some((a) => a.maintenanceFlag)) { n.maint++; continue; }
    if (al.length) { n.alarm++; continue; }
    const when = new Set(zero);
    const lte = (bySite.get(c.siteKey) ?? []).filter((x) => sameSector(x, c));
    const u = lte.flatMap((x) => (prof.get(x.cellKey) ?? []).filter((y) => when.has(y.ts)).map((y) => users(y, '4G'))).filter(isNum);
    const avg = u.length ? u.reduce((a, b) => a + b, 0) / u.length : null;
    if (avg !== null && avg < busyUsers) { n.quiet++; continue; }
    const sure = avg !== null;
    if (sure) n.sleeping++; else n.check++;
    changes.push({
      ...cellTarget(c), action: sure ? 'RESET' : 'CHECKLIST', moClass: 'NRCELL', parameter: 'cell state', previousValue: `${c.adminState}, no users for ${zero.length} h`, proposedValue: sure ? 'Reset the cell (lock and unlock), then check that 5G connections return' : 'Check the cell. LTE users of this sector are not in the data', rollbackValue: 'send a field team if the reset does not help', planBlock: ADVICE,
      reason: `${sure ? `LTE cells of the sector carry about ${Math.round(avg!)} users in the same hours.` : 'It is not known whether the sector has users at all.'} ${son.alarms.length ? 'No active alarm.' : 'No alarm list is loaded, so check alarms first.'}`, confidence: sure ? (son.alarms.length ? 'A' : 'B') : 'C', impactScore: sure ? 97 : 60,
    });
  }
  return {
    changes,
    metrics: [{ label: 'Sleeping Cells', before: 0, after: n.sleeping, good: n.sleeping === 0 }, { label: 'To Check', before: 0, after: n.check }, same('Excluded (Lock/Maint)', n.maint), same('Excluded (Alarmed)', n.alarm)],
    notes: [`Checked ${plural(nr.length - n.noData - n.old, '5G cell')} for ${need} or more hours without traffic.`, n.noData ? `${plural(n.noData, '5G cell')} without hourly data not evaluated.` : '', n.old ? `${plural(n.old, '5G cell')} have no recent data. Check their counters.` : '', n.quiet ? `${plural(n.quiet, 'cell')} left out because the whole sector is quiet.` : ''].filter(Boolean),
    chartData: { kind: 'bars', title: '5G cells without traffic', labels: ['Sleeping', 'To check', 'Locked or maintenance', 'Alarm'], seriesA: [n.sleeping, n.check, n.maint, n.alarm], seriesALabel: 'Cells' },
  };
}

/** Policy with defaults, limited to the range shown on the screen. */
export function resolvePolicy(fnId: SonFunctionId, raw: Policy): { policy: Policy; notes: string[] } {
  const policy: Policy = {}, notes: string[] = [];
  for (const f of SON_FUNCTION_BY_ID[fnId].params) {
    const v = raw[f.key];
    if (f.type === 'number') {
      let n = v === undefined || v === '' ? NaN : Number(v);
      if (!Number.isFinite(n)) { if (v !== undefined) notes.push(`${f.label}: not a number, ${f.defaultValue} was used.`); n = Number(f.defaultValue); }
      const lim = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n));
      if (lim !== n) notes.push(`${f.label}: ${n} is outside the allowed range, ${lim} was used.`);
      policy[f.key] = lim;
    } else policy[f.key] = f.type === 'boolean' ? (v === undefined ? Boolean(f.defaultValue) : v === true || v === 'true') : String(v ?? f.defaultValue).trim();
  }
  return { policy, notes };
}

export function runSonFunction(input: ProjectState, fnId: SonFunctionId, raw: Policy = {}, config: RnisConfig = DEFAULT_CONFIG): SonRunResult {
  const live = effectiveProject(input, config);
  // A cell listed twice in the dump is planned once, on the copy in service
  const copies = secondCopies(live.cells);
  const p = copies.size ? { ...live, cells: live.cells.filter((c) => !copies.has(c.cellKey)) } : live;
  const id = uid('sonr');
  const { policy, notes } = resolvePolicy(fnId, raw);
  const base = { id, functionId: fnId, runAt: new Date().toISOString(), paramsUsed: policy, dataKey: sonRunKey(input, config) };
  const ready = evaluateSonReadiness(p, fnId);
  const missing = [...ready.missing];
  if (fnId === 'asc' && !policy.siteCode) missing.push('New site code');
  if (ready.status === 'missing_inputs' || (fnId === 'asc' && missing.length)) {
    return { ...base, readinessStatus: 'missing_inputs', missingInputs: missing, notes: [`Not evaluated. Missing: ${missing.join(', ')}.`], metrics: [same('Status', 'Not evaluated')], changes: [] };
  }
  const ctx: Ctx = { p, config, dump: new DumpIndex(p.mos, config), byKey: new Map(p.cells.map((c) => [c.cellKey, c])), num: (k) => Number(policy[k]), bool: (k) => policy[k] === true, text: (k) => String(policy[k] ?? '') };
  const run = (): Outcome => {
    switch (fnId) {
      case 'asc': return asc(ctx);
      case 'enb_auto_plan': case 'gnb_auto_plan': case 'pci_reuse': case 'pci_opt_5g': case 'pci_reuse_lte': return codes(fnId, ctx);
      case 'prach_opt': case 'prach_opt_5g': case 'prach_opt_lte':
        return planPrach(p.cells.filter((c) => (c.tech === '4G' && fnId !== 'prach_opt_5g') || (c.tech === '5G' && fnId !== 'prach_opt_lte')).filter((c) => rsiOfCell(c) !== null), p.relations, ctx.dump, { reuseDistKm: ctx.num('reuseDistKm'), upsize: ctx.bool('autoUpsizeNcs'), locked: () => false });
      case 'bcch_gfo': return bcch(ctx);
      case 'anr': return anr(ctx);
      case 'anr_5g': return anr5g(ctx);
      case 'anr_4g_irat': return irat(ctx);
      case 'anr_4g_cleanup': return cleanup(ctx);
      case 'mro_lte': return mro(ctx);
      case 'mlb_wcdma': return mlb(ctx);
      case 'cad': return cad(ctx);
      case 'ncdo': return ncdo(ctx);
      case 'energy_saving': return energy(ctx);
      case 'sleeping_cell_5g': return sleeping(ctx);
    }
  };
  const out = run();
  const dataKey = sonDataKey(input, config);
  const sorted = [...out.changes].sort((a, b) => b.impactScore - a.impactScore);
  if (sorted.length > MAX_STORED_CHANGES) notes.push(`${sorted.length} proposals were found. The ${MAX_STORED_CHANGES} most important ones are listed, while the figures above count all of them. Work in smaller areas to see the rest.`);
  return {
    ...base, readinessStatus: ready.status, missingInputs: ready.missing, metrics: out.metrics, chartData: out.chartData, notes: [...out.notes, ...notes],
    changes: sorted.slice(0, MAX_STORED_CHANGES).map((c, i) => ({ ...c, id: `${id}_${i}`, runId: id, functionId: fnId, approvalStatus: 'pending', dataKey })),
  };
}
