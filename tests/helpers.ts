import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CONFIG, type RnisConfig } from '../src/config/defaults';
import { commands } from '../src/worker/commands';
import { detectHeaderAndLayout } from '../src/ingest/headerDetector';
import { recogniseSheet } from '../src/learn/recognise';
import { suggestKpiRoles, type CsdbStage, type KpiStage } from '../src/core/pipeline';
import { RNIS_APP_VERSION, RNIS_SCHEMA_VERSION } from '../src/core/project';
import type { ProjectState } from '../src/model/types';

const dir = path.join(import.meta.dirname, 'fixtures');
export const file = (name: string): File => new File([fs.readFileSync(path.join(dir, name))], name);
export const textFile = (name: string, text: string): File => new File([text], name);
export const quiet = () => {};

export function emptyProject(): ProjectState {
  const now = '2026-12-31T00:00:00Z';
  return {
    schemaVersion: RNIS_SCHEMA_VERSION, appVersion: RNIS_APP_VERSION, name: 'T', author: '', created: now, modified: now, isDirty: false, resultsStale: false,
    sites: [], nodes: [], sectors: [], cells: [], relations: [], sources: [], dumps: [], mos: [], paramResolver: [], correlations: [], kpiRawPoints: [], kpiSummaries: [],
    unmatchedKpiRows: [], worstCells: [], problemAreas: [], violations: [], ruleSummaries: [], ruleKpiLinks: [], ruleExceptions: [], geojsonOverlay: null, templates: [], userSynonyms: {}, auditLog: [],
  };
}

export async function csdb(p: ProjectState, f: File, config: RnisConfig = DEFAULT_CONFIG, patch: Partial<CsdbStage> = {}) {
  const [r] = await commands.readTables({ files: [f] }, quiet);
  if (r.error) throw new Error(r.error);
  const d = recogniseSheet(r.tables[0], f.name, config);
  const mapping = Object.fromEntries(d.decisions.filter(x => x.mappedField).map(x => [x.columnIndex, x.mappedField!]));
  const res = await commands.csdbImport({ stages: [{ fileName: f.name, headers: d.headers, dataRows: d.rows, rowIndex: d.rowIndex, firstDataRow: d.firstDataRow, mapping, tech: d.tech, ...patch }], project: p, config }, quiet);
  return { project: res.project, report: res.reports[0], mapping: Object.fromEntries(d.decisions.map(x => [x.header, x.mappedField])) };
}

export async function dump(p: ProjectState, files: File[], config: RnisConfig = DEFAULT_CONFIG) {
  const { metas, errors } = await commands.dumpCensus({ files }, quiet);
  if (errors.length) throw new Error(errors.join('; '));
  return (await commands.dumpImport({ files, metas, classes: [...new Set(metas.flatMap(m => m.classes.map(c => c.className)))], project: p, config }, quiet)).project;
}

export async function kpi(p: ProjectState, f: File, config: RnisConfig = DEFAULT_CONFIG, patch: Partial<KpiStage> = {}) {
  const [r] = await commands.readTables({ files: [f] }, quiet);
  const d = detectHeaderAndLayout(r.tables[0].rows, f.name, r.tables[0].sheetName);
  const res = await commands.kpiImport({ stages: [{ fileName: f.name, headers: d.headers, dataRows: d.dataRows, firstDataRow: d.headerRowIndex + d.multiRowCount + 1, roles: suggestKpiRoles(d.headers, d.dataRows, config.kpiCatalog), percentScale: '0-100', timeZone: config.defaultTimeZone, dateOrder: 'auto', tech: 'Mixed', ...patch }], project: p, config }, quiet);
  return { project: res.project, report: res.reports[0] };
}
export const analyse = (project: ProjectState, config: RnisConfig = DEFAULT_CONFIG) => commands.analyse({ project, config }, quiet);
export const rules = (p: ProjectState, id: string) => p.violations.filter(v => v.ruleId === id && !v.excepted);
export const bucket = (p: ProjectState, b: string) => p.correlations.filter(c => c.bucket === b).length;
