import { buildCellLookup, parseKpiTime } from '../core/pipeline';
import { uid } from '../core/security';
import { parseCsvBytes } from '../ingest/csv';
import { readXlsxBytes } from '../ingest/xlsxCodec';
import type { AlarmRecord, HourlyCellProfile, NeighborHoStat, ProjectState } from '../model/types';

/**
 * CSV and Excel import of the additional SON feeds: neighbour handover statistics, hourly profiles and alarms.
 * Values that are missing in the file stay missing. They are never replaced with a default.
 */

async function readFirstTable(file: File): Promise<{ headers: string[]; rows: string[][] }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length) throw new Error('The file is empty.');
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const t = (isZip ? readXlsxBytes(bytes, file.name) : [parseCsvBytes(bytes, 'CSV')]).find((x) => x.rows.length > 1);
  if (!t) throw new Error('The file has no data rows.');
  return { headers: t.rows[0].map((h) => String(h ?? '').trim()), rows: t.rows.slice(1).filter((r) => r.some((v) => String(v ?? '').trim() !== '')) };
}

/** Column that fits the first matching pattern. Earlier patterns win, and a column is used only once. */
function columns(headers: string[]) {
  const used = new Set<number>();
  const norm = headers.map((h) => h.toLowerCase().replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^a-z0-9%]+/g, ' ').trim());
  return (...patterns: RegExp[]): number => {
    for (const p of patterns) { const i = norm.findIndex((h, k) => !used.has(k) && p.test(h)); if (i >= 0) { used.add(i); return i; } }
    return -1;
  };
}

const cell = (r: string[], i: number): string => (i < 0 ? '' : String(r[i] ?? '').trim());
const num = (r: string[], i: number): number | undefined => {
  let s = cell(r, i).replace(/%$/, '').trim();
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, ''); else s = s.replace(/^(-?\d+),(\d+)$/, '$1.$2');
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};
const add = (a: number | undefined, b: number | undefined) => (a === undefined ? b : b === undefined ? a : a + b);

/** One date order for the whole file, decided by any date that can only be read one way. */
function timeReader(rows: string[][], i: number): (r: string[]) => string | null {
  let order: 'DMY' | 'MDY' = 'DMY';
  for (const r of rows) { const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d/.exec(cell(r, i)); if (m && +m[1] <= 12 && +m[2] > 12) { order = 'MDY'; break; } if (m && +m[1] > 12) break; }
  return (r) => {
    const s = cell(r, i);
    if (/^\d{5}(\.\d+)?$/.test(s)) return new Date(Math.round((Number(s) - 25569) * 86400) * 1000).toISOString().slice(0, 19) + 'Z'; // Excel serial date
    return s ? parseKpiTime(s.replace(/(Z|[+-]\d\d:?\d\d)$/, ''), order, 'UTC') : null; // keep the clock time of the file
  };
}

function nothing(kind: string, rows: number): never { throw new Error(`None of the ${rows} rows match a cell of this project, so the ${kind} was not loaded. Check the cell names.`); }

export async function importNeighborHoFile(file: File, project: ProjectState): Promise<{ stats: NeighborHoStat[]; matched: number; skipped: number }> {
  const { headers, rows } = await readFirstTable(file);
  const col = columns(headers);
  const srcI = col(/^(src|source|serving|from)\b.*\b(cell|name|key|dn)/, /\b(src|source|serving)\b/, /^from\b/);
  const tgtI = col(/\b(tgt|target|nbr|neighbou?r|adjacent)\b.*\b(cell|name|key|dn)/, /\b(tgt|target|nbr|neighbou?r|adjacent)\b/, /^to\b/);
  const earlyI = col(/\bearly\b/), lateI = col(/\blate\b/), ppI = col(/ping ?pong/), interI = col(/inter ?freq/);
  const attI = col(/\b(ho|handover)\b.*\batt/, /\batt(empts?)?\b/);
  const succI = col(/\bsucc(ess(es|ful)?)?\b(?!.*(rate|ratio|%| sr\b))/);
  const dayI = col(/\bperiod days\b|^days$/), dateI = col(/\b(date|time|day|period)\b/);
  if (srcI < 0 || tgtI < 0 || attI < 0) throw new Error('Columns required: source cell, target cell, handover attempts.');
  const find = buildCellLookup(project.cells);
  const date = timeReader(rows, dateI);
  const dates = new Set<string>();
  const byPair = new Map<string, NeighborHoStat>();
  let skipped = 0;
  for (const r of rows) {
    const s = find(cell(r, srcI)), t = find(cell(r, tgtI)), att = num(r, attI);
    if (!s || !t || att === undefined || att < 0) { skipped++; continue; }
    const d = dateI >= 0 ? date(r)?.slice(0, 10) : undefined;
    if (d) dates.add(d);
    const raw = cell(r, interI);
    const x: NeighborHoStat = { srcCellKey: s.cellKey, tgtCellKey: t.cellKey, periodDays: num(r, dayI) ?? null, hoAttempts: att, hoSuccesses: num(r, succI), tooEarly: num(r, earlyI), tooLate: num(r, lateI), pingPong: num(r, ppI), interFreq: raw ? /^(true|1|yes|y|inter)/i.test(raw) : undefined };
    const k = `${x.srcCellKey}|${x.tgtCellKey}`, o = byPair.get(k);
    // Several rows for one pair (days or hours) are added up
    byPair.set(k, o ? { ...o, hoAttempts: o.hoAttempts + att, hoSuccesses: o.hoSuccesses === undefined || x.hoSuccesses === undefined ? undefined : o.hoSuccesses + x.hoSuccesses, tooEarly: add(o.tooEarly, x.tooEarly), tooLate: add(o.tooLate, x.tooLate), pingPong: add(o.pingPong, x.pingPong), interFreq: o.interFreq ?? x.interFreq } : x);
  }
  if (!byPair.size) nothing('handover file', rows.length);
  const stats = [...byPair.values()].map((s) => (s.periodDays === null && dates.size ? { ...s, periodDays: dates.size } : s));
  return { stats, matched: rows.length - skipped, skipped };
}

export async function importHourlyProfileFile(file: File, project: ProjectState): Promise<{ profiles: HourlyCellProfile[]; matched: number; skipped: number }> {
  const { headers, rows } = await readFirstTable(file);
  const col = columns(headers);
  const cellI = col(/^(cell|lncel|nrcell?|wcel)( ?(name|key))?$/, /\b(cell|lncel|nrcell?|wcel) (name|key|dn)\b/, /\b(cell|lncel|nrcell?|wcel|object|dn)\b/);
  const tsI = col(/\b(timestamp|datetime|date time|period start( time)?|ts)\b/, /\btime\b/, /\b(date|hour|period)\b/);
  const prbI = col(/\bprb\b.*\bdl\b|\bdl\b.*\bprb\b|prb ?dl|dl ?prb/, /\bprb\b(?!.*\bul\b)/);
  const sgnbI = col(/\bsgnb\b/, /\b(endc|en dc|nsa)\b.*\busers?\b/), rrcI = col(/\brrc\b(?!.*\b(sr|rate|succ|att))/, /\busers?\b/);
  const trafI = col(/\btraffic\b/, /\b(data )?vol(ume)?\b/, /\bmb\b/);
  const rtwpI = col(/\brtwp\b/), pwrI = col(/\bdl\b.*\b(power|pwr)\b/, /\b(power|pwr)\b.*(%|util|pct|load)/);
  const codeI = col(/\bcodes?\b.*(%|util|pct|usage|tree|load)/, /\b(ovsf|channeli[sz]ation)\b/);
  if (cellI < 0 || tsI < 0) throw new Error('Columns required: cell name and time.');
  if ([prbI, sgnbI, rrcI, trafI, rtwpI, pwrI, codeI].every((i) => i < 0)) throw new Error('No load column was recognised (PRB, users, traffic, RTWP, DL power or codes).');
  const find = buildCellLookup(project.cells), time = timeReader(rows, tsI);
  const byHour = new Map<string, HourlyCellProfile>();
  let skipped = 0;
  for (const r of rows) {
    const c = find(cell(r, cellI)), t = time(r);
    if (!c || !t) { skipped++; continue; }
    const ts = `${t.slice(0, 13)}:00:00Z`;
    byHour.set(`${c.cellKey}|${ts}`, { cellKey: c.cellKey, ts, prbDlPct: num(r, prbI), rrcUsers: num(r, rrcI), sgnbUsers: num(r, sgnbI), trafficMb: num(r, trafI), rtwpDbm: num(r, rtwpI), dlPowerPct: num(r, pwrI), codeUtilPct: num(r, codeI) });
  }
  if (!byHour.size) nothing('profile file', rows.length);
  return { profiles: [...byHour.values()], matched: rows.length - skipped, skipped };
}

export async function importAlarmFile(file: File, project: ProjectState): Promise<{ alarms: AlarmRecord[]; matched: number; skipped: number }> {
  const { headers, rows } = await readFirstTable(file);
  const col = columns(headers);
  const cellI = col(/^cell( ?(name|key))?$/, /\bcell (name|key|dn)\b/, /\b(cell|object|dn|dist ?name)\b/);
  const maintI = col(/\bmaint/), sevI = col(/\bsev/), endI = col(/\b(clear(ed)?|cancel(led)?|end)\b.*\b(time|date|at)\b/, /\b(end|cleared|cancelled)\b/), stateI = col(/\b(status|state|active)\b/), startI = col(/\b(start|raised|alarm|event)\b.*\b(time|date)\b/, /\btime\b/);
  const titleI = col(/\b(title|text|desc(ription)?|problem)\b/, /\balarm\b/);
  if (cellI < 0) throw new Error('Column required: cell name.');
  const find = buildCellLookup(project.cells), end = timeReader(rows, endI), start = timeReader(rows, startI);
  const alarms: AlarmRecord[] = [];
  let skipped = 0;
  for (const r of rows) {
    const c = find(cell(r, cellI));
    if (!c) { skipped++; continue; }
    const sev = cell(r, sevI).toLowerCase(), state = cell(r, stateI);
    const endTs = endI >= 0 ? end(r) : null;
    alarms.push({
      id: uid('alm'), cellKey: c.cellKey, severity: sev.includes('crit') || sev === '1' ? 'critical' : sev.includes('min') || sev === '3' ? 'minor' : sev.includes('warn') || sev === '4' ? 'warning' : 'major',
      title: cell(r, titleI) || 'Alarm', startTs: (startI >= 0 ? start(r) : null) ?? '', endTs, active: !endTs && !/^(false|0|no|cleared|closed|cancel|inactive|terminated)/i.test(state), maintenanceFlag: /^(true|1|yes|maint)/i.test(cell(r, maintI)),
    });
  }
  if (!alarms.length) nothing('alarm file', rows.length);
  return { alarms, matched: alarms.length, skipped };
}
