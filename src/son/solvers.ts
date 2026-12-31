import { angleDiffDeg, bearingDegrees, haversineMeters } from '../geo/geodesy';
import { prachMaxRadiusKm, prachRootsNeeded, prachRootsUsed, zczcToNcs } from '../model/bands';
import { uid } from '../core/security';
import type {
  BaselineSnapshot,
  Cell,
  NeighborHoStat,
  ProjectState,
  Relation,
  SonChangeItem,
  SonFunctionId,
  SonRunResult,
  SonRunSummaryMetric,
} from '../model/types';
import { ensureSonState, evaluateSonReadiness } from './catalog';

/**
 * Pure, deterministic SON optimization & self-healing solver engine.
 * Covers all 20 requested SON functions across 2G, 3G, 4G, and 5G.
 * Runs identically in the Web Worker, browser, and Node unit tests.
 */

type Policy = Record<string, string | number | boolean>;

const numParam = (p: Policy, k: string, def: number): number => {
  const v = Number(p[k]);
  return Number.isFinite(v) ? v : def;
};
const boolParam = (p: Policy, k: string, def: boolean): boolean =>
  p[k] === undefined ? def : Boolean(p[k]);
const strParam = (p: Policy, k: string, def: string): string =>
  p[k] === undefined ? def : String(p[k]).trim();

const hasCoord = (c: Cell): c is Cell & { lat: number; lon: number } =>
  c.lat !== null && c.lon !== null && Number.isFinite(c.lat) && Number.isFinite(c.lon);

function isFacing(a: Cell, b: Cell, maxDistM: number): boolean {
  if (a.siteKey === b.siteKey) return true;
  if (!hasCoord(a) || !hasCoord(b)) return false;
  const dist = haversineMeters(a.lat, a.lon, b.lat, b.lon);
  if (dist > maxDistM) return false;
  if (a.isIndoor || b.isIndoor) return dist <= 500;
  const looks = (x: Cell, y: Cell) => {
    if (x.isOmni) return true;
    if (x.azimuthDeg === null || !hasCoord(x) || !hasCoord(y)) return false;
    return angleDiffDeg(x.azimuthDeg, bearingDegrees(x.lat, x.lon, y.lat, y.lon)) <= (x.beamwidthDeg || 65) / 2 + 30;
  };
  return looks(a, b) && looks(b, a);
}

function makeChange(
  runId: string,
  functionId: SonFunctionId,
  item: Omit<SonChangeItem, 'id' | 'runId' | 'functionId' | 'approvalStatus'>,
): SonChangeItem {
  return {
    id: uid('sonc'),
    runId,
    functionId,
    approvalStatus: 'pending',
    ...item,
  };
}

function nextIpFromCidr(cidr: string, offset: number): string {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})/.exec(cidr.trim());
  if (!m) return `10.42.0.${(offset % 250) + 1}`;
  const base = ((+m[1] << 24) | (+m[2] << 16) | (+m[3] << 8) | +m[4]) >>> 0;
  const next = (base + Math.max(1, offset)) >>> 0;
  return `${(next >>> 24) & 255}.${(next >>> 16) & 255}.${(next >>> 8) & 255}.${next & 255}`;
}

/** Build a lightweight BaselineSnapshot from the current project state. */
export function captureBaselineSnapshot(project: ProjectState, label?: string): BaselineSnapshot {
  const now = new Date().toISOString();
  return {
    id: uid('base'),
    label: label?.trim() || `Snapshot ${now.slice(0, 16).replace('T', ' ')}`,
    capturedAt: now,
    cells: project.cells.map((c) => ({
      siteKey: c.siteKey,
      cellKey: c.cellKey,
      cellName: c.cellName,
      tech: c.tech,
      band: c.band,
      pciOrPscOrBcch: c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? c.gsm?.bcch ?? null,
      rsi: c.lte?.rsi ?? c.nr?.rsi ?? null,
      tacOrLac: c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? c.gsm?.lac ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Shared Graph-Coloring PCI / PSC Solver
// ---------------------------------------------------------------------------

interface CodeItem {
  cell: Cell;
  carrier: string;
  code: number;
  maxCode: number;
  moClass: string;
  paramName: string;
  locked: boolean;
}

function solveCodeConflicts(
  runId: string,
  fnId: SonFunctionId,
  items: CodeItem[],
  relations: Relation[],
  opts: { reuseDistKm: number; enforceMod3: boolean; enforceMod4?: boolean; enforceMod6?: boolean; maxRetunes: number },
): {
  changes: SonChangeItem[];
  before: { collision: number; confusion: number; mod3: number; extra: number };
  after: { collision: number; confusion: number; mod3: number; extra: number };
} {
  const maxM = opts.reuseDistKm * 1000;
  const relSet = new Set<string>();
  for (const r of relations) if (r.tgtCellKey) { relSet.add(`${r.srcCellKey}|${r.tgtCellKey}`); relSet.add(`${r.tgtCellKey}|${r.srcCellKey}`); }

  const byCarrier = new Map<string, CodeItem[]>();
  for (const it of items) {
    const arr = byCarrier.get(it.carrier);
    if (arr) arr.push(it); else byCarrier.set(it.carrier, [it]);
  }

  // Adjacency graph within each carrier (same site, configured relation, or within reuse distance)
  const nbrs = new Map<string, Set<string>>();
  const closeNbrs = new Map<string, Set<string>>();
  for (const it of items) { nbrs.set(it.cell.cellKey, new Set()); closeNbrs.set(it.cell.cellKey, new Set()); }

  for (const group of byCarrier.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i].cell;
        const b = group[j].cell;
        const sameSite = a.siteKey === b.siteKey;
        const isRel = relSet.has(`${a.cellKey}|${b.cellKey}`);
        const dist = hasCoord(a) && hasCoord(b) ? haversineMeters(a.lat, a.lon, b.lat, b.lon) : Infinity;
        if (sameSite || isRel || dist <= maxM) {
          nbrs.get(a.cellKey)!.add(b.cellKey);
          nbrs.get(b.cellKey)!.add(a.cellKey);
        }
        if (sameSite || (isRel && dist <= 3200) || (dist <= 2400 && isFacing(a, b, 2400))) {
          closeNbrs.get(a.cellKey)!.add(b.cellKey);
          closeNbrs.get(b.cellKey)!.add(a.cellKey);
        }
      }
    }
  }

  const codeOf = new Map<string, number>();
  for (const it of items) codeOf.set(it.cell.cellKey, it.code);
  const itemByKey = new Map(items.map((i) => [i.cell.cellKey, i]));

  const evaluate = () => {
    let collision = 0;
    let confusion = 0;
    let mod3 = 0;
    let extra = 0;
    for (const it of items) {
      const k = it.cell.cellKey;
      const myCode = codeOf.get(k)!;
      const seenNbrCode = new Map<number, number>();
      for (const nk of nbrs.get(k)!) {
        const nb = itemByKey.get(nk)!;
        const nc = codeOf.get(nk)!;
        if (k < nk && nc === myCode) collision++;
        if (k < nk && it.cell.siteKey === nb.cell.siteKey) {
          if (opts.enforceMod3 && myCode % 3 === nc % 3) mod3++;
          if (opts.enforceMod6 && myCode % 6 === nc % 6) extra++;
          if (opts.enforceMod4 && myCode % 4 === nc % 4) extra++;
        }
        seenNbrCode.set(nc, (seenNbrCode.get(nc) ?? 0) + 1);
      }
      for (const cnt of seenNbrCode.values()) if (cnt > 1) confusion += cnt - 1;
    }
    return { collision, confusion, mod3, extra };
  };

  const before = evaluate();

  const scoreCandidate = (it: CodeItem, cand: number): number => {
    const k = it.cell.cellKey;
    const ns = nbrs.get(k)!;
    const cs = closeNbrs.get(k)!;
    let pen = 0;
    // Direct collision & 2-hop confusion
    const twoHop = new Set<number>();
    for (const nk of ns) {
      const nb = itemByKey.get(nk)!;
      const nc = codeOf.get(nk)!;
      if (nc === cand) pen += 10000;
      if (it.cell.siteKey === nb.cell.siteKey) {
        if (opts.enforceMod3 && nc % 3 === cand % 3) pen += 350;
        if (opts.enforceMod6 && nc % 6 === cand % 6) pen += 90;
        if (opts.enforceMod4 && nc % 4 === cand % 4) pen += 90;
        if (it.cell.tech === '5G' && nc % 30 === cand % 30) pen += 20;
      } else if (cs.has(nk)) {
        if (opts.enforceMod3 && nc % 3 === cand % 3) pen += 40;
      }
      for (const nnk of nbrs.get(nk)!) {
        if (nnk !== k && itemByKey.get(nnk)?.carrier === it.carrier) twoHop.add(codeOf.get(nnk)!);
      }
    }
    if (twoHop.has(cand)) pen += 2500;
    return pen;
  };

  // Prioritize unlocked cells that currently have conflicts
  const ordered = items
    .filter((i) => !i.locked)
    .map((it) => ({ it, sc: scoreCandidate(it, codeOf.get(it.cell.cellKey)!) }))
    .filter((x) => x.sc > 0)
    .sort((a, b) => b.sc - a.sc);

  const origCode = new Map(codeOf);
  let touches = 0;
  for (const { it } of ordered) {
    if (touches >= opts.maxRetunes) break;
    const current = codeOf.get(it.cell.cellKey)!;
    const curScore = scoreCandidate(it, current);
    if (curScore === 0) continue;
    let best = current;
    let bestScore = curScore;
    // Prefer preserving sector mod 3 when feasible
    const startOffset = (it.cell.cellName.charCodeAt(0) * 7 + current + 1) % (it.maxCode + 1);
    for (let step = 0; step <= it.maxCode; step++) {
      const cand = (startOffset + step) % (it.maxCode + 1);
      const s = scoreCandidate(it, cand);
      if (s < bestScore) {
        bestScore = s;
        best = cand;
        if (bestScore === 0) break;
      }
    }
    if (best !== current) {
      codeOf.set(it.cell.cellKey, best);
      touches++;
    }
  }

  const after = evaluate();
  const changes: SonChangeItem[] = [];
  for (const it of items) {
    const prev = origCode.get(it.cell.cellKey)!;
    const next = codeOf.get(it.cell.cellKey)!;
    if (prev === next) continue;
    const reasons: string[] = [];
    // Explain change clearly
    const prevPen = Array.from(nbrs.get(it.cell.cellKey)!).some((nk) => origCode.get(nk) === prev);
    const mod3Hit = opts.enforceMod3 && Array.from(nbrs.get(it.cell.cellKey)!).some((nk) => itemByKey.get(nk)?.cell.siteKey === it.cell.siteKey && (origCode.get(nk)! % 3 === prev % 3));
    if (prevPen) reasons.push('resolves co-channel collision');
    if (mod3Hit) reasons.push('separates co-sited mod 3');
    if (!reasons.length) reasons.push('improves PCI confusion/reuse margin');
    changes.push(makeChange(runId, fnId, {
      tech: it.cell.tech,
      targetType: 'cell',
      targetKey: it.cell.cellKey,
      targetName: it.cell.cellName,
      siteKey: it.cell.siteKey,
      action: 'UPDATE',
      moClass: it.moClass,
      parameter: it.paramName,
      previousValue: String(prev),
      proposedValue: String(next),
      rollbackValue: String(prev),
      reason: `Change ${it.paramName} ${prev} → ${next} (${reasons.join(', ')}).`,
      confidence: prevPen ? 'A' : 'B',
      impactScore: prevPen ? 92 : mod3Hit ? 78 : 65,
    }));
  }
  return { changes, before, after };
}

// ---------------------------------------------------------------------------
// Shared PRACH Cyclic Root-Sequence Allocator
// ---------------------------------------------------------------------------

function solvePrach(
  runId: string,
  fnId: SonFunctionId,
  cells: Cell[],
  relations: Relation[],
  opts: { reuseDistKm: number; autoUpsizeNcs: boolean },
): SonRunResult {
  const maxM = opts.reuseDistKm * 1000;
  const relSet = new Set<string>();
  for (const r of relations) if (r.tgtCellKey) { relSet.add(`${r.srcCellKey}|${r.tgtCellKey}`); relSet.add(`${r.tgtCellKey}|${r.srcCellKey}`); }

  const changes: SonChangeItem[] = [];
  const usedByCarrier = new Map<string, { cell: Cell; seqLen: 839 | 139; rsi: number; roots: number; zczc: number }[]>();
  const modFor = (seqLen: 839 | 139) => (seqLen === 839 ? 838 : 138);

  const items = cells.map((c) => {
    const isNr = c.tech === '5G';
    const seqLen: 839 | 139 = isNr ? (c.nr?.prachSeqLength === 139 ? 139 : 839) : 839;
    const rsi = isNr ? (c.nr?.rsi ?? 0) : (c.lte?.rsi ?? 0);
    let zczc = isNr ? (c.nr?.zczc ?? 8) : (c.lte?.zczc ?? 8);
    const radius = isNr ? c.nr?.plannedRadiusKm : c.lte?.plannedRadiusKm;
    const carrier = isNr ? `5G:${c.nr?.arfcnDl ?? c.band}` : `4G:${c.lte?.earfcnDl ?? c.band}`;

    if (opts.autoUpsizeNcs && radius && radius > 0 && seqLen === 839) {
      const ncs = zczcToNcs(zczc, 839) ?? 0;
      const maxKm = prachMaxRadiusKm(ncs) ?? 0;
      if (maxKm < radius) {
        let bestZ = zczc;
        for (let z = zczc + 1; z <= 15; z++) {
          const n = zczcToNcs(z, 839);
          if (n !== null && (prachMaxRadiusKm(n) ?? 0) >= radius) { bestZ = z; break; }
        }
        if (bestZ !== zczc) {
          changes.push(makeChange(runId, fnId, {
            tech: c.tech,
            targetType: 'cell',
            targetKey: c.cellKey,
            targetName: c.cellName,
            siteKey: c.siteKey,
            action: 'UPDATE',
            moClass: isNr ? 'NRCELL' : 'LNCEL_FDD',
            parameter: isNr ? 'zeroCorrelationZoneConfig' : 'prachCS',
            previousValue: String(zczc),
            proposedValue: String(bestZ),
            rollbackValue: String(zczc),
            reason: `Current Ncs=${ncs} supports ${maxKm} km < planned ${radius} km; upsize ZCZC to ${bestZ}.`,
            confidence: 'A',
            impactScore: 86,
          }));
          zczc = bestZ;
        }
      }
    }
    const ncs = zczcToNcs(zczc, seqLen) ?? 46;
    const roots = prachRootsNeeded(seqLen, ncs);
    const rec = { cell: c, seqLen, rsi, roots, zczc };
    const arr = usedByCarrier.get(carrier);
    if (arr) arr.push(rec); else usedByCarrier.set(carrier, [rec]);
    return rec;
  });

  const countOverlaps = () => {
    let overlaps = 0;
    for (const group of usedByCarrier.values()) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i], b = group[j];
          if (a.seqLen !== b.seqLen) continue;
          const dist = hasCoord(a.cell) && hasCoord(b.cell) ? haversineMeters(a.cell.lat, a.cell.lon, b.cell.lat, b.cell.lon) : Infinity;
          if (a.cell.siteKey !== b.cell.siteKey && !relSet.has(`${a.cell.cellKey}|${b.cell.cellKey}`) && dist > maxM) continue;
          const setA = new Set(prachRootsUsed(a.rsi, a.roots, a.seqLen));
          if (prachRootsUsed(b.rsi, b.roots, b.seqLen).some((r) => setA.has(r))) overlaps++;
        }
      }
    }
    return overlaps;
  };

  const beforeOverlaps = countOverlaps();

  for (const group of usedByCarrier.values()) {
    for (let i = 0; i < group.length; i++) {
      const a = group[i];
      const mod = modFor(a.seqLen);
      const blocked = new Set<number>();
      for (let j = 0; j < group.length; j++) {
        if (i === j) continue;
        const b = group[j];
        if (a.seqLen !== b.seqLen) continue;
        const dist = hasCoord(a.cell) && hasCoord(b.cell) ? haversineMeters(a.cell.lat, a.cell.lon, b.cell.lat, b.cell.lon) : Infinity;
        if (a.cell.siteKey !== b.cell.siteKey && !relSet.has(`${a.cell.cellKey}|${b.cell.cellKey}`) && dist > maxM) continue;
        for (const r of prachRootsUsed(b.rsi, b.roots, b.seqLen)) blocked.add(r);
      }
      const curRoots = prachRootsUsed(a.rsi, a.roots, a.seqLen);
      if (curRoots.some((r) => blocked.has(r))) {
        let nextRsi = a.rsi;
        for (let cand = 0; cand < mod; cand += Math.max(1, a.roots)) {
          if (prachRootsUsed(cand, a.roots, a.seqLen).every((r) => !blocked.has(r))) { nextRsi = cand; break; }
        }
        if (nextRsi === a.rsi) {
          for (let cand = 0; cand < mod; cand++) {
            if (prachRootsUsed(cand, a.roots, a.seqLen).every((r) => !blocked.has(r))) { nextRsi = cand; break; }
          }
        }
        if (nextRsi !== a.rsi) {
          const prev = a.rsi;
          a.rsi = nextRsi;
          const isNr = a.cell.tech === '5G';
          changes.push(makeChange(runId, fnId, {
            tech: a.cell.tech,
            targetType: 'cell',
            targetKey: a.cell.cellKey,
            targetName: a.cell.cellName,
            siteKey: a.cell.siteKey,
            action: 'UPDATE',
            moClass: isNr ? 'NRCELL' : 'LNCEL_FDD',
            parameter: isNr ? 'prachRootSequenceIndex' : 'rootSeqIndex',
            previousValue: String(prev),
            proposedValue: String(nextRsi),
            rollbackValue: String(prev),
            reason: `Eliminates cyclic mod-${mod} PRACH root sequence overlap (blocks ${a.roots} consecutive roots).`,
            confidence: 'A',
            impactScore: 88,
          }));
        }
      }
    }
  }

  const afterOverlaps = countOverlaps();
  const ncsUpdates = changes.filter((c) => c.parameter === 'prachCS' || c.parameter === 'zeroCorrelationZoneConfig').length;
  return {
    id: runId,
    functionId: fnId,
    runAt: new Date().toISOString(),
    readinessStatus: 'ready',
    missingInputs: [],
    notes: [
      `Evaluated ${items.length} cells across ${usedByCarrier.size} carrier layer(s) with wrap-around modulo checks.`,
      ncsUpdates ? `Upsized ${ncsUpdates} undersized Ncs/ZCZC configuration(s).` : 'All evaluated cell radii fit within configured Ncs.',
    ],
    paramsUsed: opts,
    metrics: [
      { label: 'Root Overlaps', before: beforeOverlaps, after: afterOverlaps, delta: `${afterOverlaps - beforeOverlaps}`, good: afterOverlaps <= beforeOverlaps },
      { label: 'Ncs Upsizes', before: ncsUpdates, after: 0, good: true },
      { label: 'Cells Evaluated', before: items.length, after: items.length },
      { label: 'Changes Proposed', before: 0, after: changes.length },
    ],
    changes,
    chartData: {
      kind: 'bars',
      title: 'PRACH Root Overlaps & Radius Fixes',
      labels: ['Root Overlaps', 'Undersized Ncs'],
      seriesA: [beforeOverlaps, ncsUpdates],
      seriesB: [afterOverlaps, 0],
      seriesALabel: 'Before',
      seriesBLabel: 'After',
    },
  };
}

// ---------------------------------------------------------------------------
// Main Dispatch — All 20 SON Functions
// ---------------------------------------------------------------------------

export function runSonFunction(
  project: ProjectState,
  fnId: SonFunctionId,
  rawPolicy: Policy = {},
): SonRunResult {
  const runId = uid('sonr');
  const now = new Date().toISOString();
  const readiness = evaluateSonReadiness(project, fnId);
  const son = ensureSonState(project);

  // Strict honesty: never synthesize fake changes when required inputs are absent
  if (readiness.status === 'missing_inputs') {
    return {
      id: runId,
      functionId: fnId,
      runAt: now,
      readinessStatus: 'missing_inputs',
      missingInputs: readiness.missing,
      notes: [`Not evaluated because required input(s) are missing: ${readiness.missing.join(', ')}.`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Status', before: 'Blocked', after: 'Missing Inputs' },
        { label: 'Missing Feeds', before: readiness.missing.length, after: readiness.missing.length },
      ],
      changes: [],
    };
  }

  // ---- 1. ASC (Automatic Site Creation 2G/3G/4G/5G) ----
  if (fnId === 'asc') {
    const siteCode = strParam(rawPolicy, 'siteCode', 'DXB099').toUpperCase();
    const lat = numParam(rawPolicy, 'lat', 25.215);
    const lon = numParam(rawPolicy, 'lon', 55.295);
    const sectorCount = Math.max(1, Math.min(6, Math.round(numParam(rawPolicy, 'sectors', 3))));
    const pool = son.ascPool;
    const exists = project.sites.some((s) => s.siteCode.toUpperCase() === siteCode);
    const existingMrbts = new Set(project.nodes.map((n) => Number(n.mrbtsId)).filter(Number.isFinite));
    const existingEnb = new Set(project.cells.map((c) => Number(c.lte?.enbId)).filter(Number.isFinite));
    const existingGnb = new Set(project.cells.map((c) => Number(c.nr?.gnbId)).filter(Number.isFinite));
    const existingWbts = new Set(project.nodes.map((n) => Number(n.wbtsId)).filter(Number.isFinite));

    let mrbts = pool.mrbtsIdNext; while (existingMrbts.has(mrbts)) mrbts++;
    let enbId = pool.enbIdNext; while (existingEnb.has(enbId)) enbId++;
    let gnbId = pool.gnbIdNext; while (existingGnb.has(gnbId)) gnbId++;
    let wbtsId = pool.wbtsIdNext; while (existingWbts.has(wbtsId)) wbtsId++;
    const oamIp = nextIpFromCidr(pool.ipCidr, pool.ipNextOffset);
    const s1Ip = nextIpFromCidr(pool.ipCidr, pool.ipNextOffset + 1);
    const tac4g = pool.tacPool4g.split('-')[0].trim() || '1010';
    const tac5g = pool.tacPool5g.split('-')[0].trim() || '5010';
    const lac = pool.lacPool.split('-')[0].trim() || '2010';
    const changes: SonChangeItem[] = [];

    changes.push(makeChange(runId, fnId, {
      tech: 'Multi', targetType: 'site', targetKey: `SITE:${siteCode}`, targetName: siteCode,
      action: 'CREATE', moClass: 'MRBTS', parameter: 'mrbtsId/OAM_IP/VLAN',
      previousValue: exists ? 'EXISTS (review)' : 'none',
      proposedValue: `MRBTS=${mrbts}; IP=${oamIp}; S1/NG=${s1Ip}; VLAN=${pool.vlanBase}; LAT=${lat}; LON=${lon}`,
      rollbackValue: 'delete site draft',
      reason: exists ? `Site code ${siteCode} already exists — allocated fresh IDs for review.` : `New multi-RAT site shell allocated conflict-free from ASC pool (${pool.ipCidr}).`,
      confidence: exists ? 'B' : 'A', impactScore: 95,
    }));

    // Pick neighbor-free PCIs/RSIs/BCCHs near (lat, lon)
    const nearLte = project.cells.filter((c) => c.tech === '4G' && hasCoord(c) && haversineMeters(lat, lon, c.lat, c.lon) < 4000);
    const usedLtePci = new Set(nearLte.map((c) => c.lte?.pci).filter((v): v is number => v != null));
    const nearNr = project.cells.filter((c) => c.tech === '5G' && hasCoord(c) && haversineMeters(lat, lon, c.lat, c.lon) < 4000);
    const usedNrPci = new Set(nearNr.map((c) => c.nr?.pci).filter((v): v is number => v != null));
    const nearGsm = project.cells.filter((c) => c.tech === '2G' && hasCoord(c) && haversineMeters(lat, lon, c.lat, c.lon) < 4000);
    const usedBcch = new Set(nearGsm.map((c) => c.gsm?.bcch).filter((v): v is number => v != null));

    const techsPlanned: string[] = [];
    if (boolParam(rawPolicy, 'include2g', true)) {
      techsPlanned.push('2G');
      for (let s = 0; s < sectorCount; s++) {
        let bcch = 1 + (s * 4); while (usedBcch.has(bcch) && bcch < 124) bcch += 2; usedBcch.add(bcch);
        changes.push(makeChange(runId, fnId, {
          tech: '2G', targetType: 'cell', targetKey: `2G:${pool.bscIdDefault}:${siteCode}_G_S${s + 1}`, targetName: `${siteCode}_G09_S${s + 1}`,
          action: 'CREATE', moClass: 'BTS', parameter: 'BCCH/BSIC/LAC/AZ',
          previousValue: 'none', proposedValue: `BCCH=${bcch}; BSIC=${s}; LAC=${lac}; AZ=${Math.round((360 / sectorCount) * s)}`,
          rollbackValue: 'delete BTS', reason: `Initial GSM900 sector ${s + 1} free of nearby BCCH collisions.`, confidence: 'A', impactScore: 80,
        }));
      }
    }
    if (boolParam(rawPolicy, 'include3g', true)) {
      techsPlanned.push('3G');
      for (let s = 0; s < sectorCount; s++) {
        changes.push(makeChange(runId, fnId, {
          tech: '3G', targetType: 'cell', targetKey: `3G:${wbtsId}:${s + 1}`, targetName: `${siteCode}_U21_S${s + 1}`,
          action: 'CREATE', moClass: 'WCEL', parameter: 'WBTS/PSC/UARFCN/LAC',
          previousValue: 'none', proposedValue: `WBTS=${wbtsId}; PSC=${(100 + s) % 512}; UARFCN=10612; LAC=${lac}`,
          rollbackValue: 'delete WCEL', reason: `Initial WCDMA U2100 sector ${s + 1} generated from ASC template.`, confidence: 'A', impactScore: 80,
        }));
      }
    }
    if (boolParam(rawPolicy, 'include4g', true)) {
      techsPlanned.push('4G');
      let p = 0;
      for (let s = 0; s < sectorCount; s++) {
        while ((usedLtePci.has(p) || p % 3 !== s % 3) && p < 504) p++;
        usedLtePci.add(p);
        changes.push(makeChange(runId, fnId, {
          tech: '4G', targetType: 'cell', targetKey: `4G:${enbId}:${21 + s}`, targetName: `${siteCode}_L18_S${s + 1}`,
          action: 'CREATE', moClass: 'LNCEL', parameter: 'eNB/LCR/PCI/RSI/TAC',
          previousValue: 'none', proposedValue: `eNB=${enbId}; LCR=${21 + s}; PCI=${p % 504}; RSI=${(p * 4) % 836}; TAC=${tac4g}; BW=${pool.defaultBandwidth4gMHz}MHz`,
          rollbackValue: 'delete LNCEL', reason: `Initial LTE B3 sector ${s + 1} avoiding neighbor PCI conflicts within 4 km.`, confidence: 'A', impactScore: 90,
        }));
      }
    }
    if (boolParam(rawPolicy, 'include5g', true)) {
      techsPlanned.push('5G');
      let p = 504;
      for (let s = 0; s < sectorCount; s++) {
        while ((usedNrPci.has(p) || p % 3 !== s % 3) && p < 1008) p++;
        usedNrPci.add(p);
        changes.push(makeChange(runId, fnId, {
          tech: '5G', targetType: 'cell', targetKey: `5G:${gnbId}:${101 + s}`, targetName: `${siteCode}_N78_S${s + 1}`,
          action: 'CREATE', moClass: 'NRCELL', parameter: 'gNB/LCR/PCI/RSI/TAC',
          previousValue: 'none', proposedValue: `gNB=${gnbId}; LCR=${101 + s}; PCI=${p % 1008}; RSI=${((p - 500) * 4) % 836}; TAC=${tac5g}; BW=${pool.defaultBandwidth5gMHz}MHz`,
          rollbackValue: 'delete NRCELL', reason: `Initial NR n78 sector ${s + 1} avoiding neighbor NR PCI conflicts within 4 km.`, confidence: 'A', impactScore: 90,
        }));
      }
    }

    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`Drafted ${techsPlanned.join('/')} build plan for ${siteCode} (${sectorCount} sectors) using PLMN ${pool.plmn} and subnet ${pool.ipCidr}.`],
      paramsUsed: { siteCode, lat, lon, sectors: sectorCount, techs: techsPlanned.join(',') },
      metrics: [
        { label: 'Site Code', before: 'New', after: siteCode, good: !exists },
        { label: 'RATs Created', before: 0, after: techsPlanned.length },
        { label: 'Draft Objects', before: 0, after: changes.length },
        { label: 'MRBTS ID', before: 'Unassigned', after: mrbts },
      ],
      changes,
    };
  }

  // ---- 2. eNB Auto Planning / 10. PCI_Reuse LTE / 8. PCI_Reuse Optimization / 3. gNB Auto Planning / 9. PCI_Optimization_5G ----
  if (fnId === 'enb_auto_plan' || fnId === 'gnb_auto_plan' || fnId === 'pci_reuse' || fnId === 'pci_opt_5g' || fnId === 'pci_reuse_lte') {
    const isLteOnly = fnId === 'enb_auto_plan' || fnId === 'pci_reuse_lte';
    const isNrOnly = fnId === 'gnb_auto_plan' || fnId === 'pci_opt_5g';
    const filterRaw = strParam(rawPolicy, 'targetFilter', '');
    const targetSites = new Set(filterRaw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));
    const isAutoPlan = fnId === 'enb_auto_plan' || fnId === 'gnb_auto_plan';

    const autoTargets = new Set<string>();
    if (isAutoPlan && targetSites.size === 0) {
      for (const s of project.sites.slice(-3)) autoTargets.add(s.siteCode.toUpperCase());
    } else {
      for (const t of targetSites) autoTargets.add(t);
    }

    const codeItems: CodeItem[] = [];
    for (const c of project.cells) {
      const unlocked = !isAutoPlan || autoTargets.has(c.siteCode.toUpperCase());
      if ((isLteOnly || fnId === 'pci_reuse') && c.tech === '4G' && c.lte?.pci != null) {
        codeItems.push({ cell: c, carrier: `4G:${c.lte.earfcnDl ?? c.band}`, code: c.lte.pci, maxCode: 503, moClass: 'LNCEL', paramName: 'phyCellId', locked: !unlocked });
      }
      if ((isNrOnly || fnId === 'pci_reuse') && c.tech === '5G' && c.nr?.pci != null) {
        codeItems.push({ cell: c, carrier: `5G:${c.nr.ssbArfcn ?? c.nr.arfcnDl ?? c.band}`, code: c.nr.pci, maxCode: 1007, moClass: 'NRCELL', paramName: 'physCellId', locked: !unlocked });
      }
      if (fnId === 'pci_reuse' && c.tech === '3G' && c.umts?.psc != null) {
        codeItems.push({ cell: c, carrier: `3G:${c.umts.uarfcnDl ?? c.band}`, code: c.umts.psc, maxCode: 511, moClass: 'WCEL', paramName: 'PriScrCode', locked: false });
      }
    }

    const res = solveCodeConflicts(runId, fnId, codeItems, project.relations, {
      reuseDistKm: numParam(rawPolicy, 'reuseDistKm', 4.0),
      enforceMod3: boolParam(rawPolicy, 'enforceMod3', true),
      enforceMod4: boolParam(rawPolicy, 'enforceMod4', fnId === 'pci_opt_5g'),
      enforceMod6: boolParam(rawPolicy, 'enforceMod6', false),
      maxRetunes: numParam(rawPolicy, 'maxRetunes', 60),
    });

    const extraChanges: SonChangeItem[] = [];
    if (isAutoPlan) {
      const prachTargets = codeItems.filter((i) => !i.locked).map((i) => i.cell);
      const prachRes = solvePrach(runId, fnId, prachTargets, project.relations, { reuseDistKm: 3.5, autoUpsizeNcs: true });
      extraChanges.push(...prachRes.changes);
    }

    const allChanges = [...res.changes, ...extraChanges];
    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [
        isAutoPlan
          ? `Locked live network and auto-planned ${autoTargets.size} target site(s): ${[...autoTargets].slice(0, 6).join(', ')}.`
          : `Evaluated ${codeItems.length} cells with reuse distance ${numParam(rawPolicy, 'reuseDistKm', 4.0)} km.`,
      ],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Collisions', before: res.before.collision, after: res.after.collision, delta: `${res.after.collision - res.before.collision}`, good: res.after.collision <= res.before.collision },
        { label: 'Confusions', before: res.before.confusion, after: res.after.confusion, delta: `${res.after.confusion - res.before.confusion}`, good: res.after.confusion <= res.before.confusion },
        { label: 'mod 3 Clashes', before: res.before.mod3, after: res.after.mod3, delta: `${res.after.mod3 - res.before.mod3}`, good: res.after.mod3 <= res.before.mod3 },
        { label: 'Changes Proposed', before: 0, after: allChanges.length },
      ],
      changes: allChanges,
      chartData: {
        kind: 'bars',
        title: 'PCI / Code Conflicts: Before vs After',
        labels: ['Collisions', 'Confusions', 'mod 3', 'mod 4/6'],
        seriesA: [res.before.collision, res.before.confusion, res.before.mod3, res.before.extra],
        seriesB: [res.after.collision, res.after.confusion, res.after.mod3, res.after.extra],
        seriesALabel: 'Before',
        seriesBLabel: 'After',
      },
    };
  }

  // ---- 11/12/13. PRACH Optimizers ----
  if (fnId === 'prach_opt' || fnId === 'prach_opt_5g' || fnId === 'prach_opt_lte') {
    const targetCells = project.cells.filter((c) => {
      if (fnId === 'prach_opt_lte') return c.tech === '4G' && c.lte?.rsi != null;
      if (fnId === 'prach_opt_5g') return c.tech === '5G' && c.nr?.rsi != null;
      return (c.tech === '4G' && c.lte?.rsi != null) || (c.tech === '5G' && c.nr?.rsi != null);
    });
    return solvePrach(runId, fnId, targetCells, project.relations, {
      reuseDistKm: numParam(rawPolicy, 'reuseDistKm', 3.5),
      autoUpsizeNcs: boolParam(rawPolicy, 'autoUpsizeNcs', true),
    });
  }

  // ---- 14. BCCH Frequency Reuse Optimization (GFO) ----
  if (fnId === 'bcch_gfo') {
    const gsmCells = project.cells.filter((c) => c.tech === '2G' && c.gsm?.bcch != null);
    const maxM = numParam(rawPolicy, 'reuseDistKm', 3.0) * 1000;
    const avoidAdj = boolParam(rawPolicy, 'avoidAdjacent', true);
    const bcchMap = new Map<string, number>();
    for (const c of gsmCells) bcchMap.set(c.cellKey, c.gsm!.bcch!);
    const countClashes = () => {
      let co = 0, adj = 0;
      for (let i = 0; i < gsmCells.length; i++) {
        for (let j = i + 1; j < gsmCells.length; j++) {
          const a = gsmCells[i], b = gsmCells[j];
          if ((a.gsm!.band || 'GSM900') !== (b.gsm!.band || 'GSM900')) continue;
          const dist = hasCoord(a) && hasCoord(b) ? haversineMeters(a.lat, a.lon, b.lat, b.lon) : Infinity;
          if (a.siteKey !== b.siteKey && dist > maxM) continue;
          const diff = Math.abs(bcchMap.get(a.cellKey)! - bcchMap.get(b.cellKey)!);
          if (diff === 0) co++;
          else if (avoidAdj && diff === 1) adj++;
        }
      }
      return { co, adj };
    };
    const before = countClashes();
    const changes: SonChangeItem[] = [];
    for (const c of gsmCells) {
      const band = c.gsm!.band || 'GSM900';
      const minCh = band.includes('1800') ? 512 : 1;
      const maxCh = band.includes('1800') ? 885 : 124;
      const cur = bcchMap.get(c.cellKey)!;
      const nbrCh = gsmCells
        .filter((o) => o.cellKey !== c.cellKey && (o.gsm!.band || 'GSM900') === band && (o.siteKey === c.siteKey || (hasCoord(c) && hasCoord(o) && haversineMeters(c.lat, c.lon, o.lat, o.lon) <= maxM)))
        .map((o) => bcchMap.get(o.cellKey)!);
      const bad = nbrCh.some((n) => n === cur || (avoidAdj && Math.abs(n - cur) === 1));
      if (!bad) continue;
      let best = cur;
      for (let ch = minCh; ch <= maxCh; ch++) {
        if (nbrCh.every((n) => n !== ch && (!avoidAdj || Math.abs(n - ch) > 1))) { best = ch; break; }
      }
      if (best !== cur) {
        bcchMap.set(c.cellKey, best);
        changes.push(makeChange(runId, fnId, {
          tech: '2G', targetType: 'cell', targetKey: c.cellKey, targetName: c.cellName, siteKey: c.siteKey,
          action: 'UPDATE', moClass: 'TRX', parameter: 'initialFrequency',
          previousValue: String(cur), proposedValue: String(best), rollbackValue: String(cur),
          reason: `Reassigns GSM BCCH ${cur} → ${best} to eliminate co/adjacent interference within ${numParam(rawPolicy, 'reuseDistKm', 3.0)} km.`,
          confidence: 'A', impactScore: 85,
        }));
      }
    }
    const after = countClashes();
    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`Optimized ${gsmCells.length} 2G GSM cells with BCCH adjacent-channel guard ${avoidAdj ? 'ON (±1 ARFCN)' : 'OFF'}.`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Co-Channel Clashes', before: before.co, after: after.co, delta: `${after.co - before.co}`, good: after.co <= before.co },
        { label: 'Adjacent Clashes', before: before.adj, after: after.adj, delta: `${after.adj - before.adj}`, good: after.adj <= before.adj },
        { label: 'GSM Cells', before: gsmCells.length, after: gsmCells.length },
        { label: 'Retunes Proposed', before: 0, after: changes.length },
      ],
      changes,
      chartData: {
        kind: 'bars', title: 'BCCH Reuse Conflicts: Before vs After',
        labels: ['Co-Channel', 'Adjacent (±1)'],
        seriesA: [before.co, before.adj], seriesB: [after.co, after.adj],
        seriesALabel: 'Before', seriesBLabel: 'After',
      },
    };
  }

  // ---- 4. ANR (Multi-RAT) ----
  if (fnId === 'anr') {
    const maxM = numParam(rawPolicy, 'maxDistKm', 2.8) * 1000;
    const addRecip = boolParam(rawPolicy, 'addReciprocal', true);
    const maxPerCell = numParam(rawPolicy, 'maxPerCell', 6);
    const relSet = new Set(project.relations.filter((r) => r.tgtCellKey).map((r) => `${r.srcCellKey}|${r.tgtCellKey}`));
    const cellByKey = new Map(project.cells.map((c) => [c.cellKey, c]));
    const changes: SonChangeItem[] = [];
    const addedPerSrc = new Map<string, number>();
    let missingRecip = 0, missingGeo = 0;

    if (addRecip) {
      for (const r of project.relations) {
        if (!r.tgtCellKey || !['LNREL', 'NRREL', 'ADJS', 'ADJI', 'ADJG'].includes(r.type)) continue;
        const back = `${r.tgtCellKey}|${r.srcCellKey}`;
        if (relSet.has(back)) continue;
        const tgt = cellByKey.get(r.tgtCellKey);
        const src = cellByKey.get(r.srcCellKey);
        if (!tgt || !src || (addedPerSrc.get(tgt.cellKey) ?? 0) >= maxPerCell) continue;
        relSet.add(back);
        addedPerSrc.set(tgt.cellKey, (addedPerSrc.get(tgt.cellKey) ?? 0) + 1);
        missingRecip++;
        changes.push(makeChange(runId, fnId, {
          tech: tgt.tech, targetType: 'relation', targetKey: `${tgt.cellKey}->${src.cellKey}`, targetName: `${tgt.cellName} → ${src.cellName}`, siteKey: tgt.siteKey,
          action: 'CREATE', moClass: r.type, parameter: 'reciprocalRelation',
          previousValue: 'missing', proposedValue: `ADD ${r.type} (${tgt.cellName} → ${src.cellName})`, rollbackValue: 'delete relation',
          reason: `One-way relation exists (${src.cellName} → ${tgt.cellName}); add missing return path.`, confidence: 'A', impactScore: 84,
        }));
      }
    }

    const byCarrier = new Map<string, Cell[]>();
    for (const c of project.cells) if (hasCoord(c)) {
      const k = `${c.tech}:${c.band}`;
      const arr = byCarrier.get(k); if (arr) arr.push(c); else byCarrier.set(k, [c]);
    }
    for (const group of byCarrier.values()) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i], b = group[j];
          if (a.siteKey === b.siteKey || !isFacing(a, b, maxM)) continue;
          if (relSet.has(`${a.cellKey}|${b.cellKey}`)) continue;
          if ((addedPerSrc.get(a.cellKey) ?? 0) >= maxPerCell) continue;
          const dist = Math.round(haversineMeters(a.lat!, a.lon!, b.lat!, b.lon!));
          relSet.add(`${a.cellKey}|${b.cellKey}`);
          addedPerSrc.set(a.cellKey, (addedPerSrc.get(a.cellKey) ?? 0) + 1);
          missingGeo++;
          const mo = a.tech === '4G' ? 'LNREL' : a.tech === '5G' ? 'NRREL' : a.tech === '3G' ? 'ADJS' : 'ADJG';
          changes.push(makeChange(runId, fnId, {
            tech: a.tech, targetType: 'relation', targetKey: `${a.cellKey}->${b.cellKey}`, targetName: `${a.cellName} → ${b.cellName}`, siteKey: a.siteKey,
            action: 'CREATE', moClass: mo, parameter: 'neighborRelation',
            previousValue: 'missing', proposedValue: `ADD ${mo} (${dist} m)`, rollbackValue: 'delete relation',
            reason: `Facing co-band cells ${dist} m apart have no configured relation.`, confidence: 'B', impactScore: 76,
          }));
          if (changes.length >= 120) break;
        }
        if (changes.length >= 120) break;
      }
      if (changes.length >= 120) break;
    }

    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`Found ${missingRecip} missing reciprocal and ${missingGeo} facing co-band neighbor candidate(s) within ${numParam(rawPolicy, 'maxDistKm', 2.8)} km.`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Missing Reciprocal', before: missingRecip, after: 0, good: true },
        { label: 'Missing Facing', before: missingGeo, after: 0, good: true },
        { label: 'Existing Relations', before: project.relations.length, after: project.relations.length + changes.length },
        { label: 'Adds Proposed', before: 0, after: changes.length },
      ],
      changes,
    };
  }

  // ---- 5. ANR_5G (C_ANR & IPSec configuration) ----
  if (fnId === 'anr_5g') {
    const maxM = numParam(rawPolicy, 'maxDistKm', 2.5) * 1000;
    const enableIpsec = boolParam(rawPolicy, 'enableIpsec', true);
    const ikeProfile = strParam(rawPolicy, 'ikeProfile', 'IKEv2_5G_CORP');
    const lte = project.cells.filter((c) => c.tech === '4G');
    const nr = project.cells.filter((c) => c.tech === '5G');
    const existingEndc = new Set(project.relations.filter((r) => r.type === 'ENDC' || r.type === 'LNRELGNBCELL').map((r) => `${r.srcCellKey}|${r.tgtCellKey}`));
    const existingNr = new Set(project.relations.filter((r) => r.type === 'NRREL').map((r) => `${r.srcCellKey}|${r.tgtCellKey}`));
    const changes: SonChangeItem[] = [];
    let missingEndc = 0, missingNrNr = 0, ipsecMissing = 0;

    for (const nc of nr) {
      const hasAnchor = project.relations.some((r) => (r.type === 'ENDC' || r.type === 'LNRELGNBCELL') && r.tgtCellKey === nc.cellKey);
      if (hasAnchor) continue;
      const anchor = lte.find((lc) => lc.siteKey === nc.siteKey && (lc.band === 'B3' || lc.band === 'B7' || lc.band === 'B20') && lc.azimuthDeg === nc.azimuthDeg)
        ?? lte.find((lc) => lc.siteKey === nc.siteKey);
      if (!anchor) continue;
      if (!existingEndc.has(`${anchor.cellKey}|${nc.cellKey}`)) {
        missingEndc++;
        changes.push(makeChange(runId, fnId, {
          tech: 'ENDC', targetType: 'relation', targetKey: `${anchor.cellKey}->${nc.cellKey}`, targetName: `${anchor.cellName} ↔ ${nc.cellName}`, siteKey: nc.siteKey,
          action: 'CREATE', moClass: 'LNRELGNBCELL', parameter: 'enDcRelation',
          previousValue: 'missing anchor', proposedValue: `ADD LNRELGNBCELL (PCI ${nc.nr?.pci ?? '?'})`, rollbackValue: 'delete LNRELGNBCELL',
          reason: `5G cell ${nc.cellName} lacks LTE EN-DC anchor relation from co-sited ${anchor.cellName}.`, confidence: 'A', impactScore: 94,
        }));
      }
    }

    for (let i = 0; i < nr.length; i++) {
      for (let j = i + 1; j < nr.length; j++) {
        const a = nr[i], b = nr[j];
        if (a.siteKey === b.siteKey || !isFacing(a, b, maxM) || existingNr.has(`${a.cellKey}|${b.cellKey}`)) continue;
        missingNrNr++;
        changes.push(makeChange(runId, fnId, {
          tech: '5G', targetType: 'relation', targetKey: `${a.cellKey}->${b.cellKey}`, targetName: `${a.cellName} → ${b.cellName}`, siteKey: a.siteKey,
          action: 'CREATE', moClass: 'NRREL', parameter: 'nrNeighbor',
          previousValue: 'missing', proposedValue: 'ADD NRREL', rollbackValue: 'delete NRREL',
          reason: `Facing NR-NR cells lack C_ANR relation.`, confidence: 'B', impactScore: 76,
        }));
        if (missingNrNr >= 30) break;
      }
      if (missingNrNr >= 30) break;
    }

    if (enableIpsec) {
      const coveredNodes = new Set(son.transportLinks.filter((t) => t.ipsecEnabled).map((t) => t.srcNodeKey));
      const nrNodes = [...new Set(nr.map((c) => c.nodeKey))];
      let offset = son.ascPool.ipNextOffset + 50;
      for (const nk of nrNodes) {
        if (coveredNodes.has(nk)) continue;
        ipsecMissing++;
        const peerIp = nextIpFromCidr(son.ascPool.ipCidr, offset++);
        const localIp = nextIpFromCidr(son.ascPool.ipCidr, offset++);
        changes.push(makeChange(runId, fnId, {
          tech: '5G', targetType: 'transport', targetKey: `IPSEC:${nk}`, targetName: nk.replace('NODE:', 'gNB '),
          action: 'CONFIGURE_IPSEC', moClass: 'IPSEC', parameter: 'ikeProfile/cPlaneIp/certRef',
          previousValue: 'no IPSec tunnel',
          proposedValue: `profile=${ikeProfile}; localIp=${localIp}; peerIp=${peerIp}; certRef=<OPERATOR_CERT_ALIAS>`,
          rollbackValue: 'disable IPSec profile',
          reason: `5G node lacks verified IPSec tunnel for X2/Xn C_ANR control-plane security (placeholder cert alias, no secret embedded).`,
          confidence: 'B', impactScore: 88,
        }));
        if (ipsecMissing >= 20) break;
      }
    }

    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`C_ANR scanned ${nr.length} NR cell(s): ${missingEndc} missing LTE-NR anchor(s), ${missingNrNr} missing NR-NR pair(s), ${ipsecMissing} IPSec plan(s).`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Missing LTE-NR', before: missingEndc, after: 0, good: true },
        { label: 'Missing NR-NR', before: missingNrNr, after: 0, good: true },
        { label: 'IPSec Plans', before: ipsecMissing, after: 0, good: true },
        { label: 'Total Actions', before: 0, after: changes.length },
      ],
      changes,
    };
  }

  // ---- 6. ANR_4G IRAT (LTE-WCDMA, LTE-GSM) ----
  if (fnId === 'anr_4g_irat') {
    const maxM = numParam(rawPolicy, 'maxDistKm', 2.2) * 1000;
    const incW = boolParam(rawPolicy, 'includeWcdma', true);
    const incG = boolParam(rawPolicy, 'includeGsm', true);
    const lte = project.cells.filter((c) => c.tech === '4G');
    const umts = project.cells.filter((c) => c.tech === '3G');
    const gsm = project.cells.filter((c) => c.tech === '2G');
    const relSet = new Set(project.relations.filter((r) => r.tgtCellKey).map((r) => `${r.srcCellKey}|${r.tgtCellKey}`));
    const changes: SonChangeItem[] = [];
    let wCount = 0, gCount = 0;

    if (incW) {
      for (const lc of lte) {
        const tgt = umts.find((uc) => uc.siteKey === lc.siteKey && (lc.azimuthDeg === null || uc.azimuthDeg === null || angleDiffDeg(lc.azimuthDeg, uc.azimuthDeg) <= 35))
          ?? umts.find((uc) => hasCoord(lc) && hasCoord(uc) && haversineMeters(lc.lat, lc.lon, uc.lat, uc.lon) <= maxM && isFacing(lc, uc, maxM));
        if (!tgt || relSet.has(`${lc.cellKey}|${tgt.cellKey}`)) continue;
        relSet.add(`${lc.cellKey}|${tgt.cellKey}`);
        wCount++;
        changes.push(makeChange(runId, fnId, {
          tech: '4G', targetType: 'relation', targetKey: `${lc.cellKey}->${tgt.cellKey}`, targetName: `${lc.cellName} → ${tgt.cellName}`, siteKey: lc.siteKey,
          action: 'CREATE', moClass: 'LNHOW', parameter: 'uarfcnDl/psc',
          previousValue: 'missing IRAT', proposedValue: `ADD LTE→WCDMA (UARFCN ${tgt.umts?.uarfcnDl ?? '?'}, PSC ${tgt.umts?.psc ?? '?'})`, rollbackValue: 'delete LNHOW/LNRELW',
          reason: `Adds CSFB/coverage fallback LTE→WCDMA relation to co-sited/facing 3G sector.`, confidence: 'A', impactScore: 80,
        }));
        if (wCount >= 40) break;
      }
    }
    if (incG) {
      for (const lc of lte) {
        const tgt = gsm.find((gc) => gc.siteKey === lc.siteKey && (lc.azimuthDeg === null || gc.azimuthDeg === null || angleDiffDeg(lc.azimuthDeg, gc.azimuthDeg) <= 35))
          ?? gsm.find((gc) => hasCoord(lc) && hasCoord(gc) && haversineMeters(lc.lat, lc.lon, gc.lat, gc.lon) <= maxM && isFacing(lc, gc, maxM));
        if (!tgt || relSet.has(`${lc.cellKey}|${tgt.cellKey}`)) continue;
        relSet.add(`${lc.cellKey}|${tgt.cellKey}`);
        gCount++;
        changes.push(makeChange(runId, fnId, {
          tech: '4G', targetType: 'relation', targetKey: `${lc.cellKey}->${tgt.cellKey}`, targetName: `${lc.cellName} → ${tgt.cellName}`, siteKey: lc.siteKey,
          action: 'CREATE', moClass: 'LNHOG', parameter: 'bcch/bsic',
          previousValue: 'missing IRAT', proposedValue: `ADD LTE→GSM (BCCH ${tgt.gsm?.bcch ?? '?'}, LAC ${tgt.gsm?.lac ?? '?'})`, rollbackValue: 'delete LNHOG/LNRELG',
          reason: `Adds fallback LTE→GSM relation to co-sited/facing 2G sector.`, confidence: 'A', impactScore: 76,
        }));
        if (gCount >= 40) break;
      }
    }

    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`IRAT discovery proposed ${wCount} LTE→WCDMA and ${gCount} LTE→GSM neighbor relation(s).`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'LTE-WCDMA Adds', before: 0, after: wCount },
        { label: 'LTE-GSM Adds', before: 0, after: gCount },
        { label: '3G Cells Available', before: umts.length, after: umts.length },
        { label: '2G Cells Available', before: gsm.length, after: gsm.length },
      ],
      changes,
    };
  }

  // ---- 7. ANR_4G Blacklisting and Cleanup (LTE-LTE) ----
  if (fnId === 'anr_4g_cleanup') {
    const noHoDays = numParam(rawPolicy, 'noHoDays', 14);
    const farM = numParam(rawPolicy, 'farDistKm', 4.0) * 1000;
    const minHoSrPct = numParam(rawPolicy, 'minHoSrPct', 85);
    const minAttempts = numParam(rawPolicy, 'minAttempts', 25);
    const cellByKey = new Map(project.cells.map((c) => [c.cellKey, c]));
    const statMap = new Map<string, NeighborHoStat>();
    for (const s of son.neighborHoStats) statMap.set(`${s.srcCellKey}|${s.tgtCellKey}`, s);

    const changes: SonChangeItem[] = [];
    let staleCount = 0, farCount = 0, blacklistCount = 0;

    for (const r of project.relations) {
      if (r.type !== 'LNREL') continue;
      const src = cellByKey.get(r.srcCellKey);
      const tgt = r.tgtCellKey ? cellByKey.get(r.tgtCellKey) : undefined;
      if (!src || !tgt) continue;
      const st = statMap.get(`${r.srcCellKey}|${r.tgtCellKey}`);
      const dist = hasCoord(src) && hasCoord(tgt) ? haversineMeters(src.lat, src.lon, tgt.lat, tgt.lon) : 0;
      const attempts = st?.hoAttempts ?? r.hoAttempts;
      const succ = st?.hoSuccesses ?? r.hoSuccesses;
      const hoSr = attempts && attempts > 0 && succ !== undefined ? (100 * succ) / attempts : null;

      if (attempts !== undefined && attempts >= minAttempts && hoSr !== null && hoSr < minHoSrPct && !r.blocked) {
        blacklistCount++;
        changes.push(makeChange(runId, fnId, {
          tech: '4G', targetType: 'relation', targetKey: r.id, targetName: `${src.cellName} → ${tgt.cellName}`, siteKey: src.siteKey,
          action: 'BLACKLIST', moClass: 'LNREL', parameter: 'handoverAllowed',
          previousValue: 'allowed', proposedValue: 'forbidden (blacklist)', rollbackValue: 'allowed',
          reason: `Chronic HO failures: ${hoSr.toFixed(1)}% SR over ${attempts} attempts (< ${minHoSrPct}% threshold).`,
          confidence: 'A', impactScore: 91,
        }));
      } else if (dist > farM && (attempts === undefined || attempts < 5)) {
        farCount++;
        changes.push(makeChange(runId, fnId, {
          tech: '4G', targetType: 'relation', targetKey: r.id, targetName: `${src.cellName} → ${tgt.cellName}`, siteKey: src.siteKey,
          action: 'DELETE', moClass: 'LNREL', parameter: 'LNREL',
          previousValue: 'configured', proposedValue: 'DELETE (far overshooter)', rollbackValue: 'recreate LNREL',
          reason: `Relation spans ${(dist / 1000).toFixed(2)} km (> ${numParam(rawPolicy, 'farDistKm', 4.0)} km limit) with negligible HO traffic.`,
          confidence: 'B', impactScore: 74,
        }));
      } else if (attempts === 0 && (r.noHoDays ?? st?.periodDays ?? noHoDays) >= noHoDays) {
        staleCount++;
        changes.push(makeChange(runId, fnId, {
          tech: '4G', targetType: 'relation', targetKey: r.id, targetName: `${src.cellName} → ${tgt.cellName}`, siteKey: src.siteKey,
          action: 'DELETE', moClass: 'LNREL', parameter: 'LNREL',
          previousValue: 'active (0 HO)', proposedValue: 'DELETE (stale)', rollbackValue: 'recreate LNREL',
          reason: `Zero handover attempts observed across ≥ ${noHoDays} days.`,
          confidence: 'A', impactScore: 68,
        }));
      }
    }

    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: readiness.status, missingInputs: readiness.missing,
      notes: [`Audited ${project.relations.filter((r) => r.type === 'LNREL').length} LTE-LTE relation(s).`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Blacklist Targets', before: blacklistCount, after: 0, good: true },
        { label: 'Stale Zero-HO', before: staleCount, after: 0, good: true },
        { label: 'Far Overshooters', before: farCount, after: 0, good: true },
        { label: 'Cleanup Actions', before: 0, after: changes.length },
      ],
      changes,
    };
  }

  // ---- 15. MRO (Intra-Inter Frequency LTE) ----
  if (fnId === 'mro_lte') {
    const maxStep = numParam(rawPolicy, 'maxStepDb', 2);
    const thresh = numParam(rawPolicy, 'earlyLateThresh', 15);
    const incInter = boolParam(rawPolicy, 'includeInterFreq', true);
    const cellByKey = new Map(project.cells.map((c) => [c.cellKey, c]));
    const changes: SonChangeItem[] = [];
    let earlyHits = 0, lateHits = 0, ppHits = 0, interHits = 0;

    for (const s of son.neighborHoStats) {
      const src = cellByKey.get(s.srcCellKey);
      const tgt = cellByKey.get(s.tgtCellKey);
      if (!src || !tgt || src.tech !== '4G') continue;
      if (s.interFreq && !incInter) continue;

      const tooLate = s.tooLate ?? 0;
      const tooEarly = s.tooEarly ?? 0;
      const pp = s.pingPong ?? 0;

      if (tooLate >= thresh && tooLate >= tooEarly && tooLate >= pp) {
        lateHits++;
        if (s.interFreq) {
          interHits++;
          const prev = src.lte?.a5Threshold1Dbm ?? -116;
          const next = Math.min(-95, prev + maxStep);
          changes.push(makeChange(runId, fnId, {
            tech: '4G', targetType: 'cell', targetKey: src.cellKey, targetName: src.cellName, siteKey: src.siteKey,
            action: 'UPDATE', moClass: 'LNHOIF', parameter: 'threshold3InterFreq',
            previousValue: `${prev} dBm`, proposedValue: `${next} dBm`, rollbackValue: `${prev} dBm`,
            reason: `Inter-freq too-late HO (${tooLate} events to ${tgt.cellName}); trigger inter-freq measurement earlier.`,
            confidence: 'A', impactScore: 86,
          }));
        } else {
          const prev = src.lte?.a3OffsetDb ?? 2;
          const next = Math.max(-2, prev - maxStep);
          changes.push(makeChange(runId, fnId, {
            tech: '4G', targetType: 'relation', targetKey: `${src.cellKey}->${tgt.cellKey}`, targetName: `${src.cellName} → ${tgt.cellName}`, siteKey: src.siteKey,
            action: 'UPDATE', moClass: 'LNREL', parameter: 'cellIndOffNeigh',
            previousValue: `${prev} dB`, proposedValue: `${prev + maxStep} dB`, rollbackValue: `${prev} dB`,
            reason: `Too-late HO (${tooLate} events); raise neighbor CIO +${maxStep} dB to hand over earlier (equivalent A3→${next} dB).`,
            confidence: 'A', impactScore: 88,
          }));
        }
      } else if (tooEarly >= thresh && tooEarly > tooLate && tooEarly >= pp) {
        earlyHits++;
        const prev = 0;
        changes.push(makeChange(runId, fnId, {
          tech: '4G', targetType: 'relation', targetKey: `${src.cellKey}->${tgt.cellKey}`, targetName: `${src.cellName} → ${tgt.cellName}`, siteKey: src.siteKey,
          action: 'UPDATE', moClass: 'LNREL', parameter: 'cellIndOffNeigh',
          previousValue: `${prev} dB`, proposedValue: `${prev - maxStep} dB`, rollbackValue: `${prev} dB`,
          reason: `Too-early HO (${tooEarly} events to ${tgt.cellName}); tighten CIO by -${maxStep} dB.`,
          confidence: 'A', impactScore: 85,
        }));
      } else if (pp >= thresh) {
        ppHits++;
        const prevHys = src.lte?.hysA3Db ?? 1;
        const nextHys = Math.min(6, prevHys + 1);
        changes.push(makeChange(runId, fnId, {
          tech: '4G', targetType: 'cell', targetKey: src.cellKey, targetName: src.cellName, siteKey: src.siteKey,
          action: 'UPDATE', moClass: 'LNHOIF', parameter: 'hysA3Offset',
          previousValue: `${prevHys} dB`, proposedValue: `${nextHys} dB`, rollbackValue: `${prevHys} dB`,
          reason: `Ping-pong HO (${pp} events with ${tgt.cellName}); raise hysteresis +1 dB (keep TTT ≥ 320 ms).`,
          confidence: 'B', impactScore: 79,
        }));
      }
    }

    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`Analyzed ${son.neighborHoStats.length} HO pair records (bounded step ±${maxStep} dB).`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Too-Late Events', before: lateHits, after: 0, good: true },
        { label: 'Too-Early Events', before: earlyHits, after: 0, good: true },
        { label: 'Ping-Pong Pairs', before: ppHits, after: 0, good: true },
        { label: 'Inter-Freq Fixes', before: interHits, after: 0, good: true },
      ],
      changes,
      chartData: {
        kind: 'bars', title: 'LTE MRO Failure Classification',
        labels: ['Too-Late', 'Too-Early', 'Ping-Pong', 'Inter-Freq'],
        seriesA: [lateHits, earlyHits, ppHits, interHits],
        seriesALabel: 'Pairs Flagged',
      },
    };
  }

  // ---- 16. MLB WCDMA ----
  if (fnId === 'mlb_wcdma') {
    const highLoad = numParam(rawPolicy, 'highLoadPct', 75);
    const lowLoad = numParam(rawPolicy, 'lowLoadPct', 45);
    const umts = project.cells.filter((c) => c.tech === '3G');
    const avgLoad = new Map<string, { dlPwr: number; code: number; rtwp: number; n: number }>();
    for (const p of son.hourlyProfiles) {
      const c = umts.find((u) => u.cellKey === p.cellKey);
      if (!c) continue;
      const cur = avgLoad.get(c.cellKey) ?? { dlPwr: 0, code: 0, rtwp: 0, n: 0 };
      cur.dlPwr += p.dlPowerPct ?? 0; cur.code += p.codeUtilPct ?? 0; cur.rtwp += p.rtwpDbm ?? -102; cur.n++;
      avgLoad.set(c.cellKey, cur);
    }

    const changes: SonChangeItem[] = [];
    let congested = 0;
    for (const c of umts) {
      const l = avgLoad.get(c.cellKey);
      if (!l || l.n === 0) continue;
      const pwr = l.dlPwr / l.n;
      const code = l.code / l.n;
      const rtwp = l.rtwp / l.n;
      if (pwr >= highLoad || code >= highLoad || rtwp > -94) {
        congested++;
        const ltePartner = project.cells.find((x) => x.tech === '4G' && x.siteKey === c.siteKey);
        changes.push(makeChange(runId, fnId, {
          tech: '3G', targetType: 'cell', targetKey: c.cellKey, targetName: c.cellName, siteKey: c.siteKey,
          action: 'UPDATE', moClass: 'WCEL', parameter: 'AbsPrioCellReselec/Qoffset',
          previousValue: `DL_PWR=${pwr.toFixed(0)}%; Code=${code.toFixed(0)}%; RTWP=${rtwp.toFixed(1)} dBm`,
          proposedValue: ltePartner ? `Offload to ${ltePartner.cellName} (Qoffset -4 dB, target < ${lowLoad}%)` : `Reduce CPICH -1.5 dB / tighten admission`,
          rollbackValue: 'restore baseline Qoffset',
          reason: `WCDMA cell exceeds congestion guardrail (${highLoad}% DL power/code or -94 dBm RTWP).`,
          confidence: 'A', impactScore: 84,
        }));
      }
    }

    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`Evaluated ${avgLoad.size} WCDMA cell(s) with hourly load/power/code-tree telemetry.`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Congested 3G Cells', before: congested, after: 0, good: true },
        { label: 'Cells Profiled', before: avgLoad.size, after: avgLoad.size },
        { label: 'Offload Plans', before: 0, after: changes.length },
        { label: 'Target Headroom', before: `${highLoad}%`, after: `${lowLoad}%` },
      ],
      changes,
    };
  }

  // ---- 17. Crossed Antenna Detection (CAD — 2G/3G/4G) ----
  if (fnId === 'cad') {
    const minHo = numParam(rawPolicy, 'minHoAttempts', 100);
    const minGain = numParam(rawPolicy, 'minConfidencePct', 15);
    const cellByKey = new Map(project.cells.map((c) => [c.cellKey, c]));
    const sitesByKey = new Map<string, Cell[]>();
    for (const c of project.cells) {
      if (!['2G', '3G', '4G'].includes(c.tech) || c.azimuthDeg === null || !hasCoord(c)) continue;
      const key = `${c.siteKey}|${c.tech}|${c.band}`;
      const arr = sitesByKey.get(key); if (arr) arr.push(c); else sitesByKey.set(key, [c]);
    }

    const hoBySrc = new Map<string, NeighborHoStat[]>();
    for (const s of son.neighborHoStats) {
      const arr = hoBySrc.get(s.srcCellKey); if (arr) arr.push(s); else hoBySrc.set(s.srcCellKey, [s]);
    }

    const changes: SonChangeItem[] = [];
    const chartLabels: string[] = [];
    const chartBase: number[] = [];
    const chartSwap: number[] = [];
    let sitesChecked = 0;

    for (const group of sitesByKey.values()) {
      if (group.length !== 3) continue;
      const totalAtt = group.reduce((sum, c) => sum + (hoBySrc.get(c.cellKey) ?? []).reduce((a, b) => a + b.hoAttempts, 0), 0);
      if (totalAtt < minHo) continue;
      sitesChecked++;

      const scoreAssign = (azimuths: number[]) => {
        let weightedCos = 0, wSum = 0;
        group.forEach((c, i) => {
          for (const st of hoBySrc.get(c.cellKey) ?? []) {
            const tgt = cellByKey.get(st.tgtCellKey);
            if (!tgt || !hasCoord(tgt) || tgt.siteKey === c.siteKey) continue;
            const brng = bearingDegrees(c.lat!, c.lon!, tgt.lat, tgt.lon);
            const diff = angleDiffDeg(azimuths[i], brng);
            weightedCos += Math.cos((diff * Math.PI) / 180) * st.hoAttempts;
            wSum += st.hoAttempts;
          }
        });
        return wSum > 0 ? (weightedCos / wSum) : 0;
      };

      const origAz = group.map((c) => c.azimuthDeg!);
      const baseScore = scoreAssign(origAz);
      const perms = [[0, 2, 1], [1, 0, 2], [2, 1, 0], [1, 2, 0], [2, 0, 1]];
      let bestPerm: number[] | null = null;
      let bestScore = baseScore;
      for (const p of perms) {
        const sc = scoreAssign(p.map((idx) => origAz[idx]));
        if (sc > bestScore) { bestScore = sc; bestPerm = p; }
      }
      const gainPct = Math.round(((bestScore - baseScore) / 2) * 100);
      if (bestPerm && gainPct >= minGain) {
        const swapped = group.filter((_, i) => bestPerm![i] !== i).map((c) => c.cellName);
        chartLabels.push(`${group[0].siteCode} (${group[0].band})`);
        chartBase.push(Math.round(Math.max(0, (baseScore + 1) * 50)));
        chartSwap.push(Math.round(Math.max(0, (bestScore + 1) * 50)));
        changes.push(makeChange(runId, fnId, {
          tech: group[0].tech, targetType: 'site', targetKey: group[0].siteKey, targetName: `${group[0].siteCode} ${group[0].band}`, siteKey: group[0].siteKey,
          action: 'CHECKLIST', moClass: 'ANTENNA_FEEDER', parameter: 'sectorMapping',
          previousValue: group.map((c, i) => `${c.cellName.split('_').pop()}=${origAz[i]}°`).join(', '),
          proposedValue: group.map((c, i) => `${c.cellName.split('_').pop()}→${origAz[bestPerm![i]]}°`).join(', '),
          rollbackValue: 'keep current feeder wiring',
          reason: `HO bearing alignment jumps +${gainPct}% when swapping ${swapped.join(' ↔ ')} (${totalAtt} HO samples).`,
          confidence: gainPct >= 30 ? 'A' : 'B',
          impactScore: Math.min(99, 60 + gainPct),
        }));
      }
    }

    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`Scored ${sitesChecked} 3-sector site/band groups against neighbor handover bearings.`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Sites Screened', before: sitesChecked, after: sitesChecked },
        { label: 'Suspected Swaps', before: changes.length, after: changes.length, good: changes.length === 0 },
        { label: 'Min HO Samples', before: minHo, after: minHo },
        { label: 'Gain Threshold', before: `${minGain}%`, after: `${minGain}%` },
      ],
      changes,
      chartData: chartLabels.length > 0 ? {
        kind: 'bars', title: 'CAD Bearing Alignment Score (%)',
        labels: chartLabels.slice(0, 8), seriesA: chartBase.slice(0, 8), seriesB: chartSwap.slice(0, 8),
        seriesALabel: 'Current Wiring', seriesBLabel: 'Suggested Swap', unit: '%',
      } : undefined,
    };
  }

  // ---- 18. NCDO (New Cell Detection and Orchestration — 2G/3G/4G/5G) ----
  if (fnId === 'ncdo') {
    const base = son.baselineSnapshot!;
    const reqCoords = boolParam(rawPolicy, 'requireCoords', true);
    const reqNbrs = boolParam(rawPolicy, 'requireNeighbors', true);
    const baseMap = new Map(base.cells.map((b) => [b.cellKey, b]));
    const relCounts = new Map<string, number>();
    for (const r of project.relations) relCounts.set(r.srcCellKey, (relCounts.get(r.srcCellKey) ?? 0) + 1);
    const changes: SonChangeItem[] = [];
    let newCells = 0, paramDrift = 0;

    for (const c of project.cells) {
      const b = baseMap.get(c.cellKey);
      if (!b) {
        newCells++;
        const tasks: string[] = [];
        if (reqCoords && !hasCoord(c)) tasks.push('add CSDB coords');
        if (reqNbrs && (relCounts.get(c.cellKey) ?? 0) === 0) tasks.push('run ANR');
        tasks.push('verify PCI/PRACH');
        tasks.push('72h KPI watch');
        changes.push(makeChange(runId, fnId, {
          tech: c.tech, targetType: 'cell', targetKey: c.cellKey, targetName: c.cellName, siteKey: c.siteKey,
          action: 'CHECKLIST', moClass: c.tech === '4G' ? 'LNCEL' : c.tech === '5G' ? 'NRCELL' : c.tech === '3G' ? 'WCEL' : 'BTS',
          parameter: 'orchestrationChecklist',
          previousValue: 'not in baseline',
          proposedValue: tasks.join(' → '),
          rollbackValue: 'mark exception',
          reason: `New ${c.tech} cell detected since baseline "${base.label}".`,
          confidence: 'A', impactScore: 86,
        }));
      } else {
        const curCode = c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? c.gsm?.bcch ?? null;
        if (b.pciOrPscOrBcch != null && curCode != null && b.pciOrPscOrBcch !== curCode) {
          paramDrift++;
          changes.push(makeChange(runId, fnId, {
            tech: c.tech, targetType: 'cell', targetKey: c.cellKey, targetName: c.cellName, siteKey: c.siteKey,
            action: 'CHECKLIST', moClass: 'AUDIT', parameter: 'codeDrift',
            previousValue: String(b.pciOrPscOrBcch), proposedValue: `${curCode} (verify external nbrs)`, rollbackValue: String(b.pciOrPscOrBcch),
            reason: `Radio identity changed since baseline "${base.label}".`,
            confidence: 'B', impactScore: 72,
          }));
        }
      }
    }

    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`Compared ${project.cells.length} live cell(s) against baseline "${base.label}" (${base.cells.length} cells).`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'New Cells', before: 0, after: newCells },
        { label: 'Param Drift', before: 0, after: paramDrift },
        { label: 'Baseline Cells', before: base.cells.length, after: project.cells.length },
        { label: 'Tasks Created', before: 0, after: changes.length },
      ],
      changes,
    };
  }

  // ---- 19. Energy Saving Management 4G/5G ----
  if (fnId === 'energy_saving') {
    const sleepPrb = numParam(rawPolicy, 'sleepPrbPct', 18);
    const wakePrb = numParam(rawPolicy, 'wakePrbPct', 55);
    const minHours = numParam(rawPolicy, 'minSleepHours', 4);
    const hourBuckets = new Map<string, number[][]>(); // cellKey -> [24 arrays]
    for (const p of son.hourlyProfiles) {
      if (p.prbDlPct == null) continue;
      const h = new Date(p.ts).getUTCHours();
      let arr = hourBuckets.get(p.cellKey);
      if (!arr) { arr = Array.from({ length: 24 }, () => []); hourBuckets.set(p.cellKey, arr); }
      arr[h].push(p.prbDlPct);
    }

    const isCapacityLayer = (c: Cell) => ['B7', 'B3', 'B40', 'B41', 'n78', 'n77'].includes(c.band);
    const activeAlarm = new Set(son.alarms.filter((a) => a.active).map((a) => a.cellKey));
    const changes: SonChangeItem[] = [];
    let totalHoursSaved = 0;
    const netHourlyAvg = Array(24).fill(0);
    const netHourlyCount = Array(24).fill(0);

    for (const c of project.cells) {
      if (c.tech !== '4G' && c.tech !== '5G') continue;
      const buckets = hourBuckets.get(c.cellKey);
      if (!buckets) continue;
      const hourlyAvg = buckets.map((b) => (b.length ? b.reduce((a, v) => a + v, 0) / b.length : 100));
      hourlyAvg.forEach((v, h) => { if (v < 100) { netHourlyAvg[h] += v; netHourlyCount[h]++; } });
      if (!isCapacityLayer(c) || activeAlarm.has(c.cellKey)) continue;
      const anchor = project.cells.find((x) => x.siteKey === c.siteKey && x.tech === '4G' && x.band === 'B20' && x.azimuthDeg === c.azimuthDeg);
      if (!anchor) continue;
      const anchorBuckets = hourBuckets.get(anchor.cellKey);
      const anchorAvg = anchorBuckets ? anchorBuckets.map((b) => (b.length ? b.reduce((a, v) => a + v, 0) / b.length : 0)) : Array(24).fill(0);

      const eligible = Array<boolean>(24).fill(false);
      let sleepCount = 0;
      for (let h = 0; h < 24; h++) {
        if (hourlyAvg[h] <= sleepPrb && anchorAvg[h] + hourlyAvg[h] * 0.65 <= wakePrb) {
          eligible[h] = true;
          sleepCount++;
        }
      }
      // Find the longest contiguous cyclic sleep window across midnight (capped at 24h)
      let bestStart = 0;
      let bestLen = 0;
      if (sleepCount === 24) {
        bestStart = 0;
        bestLen = 24;
      } else {
        let curStart = 0;
        let curLen = 0;
        for (let i = 0; i < 48; i++) {
          if (eligible[i % 24]) {
            if (curLen === 0) curStart = i % 24;
            curLen++;
            if (curLen > bestLen && curLen <= 24) {
              bestLen = curLen;
              bestStart = curStart;
            }
          } else {
            curLen = 0;
          }
        }
      }
      if (bestLen >= minHours) {
        totalHoursSaved += bestLen;
        const winStart = String(bestStart).padStart(2, '0') + ':00';
        const winEnd = String((bestStart + bestLen) % 24).padStart(2, '0') + ':00';
        changes.push(makeChange(runId, fnId, {
          tech: c.tech, targetType: 'cell', targetKey: c.cellKey, targetName: c.cellName, siteKey: c.siteKey,
          action: 'SCHEDULE', moClass: c.tech === '5G' ? 'NRCELL' : 'LNCEL_FDD', parameter: 'energySavingWindow',
          previousValue: 'always on (24h/day)',
          proposedValue: bestLen === 24
            ? `SLEEP 00:00-24:00 UTC (24h/day); wake≥${wakePrb}% on ${anchor.band}`
            : `SLEEP ${winStart}-${winEnd} UTC (${bestLen}h/day); wake≥${wakePrb}% on ${anchor.band}`,
          rollbackValue: 'disable ES schedule',
          reason: `Capacity layer PRB ≤ ${sleepPrb}% for ${bestLen}h contiguous; co-sector anchor ${anchor.cellName} stays below ${wakePrb}% after offload.`,
          confidence: 'A', impactScore: Math.min(95, 55 + bestLen * 4),
        }));
      }
    }

    const curve = netHourlyAvg.map((s, h) => (netHourlyCount[h] ? Number((s / netHourlyCount[h]).toFixed(1)) : 0));
    return {
      id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
      notes: [`Screened ${hourBuckets.size} cell(s) with hourly PRB profiles; avoided active-alarm cells.`],
      paramsUsed: rawPolicy,
      metrics: [
        { label: 'Cells Eligible', before: 0, after: changes.length },
        { label: 'Cell-Hours Saved / Day', before: 0, after: totalHoursSaved, good: totalHoursSaved > 0 },
        { label: 'Sleep Trigger', before: `${sleepPrb}%`, after: `${sleepPrb}%` },
        { label: 'Anchor Wake Limit', before: `${wakePrb}%`, after: `${wakePrb}%` },
      ],
      changes,
      chartData: {
        kind: 'hourly', title: 'Average Hourly PRB Load vs Sleep Threshold',
        labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}h`),
        seriesA: curve, seriesB: Array(24).fill(sleepPrb),
        seriesALabel: 'Avg PRB (%)', seriesBLabel: 'Sleep Trigger (%)', unit: '%',
      },
    };
  }

  // ---- 20. 5G Sleeping Cell Detection and Resolution ----
  const zeroHours = numParam(rawPolicy, 'zeroHours', 3);
  const nbrBusyUsers = numParam(rawPolicy, 'neighborBusyUsers', 8);
  const nrCells = project.cells.filter((c) => c.tech === '5G');
  const activeAlarmsByCell = new Map(son.alarms.filter((a) => a.active).map((a) => [a.cellKey, a]));
  const profByCell = new Map<string, typeof son.hourlyProfiles>();
  for (const p of son.hourlyProfiles) {
    const arr = profByCell.get(p.cellKey); if (arr) arr.push(p); else profByCell.set(p.cellKey, [p]);
  }
  const changes: SonChangeItem[] = [];
  let sleeping = 0, lockedOrMaint = 0, outageAlarmed = 0;

  for (const c of nrCells) {
    const prof = (profByCell.get(c.cellKey) ?? []).slice().sort((a, b) => a.ts.localeCompare(b.ts));
    if (!prof.length) continue;
    // Count trailing consecutive zero-user/zero-traffic hours
    let tailZero = 0;
    for (let i = prof.length - 1; i >= 0; i--) {
      const users = (prof[i].sgnbUsers ?? prof[i].rrcUsers ?? 0);
      const traf = prof[i].trafficMb ?? 0;
      if (users === 0 && traf <= 0.01) tailZero++; else break;
    }
    if (tailZero < zeroHours) continue;

    const alarm = activeAlarmsByCell.get(c.cellKey);
    if (c.adminState === 'Locked' || c.adminState === 'ShuttingDown' || alarm?.maintenanceFlag) {
      lockedOrMaint++;
      continue;
    }
    if (alarm) {
      outageAlarmed++;
      continue;
    }
    // Check co-sector LTE/NR neighbor activity to rule out genuine zero-demand site
    const coSector = project.cells.find((x) => x.siteKey === c.siteKey && x.tech === '4G' && x.azimuthDeg === c.azimuthDeg);
    const coProf = coSector ? (profByCell.get(coSector.cellKey) ?? []).slice(-tailZero) : [];
    const nbrUsersAvg = coProf.length ? coProf.reduce((a, b) => a + (b.rrcUsers ?? 0), 0) / coProf.length : nbrBusyUsers + 5;
    if (nbrUsersAvg < nbrBusyUsers) continue;

    sleeping++;
    changes.push(makeChange(runId, fnId, {
      tech: '5G', targetType: 'cell', targetKey: c.cellKey, targetName: c.cellName, siteKey: c.siteKey,
      action: 'RESET', moClass: 'NRCELL', parameter: 'administrativeState',
      previousValue: `Unlocked, 0 users for ${tailZero}h (no alarms)`,
      proposedValue: 'SOFT_RESET → LOCK/UNLOCK cycle → verify Xn/SgNB Add',
      rollbackValue: 'hold locked & escalate field dispatch',
      reason: `True sleeping cell: ${tailZero}h zero users/traffic while co-sector ${coSector?.cellName ?? 'neighbor'} carries ~${Math.round(nbrUsersAvg)} users. Zero active alarms.`,
      confidence: 'A', impactScore: 97,
    }));
  }

  return {
    id: runId, functionId: fnId, runAt: now, readinessStatus: 'ready', missingInputs: [],
    notes: [
      `Screened ${nrCells.length} 5G NR cell(s): isolated ${sleeping} true sleeping cell(s), excluded ${lockedOrMaint} locked/maintenance and ${outageAlarmed} alarmed outage(s).`,
    ],
    paramsUsed: rawPolicy,
    metrics: [
      { label: 'Sleeping Cells', before: sleeping, after: 0, good: sleeping === 0 },
      { label: 'Excluded (Lock/Maint)', before: lockedOrMaint, after: lockedOrMaint },
      { label: 'Excluded (Alarmed)', before: outageAlarmed, after: outageAlarmed },
      { label: 'NR Cells Screened', before: nrCells.length, after: nrCells.length },
    ],
    changes,
    chartData: {
      kind: 'bars', title: '5G Zero-Traffic Cell Triage',
      labels: ['True Sleeping', 'Lock / Maint', 'Outage Alarm'],
      seriesA: [sleeping, lockedOrMaint, outageAlarmed],
      seriesALabel: 'Cells',
    },
  };
}
