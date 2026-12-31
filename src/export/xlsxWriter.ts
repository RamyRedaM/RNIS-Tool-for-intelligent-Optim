import { zipSync, strToU8 } from 'fflate';
import { escapeXml, sanitizeSpreadsheetText } from '../core/security';

/**
 * Pure TypeScript multi-sheet OOXML (.xlsx) report writer built on fflate (zero SheetJS 0.18.5 CVEs!).
 * Writes imported text strictly as string cells (inlineStr) to prevent formula injection (Section 19).
 */

export interface ExcelSheetSpec {
  name: string;
  headers: string[];
  rows: (string | number | boolean | null | undefined)[][];
}

function indexToColLetters(idx: number): string {
  let n = idx + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function safeSheetName(name: string, used: Set<string>): string {
  let base = name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let cand = base;
  let i = 1;
  while (used.has(cand.toLowerCase())) {
    const suffix = `_${i++}`;
    cand = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(cand.toLowerCase());
  return cand;
}

function buildWorksheetXml(sheet: ExcelSheetSpec): string {
  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`);
  lines.push(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`);

  // Column widths (approximate auto-fit)
  if (sheet.headers.length > 0) {
    lines.push(`<cols>`);
    sheet.headers.forEach((h, i) => {
      const sampleLen = Math.max(h.length, ...sheet.rows.slice(0, 40).map(r => String(r[i] ?? '').length));
      const w = Math.min(48, Math.max(10, sampleLen + 3));
      lines.push(`<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
    });
    lines.push(`</cols>`);
  }

  lines.push(`<sheetData>`);
  const allRows: (string | number | boolean | null | undefined)[][] = [sheet.headers, ...sheet.rows];
  for (let rIdx = 0; rIdx < allRows.length; rIdx++) {
    const row = allRows[rIdx];
    const rNum = rIdx + 1;
    lines.push(`<row r="${rNum}">`);
    for (let cIdx = 0; cIdx < row.length; cIdx++) {
      const val = row[cIdx];
      if (val === null || val === undefined || val === '') continue;
      const ref = `${indexToColLetters(cIdx)}${rNum}`;
      if (typeof val === 'number' && Number.isFinite(val)) {
        lines.push(`<c r="${ref}"><v>${val}</v></c>`);
      } else if (typeof val === 'boolean') {
        lines.push(`<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`);
      } else {
        // Inline string cell — never parsed as a formula by Excel (prevents CSV/XLSX formula injection!)
        const txt = sanitizeSpreadsheetText(val);
        lines.push(`<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(txt)}</t></is></c>`);
      }
    }
    lines.push(`</row>`);
  }
  lines.push(`</sheetData>`);

  if (sheet.headers.length > 0) {
    const lastCol = indexToColLetters(sheet.headers.length - 1);
    const lastRow = Math.max(1, allRows.length);
    lines.push(`<autoFilter ref="A1:${lastCol}${lastRow}"/>`);
  }
  lines.push(`</worksheet>`);
  return lines.join('');
}

export function writeXlsxBytes(sheets: ExcelSheetSpec[]): Uint8Array {
  const used = new Set<string>();
  const normalized = sheets.map(s => ({ ...s, name: safeSheetName(s.name, used) }));

  const files: Record<string, Uint8Array> = {};
  const contentTypesOverrides: string[] = [];
  const wbSheetsXml: string[] = [];
  const wbRelsXml: string[] = [];

  normalized.forEach((s, i) => {
    const idx = i + 1;
    const sheetPath = `xl/worksheets/sheet${idx}.xml`;
    files[sheetPath] = strToU8(buildWorksheetXml(s));
    contentTypesOverrides.push(`<Override PartName="/${sheetPath}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    wbSheetsXml.push(`<sheet name="${escapeXml(s.name)}" sheetId="${idx}" r:id="rId${idx}"/>`);
    wbRelsXml.push(`<Relationship Id="rId${idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx}.xml"/>`);
  });

  files['[Content_Types].xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    contentTypesOverrides.join('') +
    `</Types>`
  );

  files['_rels/.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`
  );

  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${wbSheetsXml.join('')}</sheets>` +
    `</workbook>`
  );

  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    wbRelsXml.join('') +
    `</Relationships>`
  );

  return zipSync(files, { level: 6 });
}
