import type { RnisConfig } from '../config/defaults';
import { convertRaw } from '../dump/nokiaRaml';
import { SpatialGridIndex, angleDiffDeg, bearingDegrees, haversineMeters } from '../geo/geodesy';
import type { Cell, ManagedObject, ProjectState, Relation, SonPlanTarget } from '../model/types';
import { auditCells } from '../core/pipeline';

export type Located = Cell & { lat: number; lon: number };
export const located = (c: Cell): c is Located => c.lat !== null && c.lon !== null && Number.isFinite(c.lat) && Number.isFinite(c.lon);
export const distM = (a: Cell, b: Cell): number => (located(a) && located(b) ? haversineMeters(a.lat, a.lon, b.lat, b.lon) : Infinity);
export const sameSector = (a: Cell, b: Cell, tolDeg = 35): boolean =>
  a.siteKey === b.siteKey && (a.isOmni || b.isOmni || (a.azimuthDeg !== null && b.azimuthDeg !== null && angleDiffDeg(a.azimuthDeg, b.azimuthDeg) <= tolDeg));

/** Two cells point at each other. The distance test must be done by the caller. */
export function facing(a: Cell, b: Cell): boolean {
  if (!located(a) || !located(b)) return false;
  const looks = (x: Located, y: Located) => x.isOmni || (x.azimuthDeg !== null && angleDiffDeg(x.azimuthDeg, bearingDegrees(x.lat, x.lon, y.lat, y.lon)) <= (x.beamwidthDeg || 65) / 2 + 30);
  if (a.isIndoor || b.isIndoor) return distM(a, b) <= 500;
  return looks(a, b) && looks(b, a);
}

/** The project with the values the audit uses: live dump values first, unless the user chose the CSDB. */
export const effectiveProject = (p: ProjectState, config: RnisConfig): ProjectState => ({ ...p, cells: auditCells(p.cells, config) });

/** Undirected neighbour map built from the configured relations. */
export function relationMap(relations: Relation[]): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  const add = (a: string, b: string) => { const s = m.get(a); if (s) s.add(b); else m.set(a, new Set([b])); };
  for (const r of relations) if (r.tgtCellKey && r.tgtCellKey !== r.srcCellKey) { add(r.srcCellKey, r.tgtCellKey); add(r.tgtCellKey, r.srcCellKey); }
  return m;
}

/** Finds cells of one group that share the site, have a relation, or lie within a radius. */
export function neighbourhood(group: Cell[], rel: Map<string, Set<string>>) {
  const byKey = new Map(group.map((c) => [c.cellKey, c]));
  const bySite = new Map<string, Cell[]>();
  const grid = new SpatialGridIndex<Cell>(0.03);
  for (const c of group) {
    const s = bySite.get(c.siteKey); if (s) s.push(c); else bySite.set(c.siteKey, [c]);
    if (located(c)) grid.insert(c.lat, c.lon, c);
  }
  return {
    byKey,
    site: (c: Cell): Cell[] => (bySite.get(c.siteKey) ?? []).filter((o) => o.cellKey !== c.cellKey),
    within: (c: Cell, radiusM: number): Cell[] => (located(c) ? grid.queryRadius(c.lat, c.lon, radiusM).filter((o) => o.cellKey !== c.cellKey) : []),
    near(c: Cell, radiusM: number): Set<Cell> {
      const out = new Set<Cell>(bySite.get(c.siteKey));
      if (located(c)) for (const o of grid.queryRadius(c.lat, c.lon, radiusM)) out.add(o);
      for (const k of rel.get(c.cellKey) ?? []) { const o = byKey.get(k); if (o) out.add(o); }
      out.delete(byKey.get(c.cellKey) ?? c);
      return out;
    },
  };
}

export function groupBy<T>(list: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of list) { const k = key(x); const a = m.get(k); if (a) a.push(x); else m.set(k, [x]); }
  return m;
}

// ---------------------------------------------------------------------------------------------
// Real addresses for the plan XML
// ---------------------------------------------------------------------------------------------

const EXTRA_CLASSES = ['LNHOIF', 'LNRELW', 'LNRELG'];

export class DumpIndex {
  private byDn: Map<string, ManagedObject> | null = null;
  private byParent = new Map<string, ManagedObject[]>();
  constructor(private mos: ManagedObject[], private config: RnisConfig) {}

  private build(): Map<string, ManagedObject> {
    if (this.byDn) return this.byDn;
    const wanted = new Set([...EXTRA_CLASSES, ...this.config.paramDictionaryNokia.flatMap((e) => e.candidates.map((c) => c.class))]);
    this.byDn = new Map();
    for (const mo of this.mos) {
      this.byDn.set(mo.dn, mo);
      if (wanted.has(mo.class)) { const a = this.byParent.get(mo.parentDn); if (a) a.push(mo); else this.byParent.set(mo.parentDn, [mo]); }
    }
    return this.byDn;
  }
  get loaded(): boolean { return this.mos.length > 0; }
  get(dn: string | undefined): ManagedObject | undefined { return dn ? this.build().get(dn) : undefined; }
  children(dn: string | undefined, cls: string): ManagedObject[] { this.build(); return dn ? (this.byParent.get(dn) ?? []).filter((m) => m.class === cls) : []; }

  /** Class and parameter name of a field, from the editable Nokia dictionary, with the plan address when the dump has it. */
  field(c: Cell, field: string, prev: number | null, next: number): { moClass: string; parameter: string; plan?: SonPlanTarget; planBlock?: string } {
    const cands = this.config.paramDictionaryNokia.find((e) => e.field === field)?.candidates ?? [];
    const tdd = (c.lte?.duplex ?? '') === 'TDD';
    const fallback = cands.find((x) => (tdd ? /_TDD$/ : /_FDD$/).test(x.class)) ?? cands[0];
    const name = { moClass: fallback?.class ?? 'UNKNOWN', parameter: fallback?.param ?? field };
    const dn = c.provenance.dump?.path;
    if (!this.loaded) return { ...name, planBlock: 'No dump is loaded, so the object address is unknown.' };
    if (!dn || !this.get(dn)) return { ...name, planBlock: 'This cell is not in the loaded dump, so its object address is unknown.' };
    for (const cand of cands) {
      const self = this.get(dn)!;
      const mo = [self.class === cand.class ? self : undefined, ...this.children(dn, cand.class)].find((m) => m && m.params[cand.param] !== undefined && m.params[cand.param] !== '');
      if (!mo) continue;
      const found = { moClass: mo.class, parameter: cand.param };
      const rawPrev = mo.params[cand.param];
      const live = convertRaw(rawPrev, cand);
      if (live !== prev) return { ...found, planBlock: `The dump holds ${live}, but the plan was calculated from ${prev}. Resolve the difference first.` };
      const inverse = Number(((next - cand.offset) / cand.scale).toFixed(3));
      // Keep the notation of the dump, and accept a raw value only if it converts back to the proposed value
      // A coded value is written back as a code, never as milliseconds
      const code = cand.enumMap && rawPrev in cand.enumMap ? Object.keys(cand.enumMap).find((k) => Number(cand.enumMap![k]) === next) : undefined;
      const raw = cand.enumMap && rawPrev in cand.enumMap ? code : [Number(rawPrev) === prev ? next : inverse, inverse, next].map(String).find((r) => convertRaw(r, cand) === next);
      if (raw === undefined) return { ...found, planBlock: 'The new value has no safe raw value for this parameter.' };
      return { ...found, plan: { dn: mo.dn, moClass: mo.fullClass || mo.class, version: mo.version, operation: 'update', param: { name: cand.param, raw, rollbackRaw: rawPrev } } };
    }
    return { ...name, planBlock: `The dump has no ${name.moClass}.${name.parameter} for this cell.` };
  }

  /** The managed object behind a relation, when it came from the dump. */
  relation(r: Relation): ManagedObject | undefined { return r.id.startsWith('rel:') ? this.get(r.id.slice(4)) : undefined; }
}

// ---------------------------------------------------------------------------------------------
// Fingerprint of the network data, to recognise results that are out of date
// ---------------------------------------------------------------------------------------------

const cellHash = new WeakMap<object, string>();
const fnv = (h: number, s: string) => { for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; };

export function sonDataKey(p: ProjectState, config: RnisConfig): string {
  let cells = cellHash.get(p.cells);
  if (!cells) {
    let h = 2166136261;
    for (const c of p.cells) {
      const v = (x?: Pick<Cell, 'lte' | 'nr' | 'umts' | 'gsm'>) => [x?.lte?.pci, x?.lte?.rsi, x?.lte?.zczc, x?.lte?.tac, x?.lte?.earfcnDl, x?.lte?.hysA3Db, x?.nr?.pci, x?.nr?.rsi, x?.nr?.zczc, x?.nr?.tac, x?.nr?.arfcnDl, x?.umts?.psc, x?.umts?.lac, x?.gsm?.bcch, x?.gsm?.bsicBcc].join();
      h = fnv(h, `${c.cellKey}|${c.lat}|${c.lon}|${c.azimuthDeg}|${c.band}|${c.adminState}|${v(c)}|${v(c.dumpLogical)}|${c.keptCsdbKeys ?? ''}`);
    }
    cells = h.toString(36); cellHash.set(p.cells, cells);
  }
  let rel = cellHash.get(p.relations);
  if (!rel) {
    let h = 2166136261;
    for (const r of p.relations) h = fnv(h, `${r.srcCellKey}|${r.tgtCellKey}|${r.type}|${r.blocked ?? ''}|${r.cioDb ?? ''}`);
    rel = h.toString(36); cellHash.set(p.relations, rel);
  }
  return [p.cells.length, cells, p.relations.length, rel, p.mos.length, config.analysis.logicalSource].join('.');
}

/** Fingerprint for one run: network data plus the additional feeds. */
export function sonRunKey(p: ProjectState, config: RnisConfig): string {
  const s = p.son;
  const sum = (s?.neighborHoStats ?? []).reduce((a, x) => a + x.hoAttempts + (x.tooLate ?? 0) + (x.tooEarly ?? 0) + (x.pingPong ?? 0), 0);
  const last = s?.hourlyProfiles.at(-1);
  return [sonDataKey(p, config), s?.neighborHoStats.length ?? 0, sum, s?.hourlyProfiles.length ?? 0, last ? `${last.cellKey}${last.ts}` : '', s?.alarms.length ?? 0, s?.baselineSnapshot?.id ?? ''].join('|');
}
