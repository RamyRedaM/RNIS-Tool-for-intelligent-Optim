/**
 * Streaming chunked XML tokenizer for Nokia RAML 2.0 / 2.1 dumps (Section 10.1).
 * - Never builds a DOM.
 * - Handles tags, attributes, entities, and UTF-8 text split at ANY arbitrary byte boundary.
 * - Ignores DTD declarations and NEVER expands custom entities (XXE safe).
 * - Recovers from malformed XML at the next <managedObject and logs byteOffset.
 */

export interface XmlEvent {
  type: 'open' | 'close' | 'self' | 'text' | 'malformed';
  name?: string;
  attrs?: Record<string, string>;
  text?: string;
  offset: number;
}

const MAX_ATTR_LEN = 65536;
const MAX_DEPTH = 64;

export function decodeXmlEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-fA-F]+);/g, (m, code) => {
    if (code === 'lt') return '<';
    if (code === 'gt') return '>';
    if (code === 'quot') return '"';
    if (code === 'apos') return "'";
    if (code === 'amp') return '&';
    if (code.startsWith('#x')) return String.fromCodePoint(parseInt(code.slice(2), 16));
    if (code.startsWith('#')) return String.fromCodePoint(parseInt(code.slice(1), 10));
    return m; // Never expand custom entities!
  });
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = Object.create(null);
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    const k = m[1];
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const v = (m[2] ?? m[3] ?? '').slice(0, MAX_ATTR_LEN);
    attrs[k] = decodeXmlEntities(v);
  }
  return attrs;
}

export class StreamingXmlTokenizer {
  private buffer = '';
  private offset = 0;
  private depth = 0;
  private onEvent: (ev: XmlEvent) => void;

  constructor(onEvent: (ev: XmlEvent) => void) {
    this.onEvent = onEvent;
  }

  push(chunk: string): void {
    this.buffer += chunk;
    this.drain(false);
  }

  end(): void {
    this.drain(true);
  }

  private drain(final: boolean): void {
    let i = 0;
    const buf = this.buffer;
    const len = buf.length;

    while (i < len) {
      const lt = buf.indexOf('<', i);
      if (lt === -1) {
        if (!final) break;
        const tail = buf.slice(i);
        if (tail.trim()) {
          this.onEvent({ type: 'text', text: decodeXmlEntities(tail), offset: this.offset + i });
        }
        i = len;
        break;
      }

      if (lt > i) {
        const text = buf.slice(i, lt);
        if (text.trim()) {
          this.onEvent({ type: 'text', text: decodeXmlEntities(text), offset: this.offset + i });
        }
        i = lt;
      }

      // Comment <!-- ... -->
      if (!final && len - i < 4) break;
      if (buf.startsWith('<!--', i)) {
        const endC = buf.indexOf('-->', i + 4);
        if (endC === -1) {
          if (!final) break;
          i = len;
          break;
        }
        i = endC + 3;
        continue;
      }

      // Processing instruction <? ... ?>
      if (buf.startsWith('<?', i)) {
        const endP = buf.indexOf('?>', i + 2);
        if (endP === -1) {
          if (!final) break;
          i = len;
          break;
        }
        i = endP + 2;
        continue;
      }

      // CDATA is literal text
      if (buf.startsWith('<![CDATA[', i)) {
        const endD = buf.indexOf(']]>', i + 9);
        if (endD === -1) {
          if (!final) break;
          i = len;
          break;
        }
        this.onEvent({ type: 'text', text: buf.slice(i + 9, endD), offset: this.offset + i });
        i = endD + 3;
        continue;
      }
      // Markup such as <![CDATA[ or <!DOCTYPE may be cut at a chunk boundary
      if (!final && len - i < 9 && buf.startsWith('<!', i)) break;

      // DOCTYPE / DTD <!DOCTYPE ...> — ignore completely for security
      if (buf.startsWith('<!', i)) {
        // Handle internal subset [...] safely without executing entities
        const bracketOpen = buf.indexOf('[', i);
        const gtFirst = buf.indexOf('>', i + 2);
        if (gtFirst === -1) {
          if (!final) break;
          i = len;
          break;
        }
        if (bracketOpen !== -1 && bracketOpen < gtFirst) {
          const bracketClose = buf.indexOf(']>', bracketOpen);
          if (bracketClose === -1) {
            if (!final) break;
            i = len;
            break;
          }
          i = bracketClose + 2;
          continue;
        }
        i = gtFirst + 1;
        continue;
      }

      // Regular tag <...>
      const gt = buf.indexOf('>', i + 1);
      if (gt === -1) {
        if (!final) break;
        this.onEvent({ type: 'malformed', text: buf.slice(i, i + 40), offset: this.offset + i });
        i = len;
        break;
      }

      // Guard against malformed unclosed tag containing another '<managedObject'
      const nextLt = buf.indexOf('<', i + 1);
      if (nextLt !== -1 && nextLt < gt) {
        const recover = buf.indexOf('<managedObject', i + 1);
        this.onEvent({ type: 'malformed', text: buf.slice(i, nextLt), offset: this.offset + i });
        i = recover !== -1 ? recover : nextLt;
        continue;
      }

      const rawTag = buf.slice(i + 1, gt).trim();
      const tagOffset = this.offset + i;
      i = gt + 1;

      if (!rawTag) continue;

      if (rawTag.startsWith('/')) {
        const name = rawTag.slice(1).trim().split(/\s+/)[0];
        this.depth = Math.max(0, this.depth - 1);
        this.onEvent({ type: 'close', name, offset: tagOffset });
      } else if (rawTag.endsWith('/')) {
        const inner = rawTag.slice(0, -1).trim();
        const sp = inner.search(/\s/);
        const name = sp === -1 ? inner : inner.slice(0, sp);
        const attrStr = sp === -1 ? '' : inner.slice(sp + 1);
        this.onEvent({ type: 'self', name, attrs: parseAttributes(attrStr), offset: tagOffset });
      } else {
        const sp = rawTag.search(/\s/);
        const name = sp === -1 ? rawTag : rawTag.slice(0, sp);
        const attrStr = sp === -1 ? '' : rawTag.slice(sp + 1);
        this.depth++;
        if (this.depth > MAX_DEPTH) {
          this.onEvent({ type: 'malformed', text: 'XML depth limit exceeded', offset: tagOffset });
          this.depth = MAX_DEPTH;
          continue;
        }
        this.onEvent({ type: 'open', name, attrs: parseAttributes(attrStr), offset: tagOffset });
      }
    }

    this.offset += i;
    this.buffer = buf.slice(i);
  }
}
