import type { Checkpoint } from '../config/checkpoints';
import type { KpiCatalogEntry, RnisConfig } from '../config/defaults';
import type { CheckpointReview, KpiCellSummary, ProjectState, RuleEvaluationSummary } from '../model/types';
import { ruleScopeTech } from '../rules/engine';

/**
 * Evaluates the optimization framework from the current KPI and rule results.
 * KPI limits are applied here to the stored cell values, so an edited threshold counts at once.
 * A checkpoint without data is NOT_EVALUATED, never PASS.
 */

export type CheckStatus = 'FAIL' | 'WARN' | 'PASS' | 'NOT_EVALUATED' | 'MANUAL' | 'NOT_APPLICABLE' | 'OFF';

export interface CheckEvidence {
  kind: 'kpi' | 'rule' | 'link';
  id: string;
  label: string;
  status: 'FAIL' | 'WARN' | 'PASS' | 'NOT_EVALUATED';
  text: string;
  evaluated: number;
  affected: number;
  value: number | null;
  /** Worst cells first. */
  cells: string[];
}

export interface CheckResult { checkpoint: Checkpoint; status: CheckStatus; evidence: CheckEvidence[]; missing: number; review?: CheckpointReview }

const RANK = { NOT_EVALUATED: 0, PASS: 1, WARN: 2, FAIL: 3 } as const;
export const MAX_CELLS = 50;
export const isManual = (c: Checkpoint): boolean => !c.kpis.length && !c.rules.length && !c.links.length;
export const kpiValue = (v: number, k: Pick<KpiCatalogEntry, 'unit'>): string => `${Number(v.toFixed(2))}${k.unit === '%' ? '%' : k.unit === 'count' || k.unit === 'ratio' ? '' : ` ${k.unit}`}`;
const n = (x: number) => x.toLocaleString('en-US');
const pct = (part: number, all: number) => { const v = (100 * part) / all; return v > 0 && v < 0.1 ? '<0.1%' : `${Number(v.toFixed(1))}%`; };

export function evaluateCheckpoints(project: ProjectState, config: RnisConfig): CheckResult[] {
  const techOf = new Map(project.cells.map((c) => [c.cellKey, c.tech as string]));
  const techs = new Set(techOf.values());
  const catalog = new Map(config.kpiCatalog.map((k) => [k.id, k]));
  const wanted = new Set(config.checkpoints.flatMap((c) => c.kpis));
  const byKpi = new Map<string, KpiCellSummary[]>();
  for (const s of project.kpiSummaries) if (wanted.has(s.kpiId)) { const a = byKpi.get(s.kpiId); if (a) a.push(s); else byKpi.set(s.kpiId, [s]); }
  const ruleSum = new Map<string, RuleEvaluationSummary>(project.ruleSummaries.map((r) => [r.ruleId, r]));
  const ruleCells = new Map<string, Set<string>>();
  for (const v of project.violations) {
    if (v.excepted) continue;
    let s = ruleCells.get(v.ruleId); if (!s) ruleCells.set(v.ruleId, (s = new Set()));
    const scope = ruleScopeTech(v.ruleId, v.tech);
    for (const c of v.cells) if (techOf.get(c) === scope) s.add(c);
  }

  // Measured once per KPI, because one KPI can serve several checkpoints
  const measured = new Map<string, { k: KpiCatalogEntry; value: number; evaluated: number; bad: string[]; low: number } | null>();
  const measure = (id: string) => {
    if (measured.has(id)) return measured.get(id)!;
    const k = catalog.get(id);
    let out: { k: KpiCatalogEntry; value: number; evaluated: number; bad: string[]; low: number } | null = null;
    if (k) {
      const worse = (v: number, limit: number) => (k.direction === 'higher_better' ? limit - v : v - limit);
      let sum = 0, w = 0, evaluated = 0, low = 0;
      const bad: { key: string; by: number }[] = [];
      for (const s of byKpi.get(id) ?? []) {
        if (s.value === null || techOf.get(s.cellKey) !== k.tech) continue;
        if (k.minSamples > 0 && s.weighted && s.samples < k.minSamples) { low++; continue; }
        evaluated++;
        // For counter KPIs the weight is the denominator, so this equals the ratio of the summed counters
        const weight = k.aggregation === 'ratio_from_counters' && s.denSum > 0 ? s.denSum : 1;
        sum += s.value * weight; w += weight;
        const by = worse(s.value, k.bad);
        if (by > 0) bad.push({ key: s.cellKey, by });
      }
      if (evaluated) out = { k, value: sum / w, evaluated, bad: bad.sort((a, b) => b.by - a.by).map((b) => b.key), low };
      else if (low) out = { k, value: NaN, evaluated: 0, bad: [], low };
    }
    measured.set(id, out);
    return out;
  };
  const share = (c: Checkpoint, affected: number, evaluated: number) => { const p = (100 * affected) / evaluated; return p > c.failPct ? 'FAIL' as const : p > c.warnPct ? 'WARN' as const : 'PASS' as const; };
  const none = (kind: CheckEvidence['kind'], id: string, label: string, text: string): CheckEvidence => ({ kind, id, label, status: 'NOT_EVALUATED', text, evaluated: 0, affected: 0, value: null, cells: [] });

  const results = new Map<string, CheckResult>();
  const byId = new Map(config.checkpoints.map((c) => [c.id, c]));
  const active = new Set<string>();
  const evaluate = (c: Checkpoint): CheckResult => {
    const done = results.get(c.id);
    if (done) return done;
    active.add(c.id);
    const review = project.checkpointReviews?.[c.id];
    const evidence: CheckEvidence[] = [];
    let status: CheckStatus;
    if (!c.enabled) status = 'OFF';
    else if (review?.state === 'na') status = 'NOT_APPLICABLE';
    else if (techs.size > 0 && !techs.has(c.tech)) status = 'NOT_APPLICABLE';
    else if (isManual(c)) status = review?.state === 'done' ? 'PASS' : 'MANUAL';
    else {
      for (const id of c.kpis) {
        const k = catalog.get(id), m = measure(id);
        if (!k) { evidence.push(none('kpi', id, id, 'This KPI is not in the KPI catalog.')); continue; }
        if (!m) { evidence.push(none('kpi', id, k.name, 'No data imported for this KPI.')); continue; }
        if (!m.evaluated) { evidence.push(none('kpi', id, k.name, `${n(m.low)} cells have too few samples (minimum ${k.minSamples}).`)); continue; }
        const past = (limit: number) => (k.direction === 'higher_better' ? m.value < limit : m.value > limit);
        const s = past(k.bad) ? 'FAIL' : share(c, m.bad.length, m.evaluated);
        evidence.push({ kind: 'kpi', id, label: k.name, status: s === 'PASS' && past(k.good) ? 'WARN' : s, evaluated: m.evaluated, affected: m.bad.length, value: m.value, cells: m.bad.slice(0, MAX_CELLS), text: `Network ${kpiValue(m.value, k)}. ${n(m.bad.length)} of ${n(m.evaluated)} cells past the limit (${pct(m.bad.length, m.evaluated)})${m.low ? `, ${n(m.low)} with too few samples` : ''}.` });
      }
      for (const id of c.rules) {
        const r = ruleSum.get(id);
        if (!r) { evidence.push(none('rule', id, id, 'No rule result yet.')); continue; }
        if (!r.evaluatedCount || r.status === 'NOT_EVALUATED' || r.status === 'NOT_APPLICABLE') { evidence.push(none('rule', id, r.title, r.notEvaluatedReason ?? 'No cell to check.')); continue; }
        const cells = [...(ruleCells.get(id) ?? [])], affected = Math.min(cells.length, r.evaluatedCount);
        evidence.push({ kind: 'rule', id, label: r.title, status: share(c, affected, r.evaluatedCount), evaluated: r.evaluatedCount, affected, value: null, cells: cells.slice(0, MAX_CELLS), text: `${r.notListed ? 'At least ' : ''}${n(affected)} of ${n(r.evaluatedCount)} cells with a finding (${pct(affected, r.evaluatedCount)}).` });
      }
      for (const id of c.links) {
        const t = byId.get(id);
        if (!t || active.has(id)) { evidence.push(none('link', id, id, t ? 'Checkpoints refer to each other in a circle.' : 'This checkpoint does not exist.')); continue; }
        const r = evaluate(t);
        const s = r.status === 'FAIL' || r.status === 'WARN' || r.status === 'PASS' ? r.status : 'NOT_EVALUATED';
        evidence.push({ kind: 'link', id, label: t.name, status: s, text: s === 'NOT_EVALUATED' ? 'Not evaluated.' : s === 'PASS' ? 'No problem.' : s === 'WARN' ? 'Watch.' : 'Problem.', evaluated: 0, affected: 0, value: null, cells: [] });
      }
      status = evidence.reduce<CheckEvidence['status']>((a, e) => (RANK[e.status] > RANK[a] ? e.status : a), 'NOT_EVALUATED');
    }
    active.delete(c.id);
    const res: CheckResult = { checkpoint: c, status, evidence, missing: evidence.filter((e) => e.status === 'NOT_EVALUATED').length, review };
    // A result found inside a circle is incomplete, so it is not reused
    if (!active.size || !evidence.some((e) => /circle/.test(e.text))) results.set(c.id, res);
    return res;
  };
  return config.checkpoints.map(evaluate);
}

/** Wording on screen and in exports. A lever is an action, so it says what to do. */
export function statusLabel(r: CheckResult): string {
  const lever = r.checkpoint.group === 'lever';
  switch (r.status) {
    case 'FAIL': return lever ? 'Use now' : 'Act';
    case 'WARN': return lever ? 'Consider' : 'Watch';
    case 'PASS': return isManual(r.checkpoint) ? 'Done' : lever ? 'Not needed' : 'Good';
    case 'MANUAL': return 'Manual check';
    case 'NOT_EVALUATED': return 'No data';
    case 'NOT_APPLICABLE': return 'Not applicable';
    case 'OFF': return 'Off';
  }
}

export const CHECKPOINT_HEADERS = ['ID', 'Tech', 'Group', 'Checkpoint', 'Status', 'Evidence', 'Limits', 'Watch above %', 'Act above %', 'Next step', 'Review', 'Note'];
export function checkpointRows(results: CheckResult[], config: RnisConfig): (string | number)[][] {
  const catalog = new Map(config.kpiCatalog.map((k) => [k.id, k]));
  return results.map((r) => {
    const c = r.checkpoint;
    return [c.id, c.tech, c.group, c.name, statusLabel(r), r.evidence.map((e) => `${e.label}: ${e.text}`).join(' | '),
      c.kpis.map((id) => catalog.get(id)).filter((k): k is KpiCatalogEntry => Boolean(k)).map((k) => `${k.name}: good ${kpiValue(k.good, k)}, bad ${kpiValue(k.bad, k)}, critical ${kpiValue(k.critical, k)}`).join(' | '),
      c.warnPct, c.failPct, c.action, r.review ? { open: 'Open', done: 'Done', na: 'Not applicable' }[r.review.state] : '', r.review?.note ?? ''];
  });
}
