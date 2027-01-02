import { commands, type Commands } from './commands';
import { reviveObjects } from '../dump/moStore';

const post = (m: unknown) => (self as unknown as { postMessage(m: unknown): void }).postMessage(m);

/**
 * Dump objects and raw KPI points are the two very large parts of a project. The worker keeps its copy between jobs,
 * and only a marker travels when nothing changed. See workerClient.ts for the other side.
 */
const BIG = ['mos', 'kpiRawPoints'] as const;
type Big = Partial<Record<(typeof BIG)[number], unknown[]>>;
const cache: Big = {};
const holder = (x: unknown): Big | null => {
  const o = x as { project?: Big } & Big | null;
  return o?.project ?? (o && 'mos' in o ? o : null);
};

self.onmessage = async (ev: MessageEvent<{ cmd: keyof Commands; payload: unknown; cached: (typeof BIG)[number][] }>) => {
  let last = 0;
  try {
    const p = holder(ev.data.payload);
    if (p) for (const k of BIG) { if (ev.data.cached.includes(k)) p[k] = cache[k]; else { if (k === 'mos') p[k] = reviveObjects(p[k]); cache[k] = p[k]; } }
    const run = commands[ev.data.cmd] as (p: unknown, progress: (d: number, t: number, n: string) => void) => Promise<unknown>;
    let data = await run(ev.data.payload, (done, total, note) => {
      const now = Date.now();
      if (now - last < 80 && done < total) return;
      last = now;
      post({ type: 'progress', done, total, note });
    });
    const out = holder(data);
    const same: string[] = [];
    if (out) {
      const light = { ...out };
      for (const k of BIG) { if (out[k] === cache[k]) { same.push(k); light[k] = []; } else cache[k] = out[k]; }
      data = (data as { project?: unknown }).project ? { ...(data as object), project: light } : light;
    }
    post({ type: 'result', data, same });
  } catch (e) {
    post({ type: 'error', message: (e as Error).message || String(e) });
  }
};
