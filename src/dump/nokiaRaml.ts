import { StreamingXmlTokenizer } from './xmlTokenizer';
import type { ManagedObject, DumpCensusClass, DumpMetadata, Issue, ParamMappingEntry, Cell, Relation } from '../model/types';
import { DEFAULT_CONFIG, DEFAULT_PARAM_DICTIONARY_NOKIA, type ParamDictCandidate, type ParamDictEntry, type RnisConfig } from '../config/defaults';
import { uid, safeSet, createSafeDict, isSafeKey } from '../core/security';
import { earfcnToFreqMHz, nrArfcnCandidateBands, nrArfcnToFreqMHz, gscnToFreqMHz, zczcToNcs } from '../model/bands';
import { computeEci, computeNciString, computeUtranCellId, normalizeState } from '../model/identifiers';

/**
 * Nokia RAML 2.0 / 2.1 two-pass streaming parser, DN hierarchy parser,
 * DN reference resolver, Parameter Resolver, and VendorAdapter contract (Section 10).
 */

export interface VendorAdapter {
  id: 'nokia' | 'ericsson' | 'huawei' | 'zte';
  formats: string[];
  detect(firstBytes: Uint8Array, fileName: string): { confidence: number; format: string };
}

export const nokiaVendorAdapter: VendorAdapter = {
  id: 'nokia',
  formats: ['RAML 2.0', 'RAML 2.1'],
  detect(firstBytes, fileName) {
    const head = new TextDecoder('utf-8', { fatal: false }).decode(firstBytes.subarray(0, 1024));
    if (/<raml\b/i.test(head) || /raml2[01]\.xsd/i.test(head) || /managedObject\s+class="/i.test(head)) {
      return { confidence: 0.98, format: /2\.1/.test(head) ? 'RAML 2.1' : 'RAML 2.0' };
    }
    if (/nokia|raml|mrbts|lncel/i.test(fileName)) return { confidence: 0.65, format: 'RAML 2.0' };
    return { confidence: 0, format: 'unknown' };
  },
};

export function shortClassName(fullClass: string): string {
  const parts = fullClass.split(':');
  return parts[parts.length - 1].trim();
}

export function classifyObjectClass(shortName: string): DumpCensusClass['category'] {
  const c = shortName.toUpperCase();
  if (/^(MRBTS|EQM|APEQM|CABINET|SMOD|BBMOD|RMOD|ANTL|ALD|RETU|MNL|LCELL|CHANNELGROUP|CHANNEL|TNL)/.test(c)) return 'common';
  if (/^(LNBTS|LNCEL|SIB|LNADJ|LNREL|IRFIM|LNHOIF|UFFIM|LNHOW|GFIM|LNHOG|REDRT|CAREL|MODPR|MOPR)/.test(c)) return '4G';
  if (/^(NRBTS|NRCELL|NRDU|NRREL|TA|TRACKINGAREA|NRHOIF|NRPLMN)/.test(c)) return '5G';
  if (/^(RNC|WBTS|WCEL|ADJS|ADJI|ADJG|ADJL|HOPS|HOPI|FMCS|FMCI|WNBTS|WNCEL)/.test(c)) return '3G';
  return 'other';
}

export function parseDistName(dn: string): Record<string, string> {
  const out: Record<string, string> = createSafeDict();
  for (const part of dn.split('/')) {
    const dash = part.indexOf('-');
    if (dash > 0) {
      const k = part.slice(0, dash);
      const v = part.slice(dash + 1);
      safeSet(out, k, v);
    }
  }
  return out;
}

export function parentDistName(dn: string): string {
  const idx = dn.lastIndexOf('/');
  return idx > 0 ? dn.slice(0, idx) : '';
}

/** Pass 1: counts objects per class, versions, cmData type and date. Feed it text in chunks of any size. */
export class RamlCensus {
  private classCounts = new Map<string, { fullClass: string; count: number; versions: Set<string> }>();
  private swVersions = new Set<string>();
  private malformedOffsets: number[] = [];
  private warnings: Issue[] = [];
  private cmDataType = 'actual';
  private dateTime = '';
  private ramlVersion = '2.0';
  private sawRaml = false;
  private totalObjects = 0;
  private chars = 0;
  private tok: StreamingXmlTokenizer;

  constructor(private fileName: string) {
    this.tok = new StreamingXmlTokenizer((ev) => {
      if (ev.type === 'malformed') {
        this.malformedOffsets.push(ev.offset);
        if (this.warnings.length < 200) this.warnings.push({ severity: 'warn', code: 'XML_MALFORMED', message: `Recovered from malformed XML near character ${ev.offset}.`, source: { file: fileName, byteOffset: ev.offset } });
        return;
      }
      if ((ev.type !== 'open' && ev.type !== 'self') || !ev.attrs) return;
      if (ev.name === 'raml') { this.sawRaml = true; this.ramlVersion = ev.attrs.version || '2.0'; }
      else if (ev.name === 'cmData') {
        this.cmDataType = ev.attrs.type || 'actual';
        if (this.cmDataType.toLowerCase() !== 'actual') {
          this.warnings.push({ severity: 'warn', code: 'RAML_PLAN_FILE', message: `cmData type is "${this.cmDataType}" (expected "actual"). This looks like a plan file, not live network data.`, source: { file: fileName } });
        }
      } else if (ev.name === 'log' && ev.attrs.dateTime) this.dateTime = ev.attrs.dateTime;
      else if (ev.name === 'managedObject') {
        this.totalObjects++;
        const fullClass = ev.attrs.class || 'UNKNOWN';
        const short = shortClassName(fullClass);
        const version = ev.attrs.version || '';
        if (version) this.swVersions.add(version);
        let entry = this.classCounts.get(short);
        if (!entry) { entry = { fullClass, count: 0, versions: new Set() }; this.classCounts.set(short, entry); }
        entry.count++;
        if (version) entry.versions.add(version);
      }
    });
  }

  push(chunk: string): void { this.chars += chunk.length; this.tok.push(chunk); }

  finish(byteSize?: number): DumpMetadata {
    this.tok.end();
    if (this.totalObjects === 0) {
      this.warnings.push({ severity: 'error', code: 'RAML_EMPTY', message: this.sawRaml ? 'The file is RAML but contains no managed objects.' : 'This is not a Nokia RAML export: no managedObject elements were found.', source: { file: this.fileName } });
    }
    return {
      dumpId: uid('dump'), fileName: this.fileName, vendor: 'nokia', format: `RAML ${this.ramlVersion}`,
      cmDataType: this.cmDataType, dateTime: this.dateTime, swVersions: [...this.swVersions], byteSize: byteSize ?? this.chars,
      classes: [...this.classCounts.entries()].map(([className, info]) => ({
        className, fullClass: info.fullClass, count: info.count, loaded: false, versions: [...info.versions], category: classifyObjectClass(className),
      })).sort((x, y) => y.count - x.count),
      totalObjects: this.totalObjects, malformedOffsets: this.malformedOffsets, warnings: this.warnings,
    };
  }
}

/** Pass 2: collects the selected classes as ManagedObjects. */
export class RamlLoader {
  mos: ManagedObject[] = [];
  malformedOffsets: number[] = [];
  private mo: ManagedObject | null = null;
  private param: string | null = null;
  private list: string | null = null;
  private item: Record<string, string> | null = null;
  private text = '';
  private tok: StreamingXmlTokenizer;

  constructor(dumpId: string, selected?: Set<string>) {
    const resetInner = () => { this.param = null; this.list = null; this.item = null; this.text = ''; };
    const setValue = (name: string, val: string) => {
      if (!this.mo) return;
      if (this.item) safeSet(this.item, name, val);
      else if (this.list) { const o: Record<string, string> = createSafeDict(); safeSet(o, name, val); this.mo.lists[this.list].push(o); }
      else safeSet(this.mo.params, name, val);
    };
    this.tok = new StreamingXmlTokenizer((ev) => {
      if (ev.type === 'malformed') { this.malformedOffsets.push(ev.offset); return; }
      if (ev.type === 'text') { if (this.param !== null) this.text += ev.text || ''; return; }
      const self = ev.type === 'self';
      if (ev.type === 'open' || self) {
        if (ev.name === 'managedObject') {
          // A damaged object must never leak its open list or parameter into the next one
          resetInner();
          this.mo = null;
          const fullClass = ev.attrs?.class || 'UNKNOWN';
          const short = shortClassName(fullClass);
          if (selected && !selected.has(short) && !selected.has(fullClass)) return;
          const dn = ev.attrs?.distName || '';
          const mo: ManagedObject = { class: short, fullClass, version: ev.attrs?.version || '', dn, parentDn: parentDistName(dn), params: createSafeDict(), lists: createSafeDict(), dumpId };
          if (self) this.mos.push(mo); else this.mo = mo;
        } else if (!this.mo) return;
        else if (ev.name === 'list' && ev.attrs?.name && isSafeKey(ev.attrs.name)) {
          if (!this.mo.lists[ev.attrs.name]) this.mo.lists[ev.attrs.name] = [];
          // <list name="x"/> is empty. It must not capture the parameters that follow it.
          if (!self) this.list = ev.attrs.name;
        } else if (ev.name === 'item' && this.list) {
          if (self) this.mo.lists[this.list].push(createSafeDict()); else this.item = createSafeDict();
        } else if (ev.name === 'p') {
          if (self) setValue(ev.attrs?.name || '_val', '');
          else { this.param = ev.attrs?.name || '_val'; this.text = ''; }
        }
        return;
      }
      // close
      if (ev.name === 'p' && this.param !== null) { setValue(this.param, this.text.trim()); this.param = null; this.text = ''; }
      else if (ev.name === 'item' && this.mo && this.list && this.item) { this.mo.lists[this.list].push(this.item); this.item = null; }
      else if (ev.name === 'list') { this.list = null; this.item = null; }
      else if (ev.name === 'managedObject' && this.mo) { this.mos.push(this.mo); this.mo = null; resetInner(); }
    });
  }

  push(chunk: string): void { this.tok.push(chunk); }
  finish(): { mos: ManagedObject[]; malformedOffsets: number[] } { this.tok.end(); return { mos: this.mos, malformedOffsets: this.malformedOffsets }; }
}

/** Convenience wrappers for text already in memory. */
export function runRamlCensus(xmlText: string, fileName: string, byteSize: number, chunkSize = 4 * 1024 * 1024): DumpMetadata {
  const c = new RamlCensus(fileName);
  for (let i = 0; i < xmlText.length; i += chunkSize) c.push(xmlText.slice(i, i + chunkSize));
  return c.finish(byteSize);
}

export function loadRamlObjects(xmlText: string, dumpId: string, selectedClasses?: Set<string>, chunkSize = 4 * 1024 * 1024): { mos: ManagedObject[]; malformedOffsets: number[] } {
  const l = new RamlLoader(dumpId, selectedClasses);
  for (let i = 0; i < xmlText.length; i += chunkSize) l.push(xmlText.slice(i, i + chunkSize));
  return l.finish();
}

/** Merge dumps by DN. The newest dump date wins, whatever order the files were imported in. */
export function mergeManagedObjects(
  existing: ManagedObject[],
  incoming: ManagedObject[],
  dumpDates: Record<string, string> = {}
): { merged: ManagedObject[]; conflicts: Issue[] } {
  const byDn = new Map<string, ManagedObject>();
  const conflicts: Issue[] = [];
  for (const mo of existing) byDn.set(mo.dn, mo);
  for (const mo of incoming) {
    const prev = byDn.get(mo.dn);
    const prevTs = prev ? Date.parse(dumpDates[prev.dumpId] || '') : NaN;
    const newTs = Date.parse(dumpDates[mo.dumpId] || '');
    const incomingWins = !prev || !(prevTs > newTs);
    if (prev) {
      const changedKeys = Object.keys(mo.params).filter(k => prev.params[k] !== undefined && prev.params[k] !== mo.params[k]);
      if (changedKeys.length > 0 && conflicts.length < 1000) {
        conflicts.push({
          severity: 'info',
          code: 'MO_DN_OVERRIDE',
          message: `${mo.dn}: ${changedKeys.length} parameter(s) differ between dumps (${changedKeys.slice(0, 4).join(', ')}). Kept the ${incomingWins ? 'newly imported' : 'already loaded, newer'} values.`,
          source: { file: mo.dumpId, path: mo.dn },
        });
      }
    }
    if (incomingWins) byDn.set(mo.dn, mo);
  }
  return { merged: [...byDn.values()], conflicts };
}

/** Resolve Parameter Dictionary coverage and sample values across loaded MOs */
export function buildParamResolver(mos: ManagedObject[], dict: ParamDictEntry[] = DEFAULT_PARAM_DICTIONARY_NOKIA): ParamMappingEntry[] {
  const byClass = new Map<string, ManagedObject[]>();
  for (const mo of mos) {
    const arr = byClass.get(mo.class) || [];
    arr.push(mo);
    byClass.set(mo.class, arr);
  }

  return dict.map((entry) => {
    let bestCand = entry.candidates[0];
    let bestCoverage = -1;
    let bestTotal = 0;
    let sampleRaw: string[] = [];
    let sampleConverted: string[] = [];
    let plausible = true;

    for (const c of entry.candidates) {
      const classMos = byClass.get(c.class) || [];
      const withVal = classMos.filter(m => m.params[c.param] !== undefined && m.params[c.param] !== '');
      if (withVal.length > bestCoverage) {
        bestCoverage = withVal.length;
        bestTotal = classMos.length;
        bestCand = c;
        sampleRaw = withVal.slice(0, 3).map(m => m.params[c.param]);
        sampleConverted = sampleRaw.map(r => String(convertRaw(r, c) ?? r));
        if (entry.plausibleMin !== undefined && entry.plausibleMax !== undefined && sampleConverted.length > 0) {
          plausible = sampleConverted.every(v => {
            const n = Number(v);
            return !Number.isFinite(n) || (n >= entry.plausibleMin! && n <= entry.plausibleMax!);
          });
        }
      }
    }

    return {
      field: entry.field,
      selectedClass: bestCand.class,
      selectedParam: bestCand.param,
      scale: bestCand.scale,
      offset: bestCand.offset,
      confidence: entry.userVerified ? 'A' : bestCand.confidence,
      userVerified: entry.userVerified,
      note: bestCand.note,
      coverageCount: Math.max(0, bestCoverage),
      totalCells: bestTotal,
      sampleRaw,
      sampleConverted,
      plausible,
    };
  });
}

/** Raw dump value to engineering value, using the editable dictionary entry. */
export function convertRaw(raw: string | undefined, c: ParamDictCandidate): number | string | null {
  if (raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return c.enumMap?.[raw] ?? raw;
  if (c.enumMap && raw in c.enumMap) { const e = Number(c.enumMap[raw]); return Number.isFinite(e) ? e : c.enumMap[raw]; }
  // 14 is the usual code for 1.4 MHz and is not a real bandwidth in MHz
  if (c.engineeringUpTo !== undefined && n <= c.engineeringUpTo && !(n === 14 && /chbw/i.test(c.param))) return n;
  // RSRP thresholds: a negative raw value is already in dBm
  if (c.offset < 0 && n < 0) return n;
  return Number((n * c.scale + c.offset).toFixed(3));
}

/**
 * Extract canonical dump cells and relations. Every radio parameter goes through the editable dictionary,
 * so changing a class, name, scale or offset in Settings changes the result.
 */
export function extractDumpEntities(mos: ManagedObject[], dict: ParamDictEntry[] = DEFAULT_PARAM_DICTIONARY_NOKIA, config: RnisConfig = DEFAULT_CONFIG): { dumpCells: Cell[]; dumpRelations: Relation[] } {
  const byDn = new Map<string, ManagedObject>();
  const childrenByParent = new Map<string, ManagedObject[]>();
  for (const mo of mos) {
    byDn.set(mo.dn, mo);
    const list = childrenByParent.get(mo.parentDn);
    if (list) list.push(mo); else childrenByParent.set(mo.parentDn, [mo]);
  }
  const entry = new Map(dict.map(d => [d.field, d]));

  const num = (v?: string): number | null => {
    if (v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  /** First dictionary candidate with a value, searched on the object itself, its children, then linked objects. */
  const get = (field: string, scope: ManagedObject[]): number | string | null => {
    for (const c of entry.get(field)?.candidates ?? []) {
      for (const m of scope) {
        if (m.class !== c.class) continue;
        const raw = m.params[c.param] ?? m.params[Object.keys(m.params).find(k => k.toLowerCase() === c.param.toLowerCase()) ?? ''];
        if (raw === undefined || raw === '') continue;
        // Some values are stored in another object and referenced by its DN
        if (/DN$/.test(c.param) || raw.startsWith('PLMN-')) {
          const target = byDn.get(raw);
          const v = target && (target.params.fiveGsTac || target.params.trackingAreaId || target.params.tac);
          if (v) return convertRaw(v, { ...c, scale: 1, offset: 0 });
          continue;
        }
        return convertRaw(raw, c);
      }
    }
    return null;
  };
  const getNum = (f: string, s: ManagedObject[]): number | null => { const v = get(f, s); return typeof v === 'number' ? v : null; };
  const getStr = (f: string, s: ManagedObject[]): string | null => { const v = get(f, s); return v === null ? null : String(v); };

  // NR cell groups are linked to cells by a DN on the cell or by a list on the group
  const groupByCell = new Map<string, ManagedObject>();
  for (const g of mos) {
    if (g.class !== 'NRCELLGRP') continue;
    for (const it of g.lists.nrCellList ?? []) {
      const id = Object.values(it)[0];
      if (id) groupByCell.set(id.startsWith('PLMN-') ? id : `${g.parentDn}/NRCELL-${id}`, g);
    }
  }

  const base = (over: Partial<Cell> & Pick<Cell, 'cellKey' | 'nodeKey' | 'tech' | 'cellName' | 'localCellId' | 'band' | 'adminState' | 'provenance'>): Cell => ({
    siteKey: '', sectorKey: '', carrierLabel: over.band, operState: 'Unknown', plmnList: [], azimuthDeg: null, isOmni: false, isIndoor: false,
    beamwidthDeg: 65, mechTiltDeg: null, elecTiltDeg: null, totalTiltDeg: null, heightAglM: null, antennaModel: '', siteCode: '', lat: null, lon: null,
    cluster: '', region: '', city: '', siteType: 'macro', source: 'dump', ...over,
  });

  const dumpCells: Cell[] = [];
  const dumpRelations: Relation[] = [];
  const keyByDn = new Map<string, string>();
  const lnadjl = new Map<string, ManagedObject>(); // `${lnbtsDn}|enb:lcr`

  for (const mo of mos) {
    const parts = parseDistName(mo.dn);
    const prov = { dump: { file: mo.dumpId, path: mo.dn, importVersion: 1 } };
    const oper = /^(disabled|0)$/i.test(mo.params.operationalState ?? '') ? 'Disabled' : /^(enabled|1)$/i.test(mo.params.operationalState ?? '') ? 'Enabled' : 'Unknown';

    if (mo.class === 'LNCEL') {
      const scope = [mo, ...(childrenByParent.get(mo.dn) ?? [])];
      const isTdd = scope.some(c => c.class === 'LNCEL_TDD');
      const mrbtsId = parts.MRBTS || '';
      const enbId = parts.LNBTS || mrbtsId;
      const lcrId = getStr('lte.localCellId', scope) ?? parts.LNCEL ?? '';
      const earfcnDl = getNum('lte.earfcnDl', scope);
      const bandInfo = earfcnDl !== null ? earfcnToFreqMHz(earfcnDl, config.bands.lte) : null;
      const zczc = getNum('lte.zczc', scope);
      const hs = scope.map(s => s.params.prachHsFlag).find(v => v !== undefined);
      const eci = enbId && lcrId ? computeEci(enbId, lcrId) : NaN;
      const cellKey = `4G:${mrbtsId || enbId}:${lcrId}`;
      keyByDn.set(mo.dn, cellKey);
      const ports = scope.map(s => num(s.params.antennaPorts)).find(v => v !== null) ?? null;
      const range = num(mo.params.cellRange);
      dumpCells.push(base({
        cellKey, nodeKey: `NODE:${mrbtsId || enbId}`, tech: '4G', cellName: mo.params.cellName || mo.params.name || `LNCEL_${mrbtsId}_${lcrId}`, localCellId: lcrId,
        band: bandInfo?.band ?? 'Unknown', adminState: normalizeState(mo.params.administrativeState), operState: oper, mrbtsId, provenance: prov,
        lte: {
          eci: Number.isFinite(eci) ? String(eci) : undefined, enbId,
          pci: getNum('lte.pci', scope), earfcnDl, dlFreqMHz: bandInfo?.freqMHz ?? null, duplex: isTdd ? 'TDD' : 'FDD',
          dlBwMHz: getNum('lte.dlBwMHz', scope), tac: getStr('lte.tac', scope), rsi: getNum('lte.rsi', scope),
          zczc, ncs: zczc !== null ? zczcToNcs(zczc, 839) : null, highSpeedFlag: hs === undefined ? null : /^(true|1)$/i.test(hs),
          prachConfigIndex: getNum('lte.prachConfigIndex', scope), prachFreqOffset: getNum('lte.prachFreqOffset', scope), antennaPorts: ports,
          pMaxDbm: getNum('lte.pMaxDbm', scope), tddConfig: getNum('lte.tddConfig', scope), tddSpecialSf: getNum('lte.tddSpecialSf', scope),
          deltaSs: getNum('lte.deltaSs', scope), a1ThresholdDbm: getNum('lte.a1ThresholdDbm', scope), a2ThresholdDbm: getNum('lte.a2ThresholdDbm', scope),
          a3OffsetDb: getNum('lte.a3OffsetDb', scope), hysA3Db: getNum('lte.hysA3Db', scope), a3TttMs: getNum('lte.a3TttMs', scope),
          a5Threshold1Dbm: getNum('lte.a5Threshold1Dbm', scope), a5Threshold2Dbm: getNum('lte.a5Threshold2Dbm', scope),
          blindRedirThresholdDbm: getNum('lte.blindRedirThresholdDbm', scope), qRxLevMinDbm: getNum('lte.qRxLevMinDbm', scope),
          plannedRadiusKm: range !== null ? range / 1000 : null,
          anrActive: mo.params.anrActive === undefined ? null : /^(true|1)$/i.test(mo.params.anrActive),
        },
      }));
    } else if (mo.class === 'NRCELL') {
      const parent = byDn.get(mo.parentDn);
      const grp = (mo.params.nrCellGrpDN ? byDn.get(mo.params.nrCellGrpDN) : undefined) ?? groupByCell.get(mo.dn);
      const scope = [mo, ...(childrenByParent.get(mo.dn) ?? []), ...(grp ? [grp] : [])];
      const mrbtsId = parts.MRBTS || '';
      const gnbId = parent?.params.gNbId || parent?.params.gNBId || parts.NRBTS || mrbtsId;
      const lcrId = mo.params.lcrId || parts.NRCELL || '';
      const arfcnDl = getNum('nr.arfcnDl', scope);
      const gscnRaw = getNum('nr.gscn', scope);
      // 0, 1, -1 or text means "automatic": the SSB position is then unknown, so rules must not assume one
      const gscnAuto = mo.params.gscn !== undefined && (gscnRaw === null || gscnRaw < 2);
      const gscn = gscnAuto ? null : gscnRaw;
      const gInfo = gscn !== null ? gscnToFreqMHz(gscn) : null;
      const gnbLen = num(parent?.params.gNbIdLength ?? parent?.params.gNBIdLength);
      const seqLen = num(mo.params.prachSeqLength);
      const zczc = getNum('nr.zczc', scope);
      const cand = arfcnDl !== null ? nrArfcnCandidateBands(arfcnDl, config.bands.nr) : [];
      const band = mo.params.freqBand ? `n${mo.params.freqBand.replace(/^n/i, '')}` : cand.length ? cand.map(b => b.band).join('/') : 'Unknown';
      const cellKey = `5G:${mrbtsId || gnbId}:${lcrId}`;
      keyByDn.set(mo.dn, cellKey);
      const dep = (mo.params.deployment ?? '').toUpperCase();
      dumpCells.push(base({
        cellKey, nodeKey: `NODE:${mrbtsId || gnbId}`, tech: '5G', cellName: mo.params.cellName || mo.params.name || `NRCELL_${mrbtsId}_${lcrId}`, localCellId: lcrId,
        band, adminState: normalizeState(mo.params.administrativeState), operState: oper, mrbtsId, provenance: prov,
        nr: {
          nci: gnbLen !== null && /^\d+$/.test(gnbId) && /^\d+$/.test(lcrId) ? computeNciString(gnbId, gnbLen, lcrId) || undefined : undefined,
          gnbId, gnbIdLength: gnbLen, pci: getNum('nr.pci', scope), arfcnDl, dlFreqMHz: arfcnDl !== null ? nrArfcnToFreqMHz(arfcnDl) : null,
          ssbArfcn: gInfo?.ssbArfcn ?? num(mo.params.ssbArfcn), gscn, gscnAuto, scsKHz: num(mo.params.scs), ssbScsKHz: num(mo.params.ssbScs),
          duplex: cand[0]?.duplex, bwMHz: getNum('nr.bwMHz', scope), tac: getStr('nr.tac', scope), rsi: getNum('nr.rsi', scope),
          prachSeqLength: seqLen === 839 || seqLen === 139 ? seqLen : null, zczc, ncs: zczc !== null && (seqLen === 839 || seqLen === 139) ? zczcToNcs(zczc, seqLen) : null,
          prachConfigIndex: getNum('nr.prachConfigIndex', scope), msg1FreqStart: getNum('nr.msg1FreqStart', scope), ssbPeriodMs: getNum('nr.ssbPeriodMs', scope),
          ssbCount: num(grp?.params.numberOfTransmittedSsBlocks ?? mo.params.ssbCount), tddPattern: mo.params.tddPattern || null, frameOffset: num(mo.params.frameOffset),
          deployment: dep === 'SA' ? 'SA' : dep === 'NSA' ? 'NSA' : dep === 'BOTH' ? 'both' : undefined, pMaxDbm: getNum('nr.pMaxDbm', scope),
        },
      }));
    } else if (mo.class === 'WCEL') {
      const rncId = parts.RNC || '';
      const wbtsId = parts.WBTS || '';
      const cid = mo.params.CId || parts.WCEL || '';
      const uarfcnDl = getNum('umts.uarfcnDl', [mo]);
      const uid3 = rncId && cid ? computeUtranCellId(rncId, cid) : NaN;
      const cellKey = `3G:${wbtsId}:${cid}`;
      keyByDn.set(mo.dn, cellKey);
      dumpCells.push(base({
        cellKey, nodeKey: `NODE:WBTS_${wbtsId}`, tech: '3G', cellName: mo.params.name || mo.params.cellName || `WCEL_${wbtsId}_${cid}`, localCellId: cid,
        band: config.bands.umts.find(b => uarfcnDl !== null && uarfcnDl >= b.uarfcnDlMin && uarfcnDl <= b.uarfcnDlMax)?.band ?? 'Unknown',
        adminState: normalizeState(mo.params.AdminCellState ?? mo.params.administrativeState), wbtsId, provenance: prov,
        umts: {
          cid, rncId, utranCellId: Number.isFinite(uid3) ? String(uid3) : undefined, psc: getNum('umts.psc', [mo]), uarfcnDl, lac: getStr('umts.lac', [mo]),
          rac: mo.params.RAC || null, sac: mo.params.SAC || null, cpichDbm: num(mo.params.PtxPrimaryCPICH) !== null ? Number(mo.params.PtxPrimaryCPICH) * 0.1 : null,
          intraNbrCount: (childrenByParent.get(mo.dn) ?? []).some(c => c.class === 'ADJS') ? (childrenByParent.get(mo.dn) ?? []).filter(c => c.class === 'ADJS').length : null,
        },
      }));
    } else if (mo.class === 'LNADJL') {
      const enb = byDn.get(mo.parentDn)?.params.adjEnbId ?? mo.params.ecgiAdjEnbId;
      const lcr = mo.params.ecgiLcrId ?? mo.params.lcrId;
      if (enb && lcr) lnadjl.set(`${mo.dn.split('/LNADJ-')[0]}|${enb}:${lcr}`, mo);
    }
  }

  // Resolve neighbour targets to real cells
  const idx = new Map<string, string>();
  for (const c of dumpCells) {
    if (c.lte?.enbId) idx.set(`4G|${c.lte.enbId}:${c.localCellId}`, c.cellKey);
    if (c.nr?.gnbId) idx.set(`5G|${c.nr.gnbId}:${c.localCellId}`, c.cellKey);
    if (c.nr?.nci) idx.set(`5G|${c.nr.nci}`, c.cellKey);
    if (c.umts?.rncId) idx.set(`3G|${c.umts.rncId}:${c.umts.cid}`, c.cellKey);
  }
  for (const mo of mos) {
    if (!['LNREL', 'NRREL', 'LNRELGNBCELL', 'ADJS', 'ADJI', 'ADJG'].includes(mo.class)) continue;
    const srcCellKey = keyByDn.get(mo.parentDn);
    if (!srcCellKey) continue;
    const p = mo.params;
    const dnRef = Object.keys(p).find(k => /DN$/i.test(k) && keyByDn.has(p[k]));
    const srcRnc = parseDistName(mo.dn).RNC;
    const id = mo.class === 'LNREL' ? (p.ecgiAdjEnbId && p.ecgiLcrId ? `4G|${p.ecgiAdjEnbId}:${p.ecgiLcrId}` : '')
      : mo.class === 'ADJS' ? (p.AdjsCI ? `3G|${p.AdjsRNCid || srcRnc}:${p.AdjsCI}` : '')
      : mo.class === 'ADJI' ? (p.AdjiCI ? `3G|${p.AdjiRNCid || srcRnc}:${p.AdjiCI}` : '')
      : mo.class === 'ADJG' ? (p.AdjgCI ? `2G|${p.AdjgLAC || ''}:${p.AdjgCI}` : '')
      : (p.nrCellIdentity || p.nci) ? `5G|${p.nrCellIdentity || p.nci}` : (p.adjGnbId && p.lcrId ? `5G|${p.adjGnbId}:${p.lcrId}` : '');
    const ext = mo.class === 'LNREL' ? lnadjl.get(`${mo.parentDn.split('/LNCEL-')[0]}|${p.ecgiAdjEnbId}:${p.ecgiLcrId}`) : undefined;
    const ho = p.handoverAllowed;
    const removeAllowedRaw = p.removeAllowed;
    dumpRelations.push({
      id: `rel:${mo.dn}`, srcCellKey, tgtCellKey: dnRef ? keyByDn.get(p[dnRef])! : idx.get(id) ?? null,
      tgtExternalId: id.split('|')[1] || (dnRef ? p[dnRef] : p.targetCellDn || p.tgtExternalId || mo.dn), type: mo.class as Relation['type'],
      blocked: ho !== undefined ? /^(forbidden|1|false)$/i.test(ho) : p.blocked === 'true' ? true : undefined,
      hoAllowed: ho !== undefined ? !/^(forbidden|1|false)$/i.test(ho) : undefined,
      removeAllowed: removeAllowedRaw !== undefined ? /^(true|1|allowed)$/i.test(removeAllowedRaw) : undefined,
      cioDb: num(p.cellIndOffNeigh), hoAttempts: num(p.hoAtt) ?? undefined, hoSuccesses: num(p.hoSucc) ?? undefined,
      externalPci: num(ext?.params.phyCellId ?? p.phyCellId ?? p.physCellId ?? p.AdjsScrCode ?? p.AdjiScrCode ?? p.AdjgBCC),
      externalTac: ext?.params.tac ?? p.tac ?? p.AdjgLAC ?? null,
      externalCarrier: num(ext?.params.fDlEarfcn ?? p.earfcnDL ?? p.nrarfcn ?? p.AdjiUARFCN ?? p.AdjgBCCH), source: 'dump',
    });
  }
  return { dumpCells, dumpRelations };
}

/** Extract X2/Xn/IPSec transport hints from Nokia RAML managed objects. */
export function extractTransportLinks(mos: ManagedObject[]): import('../model/types').TransportLink[] {
  const links: import('../model/types').TransportLink[] = [];
  for (const mo of mos) {
    if (!['LNADJ', 'LNADJGNB', 'NRADJGNB', 'IPSEC', 'IPNO', 'TNL', 'IKEP'].includes(mo.class)) continue;
    const parts = parseDistName(mo.dn);
    const mrbts = parts.MRBTS || parts.LNBTS || parts.NRBTS || '';
    if (!mrbts) continue;
    const p = mo.params;
    const linkType = mo.class === 'IPSEC' || mo.class === 'IKEP' ? 'IPSEC'
      : mo.class === 'LNADJGNB' ? 'X2'
      : mo.class === 'NRADJGNB' ? 'Xn'
      : mo.class === 'LNADJ' ? 'X2' : 'S1';
    const remoteIp = p.cPlaneIpAddr || p.cPlaneIpAddress || p.remoteIpAddress || p.peerIpAddr || null;
    const localIp = p.localIpAddr || p.ipAddress || null;
    links.push({
      id: `tnl:${mo.dn}`,
      srcNodeKey: `NODE:${mrbts}`,
      tgtNodeKey: p.adjEnbId ? `NODE:${p.adjEnbId}` : p.adjGnbId ? `NODE:${p.adjGnbId}` : null,
      linkType,
      localIp,
      remoteIp,
      subnet: p.netmask || p.subnetMask || null,
      vlanId: p.vlanId !== undefined && p.vlanId !== '' && Number.isFinite(Number(p.vlanId)) ? Number(p.vlanId) : null,
      ipsecEnabled: p.ipSecEnabled !== undefined ? /^(true|1|enabled)$/i.test(p.ipSecEnabled) : mo.class === 'IPSEC',
      ikeProfile: p.ikeProfile || p.ipSecProfile || null,
      tunnelStatus: p.tunnelState ? (/up|active|enabled/i.test(p.tunnelState) ? 'up' : 'down') : 'unknown',
      certRef: p.certProfile || null,
      source: 'dump',
    });
  }
  return links;
}
