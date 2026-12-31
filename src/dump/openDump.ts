import { Gunzip, Unzip, UnzipInflate } from 'fflate';

/**
 * Streams every XML file inside a .xml, .gz, .zip, or nested archive as text chunks.
 * Nothing is held in memory as a whole, so large dumps do not hit the browser's string or buffer limits.
 */

export interface DumpSink {
  /** Called once per XML file. Return the receiver for its text. */
  open(name: string): { push(chunk: string): void; close(): void };
  progress?(readBytes: number, totalBytes: number): void;
}

const CHUNK = 4 * 1024 * 1024;
const MAX_ENTRIES = 500;
const MAX_DEPTH = 3;
const MAX_OUT = 8 * 1024 ** 3;
/** Real RAML compresses 20 to 60 times. Far above that is treated as a decompression bomb. */
const MAX_RATIO = 1000;

type ByteStage = { push(b: Uint8Array, final: boolean): void };

function decoderFor(first: Uint8Array): TextDecoder {
  if (first[0] === 0xff && first[1] === 0xfe) return new TextDecoder('utf-16le');
  if (first[0] === 0xfe && first[1] === 0xff) return new TextDecoder('utf-16be');
  const head = new TextDecoder('latin1').decode(first.subarray(0, 200));
  const enc = /encoding\s*=\s*["']([\w-]+)["']/i.exec(head)?.[1];
  try { return new TextDecoder(enc || 'utf-8'); } catch { return new TextDecoder('utf-8'); }
}

export async function streamDump(file: Blob & { name: string }, sink: DumpSink): Promise<number> {
  let entries = 0;
  let out = 0;
  let read = 0;

  const stage = (name: string, depth: number): ByteStage => {
    if (depth > MAX_DEPTH) throw new Error(`Archive is nested more than ${MAX_DEPTH} levels deep.`);
    let inner: ByteStage | null = null;
    return {
      push(b, final) {
        if (!inner) {
          if (b.length === 0 && !final) return;
          inner = pick(name, b, depth);
        }
        inner.push(b, final);
      },
    };
  };

  const pick = (name: string, first: Uint8Array, depth: number): ByteStage => {
    if (first[0] === 0x1f && first[1] === 0x8b) {
      const next = stage(name.replace(/\.gz$/i, ''), depth + 1);
      const gz = new Gunzip((data, final) => { count(data.length); next.push(data, final); });
      return { push: (b, final) => gz.push(b, final) };
    }
    if (first[0] === 0x50 && first[1] === 0x4b) {
      const uz = new Unzip((f) => {
        if (f.name.endsWith('/') || f.name.includes('__MACOSX') || !/\.(xml|gz|zip)$/i.test(f.name)) return;
        const next = stage(f.name.split('/').pop() || f.name, depth + 1);
        f.ondata = (err, data, final) => { if (err) throw err; count(data.length); next.push(data, final); };
        f.start();
      });
      uz.register(UnzipInflate);
      return { push: (b, final) => uz.push(b, final) };
    }
    if (++entries > MAX_ENTRIES) throw new Error(`Archive has more than ${MAX_ENTRIES} files.`);
    const dec = decoderFor(first);
    const target = sink.open(name);
    return {
      push(b, final) {
        const text = dec.decode(b, { stream: !final });
        if (text) target.push(text);
        if (final) target.close();
      },
    };
  };

  const count = (n: number) => {
    out += n;
    if (out > MAX_OUT || out > Math.max(50 * 1024 * 1024, read * MAX_RATIO)) throw new Error('The archive expands to an unsafe size, so it was not opened.');
  };

  const root = stage(file.name, 0);
  if (file.size === 0) throw new Error('The file is empty.');
  for (let pos = 0; pos < file.size; pos += CHUNK) {
    const end = Math.min(file.size, pos + CHUNK);
    const bytes = new Uint8Array(await file.slice(pos, end).arrayBuffer());
    read = end;
    root.push(bytes, end >= file.size);
    sink.progress?.(end, file.size);
  }
  return entries;
}
