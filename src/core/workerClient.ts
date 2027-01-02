import EngineWorker from '../worker/engine.worker?worker&inline';
import { commands, type Commands } from '../worker/commands';
import { reviveObjects } from '../dump/moStore';
import type { ProjectState } from '../model/types';

/**
 * Runs heavy work in a Web Worker started from an inline Blob, which also works from file://.
 * Cancelling stops the worker at once. The project changes only when a job returns its full result.
 */

export interface JobHandle<T> { promise: Promise<T>; cancel: () => void }
export class JobCancelled extends Error { constructor() { super('Cancelled'); this.name = 'JobCancelled'; } }

type Args<K extends keyof Commands> = Parameters<Commands[K]>[0];
type Out<K extends keyof Commands> = Awaited<ReturnType<Commands[K]>>;

const BIG = ['mos', 'kpiRawPoints'] as const;
type BigPart = Pick<ProjectState, (typeof BIG)[number]>;
let worker: Worker | null = null;
/** The large arrays the worker already holds, compared by identity. */
let shared: Partial<BigPart> = {};

function stop() { worker?.terminate(); worker = null; shared = {}; }
const projectOf = (x: unknown): BigPart | null => {
  const o = x as { project?: BigPart } & BigPart | null;
  return o?.project ?? (o && typeof o === 'object' && 'mos' in o ? o : null);
};

export function runCommand<K extends keyof Commands>(cmd: K, payload: Args<K>, onProgress: (done: number, total: number, note: string) => void): JobHandle<Out<K>> {
  let rejectRef: (e: Error) => void = () => {};
  const promise = new Promise<Out<K>>((resolve, reject) => {
    rejectRef = reject;
    const inPage = () => {
      // Some locked-down browsers block workers. The tool still works, but the page may pause.
      const run = commands[cmd] as unknown as (p: Args<K>, progress: typeof onProgress) => Promise<Out<K>>;
      run(payload, onProgress).then(resolve, reject);
    };
    try { worker ??= new EngineWorker(); } catch { inPage(); return; }
    let answered = false;

    const p = projectOf(payload);
    const sent: Partial<BigPart> = {};
    const cached: string[] = [];
    let message: unknown = payload;
    if (p) {
      const light = { ...p } as BigPart;
      for (const k of BIG) {
        (sent as Record<string, unknown>)[k] = p[k];
        if (shared[k] === p[k] && p[k]) { cached.push(k); light[k] = []; }
      }
      message = (payload as { project?: unknown }).project ? { ...(payload as object), project: light } : light;
      shared = sent;
    }
    worker.onmessage = (ev: MessageEvent) => {
      answered = true;
      const d = ev.data;
      if (d.type === 'progress') { onProgress(d.done, d.total, d.note); return; }
      if (d.type !== 'result') { reject(new Error(d.message)); return; }
      const out = projectOf(d.data);
      if (out) {
        if (!d.same.includes('mos')) out.mos = reviveObjects(out.mos);
        for (const k of d.same as (typeof BIG)[number][]) (out as unknown as Record<string, unknown>)[k] = sent[k];
        shared = { mos: out.mos, kpiRawPoints: out.kpiRawPoints };
      }
      resolve(d.data as Out<K>);
    };
    worker.onerror = (e) => {
      stop();
      if (answered) reject(new Error(e.message || 'The background worker stopped, probably because it ran out of memory.')); else inPage();
    };
    try { worker.postMessage({ cmd, payload: message, cached }); } catch (e) { stop(); reject(e as Error); }
  });
  return { promise, cancel: () => { stop(); rejectRef(new JobCancelled()); } };
}
