import { DEFAULT_SYNONYMS } from '../config/defaults';
import { parseCoordinate } from '../model/identifiers';
import type { ImportTemplate, Tech } from '../model/types';

/**
 * Deterministic Offline Schema Learner (Section 9).
 * Weights: Header 0.40, Values 0.45, Context 0.15.
 * Auto-accept >= 0.85 (only if margin over runner-up >= 0.10), suggest >= 0.60.
 */

export interface ColumnProfile {
  index: number;
  header: string;
  nullShare: number;
  distinctRatio: number;
  numericShare: number;
  coordShare: number;
  min: number | null;
  max: number | null;
  sampleValues: string[];
  hasDms: boolean;
  isInteger: boolean;
}

export interface MappingCandidate {
  field: string;
  score: number;
  headerScore: number;
  valueScore: number;
  contextScore: number;
  evidence: string;
}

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

export function normalizeHeader(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\[.*?\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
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
    const start = Math.max(0, i - matchDist);
    const end = Math.min(i + matchDist + 1, len2);
    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0.0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < len1; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) t++;
    k++;
  }
  const jaro = (matches / len1 + matches / len2 + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  for (let i = 0; i < Math.min(4, len1, len2); i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }
  return jaro + prefix * 0.1 * (1 - jaro);
}

function tokenSetRatio(a: string, b: string): number {
  const ta = new Set(a.split(/\s+/).filter(Boolean));
  const tb = new Set(b.split(/\s+/).filter(Boolean));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const tok of ta) if (tb.has(tok)) inter++;
  const union = new Set([...ta, ...tb]).size;
  return inter / union;
}

export function profileColumn(index: number, header: string, rows: string[][]): ColumnProfile {
  const sampleLimit = Math.min(rows.length, 5000);
  const step = Math.max(1, Math.floor(rows.length / Math.max(1, sampleLimit)));
  let total = 0;
  let nulls = 0;
  let numerics = 0;
  let coords = 0;
  let dmsHits = 0;
  let intHits = 0;
  let min = Infinity;
  let max = -Infinity;
  const distinct = new Set<string>();
  const sampleValues: string[] = [];

  for (let i = 0; i < rows.length && total < sampleLimit; i += step) {
    total++;
    const raw = String(rows[i]?.[index] ?? '').trim();
    if (!raw) {
      nulls++;
      continue;
    }
    if (sampleValues.length < 5 && !sampleValues.includes(raw)) sampleValues.push(raw);
    distinct.add(raw);
    if (/[°'′"″]/.test(raw)) dmsHits++;
    const n = Number(raw.replace(',', '.'));
    if (Number.isFinite(n) && /^-?\d+([.,]\d+)?$/.test(raw)) {
      numerics++;
      if (Number.isInteger(n)) intHits++;
      if (n < min) min = n;
      if (n > max) max = n;
    }
    const c = parseCoordinate(raw);
    if (c !== null && Math.abs(c) <= 180) coords++;
  }
  const nonNull = Math.max(1, total - nulls);
  return {
    index,
    header,
    nullShare: nulls / Math.max(1, total),
    distinctRatio: distinct.size / nonNull,
    numericShare: numerics / nonNull,
    coordShare: coords / nonNull,
    min: Number.isFinite(min) ? min : null,
    max: Number.isFinite(max) ? max : null,
    sampleValues,
    hasDms: dmsHits > 0,
    isInteger: numerics > 0 && intHits / Math.max(1, numerics) > 0.95,
  };
}

function scoreHeader(header: string, field: string, synonyms: Record<string, string[]>, userSynonyms: Record<string, string[]>): { score: number; matchedSyn: string } {
  const normH = normalizeHeader(header);
  const compactH = normH.replace(/\s+/g, '');
  if (!normH) return { score: 0, matchedSyn: '' };
  const list = [...(userSynonyms[field] || []), ...(synonyms[field] || []), field];
  let best = 0;
  let matchedSyn = '';
  for (const syn of list) {
    const normS = normalizeHeader(syn);
    const compactS = normS.replace(/\s+/g, '');
    let sc = 0;
    if (normH === normS || compactH === compactS) sc = 1.0;
    else {
      const tok = tokenSetRatio(normH, normS);
      const jw = jaroWinkler(compactH, compactS);
      if (jw >= 0.88) sc = Math.max(sc, jw * 0.95);
      if (tok >= 0.5) sc = Math.max(sc, tok * 0.85);
      if (normH.includes(normS) && normS.length >= 3) sc = Math.max(sc, 0.72);
    }
    if (userSynonyms[field]?.includes(syn) && sc > 0.7) sc = Math.min(1.0, sc + 0.08);
    if (sc > best) {
      best = sc;
      matchedSyn = syn;
    }
  }
  return { score: best, matchedSyn };
}

function scoreValues(profile: ColumnProfile, field: string, bounds: { latMin: number; latMax: number; lonMin: number; lonMax: number }): number {
  const { min, max, numericShare, coordShare, isInteger, distinctRatio, hasDms, sampleValues } = profile;
  if (profile.nullShare >= 0.98) return 0.1;

  switch (field) {
    case 'lat': {
      if (coordShare < 0.7) return 0;
      if (sampleValues.some(v => /[NSns]$/.test(v))) return 1.0;
      if (min !== null && max !== null && min >= bounds.latMin - 2 && max <= bounds.latMax + 2) return 0.95;
      if (min !== null && max !== null && min >= -90 && max <= 90) return hasDms ? 0.8 : 0.55;
      return 0.05;
    }
    case 'lon': {
      if (coordShare < 0.7) return 0;
      if (sampleValues.some(v => /[EWew]$/.test(v))) return 1.0;
      if (min !== null && max !== null && min >= bounds.lonMin - 2 && max <= bounds.lonMax + 2) return 0.95;
      if (min !== null && max !== null && min >= -180 && max <= 180) return hasDms ? 0.8 : 0.55;
      return 0.05;
    }
    case 'plannedRadiusKm':
    case 'taP95Km':
      return numericShare >= 0.7 && min !== null && min >= 0 ? 0.7 : 0;
    case 'azimuthDeg': {
      if (numericShare < 0.7) return sampleValues.some(v => /^omni$/i.test(v)) ? 0.8 : 0;
      if (min !== null && max !== null && min >= -1 && max <= 360) {
        return max >= 60 ? 0.9 : 0.45;
      }
      return 0;
    }
    case 'mechTiltDeg':
    case 'elecTiltDeg':
    case 'totalTiltDeg': {
      if (numericShare < 0.7) return 0;
      if (min !== null && max !== null && min >= -5 && max <= 25) return 0.85;
      return 0.05;
    }
    case 'heightAglM': {
      if (numericShare < 0.7) return 0;
      if (min !== null && max !== null && min >= 2 && max <= 180) return 0.82;
      return 0.1;
    }
    case 'pci': {
      if (numericShare < 0.8 || !isInteger) return 0;
      if (min !== null && max !== null && min >= 0 && max <= 1007) return 0.8;
      return 0;
    }
    case 'rsi': {
      if (numericShare < 0.8 || !isInteger) return 0;
      if (min !== null && max !== null && min >= 0 && max <= 837) return 0.8;
      return 0;
    }
    case 'zczc': {
      if (numericShare < 0.8 || !isInteger) return 0;
      if (min !== null && max !== null && min >= 0 && max <= 15) return 0.82;
      return 0;
    }
    case 'earfcnDl': {
      if (numericShare < 0.8 || !isInteger) return 0;
      if (min !== null && max !== null && min >= 0 && max <= 3279165) return 0.75;
      return 0;
    }
    case 'dlBwMHz': {
      if (numericShare < 0.7) return 0;
      const allowed = new Set([1.4, 3, 5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200]);
      const hits = sampleValues.filter(v => allowed.has(Number(v))).length;
      return hits > 0 ? 0.8 : 0.2;
    }
    case 'mrbtsId':
    case 'wbtsId':
    case 'enbId':
    case 'gnbId': {
      if (numericShare < 0.8 || !isInteger) return 0;
      return distinctRatio < 0.9 ? 0.75 : 0.45;
    }
    case 'cellName':
      return numericShare < 0.3 && distinctRatio > 0.7 ? 0.85 : 0.2;
    case 'siteCode':
      return distinctRatio < 0.85 && numericShare < 0.9 ? 0.75 : 0.4;
    case 'siteName':
      return numericShare < 0.2 && distinctRatio < 0.85 ? 0.7 : 0.2;
    case 'localCellId':
      return numericShare >= 0.8 && isInteger && min !== null && max !== null && min >= 0 && max <= 65535 ? 0.75 : 0.1;
    case 'tac':
      return numericShare >= 0.8 && isInteger && min !== null && max !== null && min >= 0 && max <= 16777215 && distinctRatio < 0.5 ? 0.75 : 0.15;
    case 'band':
      return sampleValues.some(v => /^(B|n|U|L|G)?\d{1,4}$/i.test(v)) && distinctRatio < 0.5 ? 0.85 : 0.2;
    case 'tech':
      return sampleValues.some(v => /^(2G|3G|4G|5G|LTE|NR|UMTS|GSM)$/i.test(v)) ? 0.95 : 0.05;
    case 'adminState':
      return sampleValues.some(v => /^(unlocked|locked|enabled|disabled|active|planned|0|1)$/i.test(v)) ? 0.85 : 0.1;
    case 'beamwidthDeg':
      return numericShare >= 0.7 && min !== null && max !== null && min >= 15 && max <= 360 ? 0.75 : 0.1;
    default:
      return 0.45;
  }
}

export function learnSchema(
  headers: string[],
  rows: string[][],
  options: {
    tech?: Tech | 'Mixed';
    synonyms?: Record<string, string[]>;
    userSynonyms?: Record<string, string[]>;
    countryBounds?: { latMin: number; latMax: number; lonMin: number; lonMax: number };
    templates?: ImportTemplate[];
  } = {}
): { decisions: ColumnMappingDecision[]; matchedTemplate?: ImportTemplate; templateMatchType?: 'exact' | 'similar' } {
  const synonyms = options.synonyms || DEFAULT_SYNONYMS;
  const userSynonyms = options.userSynonyms || {};
  const bounds = options.countryBounds || { latMin: 22.5, latMax: 26.5, lonMin: 51.0, lonMax: 56.5 };

  // Check saved templates first (exact fingerprint or Jaccard >= 0.8)
  const fp = headerFingerprint(headers);
  let matchedTemplate: ImportTemplate | undefined;
  let templateMatchType: 'exact' | 'similar' | undefined;
  if (options.templates?.length) {
    const exact = options.templates.find(t => t.fingerprint === fp);
    if (exact) {
      matchedTemplate = exact;
      templateMatchType = 'exact';
    } else {
      const hSet = new Set(headers.map(normalizeHeader));
      let bestJ = 0;
      for (const t of options.templates) {
        const tSet = new Set(t.headers.map(normalizeHeader));
        let inter = 0;
        for (const h of hSet) if (tSet.has(h)) inter++;
        const jac = inter / Math.max(1, new Set([...hSet, ...tSet]).size);
        if (jac >= 0.8 && jac > bestJ) {
          bestJ = jac;
          matchedTemplate = t;
          templateMatchType = 'similar';
        }
      }
    }
  }

  const fields = Object.keys(synonyms).filter(f => f !== 'time'); // time belongs to KPI files
  const profiles = headers.map((h, i) => profileColumn(i, h, rows));

  // Build candidate score matrix
  const matrix: MappingCandidate[][] = headers.map((h, colIdx) => {
    const p = profiles[colIdx];
    const cands: MappingCandidate[] = [];
    for (const f of fields) {
      const { score: hScore, matchedSyn } = scoreHeader(h, f, synonyms, userSynonyms);
      const vScore = scoreValues(p, f, bounds);
      // Context scoring: penalize mismatched tech clues, boost neighbouring lat/lon pairs
      let cScore = 0.5;
      if (options.tech === '4G' && f === 'pci' && p.max !== null && p.max <= 503) cScore = 0.9;
      if (options.tech === '5G' && f === 'pci' && p.max !== null && p.max <= 1007) cScore = 0.9;
      if (options.tech === '3G' && f === 'pci' && p.max !== null && p.max <= 511) cScore = 0.9;
      if ((f === 'lat' || f === 'lon') && colIdx > 0) {
        const prevNorm = normalizeHeader(headers[colIdx - 1]);
        if (f === 'lon' && /lat|y coord|northing/.test(prevNorm)) cScore = 0.95;
      }
      if ((f === 'lat' || f === 'lon') && colIdx + 1 < headers.length) {
        const nextNorm = normalizeHeader(headers[colIdx + 1]);
        if (f === 'lat' && /lon|lng|long|x coord|easting/.test(nextNorm)) cScore = 0.95;
      }
      let total = Number((0.4 * hScore + 0.45 * vScore + 0.15 * cScore).toFixed(3));
      // A header that is a known name for the field wins, as long as the values do not contradict it
      if (hScore >= 1 && vScore > 0.1) total = Math.max(total, Number((0.9 + 0.08 * vScore).toFixed(3)));
      if (total >= 0.35 || hScore >= 0.7) {
        cands.push({
          field: f,
          score: total,
          headerScore: Number(hScore.toFixed(2)),
          valueScore: Number(vScore.toFixed(2)),
          contextScore: Number(cScore.toFixed(2)),
          evidence: `Header ${Math.round(hScore * 100)}% (${matchedSyn || 'weak'}) · Values ${Math.round(vScore * 100)}% · Context ${Math.round(cScore * 100)}%`,
        });
      }
    }
    cands.sort((a, b) => b.score - a.score);
    return cands;
  });

  // Joint greedy assignment by highest score so two columns never silently claim one field
  const allPairs: { colIdx: number; cand: MappingCandidate }[] = [];
  matrix.forEach((cands, colIdx) => {
    for (const c of cands) allPairs.push({ colIdx, cand: c });
  });
  allPairs.sort((a, b) => b.cand.score - a.cand.score);

  const usedCols = new Set<number>();
  const usedFields = new Set<string>();
  const assigned = new Map<number, MappingCandidate>();

  // A saved template decides first, matched on normalised header names, and its fields are then taken
  const fromTemplate = new Map<number, string>();
  if (matchedTemplate) {
    const tmpl = new Map(Object.entries(matchedTemplate.mapping).map(([h, f]) => [normalizeHeader(h), f]));
    headers.forEach((h, i) => {
      const f = tmpl.get(normalizeHeader(h));
      if (f && !usedFields.has(f)) { fromTemplate.set(i, f); usedCols.add(i); usedFields.add(f); }
    });
  }

  for (const pair of allPairs) {
    if (pair.cand.score < 0.6) break;
    if (usedCols.has(pair.colIdx) || usedFields.has(pair.cand.field)) continue;
    usedCols.add(pair.colIdx);
    usedFields.add(pair.cand.field);
    assigned.set(pair.colIdx, pair.cand);
  }

  const decisions: ColumnMappingDecision[] = headers.map((h, i) => {
    const p = profiles[i];
    const cands = matrix[i];

    if (matchedTemplate && fromTemplate.has(i)) {
      const f = fromTemplate.get(i)!;
      return {
        columnIndex: i,
        header: h,
        mappedField: f,
        confidence: 1.0,
        status: templateMatchType === 'exact' ? 'accepted' : 'suggested',
        reason: `Applied saved template "${matchedTemplate.name}" (${templateMatchType} header match).`,
        candidates: cands.slice(0, 5),
        profile: p,
      };
    }

    const pick = assigned.get(i);
    if (!pick) {
      return {
        columnIndex: i,
        header: h,
        mappedField: null,
        confidence: cands[0]?.score ?? 0,
        status: 'unmapped',
        reason: cands[0] ? `Best candidate "${cands[0].field}" scored ${Math.round(cands[0].score * 100)}% (below 60% threshold or claimed by stronger column).` : 'No matching canonical field.',
        candidates: cands.slice(0, 5),
        profile: p,
      };
    }

    const runnerUp = cands.find(c => c.field !== pick.field);
    const margin = runnerUp ? pick.score - runnerUp.score : 1;
    let status: ColumnMappingDecision['status'] = 'suggested';
    let reason = pick.evidence;
    if (pick.score >= 0.85 && margin >= 0.1) {
      status = 'accepted';
    } else if (margin < 0.1) {
      status = 'ambiguous';
      reason += ` · Ambiguous: close to "${runnerUp?.field}" (${Math.round((runnerUp?.score ?? 0) * 100)}%). Review required.`;
    }
    return {
      columnIndex: i,
      header: h,
      mappedField: pick.field,
      confidence: pick.score,
      status,
      reason,
      candidates: cands.slice(0, 5),
      profile: p,
    };
  });

  return { decisions, matchedTemplate, templateMatchType };
}

export function headerFingerprint(headers: string[]): string {
  return headers.map(normalizeHeader).sort().join('|');
}
