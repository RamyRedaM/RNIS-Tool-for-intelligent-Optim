import type { ManagedObject } from '../model/types';
import { isSafeKey } from '../core/security';

/**
 * Compact storage for dump objects.
 *
 * A network dump repeats the same parameter names and values millions of times. One dictionary per object needs several
 * gigabytes and closes the browser tab. Here every distinct text is kept once, and an object is a run of 4-byte numbers.
 * Readers still see `mo.params.name` and `mo.lists.name`, so nothing else in the tool has to know about it.
 *
 * Layout of one object in `data`, starting at `at`:
 *   shape, value x number of keys, number of lists, then per list: name, number of items, then per item: shape, values
 */
export interface MoStore {
  /** Every distinct key and value, once. */
  pool: string[];
  /** Parameter name sequences, as positions in the pool. */
  shapes: Uint32Array[];
  data: Uint32Array;
}

interface ShapeIndex { at: Map<string, number>; lower: Map<string, string>; keys: string[] }
// Derived lookups stay outside the store, so they never travel between the page and the worker
const indexes = new WeakMap<Uint32Array, ShapeIndex>();
function indexOf(st: MoStore, shape: Uint32Array): ShapeIndex {
  let ix = indexes.get(shape);
  if (!ix) {
    ix = { at: new Map(), lower: new Map(), keys: [] };
    // A repeated name keeps its last value
    shape.forEach((k, i) => ix!.at.set(st.pool[k], i));
    ix.keys = [...ix.at.keys()];
    for (const k of ix.keys) if (!ix.lower.has(k.toLowerCase())) ix.lower.set(k.toLowerCase(), k);
    indexes.set(shape, ix);
  }
  return ix;
}

interface View { st: MoStore; ix: ShapeIndex; from: number }
const views = new WeakMap<object, View>();
const handler: ProxyHandler<Record<string, string>> = {
  get(t, k) { const v = views.get(t)!; const i = typeof k === 'string' ? v.ix.at.get(k) : undefined; return i === undefined ? undefined : v.st.pool[v.st.data[v.from + i]]; },
  has(t, k) { return typeof k === 'string' && views.get(t)!.ix.at.has(k); },
  ownKeys(t) { return views.get(t)!.ix.keys; },
  getOwnPropertyDescriptor(t, k) {
    const v = views.get(t)!; const i = typeof k === 'string' ? v.ix.at.get(k) : undefined;
    return i === undefined ? undefined : { value: v.st.pool[v.st.data[v.from + i]], enumerable: true, configurable: true, writable: false };
  },
  set() { return false; },
  deleteProperty() { return false; },
};

export class PackedObject implements ManagedObject {
  readonly class: string;
  readonly parentDn: string;
  constructor(public st: MoStore, public at: number, public dn: string, cls: string, public fullClass: string, public version: string, public dumpId: string) {
    const i = dn.lastIndexOf('/');
    this.class = cls;
    this.parentDn = i > 0 ? dn.slice(0, i) : '';
  }
  private index(): ShapeIndex { return indexOf(this.st, this.st.shapes[this.st.data[this.at]]); }
  get params(): Record<string, string> {
    const t = Object.create(null) as Record<string, string>;
    views.set(t, { st: this.st, ix: this.index(), from: this.at + 1 });
    return new Proxy(t, handler);
  }
  get lists(): Record<string, Record<string, string>[]> {
    const { data, shapes, pool } = this.st;
    const out: Record<string, Record<string, string>[]> = Object.create(null);
    let p = this.at + 1 + shapes[data[this.at]].length;
    for (let n = data[p++]; n > 0; n--) {
      const items: Record<string, string>[] = out[pool[data[p++]]] = [];
      for (let c = data[p++]; c > 0; c--) {
        const shape = shapes[data[p++]], item: Record<string, string> = Object.create(null);
        for (const k of shape) item[pool[k]] = pool[data[p++]];
        items.push(item);
      }
    }
    return out;
  }
  value(name: string): string | undefined {
    const ix = this.index();
    const i = ix.at.get(name) ?? ix.at.get(ix.lower.get(name.toLowerCase()) ?? '');
    return i === undefined ? undefined : this.st.pool[this.st.data[this.at + 1 + i]];
  }
  /** True when "name=value" of any parameter contains the lower-case text. `memo` is shared by all objects of one search. */
  matches(text: string, memo: Map<MoStore, Map<number, boolean>>): boolean {
    const { data, pool, shapes } = this.st;
    let seen = memo.get(this.st);
    if (!seen) { seen = new Map(); memo.set(this.st, seen); }
    const shape = shapes[data[this.at]];
    for (let i = 0; i < shape.length; i++) {
      const v = data[this.at + 1 + i], id = shape[i] * 2 ** 26 + v;
      let hit = seen.get(id);
      if (hit === undefined) { hit = `${pool[shape[i]]}=${pool[v]}`.toLowerCase().includes(text); seen.set(id, hit); }
      if (hit) return true;
    }
    return false;
  }
  toJSON(): ManagedObject { return { class: this.class, fullClass: this.fullClass, version: this.version, dn: this.dn, parentDn: this.parentDn, params: { ...this.params }, lists: this.lists, dumpId: this.dumpId }; }
}

/** Parameter value by name. Spelling differences in capital letters between releases are accepted. */
export function paramValue(mo: ManagedObject, name: string): string | undefined {
  if (mo instanceof PackedObject) return mo.value(name);
  return mo.params[name] ?? mo.params[Object.keys(mo.params).find(k => k.toLowerCase() === name.toLowerCase()) ?? ''];
}

/** Text cut from a large chunk keeps the whole chunk in memory. This makes an independent copy. */
export const ownText = (s: string): string => (s.length < 13 ? s : JSON.parse(JSON.stringify(s)) as string);

export class MoStoreWriter {
  readonly store: MoStore = { pool: [], shapes: [], data: new Uint32Array(0) };
  private ids = new Map<string, number>();
  private shapeIds = new Map<number, number[]>();
  private buf = new Uint32Array(1 << 16);
  private n = 0;
  private keys: number[] = [];
  private vals: number[] = [];
  private lists = new Map<number, { keys: number[]; vals: number[] }[]>();

  private id(s: string): number {
    let i = this.ids.get(s);
    if (i === undefined) { const own = ownText(s); i = this.store.pool.length; this.store.pool.push(own); this.ids.set(own, i); }
    return i;
  }
  text(s: string): string { return this.store.pool[this.id(s)]; }
  private put(v: number): void {
    if (this.n === this.buf.length) { const b = new Uint32Array(this.n + Math.min(Math.max(this.n, 1 << 16), 1 << 24)); b.set(this.buf); this.buf = b; }
    this.buf[this.n++] = v;
  }
  private shape(keys: number[]): number {
    let h = keys.length;
    for (const k of keys) h = (Math.imul(h, 31) + k) | 0;
    const same = this.shapeIds.get(h) ?? [];
    for (const s of same) { const a = this.store.shapes[s]; if (a.length === keys.length && keys.every((k, i) => a[i] === k)) return s; }
    const s = this.store.shapes.length;
    this.store.shapes.push(Uint32Array.from(keys));
    this.shapeIds.set(h, [...same, s]);
    return s;
  }

  begin(): void { this.keys = []; this.vals = []; this.lists = new Map(); }
  param(name: string, value: string): void { if (isSafeKey(name)) { this.keys.push(this.id(name)); this.vals.push(this.id(value)); } }
  list(name: string): void { const k = this.id(name); if (!this.lists.has(k)) this.lists.set(k, []); }
  item(list: string, entries: [string, string][]): void {
    const ok = entries.filter(([k]) => isSafeKey(k));
    this.lists.get(this.id(list))!.push({ keys: ok.map(([k]) => this.id(k)), vals: ok.map(([, v]) => this.id(v)) });
  }
  /** Writes the object and returns its position. */
  end(): number {
    const at = this.n;
    this.put(this.shape(this.keys));
    for (const v of this.vals) this.put(v);
    this.put(this.lists.size);
    for (const [k, items] of this.lists) {
      this.put(k); this.put(items.length);
      for (const it of items) { this.put(this.shape(it.keys)); for (const v of it.vals) this.put(v); }
    }
    return at;
  }
  finish(): MoStore { this.store.data = this.buf.slice(0, this.n); this.buf = new Uint32Array(0); this.ids.clear(); this.shapeIds.clear(); return this.store; }
}

/** Copying between page, worker and browser storage drops the class of an object. This puts it back. */
export function reviveObjects<T>(mos: T[] | undefined): T[] {
  if (!mos?.length) return mos ?? [];
  return mos.map((m) => {
    const o = m as unknown as PackedObject;
    return o.st && !((m as unknown) instanceof PackedObject) ? new PackedObject(o.st, o.at, o.dn, o.class, o.fullClass, o.version, o.dumpId) as unknown as T : m;
  });
}

// ---------------------------------------------------------------------------------------------
// Project file
// ---------------------------------------------------------------------------------------------

interface SavedStores { stores: { pool: string[]; shapes: number[][]; length: number }[]; texts: string[]; objects: [st: number, at: number, dn: string, cls: number, full: number, version: number, dump: number][] }

export function saveObjects(mos: ManagedObject[]): { plain: ManagedObject[]; json: string; bin: Uint8Array } | null {
  const packed = mos.filter((m): m is PackedObject => m instanceof PackedObject);
  if (!packed.length) return null;
  const stores = [...new Set(packed.map(m => m.st))], pos = new Map(stores.map((s, i) => [s, i]));
  const texts: string[] = [], ids = new Map<string, number>();
  const id = (s: string) => { let i = ids.get(s); if (i === undefined) { i = texts.length; texts.push(s); ids.set(s, i); } return i; };
  const objects: SavedStores['objects'] = packed.map(m => [pos.get(m.st)!, m.at, m.dn, id(m.class), id(m.fullClass), id(m.version), id(m.dumpId)]);
  const bin = new Uint8Array(stores.reduce((a, s) => a + s.data.length * 4, 0));
  let p = 0;
  for (const s of stores) { bin.set(new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.byteLength), p); p += s.data.byteLength; }
  const saved: SavedStores = { stores: stores.map(s => ({ pool: s.pool, shapes: s.shapes.map(x => [...x]), length: s.data.length })), texts, objects };
  return { plain: mos.filter(m => !(m instanceof PackedObject)), json: JSON.stringify(saved), bin };
}

export function loadObjects(saved: SavedStores, bin: Uint8Array): ManagedObject[] {
  let p = 0;
  const stores = saved.stores.map((s): MoStore => {
    const bytes = bin.slice(p, p + s.length * 4);
    if (bytes.length !== s.length * 4) throw new Error('The stored dump objects are incomplete.');
    p += bytes.length;
    return { pool: s.pool, shapes: s.shapes.map(x => Uint32Array.from(x)), data: new Uint32Array(bytes.buffer) };
  });
  const t = saved.texts;
  return saved.objects.filter(o => stores[o[0]]?.shapes[stores[o[0]].data[o[1]]]).map(o => new PackedObject(stores[o[0]], o[1], o[2], t[o[3]], t[o[4]], t[o[5]], t[o[6]]));
}
