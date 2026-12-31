import { DEFAULT_KPI_CATALOG, type KpiCatalogEntry } from '../config/defaults';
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

export function analyzeKpis(
  cells: Cell[],
  points: KpiSeriesPoint[],
  catalog: KpiCatalogEntry[] = DEFAULT_KPI_CATALOG,
  options: { persistenceMinN?: number; persistenceWindowM?: number; relativeDropPct?: number; robustZThreshold?: number } = {}
): { summaries: KpiCellSummary[]; worstCells: WorstCellScore[] } {
  const minN = options.persistenceMinN ?? 3;
  const winM = options.persistenceWindowM ?? 7;
  const relDrop = options.relativeDropPct ?? 2.0;
  const zThresh = options.robustZThreshold ?? 3.0;

  const kpiMap = new Map<string, KpiCatalogEntry>();
  for (const k of catalog) kpiMap.set(k.id, k);

  // Group points by cellKey|kpiId
  const grouped = new Map<string, KpiSeriesPoint[]>();
  for (const p of points) {
    const k = `${p.cellKey}|${p.kpiId}`;
    let arr = grouped.get(k);
    if (!arr) { arr = []; grouped.set(k, arr); }
    arr.push(p);
  }

  const summaries: KpiCellSummary[] = [];
  const summaryLookup = new Map<string, KpiCellSummary>();

  for (const [key, pts] of grouped.entries()) {
    const [cellKey, kpiId] = key.split('|');
    const kpi = kpiMap.get(kpiId);
    if (!kpi) continue;

    pts.sort((a, b) => a.ts.localeCompare(b.ts));

    let numSum = 0;
    let denSum = 0;
    let weighted = false;
    let totalSamples = 0;
    const validVals: number[] = [];

    for (const p of pts) {
      if (p.num !== undefined && p.num !== null && p.den !== undefined && p.den !== null && p.den > 0) {
        numSum += p.num;
        denSum += p.den;
        totalSamples += p.den;
        weighted = true;
      } else if (p.value !== null && p.value !== undefined) {
        const w = p.samples && p.samples > 0 ? p.samples : 1;
        numSum += p.value * w;
        denSum += w;
        if (p.samples && p.samples > 0) {
          totalSamples += p.samples;
          weighted = true;
        }
      }
      if (p.value !== null && p.value !== undefined) validVals.push(p.value);
    }

    let finalValue: number | null = null;
    let failures = 0;
    let wilson: { lower: number; upper: number } | null = null;

    if (kpi.aggregation === 'ratio_from_counters' && weighted && denSum > 0 && pts.some(p => p.num !== undefined)) {
      finalValue = Number(((100 * numSum) / denSum).toFixed(3));
      failures = kpi.direction === 'higher_better' ? Math.max(0, denSum - numSum) : Math.max(0, numSum);
      wilson = wilsonIntervalPct(numSum, denSum);
    } else if (denSum > 0) {
      finalValue = Number((numSum / denSum).toFixed(3));
      const explicitF = pts.reduce((a, p) => a + (p.failures ?? 0), 0);
      failures = explicitF > 0 ? explicitF : (kpi.direction === 'higher_better' ? Math.max(0, (100 - finalValue) * Math.max(1, totalSamples) / 100) : Math.max(0, finalValue * Math.max(1, totalSamples) / 100));
    }

    // Group by day for persistence (last M days)
    const byDay = new Map<string, { num: number; den: number; vals: number[] }>();
    for (const p of pts) {
      const day = p.ts.slice(0, 10);
      let d = byDay.get(day);
      if (!d) { d = { num: 0, den: 0, vals: [] }; byDay.set(day, d); }
      if (p.num !== undefined && p.num !== null && p.den !== undefined && p.den !== null && p.den > 0) {
        d.num += p.num;
        d.den += p.den;
      } else if (p.value !== null && p.value !== undefined) {
        d.vals.push(p.value);
      }
    }
    const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const dayVals = days.map(([, d]) => (d.den > 0 ? (100 * d.num) / d.den : (d.vals.length ? d.vals.reduce((a, b) => a + b, 0) / d.vals.length : null)));
    const recent = dayVals.slice(-winM);
    const recentBad = recent.filter(v => v !== null && isValueBad(v, kpi)).length;
    const earlier = dayVals.slice(0, Math.max(0, dayVals.length - 2)).filter((v): v is number => v !== null);
    const baseline = median(earlier);
    let robustZ: number | null = null;
    if (baseline !== null && validVals.length >= 4) {
      const absDevs = validVals.map(v => Math.abs(v - baseline));
      const mad = Math.max(median(absDevs) ?? 0, 0.25); // floor on MAD avoids false alarms on flat series
      const lastVal = dayVals[dayVals.length - 1] ?? finalValue;
      if (lastVal !== null) {
        robustZ = Number(((0.6745 * (kpi.direction === 'higher_better' ? baseline - lastVal : lastVal - baseline)) / mad).toFixed(2));
      }
    }

    let status: KpiCellSummary['status'] = 'no_data';
    const detectorHits: KpiCellSummary['detectorHits'] = [];
    if (finalValue !== null) {
      const enoughSamples = kpi.minSamples === 0 || !weighted || totalSamples >= kpi.minSamples;
      if (!enoughSamples) {
        status = 'low_samples';
      } else {
        const absBad = isValueBad(finalValue, kpi);
        const absCrit = kpi.direction === 'higher_better' ? finalValue <= kpi.critical : finalValue >= kpi.critical;
        if (absBad) detectorHits.push('absolute');
        if (baseline !== null && (kpi.direction === 'higher_better' ? baseline - finalValue >= relDrop : finalValue - baseline >= relDrop)) {
          detectorHits.push('relative');
        }
        if (robustZ !== null && robustZ > zThresh) detectorHits.push('statistical');

        if (absCrit) status = 'critical';
        else if (absBad) status = 'bad';
        else if ((kpi.direction === 'higher_better' ? finalValue < kpi.good : finalValue > kpi.good)) status = 'warning';
        else status = 'good';
      }
    }

    let persistence: KpiCellSummary['persistence'] = 'healthy';
    if (status === 'no_data' || status === 'low_samples') {
      persistence = 'insufficient';
    } else if (recentBad >= minN) {
      persistence = 'chronic';
    } else {
      const lastTwoBad = recent.slice(-2).some(v => v !== null && isValueBad(v, kpi));
      const priorBad = recent.slice(0, -2).some(v => v !== null && isValueBad(v, kpi));
      if (lastTwoBad && !priorBad) persistence = 'new';
      else if (lastTwoBad || recentBad > 0) persistence = priorBad && !lastTwoBad ? 'recovered' : 'intermittent';
      else persistence = 'healthy';
    }

    const summary: KpiCellSummary = {
      cellKey,
      kpiId,
      value: finalValue,
      numSum,
      denSum,
      failures: Math.round(failures),
      samples: Math.round(totalSamples),
      weighted,
      status,
      baseline,
      robustZ,
      degradedPeriods: recentBad,
      totalPeriods: recent.length,
      persistence,
      wilsonLower: wilson?.lower ?? null,
      wilsonUpper: wilson?.upper ?? null,
      detectorHits,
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
    p95Map.set(kpi.id, percentile(fArr, 95));
  }

  // Worst Cell Score per cell
  const worstCells: WorstCellScore[] = [];
  for (const cell of cells) {
    const techKpis = catalog.filter(k => k.tech === cell.tech);
    const totalTechWeight = techKpis.reduce((a, k) => a + k.weight, 0);
    if (totalTechWeight === 0) continue;

    let availWeight = 0;
    const scoreItems: { weight: number; severity: number; failures: number; p95Failures: number }[] = [];
    const contributions: WorstCellScore['contributions'] = [];
    let domKpi = '';
    let domScore = -1;
    let worstPersist: WorstCellScore['persistence'] = 'healthy';

    for (const kpi of techKpis) {
      const s = summaryLookup.get(`${cell.cellKey}|${kpi.id}`);
      if (!s || s.value === null || s.status === 'no_data' || s.status === 'low_samples') continue;
      availWeight += kpi.weight;
      const sev = kpiSeverity(s.value, kpi);
      const p95 = p95Map.get(kpi.id) ?? 0;
      const impact = p95 <= 0 ? 0 : Math.min(1, Math.log10(1 + Math.max(0, s.failures)) / Math.log10(1 + p95));
      const weightedScore = kpi.weight * sev * impact;
      scoreItems.push({ weight: kpi.weight, severity: sev, failures: s.failures, p95Failures: p95 });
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
