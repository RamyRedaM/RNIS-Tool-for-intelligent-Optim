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

const attr = (tag: string, name: string): string => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unescapeXmlText(m[1] ?? m[2] ?? '') : '';
};

/** Style indexes that Excel shows as a date or time, so serial numbers can become ISO text. */
function dateStyleIndexes(stylesXml: string): Set<number> {
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt\s[^>]*>/g)) custom.set(Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode'));
  const out = new Set<number>();
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? '';
  let i = 0;
  for (const m of xfs.matchAll(/<xf\s[^>]*>/g)) {
    const id = Number(attr(m[0], 'numFmtId'));
    const code = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[ymdhs]/i.test(code)) out.add(i);
    i++;
  }
  return out;
}

export function excelSerialToIso(serial: number, date1904 = false): string {
  const ms = Math.round((serial - (date1904 ? 24107 : 25569)) * 86400000 / 1000) * 1000;
  const iso = new Date(ms).toISOString().slice(0, 19);
  return iso.endsWith('T00:00:00') ? iso.slice(0, 10) : iso;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<si(?:\s[^>]*)?\/>|<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const inner = (m[1] ?? '').replace(/<rPh[\s\S]*?<\/rPh>/g, ''); // drop phonetic hints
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

function parseSheetXml(xml: string, sharedStrings: string[], dateStyles: Set<number>, date1904: boolean): { rows: string[][]; merges: string[] } {
  const rows: string[][] = [];
  const merges: string[] = [];

  const mergeRe = /<mergeCell\s+[^>]*ref="([^"]+)"/g;
  let mm: RegExpExecArray | null;
  while ((mm = mergeRe.exec(xml)) !== null) {
    merges.push(mm[1]);
  }

  // An empty <row .../> must not swallow the row after it
  const rowRe = /<row(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/row>)/g;
  const rowNumbers: number[] = [];
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml)) !== null) {
    const rowXml = rm[1] ?? '';
    const rowNo = Number(attr(rm[0].slice(0, rm[0].indexOf('>') + 1), 'r')) || 0;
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
          const style = Number(attr(attrs, 's') || -1);
          if (rawV !== '' && (cellType === '' || cellType === 'n') && dateStyles.has(style) && Number(rawV) > 0) val = excelSerialToIso(Number(rawV), date1904);
        }
      }

      while (rowArr.length < colIdx) rowArr.push('');
      rowArr[colIdx] = val;
    }
    if (rowArr.some(c => c && c.length > 0)) {
      rows.push(rowArr);
      rowNumbers.push(rowNo || rows.length);
    }
  }

  // Expand horizontal merged header cells in the first 5 rows so multi-row header detection works
  for (const mRef of merges) {
    const parts = mRef.split(':');
    if (parts.length !== 2) continue;
    const r1 = parseInt(parts[0].replace(/\D/g, ''), 10);
    const r2 = parseInt(parts[1].replace(/\D/g, ''), 10);
    const c1 = colLettersToIndex(parts[0]);
    const c2 = colLettersToIndex(parts[1]);
    // Blank rows are dropped above, so match on the real Excel row number
    const top = rowNumbers.indexOf(r1);
    if (top < 0 || top > 5 || !rows[top][c1]) continue;
    const text = rows[top][c1];
    rowNumbers.forEach((n, i) => {
      if (n < r1 || n > r2 || i > 5) return;
      for (let c = c1; c <= c2; c++) if (!rows[i][c]) rows[i][c] = text;
    });
  }
  for (const r of rows) for (let c = 0; c < r.length; c++) if (r[c] === undefined) r[c] = '';

  return { rows, merges };
}

export function readXlsxBytes(bytes: Uint8Array, fileName = 'workbook.xlsx'): ParsedTable[] {
  // Read only what is needed, and refuse workbooks that expand to an unsafe size
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!/^xl\/(workbook|sharedStrings|styles)\.xml$|^xl\/_rels\/workbook\.xml\.rels$|^xl\/worksheets\/[^/]+\.xml$/i.test(f.name)) return false;
      total += f.originalSize;
      if (total > 1_500_000_000) throw new Error('Workbook expands beyond the 1.5 GB safety limit. Export it as CSV instead.');
      return true;
    },
  });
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
  // Attribute order differs between Excel, openpyxl and other writers, so read each attribute by name
  for (const m of relsXml.matchAll(/<(?:\w+:)?Relationship\s[^>]*>/g)) relMap.set(attr(m[0], 'Id'), attr(m[0], 'Target').replace(/^\/+/, ''));
  for (const m of wbXml.matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)) {
    const targetRaw = relMap.get(attr(m[0], 'r:id')) || '';
    const target = targetRaw.startsWith('xl/') ? targetRaw : `xl/${targetRaw.replace(/^\.\//, '')}`;
    sheetsMeta.push({ name: attr(m[0], 'name'), target });
  }
  const dateStyles = dateStyleIndexes(files['xl/styles.xml'] ? strFromU8(files['xl/styles.xml']) : '');
  const date1904 = /date1904\s*=\s*"(1|true)"/.test(wbXml);

  // Fallback if workbook.xml order wasn't parsed
  if (!sheetsMeta.some(s => files[s.target])) {
    sheetsMeta.length = 0;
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
    const { rows } = parseSheetXml(strFromU8(entry), sharedStrings, dateStyles, date1904);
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
