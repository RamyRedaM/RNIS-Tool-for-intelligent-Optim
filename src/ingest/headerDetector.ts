import { detectTech, profileColumn } from '../learn/learner';
import type { Tech } from '../model/types';

/**
 * Header row detection in the first 30 rows, multi-row header merging,
 * files without a header row, and automatic technology tag suggestion (Section 8).
 */

export interface HeaderDetectionResult {
  headerRowIndex: number;
  multiRowCount: number;
  /** The file starts with data, so the column names are only numbers. */
  noHeader?: boolean;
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

  // A file without a header: even its most header-like row holds decimal numbers and many numbers in total
  const filled = (rows[bestRow] ?? []).map(c => String(c ?? '').trim()).filter(Boolean);
  const isNumber = (c: string) => /^-?\d+([.,]\d+)?$/.test(c);
  if (filled.length >= 3 && filled.some(c => /^-?\d+[.,]\d+$/.test(c)) && filled.filter(isNumber).length / filled.length >= 0.3) {
    const firstRow = rows.findIndex(r => (r ?? []).filter(c => String(c ?? '').trim()).length >= Math.min(3, filled.length));
    const width = Math.max(...rows.slice(firstRow, firstRow + 30).map(r => r.length));
    const headers = Array.from({ length: width }, (_, i) => `Column_${i + 1}`);
    const dataRows = rows.slice(firstRow);
    return { headerRowIndex: firstRow - 1, multiRowCount: 1, noHeader: true, headers, dataRows, suggestedTech: suggestTechTag(headers, dataRows.slice(0, 2000), `${fileName} ${sheetName}`), isWideSectorLayout: false, repeatedSectorGroups: [] };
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

  const suggestedTech = suggestTechTag(headers, dataRows.slice(0, 2000), `${fileName} ${sheetName}`);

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
  return detectTech(headers, headers.map((h, i) => profileColumn(i, h, sampleRows)), contextName);
}
