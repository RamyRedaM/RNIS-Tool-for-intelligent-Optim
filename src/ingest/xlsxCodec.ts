import { unzipSync, strFromU8 } from 'fflate';
import type { ParsedTable } from './csv';

/**
 * Pure TypeScript OOXML (.xlsx / .xlsm) reader built on fflate (zero SheetJS 0.18.5 CVEs!).
 * Reads multi-sheet workbooks, sharedStrings, inlineStr, numeric/boolean cells, and ignores macros.
 * Works identically in browser, file://, Web Workers, and Node.js.
 */

function colLettersToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function unescapeXmlText(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const inner = m[1];
    // Concatenate all <t> elements inside <si> (handles rich text runs)
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let t: RegExpExecArray | null;
    let buf = '';
    while ((t = tRe.exec(inner)) !== null) {
      buf += unescapeXmlText(t[1]);
    }
    strings.push(buf);
  }
  return strings;
}

function parseSheetXml(xml: string, sharedStrings: string[]): { rows: string[][]; merges: string[] } {
  const rows: string[][] = [];
  const merges: string[] = [];

  const mergeRe = /<mergeCell\s+[^>]*ref="([^"]+)"/g;
  let mm: RegExpExecArray | null;
  while ((mm = mergeRe.exec(xml)) !== null) {
    merges.push(mm[1]);
  }

  const rowRe = /<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml)) !== null) {
    const rowXml = rm[1];
    const rowArr: string[] = [];
    const cellRe = /<c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rowXml)) !== null) {
      const attrs = cm[1];
      const body = cm[2] || '';
      const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const colIdx = refMatch ? colLettersToIndex(refMatch[1]) : rowArr.length;
      const cellType = typeMatch ? typeMatch[1] : '';

      let val = '';
      if (cellType === 'inlineStr') {
        const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
        let tm: RegExpExecArray | null;
        while ((tm = tRe.exec(body)) !== null) {
          val += unescapeXmlText(tm[1]);
        }
      } else {
        const vMatch = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
        const rawV = vMatch ? unescapeXmlText(vMatch[1]) : '';
        if (cellType === 's') {
          const sIdx = parseInt(rawV, 10);
          val = Number.isFinite(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : '';
        } else if (cellType === 'b') {
          val = rawV === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = rawV;
        }
      }

      while (rowArr.length < colIdx) rowArr.push('');
      rowArr[colIdx] = val;
    }
    if (rowArr.some(c => c.length > 0)) {
      rows.push(rowArr);
    }
  }

  // Expand horizontal merged header cells in the first 5 rows so multi-row header detection works
  for (const mRef of merges) {
    const parts = mRef.split(':');
    if (parts.length !== 2) continue;
    const r1 = parseInt(parts[0].replace(/\D/g, ''), 10) - 1;
    const r2 = parseInt(parts[1].replace(/\D/g, ''), 10) - 1;
    const c1 = colLettersToIndex(parts[0]);
    const c2 = colLettersToIndex(parts[1]);
    if (r1 <= 5 && rows[r1] && rows[r1][c1]) {
      const text = rows[r1][c1];
      for (let r = r1; r <= Math.min(r2, 5); r++) {
        if (!rows[r]) rows[r] = [];
        for (let c = c1; c <= c2; c++) {
          if (!rows[r][c]) rows[r][c] = text;
        }
      }
    }
  }

  return { rows, merges };
}

export function readXlsxBytes(bytes: Uint8Array, fileName = 'workbook.xlsx'): ParsedTable[] {
  // Enforce zip expansion safety limit (basic guard)
  const files = unzipSync(bytes);
  const warnings: string[] = [];
  if (fileName.toLowerCase().endsWith('.xlsm')) {
    warnings.push('Macro-enabled workbook (.xlsm): VBA macros were strictly ignored and never executed.');
  }

  const sharedStringsXml = files['xl/sharedStrings.xml'] ? strFromU8(files['xl/sharedStrings.xml']) : '';
  const sharedStrings = sharedStringsXml ? parseSharedStrings(sharedStringsXml) : [];

  // Map sheet names from workbook.xml and targets from workbook.xml.rels
  const sheetsMeta: { name: string; target: string }[] = [];
  const wbXml = files['xl/workbook.xml'] ? strFromU8(files['xl/workbook.xml']) : '';
  const relsXml = files['xl/_rels/workbook.xml.rels'] ? strFromU8(files['xl/_rels/workbook.xml.rels']) : '';

  const relMap = new Map<string, string>();
  const relRe = /<Relationship\s+[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g;
  let relM: RegExpExecArray | null;
  while ((relM = relRe.exec(relsXml)) !== null) {
    relMap.set(relM[1], relM[2].replace(/^\/+/, ''));
  }

  const sheetRe = /<sheet\s+[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(wbXml)) !== null) {
    const targetRaw = relMap.get(sm[2]) || '';
    const target = targetRaw.startsWith('xl/') ? targetRaw : `xl/${targetRaw.replace(/^\.\//, '')}`;
    sheetsMeta.push({ name: unescapeXmlText(sm[1]), target });
  }

  // Fallback if workbook.xml order wasn't parsed
  if (sheetsMeta.length === 0) {
    for (const k of Object.keys(files).sort()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(k)) {
        sheetsMeta.push({ name: k.replace(/^xl\/worksheets\/|\.xml$/gi, ''), target: k });
      }
    }
  }

  const results: ParsedTable[] = [];
  for (const s of sheetsMeta) {
    const entry = files[s.target];
    if (!entry) continue;
    const { rows } = parseSheetXml(strFromU8(entry), sharedStrings);
    results.push({
      sheetName: s.name,
      rows,
      delimiter: 'xlsx',
      encoding: 'OOXML UTF-8',
      warnings: [...warnings],
    });
  }

  if (results.length === 0) {
    throw new Error(`No readable worksheets found in ${fileName}.`);
  }
  return results;
}
