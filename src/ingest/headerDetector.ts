import type { Tech } from '../model/types';

/**
 * Header row detection in the first 30 rows, multi-row header merging,
 * and automatic technology tag suggestion (Section 8).
 */

export interface HeaderDetectionResult {
  headerRowIndex: number;
  multiRowCount: number;
  headers: string[];
  dataRows: string[][];
  suggestedTech: Tech | 'Mixed';
  isWideSectorLayout: boolean;
  repeatedSectorGroups: string[];
}

export function detectHeaderAndLayout(rows: string[][], fileName = '', sheetName = ''): HeaderDetectionResult {
  const scanLimit = Math.min(rows.length, 30);
  let bestRow = 0;
  let bestScore = -1;

  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r] || [];
    const nonEmpty = row.filter(c => String(c ?? '').trim().length > 0);
    if (nonEmpty.length < 3) continue;
    const textCells = nonEmpty.filter(c => !/^-?\d+([.,]\d+)?$/.test(String(c).trim())).length;
    const uniqueRatio = new Set(nonEmpty.map(c => c.toLowerCase().trim())).size / nonEmpty.length;
    const headerKeywords = nonEmpty.filter(c =>
      /site|cell|mrbts|wbts|lat|lon|az|tilt|pci|earfcn|arfcn|band|tac|lac|psc|rsi|time|kpi|rrc|erab/i.test(c)
    ).length;
    const score = nonEmpty.length * 1.2 + textCells * 1.5 + uniqueRatio * 3 + headerKeywords * 4;
    if (score > bestScore) {
      bestScore = score;
      bestRow = r;
    }
  }

  // Check if the next row is a continuation sub-header (e.g. merged multi-row header)
  let multiRowCount = 1;
  const maxCols = Math.max(...rows.slice(bestRow, Math.min(rows.length, bestRow + 3)).map(r => r.length), 0);
  if (bestRow + 1 < rows.length) {
    const nextRow = rows[bestRow + 1] || [];
    const nonEmptyNext = nextRow.filter(c => String(c ?? '').trim().length > 0);
    const numericNext = nonEmptyNext.filter(c => /^-?\d+([.,]\d+)?$/.test(String(c).trim())).length;
    const hasSubHeaderWords = nonEmptyNext.some(c =>
      /^(deg|m|mhz|dbm|id|code|name|dl|ul|lat|lon|az|tilt|pci|bw|sec\s*\d|s\d)$/i.test(c.trim())
    );
    if (nonEmptyNext.length >= 3 && numericNext === 0 && hasSubHeaderWords) {
      multiRowCount = 2;
    }
  }

  const headers: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    const top = String(rows[bestRow]?.[c] ?? '').trim();
    if (multiRowCount === 2) {
      const sub = String(rows[bestRow + 1]?.[c] ?? '').trim();
      const combined = top && sub && top !== sub ? `${top} ${sub}` : (sub || top);
      headers.push(combined || `Column_${c + 1}`);
    } else {
      headers.push(top || `Column_${c + 1}`);
    }
  }

  const dataRows = rows.slice(bestRow + multiRowCount);

  // Detect wide sector layout (e.g. AZ_1, AZ_2, AZ_3 or PCI_S1, PCI_S2)
  const sectorSuffixHits = headers.filter(h => /[_\s](1|2|3|4|s1|s2|s3)$/i.test(h));
  const repeatedSectorGroups: string[] = [];
  if (sectorSuffixHits.length >= 4) {
    const stems = new Map<string, number>();
    for (const h of sectorSuffixHits) {
      const stem = h.replace(/[_\s](1|2|3|4|s1|s2|s3)$/i, '').trim().toLowerCase();
      stems.set(stem, (stems.get(stem) || 0) + 1);
    }
    for (const [stem, cnt] of stems.entries()) {
      if (cnt >= 2) repeatedSectorGroups.push(stem);
    }
  }

  const suggestedTech = suggestTechTag(headers, dataRows.slice(0, 100), `${fileName} ${sheetName}`);

  return {
    headerRowIndex: bestRow,
    multiRowCount,
    headers,
    dataRows,
    suggestedTech,
    isWideSectorLayout: repeatedSectorGroups.length >= 2,
    repeatedSectorGroups,
  };
}

export function suggestTechTag(headers: string[], sampleRows: string[][], contextName = ''): Tech | 'Mixed' {
  const ctx = `${contextName} ${headers.join(' ')}`.toLowerCase();
  const scores: Record<Tech, number> = { '2G': 0, '3G': 0, '4G': 0, '5G': 0 };

  if (/\b(5g|nr|nrcell|gnb|nrarfcn|gscn|ssb|n78|n77|n41|sgnb)\b/.test(ctx)) scores['5G'] += 6;
  if (/\b(4g|lte|lncel|enb|lnbts|earfcn|erab|eci|ecgi|b3|b20|b7)\b/.test(ctx)) scores['4G'] += 6;
  if (/\b(3g|umts|wcdma|wcel|wbts|rnc|uarfcn|psc|priscrcode|lac|cpich|u2100|u900)\b/.test(ctx)) scores['3G'] += 6;
  if (/\b(2g|gsm|geran|bsc|bcch|bsic|g900|g1800|trx)\b/.test(ctx)) scores['2G'] += 6;

  // Check values in tech column if present
  const techIdx = headers.findIndex(h => /\b(tech|rat|system|network.?type)\b/i.test(h));
  if (techIdx >= 0) {
    const vals = new Set<string>();
    for (const r of sampleRows) {
      const v = String(r[techIdx] ?? '').toUpperCase().trim();
      if (v) vals.add(v);
    }
    if (vals.size > 1 && [...vals].some(v => v.includes('4G') || v.includes('LTE')) && [...vals].some(v => v.includes('5G') || v.includes('NR'))) {
      return 'Mixed';
    }
    for (const v of vals) {
      if (v.includes('5G') || v.includes('NR')) scores['5G'] += 4;
      if (v.includes('4G') || v.includes('LTE')) scores['4G'] += 4;
      if (v.includes('3G') || v.includes('UMTS') || v.includes('WCDMA')) scores['3G'] += 4;
      if (v.includes('2G') || v.includes('GSM')) scores['2G'] += 4;
    }
  }

  const sorted = (Object.entries(scores) as [Tech, number][]).sort((a, b) => b[1] - a[1]);
  if (sorted[0][1] === 0) return 'Mixed';
  if (sorted[1][1] >= sorted[0][1] - 1 && sorted[1][1] >= 4) return 'Mixed';
  return sorted[0][0];
}
