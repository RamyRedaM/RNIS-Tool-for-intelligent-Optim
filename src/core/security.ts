/**
 * Security, escaping, prototype-pollution protection, and integrity helpers (Section 21).
 */

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isSafeKey(key: string): boolean {
  return !FORBIDDEN_KEYS.has(key);
}

export function createSafeDict<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

export function safeSet<T>(obj: Record<string, T>, key: string, value: T): void {
  if (!isSafeKey(key)) return;
  obj[key] = value;
}

export function escapeXml(input: unknown): string {
  const s = String(input ?? '');
  // Strip illegal XML 1.0 control characters
  const cleaned = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function escapeHtml(input: unknown): string {
  const s = String(input ?? '');
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Prevent spreadsheet formula injection in CSV exports (Section 19) */
export function escapeCsvCell(input: unknown): string {
  if (input === null || input === undefined) return '';
  let s = String(input);
  // Prefix formula-starting characters unless it's a valid finite numeric literal
  const looksNumeric = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s.trim());
  if (!looksNumeric && /^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Prevent formula injection for OOXML string cells */
export function sanitizeSpreadsheetText(input: unknown): string {
  const s = String(input ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

/** Compute SHA-256 hex digest using WebCrypto (works in browser file:// and Node 20+) */
export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < arr.length; i++) {
    hex += arr[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Trigger browser file download safely */
export function downloadBlob(blob: Blob, fileName: string): void {
  const safeName = fileName.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1000);
}

/** Optional streaming save using File System Access API with Blob fallback */
export async function saveBytesFile(bytes: Uint8Array, fileName: string, mimeType: string, description: string, extension: string): Promise<'picker' | 'download'> {
  const safeName = fileName.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_');
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const win = window as unknown as {
    showSaveFilePicker?: (opts: unknown) => Promise<{ createWritable: () => Promise<{ write: (data: Blob | Uint8Array) => Promise<void>; close: () => Promise<void> }> }>;
  };
  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: safeName,
        types: [{ description, accept: { [mimeType]: [extension] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(new Blob([copy], { type: mimeType }));
      await writable.close();
      return 'picker';
    } catch (err: unknown) {
      // User cancelled picker or iframe blocked picker -> fallback only if not AbortError
      if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'AbortError') {
        throw err;
      }
    }
  }
  downloadBlob(new Blob([copy], { type: mimeType }), safeName);
  return 'download';
}
