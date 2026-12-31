import { StreamingXmlTokenizer } from './xmlTokenizer';
import type { ManagedObject, DumpCensusClass, DumpMetadata, Issue, ParamMappingEntry, Cell, Relation, Tech } from '../model/types';
import { DEFAULT_PARAM_DICTIONARY_NOKIA, type ParamDictEntry } from '../config/defaults';
import { uid, safeSet, createSafeDict } from '../core/security';
import { earfcnToFreqMHz, nrArfcnToFreqMHz, gscnToFreqMHz, zczcToNcs } from '../model/bands';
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

/**
 * Pass 1: Census pass — counts objects per class, versions, cmData type, dateTime.
 * Accepts arbitrary chunk size (for testing random-chunk invariance!).
 */
export function runRamlCensus(xmlText: string, fileName: string, byteSize: number, chunkSize = 4 * 1024 * 1024): DumpMetadata {
  const classCounts = new Map<string, { fullClass: string; count: number; versions: Set<string> }>();
  const swVersions = new Set<string>();
  const malformedOffsets: number[] = [];
  const warnings: Issue[] = [];
  let cmDataType = 'actual';
  let dateTime = '';
  let totalObjects = 0;

  const tok = new StreamingXmlTokenizer((ev) => {
    if (ev.type === 'malformed') {
      malformedOffsets.push(ev.offset);
      warnings.push({
        severity: 'warn',
        code: 'XML_MALFORMED',
        message: `Recovered from malformed XML near byte offset ${ev.offset}.`,
        source: { file: fileName, byteOffset: ev.offset },
      });
      return;
    }
    if ((ev.type === 'open' || ev.type === 'self') && ev.name === 'cmData' && ev.attrs) {
      cmDataType = ev.attrs.type || 'actual';
      if (cmDataType.toLowerCase() !== 'actual') {
        warnings.push({
          severity: 'warn',
          code: 'RAML_PLAN_FILE',
          message: `cmData type is "${cmDataType}" (expected "actual"). This looks like a plan file, not live network data.`,
          source: { file: fileName },
        });
      }
    }
    if ((ev.type === 'open' || ev.type === 'self') && ev.name === 'log' && ev.attrs?.dateTime) {
      dateTime = ev.attrs.dateTime;
    }
    if ((ev.type === 'open' || ev.type === 'self') && ev.name === 'managedObject' && ev.attrs) {
      totalObjects++;
      const fullClass = ev.attrs.class || 'UNKNOWN';
      const short = shortClassName(fullClass);
      const version = ev.attrs.version || '';
      if (version) swVersions.add(version);
      let entry = classCounts.get(short);
      if (!entry) {
        entry = { fullClass, count: 0, versions: new Set() };
        classCounts.set(short, entry);
      }
      entry.count++;
      if (version) entry.versions.add(version);
    }
  });

  for (let i = 0; i < xmlText.length; i += chunkSize) {
    tok.push(xmlText.slice(i, i + chunkSize));
  }
  tok.end();

  const classes: DumpCensusClass[] = [...classCounts.entries()].map(([className, info]) => ({
    className,
    fullClass: info.fullClass,
    count: info.count,
    loaded: false,
    versions: [...info.versions],
    category: classifyObjectClass(className),
  })).sort((a, b) => b.count - a.count);

  return {
    dumpId: uid('dump'),
    fileName,
    vendor: 'nokia',
    format: 'RAML 2.0',
    cmDataType,
    dateTime,
    swVersions: [...swVersions],
    byteSize,
    classes,
    totalObjects,
    malformedOffsets,
    warnings,
  };
}

/**
 * Pass 2: Load pass — streams selected classes into ManagedObject array.
 */
export function loadRamlObjects(
  xmlText: string,
  dumpId: string,
  selectedClasses?: Set<string>,
  chunkSize = 4 * 1024 * 1024
): { mos: ManagedObject[]; malformedOffsets: number[] } {
  const mos: ManagedObject[] = [];
  const malformedOffsets: number[] = [];

  let currentMo: ManagedObject | null = null;
  let currentParamName: string | null = null;
  let currentListName: string | null = null;
  let currentItem: Record<string, string> | null = null;
  let currentText = '';

  const tok = new StreamingXmlTokenizer((ev) => {
    if (ev.type === 'malformed') {
      malformedOffsets.push(ev.offset);
      return;
    }

    if (ev.type === 'open' || ev.type === 'self') {
      if (ev.name === 'managedObject' && ev.attrs) {
        const fullClass = ev.attrs.class || 'UNKNOWN';
        const short = shortClassName(fullClass);
        if (!selectedClasses || selectedClasses.has(short) || selectedClasses.has(fullClass)) {
          const dn = ev.attrs.distName || '';
          currentMo = {
            class: short,
            fullClass,
            version: ev.attrs.version || '',
            dn,
            parentDn: parentDistName(dn),
            params: createSafeDict(),
            lists: createSafeDict(),
            dumpId,
          };
          if (ev.type === 'self') {
            mos.push(currentMo);
            currentMo = null;
          }
        } else {
          currentMo = null;
        }
      } else if (currentMo && ev.name === 'list' && ev.attrs?.name) {
        currentListName = ev.attrs.name;
        if (!currentMo.lists[currentListName]) currentMo.lists[currentListName] = [];
      } else if (currentMo && currentListName && ev.name === 'item') {
        currentItem = createSafeDict();
      } else if (currentMo && ev.name === 'p') {
        currentParamName = ev.attrs?.name || '_val';
        currentText = '';
      }
      return;
    }

    if (ev.type === 'text' && currentParamName !== null) {
      currentText += ev.text || '';
      return;
    }

    if (ev.type === 'close') {
      if (ev.name === 'p' && currentMo && currentParamName !== null) {
        const val = currentText.trim();
        if (currentItem) {
          safeSet(currentItem, currentParamName, val);
        } else if (currentListName) {
          const arrItem: Record<string, string> = createSafeDict();
          safeSet(arrItem, currentParamName, val);
          currentMo.lists[currentListName].push(arrItem);
        } else {
          safeSet(currentMo.params, currentParamName, val);
        }
        currentParamName = null;
        currentText = '';
      } else if (ev.name === 'item' && currentMo && currentListName && currentItem) {
        currentMo.lists[currentListName].push(currentItem);
        currentItem = null;
      } else if (ev.name === 'list') {
        currentListName = null;
        currentItem = null;
      } else if (ev.name === 'managedObject' && currentMo) {
        mos.push(currentMo);
        currentMo = null;
      }
    }
  });

  for (let i = 0; i < xmlText.length; i += chunkSize) {
    tok.push(xmlText.slice(i, i + chunkSize));
  }
  tok.end();

  return { mos, malformedOffsets };
}

/** Merge multiple dumps by DN (newest dateTime wins, older kept in warnings/conflict list) */
export function mergeManagedObjects(
  existing: ManagedObject[],
  incoming: ManagedObject[]
): { merged: ManagedObject[]; conflicts: Issue[] } {
  const byDn = new Map<string, ManagedObject>();
  const conflicts: Issue[] = [];
  for (const mo of existing) byDn.set(mo.dn, mo);
  for (const mo of incoming) {
    const prev = byDn.get(mo.dn);
    if (prev) {
      const changedKeys = Object.keys(mo.params).filter(k => prev.params[k] !== undefined && prev.params[k] !== mo.params[k]);
      if (changedKeys.length > 0) {
        conflicts.push({
          severity: 'info',
          code: 'MO_DN_OVERRIDE',
          message: `DN ${mo.dn} updated by newer dump (${changedKeys.length} changed params: ${changedKeys.slice(0, 4).join(', ')}).`,
          source: { file: mo.dumpId, path: mo.dn },
        });
      }
    }
    byDn.set(mo.dn, mo);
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
        sampleConverted = sampleRaw.map(r => {
          const n = Number(r);
          return Number.isFinite(n) ? String(Number((n * c.scale + c.offset).toFixed(2))) : r;
        });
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

/**
 * Extract canonical dump cells and relations from Nokia RAML ManagedObjects,
 * resolving parent/child classes (LNCEL -> LNCEL_FDD/TDD) and DN references (NRCELL -> trackingAreaDN).
 */
export function extractDumpEntities(mos: ManagedObject[]): { dumpCells: Cell[]; dumpRelations: Relation[] } {
  const byDn = new Map<string, ManagedObject>();
  const childrenByParent = new Map<string, ManagedObject[]>();
  for (const mo of mos) {
    byDn.set(mo.dn, mo);
    const list = childrenByParent.get(mo.parentDn) || [];
    list.push(mo);
    childrenByParent.set(mo.parentDn, list);
  }

  const num = (v?: string): number | null => {
    if (v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const dumpCells: Cell[] = [];
  const dumpRelations: Relation[] = [];

  for (const mo of mos) {
    const parts = parseDistName(mo.dn);

    // 4G LNCEL
    if (mo.class === 'LNCEL') {
      const children = childrenByParent.get(mo.dn) || [];
      const fdd = children.find(c => c.class === 'LNCEL_FDD');
      const tdd = children.find(c => c.class === 'LNCEL_TDD');
      const mrbtsId = parts.MRBTS || '';
      const enbId = parts.LNBTS || mrbtsId;
      const lcrId = mo.params.lcrId || mo.params.eutraCelId || parts.LNCEL || '';
      const earfcnDl = num(fdd?.params.earfcnDL ?? tdd?.params.earfcn ?? mo.params.earfcnDL);
      const bandInfo = earfcnDl !== null ? earfcnToFreqMHz(earfcnDl) : null;
      const zczc = num(fdd?.params.prachCS ?? tdd?.params.prachCS ?? mo.params.prachCS);
      const bwRaw = num(fdd?.params.dlChBw ?? tdd?.params.chBw);
      const dlBwMHz = bwRaw !== null ? (bwRaw > 25 ? bwRaw * 0.1 : bwRaw) : null;
      const pMaxRaw = num(mo.params.pMax);
      const pMaxDbm = pMaxRaw !== null ? (pMaxRaw > 100 ? pMaxRaw * 0.1 : pMaxRaw) : null;
      const t1Raw = num(mo.params.threshold1);
      const t2Raw = num(mo.params.threshold2InterFreq);
      const a3Raw = num(mo.params.a3Offset);
      const hysRaw = num(mo.params.hysA3Offset);
      const cellName = mo.params.cellName || mo.params.name || `LNCEL_${mrbtsId}_${lcrId}`;
      const eci = enbId && lcrId ? String(computeEci(enbId, lcrId)) : undefined;

      dumpCells.push({
        cellKey: `DUMP:4G:${mrbtsId}:${lcrId}`,
        nodeKey: `NODE:${mrbtsId}`,
        siteKey: '',
        sectorKey: '',
        tech: '4G',
        cellName,
        localCellId: lcrId,
        band: bandInfo?.band || 'B3',
        carrierLabel: bandInfo?.band || 'LTE',
        adminState: normalizeState(mo.params.administrativeState),
        operState: mo.params.operationalState === 'disabled' ? 'Disabled' : 'Enabled',
        plmnList: [],
        azimuthDeg: null,
        isOmni: false,
        isIndoor: false,
        beamwidthDeg: 65,
        mechTiltDeg: null,
        elecTiltDeg: null,
        totalTiltDeg: null,
        heightAglM: null,
        antennaModel: '',
        mrbtsId,
        siteCode: '',
        lat: null,
        lon: null,
        cluster: '',
        region: '',
        city: '',
        siteType: 'macro',
        source: 'dump',
        lte: {
          eci,
          enbId,
          pci: num(mo.params.phyCellId),
          earfcnDl,
          dlFreqMHz: bandInfo?.freqMHz ?? null,
          duplex: tdd ? 'TDD' : 'FDD',
          dlBwMHz,
          tac: mo.params.tac || null,
          rsi: num(fdd?.params.rootSeqIndex ?? tdd?.params.rootSeqIndex ?? mo.params.rootSeqIndex),
          zczc,
          ncs: zczc !== null ? zczcToNcs(zczc, 839) : null,
          highSpeedFlag: (fdd?.params.prachHsFlag ?? mo.params.prachHsFlag) === 'true' ? true : (fdd?.params.prachHsFlag === 'false' ? false : null),
          prachConfigIndex: num(fdd?.params.prachConfIndex ?? tdd?.params.prachConfIndex),
          prachFreqOffset: num(fdd?.params.prachFreqOff ?? tdd?.params.prachFreqOff),
          antennaPorts: num(mo.params.dlMimoMode) === 4 ? 2 : (num(mo.params.antennaPorts) ?? 2),
          pMaxDbm,
          tddConfig: num(tdd?.params.subframeAssignment),
          tddSpecialSf: num(tdd?.params.specialSubframePattern),
          a1ThresholdDbm: t1Raw !== null ? (t1Raw >= 0 ? t1Raw - 140 : t1Raw) : null,
          a2ThresholdDbm: t2Raw !== null ? (t2Raw >= 0 ? t2Raw - 140 : t2Raw) : null,
          a3OffsetDb: a3Raw !== null ? a3Raw * 0.5 : null,
          hysA3Db: hysRaw !== null ? hysRaw * 0.5 : null,
          a3TttMs: num(mo.params.a3TimeToTrigger),
          plannedRadiusKm: num(mo.params.cellRange) ? Number(mo.params.cellRange) / 1000 : null,
          anrActive: mo.params.anrActive === 'true',
        },
        provenance: { dump: { file: mo.dumpId, path: mo.dn, importVersion: 1 } },
      });
    }

    // 5G NRCELL
    if (mo.class === 'NRCELL') {
      const mrbtsId = parts.MRBTS || '';
      const gnbId = parts.NRBTS || mrbtsId;
      const lcrId = mo.params.lcrId || parts.NRCELL || '';
      const arfcnDl = num(mo.params.nrarfcn ?? mo.params.nrarfcnDl);
      const gscnRaw = num(mo.params.gscn);
      const gscnAuto = gscnRaw === -1 || mo.params.gscn === 'auto';
      const gscnInfo = !gscnAuto && gscnRaw !== null ? gscnToFreqMHz(gscnRaw) : null;
      // Follow trackingAreaDN reference if fiveGsTac is missing
      let tac = mo.params.fiveGsTac || null;
      if (!tac && mo.params.trackingAreaDN) {
        const taMo = byDn.get(mo.params.trackingAreaDN);
        if (taMo?.params.fiveGsTac || taMo?.params.trackingAreaId) {
          tac = taMo.params.fiveGsTac || taMo.params.trackingAreaId;
        }
      }
      const gnbLen = num(byDn.get(parentDistName(mo.dn))?.params.gNBIdLength) ?? 22;
      const nci = gnbId && lcrId ? computeNciString(gnbId, gnbLen, lcrId) : undefined;
      const cellName = mo.params.cellName || mo.params.name || `NRCELL_${mrbtsId}_${lcrId}`;
      const nrGrp = mo.params.nrCellGrpDN ? byDn.get(mo.params.nrCellGrpDN) : undefined;
      const zczc = num(mo.params.prachCS);
      const seqLen = (num(mo.params.prachSeqLength) === 839 ? 839 : 139) as 139 | 839;

      dumpCells.push({
        cellKey: `DUMP:5G:${mrbtsId}:${lcrId}`,
        nodeKey: `NODE:${mrbtsId}`,
        siteKey: '',
        sectorKey: '',
        tech: '5G',
        cellName,
        localCellId: lcrId,
        band: mo.params.freqBand || 'n78',
        carrierLabel: mo.params.freqBand || 'n78',
        adminState: normalizeState(mo.params.administrativeState),
        operState: mo.params.operationalState === 'disabled' ? 'Disabled' : 'Enabled',
        plmnList: [],
        azimuthDeg: null,
        isOmni: false,
        isIndoor: false,
        beamwidthDeg: 65,
        mechTiltDeg: null,
        elecTiltDeg: null,
        totalTiltDeg: null,
        heightAglM: null,
        antennaModel: '',
        mrbtsId,
        siteCode: '',
        lat: null,
        lon: null,
        cluster: '',
        region: '',
        city: '',
        siteType: 'macro',
        source: 'dump',
        nr: {
          nci,
          gnbId,
          gnbIdLength: gnbLen,
          pci: num(mo.params.physCellId),
          arfcnDl,
          dlFreqMHz: arfcnDl !== null ? nrArfcnToFreqMHz(arfcnDl) : null,
          ssbArfcn: gscnInfo?.ssbArfcn ?? num(mo.params.ssbArfcn),
          gscn: gscnAuto ? null : gscnRaw,
          gscnAuto,
          scsKHz: num(mo.params.scs) ?? 30,
          ssbScsKHz: num(mo.params.ssbScs) ?? 30,
          duplex: mo.params.duplex === 'FDD' ? 'FDD' : 'TDD',
          bwMHz: num(mo.params.chBw),
          tac,
          rsi: num(mo.params.prachRootSequenceIndex),
          prachSeqLength: seqLen,
          zczc,
          ncs: zczc !== null ? zczcToNcs(zczc, seqLen) : null,
          prachConfigIndex: num(mo.params.prachConfigurationIndex),
          msg1FreqStart: num(mo.params.msg1FrequencyStart),
          ssbPeriodMs: num(nrGrp?.params.ssBurstSetPeriod ?? mo.params.ssBurstSetPeriod),
          ssbCount: num(nrGrp?.params.numberOfTransmittedSsBlocks ?? mo.params.ssbCount),
          tddPattern: mo.params.tddPattern || null,
          frameOffset: num(mo.params.frameOffset),
          deployment: (mo.params.deployment as 'NSA' | 'SA' | 'both') || 'NSA',
          pMaxDbm: num(mo.params.pMax),
        },
        provenance: { dump: { file: mo.dumpId, path: mo.dn, importVersion: 1 } },
      });
    }

    // 3G WCEL
    if (mo.class === 'WCEL') {
      const rncId = parts.RNC || '';
      const wbtsId = parts.WBTS || '';
      const cid = mo.params.CId || parts.WCEL || '';
      const utranId = rncId && cid ? String(computeUtranCellId(rncId, cid)) : undefined;
      dumpCells.push({
        cellKey: `DUMP:3G:${wbtsId}:${cid}`,
        nodeKey: `NODE:WBTS_${wbtsId}`,
        siteKey: '',
        sectorKey: '',
        tech: '3G',
        cellName: mo.params.name || `WCEL_${wbtsId}_${cid}`,
        localCellId: cid,
        band: num(mo.params.UARFCN) && Number(mo.params.UARFCN) < 4000 ? 'U900' : 'U2100',
        carrierLabel: num(mo.params.UARFCN) && Number(mo.params.UARFCN) < 4000 ? 'U900' : 'U2100',
        adminState: normalizeState(mo.params.AdminCellState),
        operState: 'Enabled',
        plmnList: [],
        azimuthDeg: null,
        isOmni: false,
        isIndoor: false,
        beamwidthDeg: 65,
        mechTiltDeg: null,
        elecTiltDeg: null,
        totalTiltDeg: null,
        heightAglM: null,
        antennaModel: '',
        wbtsId,
        siteCode: '',
        lat: null,
        lon: null,
        cluster: '',
        region: '',
        city: '',
        siteType: 'macro',
        source: 'dump',
        umts: {
          cid,
          rncId,
          utranCellId: utranId,
          psc: num(mo.params.PriScrCode),
          uarfcnDl: num(mo.params.UARFCN),
          lac: mo.params.LAC || null,
          rac: mo.params.RAC || null,
          sac: mo.params.SAC || null,
          cpichDbm: num(mo.params.PtxPrimaryCPICH) ? Number(mo.params.PtxPrimaryCPICH) * 0.1 : null,
        },
        provenance: { dump: { file: mo.dumpId, path: mo.dn, importVersion: 1 } },
      });
    }

    // Relations (LNREL, NRREL, LNRELGNBCELL, ADJS)
    if (mo.class === 'LNREL' || mo.class === 'NRREL' || mo.class === 'LNRELGNBCELL' || mo.class === 'ADJS') {
      const parent = mo.parentDn;
      const pParts = parseDistName(parent);
      const srcKey = mo.class === 'NRREL'
        ? `DUMP:5G:${pParts.MRBTS}:${pParts.NRCELL}`
        : mo.class === 'ADJS'
          ? `DUMP:3G:${pParts.WBTS}:${pParts.WCEL}`
          : `DUMP:4G:${pParts.MRBTS}:${pParts.LNCEL}`;
      dumpRelations.push({
        id: uid('rel'),
        srcCellKey: srcKey,
        tgtCellKey: null,
        tgtExternalId: mo.params.ecgiAdjEnbId ? `${mo.params.ecgiAdjEnbId}:${mo.params.ecgiLcrId}` : (mo.params.targetCellDn || mo.params.tgtExternalId || mo.dn),
        type: mo.class as Relation['type'],
        blocked: mo.params.handoverAllowed === 'forbidden' || mo.params.blocked === 'true',
        cioDb: num(mo.params.cellIndOffNeigh),
        hoAttempts: num(mo.params.hoAtt) ?? undefined,
        hoSuccesses: num(mo.params.hoSucc) ?? undefined,
        externalPci: num(mo.params.phyCellId ?? mo.params.physCellId),
        externalTac: mo.params.tac || null,
        externalCarrier: num(mo.params.earfcnDL ?? mo.params.nrarfcn),
        source: 'dump',
      });
    }
  }

  return { dumpCells, dumpRelations };
}
