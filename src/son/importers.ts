import { parseCsvBytes } from '../ingest/csv';
import { readXlsxBytes } from '../ingest/xlsxCodec';
import type { AlarmRecord, HourlyCellProfile, NeighborHoStat, ProjectState } from '../model/types';
import { uid } from '../core/security';

/**
 * Lightweight CSV/XLSX importers for optional auxiliary SON feeds:
 * - Neighbor HO Matrix (ANR Cleanup, MRO, CAD)
 * - Hourly Cell Profiles (Energy Saving, 5G Sleeping Cell, WCDMA MLB)
 * - Alarms / Maintenance flags (Energy Saving, 5G Sleeping Cell)
 */

async function readFirstTable(file: File): Promise<{ headers: string[]; rows: string[][] }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const tables = isZip ? readXlsxBytes(bytes, file.name) : [parseCsvBytes(bytes, 'CSV')];
  const t = tables.find((x) => x.rows.length > 1);
  if (!t) throw new Error('File contains no data rows.');
  return { headers: t.rows[0].map((h) => String(h ?? '').trim()), rows: t.rows.slice(1) };
}

const colIdx = (headers: string[], patterns: RegExp[]): number =>
  headers.findIndex((h) => patterns.some((p) => p.test(h)));

const num = (v: string | undefined): number | undefined => {
  const s = String(v ?? '').trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};

export async function importNeighborHoFile(file: File, project: ProjectState): Promise<{ stats: NeighborHoStat[]; matched: number; skipped: number }> {
  const { headers, rows } = await readFirstTable(file);
  const srcI = colIdx(headers, [/src|source|from/i]);
  const tgtI = colIdx(headers, [/tgt|target|to|nbr|neighbor/i]);
  const attI = colIdx(headers, [/att|attempt/i]);
  const succI = colIdx(headers, [/succ|success/i]);
  const earlyI = colIdx(headers, [/early/i]);
  const lateI = colIdx(headers, [/late/i]);
  const ppI = colIdx(headers, [/ping.?pong/i]);
  const interI = colIdx(headers, [/inter.?freq/i]);
  if (srcI < 0 || tgtI < 0 || attI < 0) throw new Error('Columns required: Source cell, Target cell, HO attempts.');

  const byName = new Map(project.cells.map((c) => [c.cellName.toUpperCase(), c.cellKey]));
  const byKey = new Map(project.cells.map((c) => [c.cellKey.toUpperCase(), c.cellKey]));
  const resolve = (s: string) => byKey.get(s.toUpperCase()) ?? byName.get(s.toUpperCase());

  const stats: NeighborHoStat[] = [];
  let skipped = 0;
  for (const r of rows) {
    const src = resolve(String(r[srcI] ?? '').trim());
    const tgt = resolve(String(r[tgtI] ?? '').trim());
    const att = num(r[attI]);
    if (!src || !tgt || att === undefined) { skipped++; continue; }
    stats.push({
      srcCellKey: src,
      tgtCellKey: tgt,
      periodDays: 7,
      hoAttempts: att,
      hoSuccesses: succI >= 0 ? (num(r[succI]) ?? att) : att,
      tooEarly: earlyI >= 0 ? num(r[earlyI]) : undefined,
      tooLate: lateI >= 0 ? num(r[lateI]) : undefined,
      pingPong: ppI >= 0 ? num(r[ppI]) : undefined,
      interFreq: interI >= 0 ? /^(true|1|yes)$/i.test(String(r[interI] ?? '').trim()) : false,
    });
  }
  return { stats, matched: stats.length, skipped };
}

export async function importHourlyProfileFile(file: File, project: ProjectState): Promise<{ profiles: HourlyCellProfile[]; matched: number; skipped: number }> {
  const { headers, rows } = await readFirstTable(file);
  const cellI = colIdx(headers, [/cell|lncel|nrcel|wcel/i]);
  const tsI = colIdx(headers, [/ts|time|period|date|hour/i]);
  const prbI = colIdx(headers, [/prb.*dl|^prb$/i]);
  const rrcI = colIdx(headers, [/rrc.*user|users/i]);
  const sgnbI = colIdx(headers, [/sgnb/i]);
  const trafI = colIdx(headers, [/traffic|vol|mb/i]);
  const rtwpI = colIdx(headers, [/rtwp/i]);
  const pwrI = colIdx(headers, [/dl.*power|pwr/i]);
  const codeI = colIdx(headers, [/code/i]);
  if (cellI < 0 || tsI < 0) throw new Error('Columns required: Cell name/key and Timestamp.');

  const byName = new Map(project.cells.map((c) => [c.cellName.toUpperCase(), c.cellKey]));
  const byKey = new Map(project.cells.map((c) => [c.cellKey.toUpperCase(), c.cellKey]));
  const resolve = (s: string) => byKey.get(s.toUpperCase()) ?? byName.get(s.toUpperCase());

  const profiles: HourlyCellProfile[] = [];
  let skipped = 0;
  for (const r of rows) {
    const ck = resolve(String(r[cellI] ?? '').trim());
    const tsRaw = String(r[tsI] ?? '').trim();
    if (!ck || !tsRaw) { skipped++; continue; }
    profiles.push({
      cellKey: ck,
      ts: tsRaw,
      prbDlPct: prbI >= 0 ? num(r[prbI]) : undefined,
      rrcUsers: rrcI >= 0 ? num(r[rrcI]) : undefined,
      sgnbUsers: sgnbI >= 0 ? num(r[sgnbI]) : undefined,
      trafficMb: trafI >= 0 ? num(r[trafI]) : undefined,
      rtwpDbm: rtwpI >= 0 ? num(r[rtwpI]) : undefined,
      dlPowerPct: pwrI >= 0 ? num(r[pwrI]) : undefined,
      codeUtilPct: codeI >= 0 ? num(r[codeI]) : undefined,
    });
  }
  return { profiles, matched: profiles.length, skipped };
}

export async function importAlarmFile(file: File, project: ProjectState): Promise<{ alarms: AlarmRecord[]; matched: number; skipped: number }> {
  const { headers, rows } = await readFirstTable(file);
  const cellI = colIdx(headers, [/cell|object|dn/i]);
  const titleI = colIdx(headers, [/title|alarm|text|desc/i]);
  const sevI = colIdx(headers, [/sev/i]);
  const maintI = colIdx(headers, [/maint/i]);
  if (cellI < 0) throw new Error('Column required: Cell name/key.');

  const byName = new Map(project.cells.map((c) => [c.cellName.toUpperCase(), c.cellKey]));
  const byKey = new Map(project.cells.map((c) => [c.cellKey.toUpperCase(), c.cellKey]));
  const resolve = (s: string) => byKey.get(s.toUpperCase()) ?? byName.get(s.toUpperCase());

  const alarms: AlarmRecord[] = [];
  let skipped = 0;
  for (const r of rows) {
    const ck = resolve(String(r[cellI] ?? '').trim());
    if (!ck) { skipped++; continue; }
    const sevRaw = String(sevI >= 0 ? r[sevI] : 'major').toLowerCase();
    const severity: AlarmRecord['severity'] = sevRaw.includes('crit') ? 'critical' : sevRaw.includes('min') ? 'minor' : sevRaw.includes('warn') ? 'warning' : 'major';
    alarms.push({
      id: uid('alm'),
      cellKey: ck,
      severity,
      title: String(titleI >= 0 ? r[titleI] : 'Active Alarm').trim() || 'Active Alarm',
      startTs: new Date().toISOString(),
      active: true,
      maintenanceFlag: maintI >= 0 ? /^(true|1|yes|maint)/i.test(String(r[maintI] ?? '')) : false,
    });
  }
  return { alarms, matched: alarms.length, skipped };
}
