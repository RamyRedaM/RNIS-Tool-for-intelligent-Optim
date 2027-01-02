import type { RnisConfig } from '../config/defaults';
import { unpivotWideRows } from '../core/pipeline';
import type { ParsedTable } from '../ingest/csv';
import { detectHeaderAndLayout } from '../ingest/headerDetector';
import type { ProjectState, Tech } from '../model/types';
import { detectTech, learnSchema, prepareTable, profileColumn, type ColumnMappingDecision } from './learner';

/** One sheet of a site database, read and understood. The import screen and the tests use the same function. */
export interface RecognisedSheet {
  headers: string[];
  rows: string[][];
  rowIndex?: number[];
  firstDataRow: number;
  decisions: ColumnMappingDecision[];
  tech: Tech | 'Mixed';
  wide: boolean;
  canWide: boolean;
  /** Plain sentences about what was recognised and converted. */
  notes: string[];
}

const IDENTITY = ['siteCode', 'cellName', 'mrbtsId', 'enbId', 'gnbId', 'wbtsId', 'localCellId', 'eci'];

export function recogniseSheet(
  table: ParsedTable, fileName: string, config: RnisConfig, memory: Pick<ProjectState, 'userSynonyms' | 'templates'> = { userSynonyms: {}, templates: [] },
  choice: { wide?: boolean | null; tech?: Tech | 'Mixed' } = {},
): RecognisedSheet {
  const det = detectHeaderAndLayout(table.rows, fileName, table.sheetName);
  const pivot = det.noHeader ? null : unpivotWideRows(det.headers, det.dataRows);
  const wide = Boolean(pivot) && choice.wide !== false;
  const prep = prepareTable(wide ? pivot!.headers : det.headers, wide ? pivot!.rows : det.dataRows);
  const tech = choice.tech ?? detectTech(prep.headers, prep.headers.map((h, i) => profileColumn(i, h, prep.rows)), `${fileName} ${table.sheetName}`);
  const res = learnSchema(prep.headers, prep.rows, { tech, synonyms: config.synonyms, userSynonyms: memory.userSynonyms, countryBounds: config.countryBounds, templates: memory.templates });
  const n = (x: number) => x.toLocaleString('en-US');
  const notes = [
    wide ? `${n(prep.rows.length)} cell rows built from ${n(det.dataRows.length)} site rows, header in row ${det.headerRowIndex + 1}.`
      : det.noHeader ? `${n(prep.rows.length)} data rows. The file has no header row, so the columns were recognised by their contents.` : `${n(prep.rows.length)} data rows, header in row ${det.headerRowIndex + 1}.`,
    ...(res.matchedTemplate ? [`Template "${res.matchedTemplate.name}" applied (${res.templateMatchType}).`] : []), ...prep.notes, ...res.notes,
  ];
  return { headers: prep.headers, rows: prep.rows, rowIndex: wide ? pivot!.rowIndex : undefined, firstDataRow: det.headerRowIndex + det.multiRowCount + 1, decisions: res.decisions, tech: choice.tech ?? res.matchedTemplate?.tech ?? tech, wide, canWide: Boolean(pivot), notes };
}

/** Sheets of one workbook that hold cells or sites. Lists, legends and summaries are left out. */
export function usefulSheets(tables: ParsedTable[], read: (sheet: number) => RecognisedSheet): { sheet: number; data: RecognisedSheet }[] {
  const all = tables.map((_, sheet) => ({ sheet, data: read(sheet) }));
  const fields = (r: RecognisedSheet) => new Set(r.decisions.map(d => d.mappedField).filter(Boolean));
  const size = (r: RecognisedSheet) => fields(r).size;
  const best = all.reduce((a, b) => (size(b.data) > size(a.data) ? b : a));
  const good = all.filter(x => { const f = fields(x.data); return f.size >= 5 && f.size >= size(best.data) * 0.5 && x.data.rows.length > 0 && IDENTITY.some(k => f.has(k)); });
  return good.length ? good : [best];
}
