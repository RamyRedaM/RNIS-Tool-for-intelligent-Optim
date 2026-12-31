import type { RnisConfig } from '../config/defaults';
import { importCsdb, importDump, importKpi, runAnalysis, type CsdbStage, type KpiStage, type Progress } from '../core/pipeline';
import { streamDump } from '../dump/openDump';
import { RamlCensus, RamlLoader } from '../dump/nokiaRaml';
import { parseCsvBytes, type ParsedTable } from '../ingest/csv';
import { readXlsxBytes } from '../ingest/xlsxCodec';
import { exportKmzBytes, type KmlExportOptions } from '../export/kmlExporter';
import { packProject } from '../core/project';
import { runSonFunction } from '../son/solvers';
import type { DumpMetadata, ManagedObject, ProjectState, SonFunctionId } from '../model/types';

/** All heavy work, callable from the worker or, as a fallback, on the page. */
export const commands = {
  async readTables({ files }: { files: File[] }, progress: Progress): Promise<{ fileName: string; tables: ParsedTable[]; error?: string }[]> {
    const out: { fileName: string; tables: ParsedTable[]; error?: string }[] = [];
    for (const [i, f] of files.entries()) {
      progress(i, files.length, `Opening ${f.name}`);
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        if (!bytes.length) throw new Error('The file is empty.');
        const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
        if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('This is the old binary Excel format. Save it as .xlsx or .csv and try again.');
        if (/\.xlsb$/i.test(f.name)) throw new Error('The .xlsb format is not supported. Save it as .xlsx or .csv and try again.');
        const tables = (zip ? readXlsxBytes(bytes, f.name) : [parseCsvBytes(bytes, 'CSV')]).filter(t => t.rows.length > 1);
        if (!tables.length) throw new Error('No table with data rows was found.');
        out.push({ fileName: f.name, tables });
      } catch (e) { out.push({ fileName: f.name, tables: [], error: (e as Error).message }); }
    }
    return out;
  },

  async dumpCensus({ files }: { files: File[] }, progress: Progress): Promise<{ metas: DumpMetadata[]; errors: string[] }> {
    const metas: DumpMetadata[] = [], errors: string[] = [];
    for (const f of files) {
      try {
        await streamDump(f, {
          open(name) { const c = new RamlCensus(files.length > 1 || name !== f.name ? `${f.name === name ? '' : `${f.name} / `}${name}` : name); return { push: (t) => c.push(t), close: () => { metas.push(c.finish()); } }; },
          progress: (r, t) => progress(r, t, `Scanning ${f.name}`),
        });
      } catch (e) { errors.push(`${f.name}: ${(e as Error).message}`); }
    }
    return { metas, errors };
  },

  async dumpImport({ files, metas, classes, project, config }: { files: File[]; metas: DumpMetadata[]; classes: string[]; project: ProjectState; config: RnisConfig }, progress: Progress): Promise<{ project: ProjectState; loaded: number }> {
    const selected = new Set(classes);
    const mos: ManagedObject[] = [];
    let i = 0;
    for (const f of files) {
      await streamDump(f, {
        open() {
          const l = new RamlLoader(metas[i++]?.dumpId ?? `dump_${i}`, selected);
          return { push: (t) => l.push(t), close: () => { for (const m of l.finish().mos) mos.push(m); } };
        },
        progress: (r, t) => progress(r, t, `Loading ${f.name}`),
      });
    }
    const marked = metas.map(d => ({ ...d, classes: d.classes.map(c => ({ ...c, loaded: selected.has(c.className) })) }));
    return { project: importDump(project, mos, marked, config, progress), loaded: mos.length };
  },

  async csdbImport({ stages, project, config }: { stages: CsdbStage[]; project: ProjectState; config: RnisConfig }, progress: Progress) {
    let p = project;
    const reports = [];
    for (const s of stages) { const r = importCsdb(p, s, config, progress); p = r.project; reports.push({ fileName: s.fileName, ...r.report }); }
    return { project: p, reports };
  },

  async kpiImport({ stages, project, config }: { stages: KpiStage[]; project: ProjectState; config: RnisConfig }, progress: Progress) {
    let p = project;
    const reports = [];
    for (const s of stages) { const r = importKpi(p, s, config, progress); p = r.project; reports.push({ fileName: s.fileName, ...r.report }); }
    return { project: p, reports };
  },

  async analyse({ project, config }: { project: ProjectState; config: RnisConfig }, progress: Progress) { return runAnalysis(project, config, progress); },

  async kmz({ project, config, options }: { project: ProjectState; config: RnisConfig; options: KmlExportOptions }, progress: Progress) {
    progress(0, 1, 'Building the Google Earth file');
    return exportKmzBytes(project, options, config.kpiCatalog);
  },

  async saveProject({ project, config, mode, password }: { project: ProjectState; config: RnisConfig; mode: 'full' | 'lite'; password?: string }, progress: Progress) {
    progress(0, 1, 'Packing the project');
    return packProject(project, config, { mode, password });
  },

  async runSon({ project, functionId, policy, config }: { project: ProjectState; functionId: SonFunctionId; policy: Record<string, string | number | boolean>; config: RnisConfig }, progress: Progress) {
    progress(0, 2, `Running SON: ${functionId}`);
    const result = runSonFunction(project, functionId, policy, config);
    progress(2, 2, 'Optimization complete');
    return result;
  },
};

export type Commands = typeof commands;
