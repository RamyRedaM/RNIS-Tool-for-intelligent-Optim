import { DEFAULT_KPI_CATALOG, type KpiCatalogEntry } from '../config/defaults';
import { evalAst, parseExpr } from '../core/expr';
import type { Cell, KpiCellSummary, KpiSeriesPoint, WorstCellScore } from '../model/types';

/**
 * KPI Aggregation, Degradation Detection, Wilson Interval, and Worst Cell Score (Section 13).
 * Ratios are ALWAYS recomputed from summed counters — never average percentages!
 * Missing (null) is kept distinct from 0.
 */

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = (Math.max(0, Math.min(100, p)) / 100) * (s.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

/** 95% Wilson score interval for a success proportion k/n (returned in %) */
export function wilsonIntervalPct(successes: number, attempts: number, z = 1.96): { lower: number; upper: number } | null {
  if (attempts <= 0) return null;
  const p = Math.max(0, Math.min(1, successes / attempts));
  const denom = 1 + (z * z) / attempts;
  const center = (p + (z * z) / (2 * attempts)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * attempts)) / attempts)) / denom;
  return {
    lower: Number((Math.max(0, center - half) * 100).toFixed(3)),
    upper: Number((Math.min(1, center + half) * 100).toFixed(3)),
  };
}

/** Compute WCS (Section 13.5) */
export function computeWorstCellScoreValue(
  items: { weight: number; severity: number; failures: number; p95Failures: number }[]
): number {
  let num = 0;
  let den = 0;
  for (const it of items) {
    if (it.weight <= 0) continue;
    const impact = it.p95Failures <= 0 ? 0 : Math.min(1, Math.log10(1 + Math.max(0, it.failures)) / Math.log10(1 + it.p95Failures));
    num += it.weight * Math.max(0, Math.min(1, it.severity)) * impact;
    den += it.weight;
  }
  if (den === 0) return 0;
  return Number(((100 * num) / den).toFixed(2));
}

function kpiSeverity(val: number, kpi: KpiCatalogEntry): number {
  if (kpi.direction === 'higher_better') {
    if (val >= kpi.good) return 0;
    if (val <= kpi.critical) return 1;
    if (val >= kpi.bad) {
      const span = kpi.good - kpi.bad;
      return span > 0 ? 0.5 * ((kpi.good - val) / span) : 0.5;
    }
    const span = kpi.bad - kpi.critical;
    return span > 0 ? 0.5 + 0.5 * ((kpi.bad - val) / span) : 1;
  } else {
    if (val <= kpi.good) return 0;
    if (val >= kpi.critical) return 1;
    if (val <= kpi.bad) {
      const span = kpi.bad - kpi.good;
      return span > 0 ? 0.5 * ((val - kpi.good) / span) : 0.5;
    }
    const span = kpi.critical - kpi.bad;
    return span > 0 ? 0.5 + 0.5 * ((val - kpi.bad) / span) : 1;
  }
}

export function isValueBad(val: number, kpi: KpiCatalogEntry): boolean {
  return kpi.direction === 'higher_better' ? val < kpi.bad : val > kpi.bad;
}

const dayCache = new Map<string, string>();
/** Local calendar day of a UTC timestamp, so "daily" means the operator's day. */
export function localDay(ts: string, timeZone = 'UTC'): string {
  const hour = ts.slice(0, 13);
  const key = `${timeZone}|${hour}`;
  let d = dayCache.get(key);
  if (d) return d;
  const date = new Date(ts.length <= 10 ? `${ts}T12:00:00Z` : ts);
  if (Number.isNaN(date.getTime()) || ts.length <= 10) d = ts.slice(0, 10);
  else {
    try { d = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date); }
    catch { d = ts.slice(0, 10); }
  }
  if (dayCache.size > 50000) dayCache.clear();
  dayCache.set(key, d);
  return d;
}

export interface KpiOptions {
  persistenceMinN?: number;
  persistenceWindowM?: number;
  relativeDropPct?: number;
  robustZThreshold?: number;
  detectors?: ('absolute' | 'relative' | 'statistical')[];
  periodDays?: number;
  timeZone?: string;
}

/** Evaluate the catalog formula on summed counters. The formula, not a fixed "100 x num / den", decides the result. */
function makeRatio(kpi: KpiCatalogEntry): (num: number, den: number) => number | null {
  let ast: ReturnType<typeof parseExpr> | null = null;
  try { ast = kpi.formula ? parseExpr(kpi.formula) : null; } catch { ast = null; }
  return (num, den) => {
    if (den <= 0) return null;
    if (ast && kpi.numerator && kpi.denominator) {
      const v = evalAst(ast, { [kpi.numerator]: num, [kpi.denominator]: den, NUM: num, DEN: den });
      if (typeof v === 'number' && Number.isFinite(v)) return v;
    }
    return (100 * num) / den;
  };
}

/** Points inside the selected period, counted back from the newest day in the data. */
export function filterPeriod(points: KpiSeriesPoint[], periodDays = 0, timeZone = 'UTC'): KpiSeriesPoint[] {
  if (!periodDays || !points.length) return points;
  let last = '';
  for (const p of points) { const d = localDay(p.ts, timeZone); if (d > last) last = d; }
  const from = new Date(Date.parse(`${last}T00:00:00Z`) - (periodDays - 1) * 86400000).toISOString().slice(0, 10);
  return points.filter(p => localDay(p.ts, timeZone) >= from);
}

export function analyzeKpis(
  cells: Cell[],
  allPoints: KpiSeriesPoint[],
  catalog: KpiCatalogEntry[] = DEFAULT_KPI_CATALOG,
  options: KpiOptions = {}
): { summaries: KpiCellSummary[]; worstCells: WorstCellScore[] } {
  const minN = options.persistenceMinN ?? 3;
  const winM = options.persistenceWindowM ?? 7;
  const relDrop = options.relativeDropPct ?? 2.0;
  const zThresh = options.robustZThreshold ?? 3.0;
  const detectors = new Set(options.detectors ?? ['absolute', 'relative', 'statistical']);
  const tz = options.timeZone ?? 'UTC';
  const points = filterPeriod(allPoints, options.periodDays, tz);

  const kpiMap = new Map(catalog.map(k => [k.id, { kpi: k, ratio: makeRatio(k) }]));

  // Group by cell, then KPI. Cell keys may contain any character, so no joined string keys are split again.
  const grouped = new Map<string, Map<string, KpiSeriesPoint[]>>();
  for (const p of points) {
    if (!kpiMap.has(p.kpiId)) continue;
    let byKpi = grouped.get(p.cellKey);
    if (!byKpi) { byKpi = new Map(); grouped.set(p.cellKey, byKpi); }
    const arr = byKpi.get(p.kpiId);
    if (arr) arr.push(p); else byKpi.set(p.kpiId, [p]);
  }

  const summaries: KpiCellSummary[] = [];
  const summaryLookup = new Map<string, KpiCellSummary>();
  const hasCounters = (p: KpiSeriesPoint) => p.num !== undefined && p.num !== null && p.den !== undefined && p.den !== null;

  for (const [cellKey, byKpi] of grouped) for (const [kpiId, pts] of byKpi) {
    const { kpi, ratio } = kpiMap.get(kpiId)!;
    const isRatio = kpi.aggregation === 'ratio_from_counters';
    // Counters are the better source. If any exist, ready-made percentages are not mixed in.
    const useCounters = isRatio && pts.some(hasCounters);

    let num = 0, den = 0, samples = 0, weightedSum = 0, weightSum = 0, explicitF = 0, hasVolume = false;
    const vals: number[] = [];
    const byDay = new Map<string, { num: number; den: number; sum: number; w: number }>();
    for (const p of pts) {
      const day = localDay(p.ts, tz);
      let d = byDay.get(day);
      if (!d) { d = { num: 0, den: 0, sum: 0, w: 0 }; byDay.set(day, d); }
      if (useCounters) {
        if (!hasCounters(p)) continue;
        num += p.num!; den += p.den!; samples += p.den!; d.num += p.num!; d.den += p.den!;
        hasVolume = true;
      } else if (p.value !== null && p.value !== undefined && Number.isFinite(p.value)) {
        const vol = p.samples && p.samples > 0 ? p.samples : 0;
        // Without volumes this is a simple mean and is labelled unweighted
        const w = kpi.aggregation === 'mean' ? 1 : vol || 1;
        weightedSum += p.value * w; weightSum += w; d.sum += p.value * w; d.w += w;
        samples += vol; if (vol) hasVolume = true;
        vals.push(p.value);
      }
      explicitF += p.failures ?? 0;
    }

    let value: number | null = null;
    let failures = 0;
    let wilson: { lower: number; upper: number } | null = null;
    if (useCounters) {
      value = ratio(num, den);
      if (value !== null) {
        value = Number(value.toFixed(3));
        const p = Math.max(0, Math.min(1, value / 100));
        failures = kpi.direction === 'higher_better' ? (1 - p) * den : p * den;
        wilson = wilsonIntervalPct(p * den, den);
      }
    } else if (weightSum > 0) {
      value = Number((kpi.aggregation === 'p95' ? percentile(vals, kpi.direction === 'higher_better' ? 5 : 95) : weightedSum / weightSum).toFixed(3));
      if (explicitF > 0) failures = explicitF;
      else if (kpi.unit === '%') failures = ((kpi.direction === 'higher_better' ? 100 - value : value) / 100) * samples;
      else failures = samples; // affected volume for KPIs that do not count failures
    }

    const dayVals = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, d]) => useCounters ? ratio(d.num, d.den) : (d.w > 0 ? d.sum / d.w : null));
    const recent = dayVals.slice(-winM);
    const recentBad = recent.filter(v => v !== null && isValueBad(v, kpi)).length;
    const lastVal = [...dayVals].reverse().find((v): v is number => v !== null) ?? null;
    const known = dayVals.filter((v): v is number => v !== null);
    const earlier = known.slice(0, -1);
    const baseline = earlier.length >= 3 ? median(earlier) : null;
    const worseBy = (v: number, ref: number) => (kpi.direction === 'higher_better' ? ref - v : v - ref);
    let robustZ: number | null = null;
    if (baseline !== null && lastVal !== null) {
      // The floor on MAD avoids false alarms on flat series
      const mad = Math.max(median(earlier.map(v => Math.abs(v - baseline))) ?? 0, 0.25);
      robustZ = Number(((0.6745 * worseBy(lastVal, baseline)) / mad).toFixed(2));
    }

    let status: KpiCellSummary['status'] = 'no_data';
    const hits: KpiCellSummary['detectorHits'] = [];
    if (value !== null) {
      if (kpi.minSamples > 0 && hasVolume && samples < kpi.minSamples) status = 'low_samples';
      else {
        const absBad = isValueBad(value, kpi);
        if (kpi.direction === 'higher_better' ? value <= kpi.critical : value >= kpi.critical) status = 'critical';
        else if (absBad) status = 'bad';
        else if (kpi.direction === 'higher_better' ? value < kpi.good : value > kpi.good) status = 'warning';
        else status = 'good';
        if ((absBad || status === 'critical') && detectors.has('absolute')) hits.push('absolute');
        // Trend detectors look at the latest day and ignore cells that are still better than the Good threshold
        const latestNotGood = lastVal !== null && worseBy(lastVal, kpi.good) > 0;
        if (baseline !== null && latestNotGood && worseBy(lastVal!, baseline) >= relDrop && detectors.has('relative')) hits.push('relative');
        if (robustZ !== null && latestNotGood && robustZ > zThresh && detectors.has('statistical')) hits.push('statistical');
      }
    }

    let persistence: KpiCellSummary['persistence'] = 'healthy';
    if (status === 'no_data' || status === 'low_samples') persistence = 'insufficient';
    else if (recentBad >= minN) persistence = 'chronic';
    else if (recentBad > 0) {
      const isBad = (v: number | null) => v !== null && isValueBad(v, kpi);
      const lastTwoBad = recent.slice(-2).some(isBad);
      const priorBad = recent.slice(0, -2).some(isBad);
      persistence = lastTwoBad ? (priorBad ? 'intermittent' : 'new') : 'recovered';
    }

    const summary: KpiCellSummary = {
      cellKey, kpiId, value, numSum: useCounters ? num : weightedSum, denSum: useCounters ? den : weightSum,
      failures: Math.round(failures), samples: Math.round(samples), weighted: hasVolume, status, baseline, robustZ,
      degradedPeriods: recentBad, totalPeriods: recent.length, persistence,
      wilsonLower: wilson?.lower ?? null, wilsonUpper: wilson?.upper ?? null, detectorHits: hits, degraded: hits.length > 0,
    };
    summaries.push(summary);
    summaryLookup.set(`${cellKey}|${kpiId}`, summary);
  }

  // Compute P95 failure count per (tech, kpiId) for WCS impact term
  const p95Map = new Map<string, number>();
  const cellByKey = new Map<string, Cell>();
  for (const c of cells) cellByKey.set(c.cellKey, c);

  for (const kpi of catalog) {
    const fArr: number[] = [];
    for (const s of summaries) {
      if (s.kpiId !== kpi.id || s.status === 'no_data' || s.status === 'low_samples') continue;
      const c = cellByKey.get(s.cellKey);
      if (c && c.tech === kpi.tech) fArr.push(s.failures);
    }
    // If over 95% of cells have no failures, P95 is 0. Use the maximum, or the few truly bad cells would score 0.
    const p95 = percentile(fArr, 95);
    p95Map.set(kpi.id, p95 > 0 ? p95 : fArr.reduce((a, v) => Math.max(a, v), 0));
  }

  // Worst Cell Score per cell
  const worstCells: WorstCellScore[] = [];
  const byTech = new Map<string, KpiCatalogEntry[]>();
  for (const k of catalog) byTech.set(k.tech, [...(byTech.get(k.tech) ?? []), k]);
  for (const cell of cells) {
    const techKpis = byTech.get(cell.tech) ?? [];
    const totalTechWeight = techKpis.reduce((a, k) => a + k.weight, 0);
    if (totalTechWeight === 0) continue;

    let availWeight = 0;
    const scoreItems: { weight: number; severity: number; failures: number; p95Failures: number }[] = [];
    const contributions: WorstCellScore['contributions'] = [];
    let domKpi = '';
    let domScore = -1;
    let worstPersist: WorstCellScore['persistence'] = 'healthy';

    for (const kpi of techKpis) {
      if (kpi.weight <= 0) continue; // shown, but not part of the score
      const s = summaryLookup.get(`${cell.cellKey}|${kpi.id}`);
      if (!s || s.value === null || s.status === 'no_data' || s.status === 'low_samples') continue;
      availWeight += kpi.weight;
      const sev = kpiSeverity(s.value, kpi);
      // A KPI with no failure count and no volume (for example PRB load) is scored on severity alone
      const noVolume = s.samples <= 0;
      const p95 = noVolume ? 1 : p95Map.get(kpi.id) ?? 0;
      const fails = noVolume ? 1 : s.failures;
      const impact = p95 <= 0 ? 0 : Math.min(1, Math.log10(1 + Math.max(0, fails)) / Math.log10(1 + p95));
      const weightedScore = kpi.weight * sev * impact;
      scoreItems.push({ weight: kpi.weight, severity: sev, failures: fails, p95Failures: p95 });
      contributions.push({
        kpiId: kpi.id,
        name: kpi.name,
        severity: Number(sev.toFixed(3)),
        impact: Number(impact.toFixed(3)),
        weight: kpi.weight,
        weightedScore: Number(weightedScore.toFixed(3)),
        value: s.value,
        samples: s.samples,
      });
      if (weightedScore > domScore) {
        domScore = weightedScore;
        domKpi = kpi.id;
      }
      if (s.persistence === 'chronic') worstPersist = 'chronic';
      else if (s.persistence === 'new' && worstPersist !== 'chronic') worstPersist = 'new';
      else if (s.persistence === 'intermittent' && worstPersist === 'healthy') worstPersist = 'intermittent';
    }

    if (availWeight === 0) continue;
    const share = availWeight / totalTechWeight;
    worstCells.push({
      cellKey: cell.cellKey,
      siteKey: cell.siteKey,
      cellName: cell.cellName,
      siteCode: cell.siteCode,
      tech: cell.tech,
      wcs: computeWorstCellScoreValue(scoreItems),
      partialData: share < 0.5,
      availableWeightShare: Number(share.toFixed(2)),
      dominantKpiId: domKpi,
      persistence: worstPersist,
      contributions: contributions.sort((a, b) => b.weightedScore - a.weightedScore),
    });
  }

  worstCells.sort((a, b) => b.wcs - a.wcs);
  return { summaries, worstCells };
}

/** Period text for exports, taken from the data itself. */
export function describePeriod(points: KpiSeriesPoint[], periodDays = 0, timeZone = 'UTC'): string {
  const pts = filterPeriod(points, periodDays, timeZone);
  if (!pts.length) return 'No KPI data';
  let lo = '9999', hi = '';
  for (const p of pts) { const d = localDay(p.ts, timeZone); if (d < lo) lo = d; if (d > hi) hi = d; }
  return lo === hi ? lo : `${lo} to ${hi}`;
}
