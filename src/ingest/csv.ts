/**
 * Streaming-safe CSV parser with delimiter, quote, and encoding detection (Section 8).
 */

export interface ParsedTable {
  sheetName: string;
  rows: string[][];
  delimiter: string;
  encoding: string;
  warnings: string[];
}

export function decodeTextBytes(bytes: Uint8Array): { text: string; encoding: string } {
  // Excel "Unicode text" and some OSS exports are UTF-16
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    const enc = bytes[0] === 0xff ? 'utf-16le' : 'utf-16be';
    return { text: new TextDecoder(enc).decode(bytes.subarray(2)), encoding: enc.toUpperCase() };
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'UTF-8 BOM' };
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, encoding: 'UTF-8' };
  } catch {
    // Check heuristic for Arabic bytes (Windows-1256) vs Western (Windows-1252)
    let arabicHits = 0;
    for (let i = 0; i < Math.min(bytes.length, 4096); i++) {
      if (bytes[i] >= 0xc7 && bytes[i] <= 0xed) arabicHits++;
    }
    const enc = arabicHits > 20 ? 'windows-1256' : 'windows-1252';
    try {
      return { text: new TextDecoder(enc).decode(bytes), encoding: enc };
    } catch {
      return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'UTF-8 (lossy)' };
    }
  }
}

export function detectDelimiter(sample: string): string {
  const candidates = [',', ';', '\t', '|'];
  const lines = sample.split(/\r?\n/).slice(0, 15).filter(l => l.trim().length > 0);
  if (!lines.length) return ',';
  let bestDelim = ',';
  let bestScore = -1;
  for (const d of candidates) {
    const counts = lines.map(line => {
      let inQ = false;
      let c = 0;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '"' && (inQ || i === 0 || line[i - 1] === d)) inQ = !inQ;
        else if (!inQ && line[i] === d) c++;
      }
      return c;
    });
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    if (avg === 0) continue;
    const variance = counts.reduce((a, b) => a + (b - avg) ** 2, 0) / counts.length;
    const score = avg / (1 + variance);
    if (score > bestScore) {
      bestScore = score;
      bestDelim = d;
    }
  }
  return bestDelim;
}

export function parseCsvText(text: string, delimiter?: string): { rows: string[][]; delimiter: string } {
  // Excel writes an optional "sep=;" first line
  const sep = /^\s*"?sep=(.)"?\r?\n/i.exec(text.slice(0, 20));
  if (sep) { text = text.slice(sep[0].length); delimiter = delimiter || sep[1]; }
  const delim = delimiter || detectDelimiter(text.slice(0, 8192));
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      // A quote only opens a quoted field at its start. DMS values such as 25°12'17.28"N are plain text.
      if (ch === '"' && field === '') {
        inQuotes = true;
      } else if (ch === delim) {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        row.push(field);
        field = '';
        if (row.some(c => c.length > 0)) rows.push(row);
        row = [];
      } else if (ch === '\n') {
        row.push(field);
        field = '';
        if (row.some(c => c.length > 0)) rows.push(row);
        row = [];
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some(c => c.length > 0)) rows.push(row);
  }
  return { rows, delimiter: delim };
}

export function parseCsvBytes(bytes: Uint8Array, sheetName = 'CSV'): ParsedTable {
  const { text, encoding } = decodeTextBytes(bytes);
  const { rows, delimiter } = parseCsvText(text);
  const warnings: string[] = [];
  if (rows.length > 1048576) {
    warnings.push(`File has ${rows.length.toLocaleString()} rows (exceeds Excel's 1,048,576-row sheet limit).`);
  }
  return { sheetName, rows, delimiter, encoding, warnings };
}
