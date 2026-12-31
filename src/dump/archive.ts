import { gunzipSync, unzipSync } from 'fflate';

/**
 * Archive reader for .xml, .xml.gz, and .zip (with depth & expansion guards against zip bombs — Section 10.1 & 21).
 */

export interface ArchiveEntry {
  name: string;
  bytes: Uint8Array;
}

const MAX_ENTRIES = 200;
const MAX_DEPTH = 3;
const MAX_EXPANSION_RATIO = 50;
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024; // 200 MB safety guard for in-memory extraction

export function extractDumpEntries(fileName: string, bytes: Uint8Array, depth = 0): ArchiveEntry[] {
  if (depth > MAX_DEPTH) {
    throw new Error(`Archive nesting depth exceeded limit (${MAX_DEPTH}).`);
  }
  const lower = fileName.toLowerCase();

  // GZIP (.gz)
  if (lower.endsWith('.gz') || (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b)) {
    const out = gunzipSync(bytes);
    if (out.length > Math.max(bytes.length * MAX_EXPANSION_RATIO, 10 * 1024 * 1024) || out.length > MAX_UNCOMPRESSED_BYTES) {
      throw new Error(`GZIP expansion ratio exceeded safety limit for ${fileName}.`);
    }
    const innerName = fileName.replace(/\.gz$/i, '') || 'dump.xml';
    if (innerName.toLowerCase().endsWith('.zip')) {
      return extractDumpEntries(innerName, out, depth + 1);
    }
    return [{ name: innerName, bytes: out }];
  }

  // ZIP (.zip)
  if (lower.endsWith('.zip') || (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    const map = unzipSync(bytes);
    const keys = Object.keys(map);
    if (keys.length > MAX_ENTRIES) {
      throw new Error(`ZIP archive contains ${keys.length} entries (limit ${MAX_ENTRIES}).`);
    }
    let totalOut = 0;
    const entries: ArchiveEntry[] = [];
    for (const k of keys) {
      if (k.endsWith('/') || k.includes('__MACOSX')) continue;
      const data = map[k];
      totalOut += data.length;
      if (totalOut > MAX_UNCOMPRESSED_BYTES) {
        throw new Error('ZIP uncompressed size exceeded safety limit.');
      }
      if (k.toLowerCase().endsWith('.xml') || k.toLowerCase().endsWith('.gz') || k.toLowerCase().endsWith('.zip')) {
        if (k.toLowerCase().endsWith('.gz') || k.toLowerCase().endsWith('.zip')) {
          entries.push(...extractDumpEntries(k, data, depth + 1));
        } else {
          entries.push({ name: k, bytes: data });
        }
      }
    }
    return entries;
  }

  return [{ name: fileName, bytes }];
}
