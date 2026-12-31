import { zipSync, strToU8 } from 'fflate';
import { DEFAULT_KPI_CATALOG, type KpiCatalogEntry } from '../config/defaults';
import { escapeHtml, escapeXml } from '../core/security';
import { buildSectorRingPolygon, computeAdaptiveSiteRadii, sectorLabelPoint } from '../geo/geodesy';
import { bandApproxFreqMHz, hexToKmlColor } from '../model/bands';
import type { Cell, KpiCellSummary, ProblemArea, RuleViolation, Site, Tech, WorstCellScore } from '../model/types';
import { renderLegendPng, renderTitleBlockPng, type LegendSpec } from './legendCanvas';

export interface KmlExportOptions {
  projectName: string;
  periodLabel: string;
  profile: 'pro' | 'web_safe';
  radiusMode: 'adaptive' | 'urban' | 'suburban' | 'rural';
  palette: 'traffic' | 'colorblind';
  kpiId: string;
  topN: number;
  includeTechs: Tech[];
  includeProblemAreas: boolean;
  includeViolations: boolean;
  includeNeighbors: boolean;
  includeLabels: boolean;
  maxWebSafeFeatures?: number;
}

export interface KmlPaletteColors {
  good: string;
  warning: string;
  bad: string;
  critical: string;
  noData: string;
  lowSamples: string;
}

export function getPalette(name: 'traffic' | 'colorblind' = 'traffic'): KmlPaletteColors {
  if (name === 'colorblind') {
    return {
      good: '#0072B2',
      warning: '#E69F00',
      bad: '#D55E00',
      critical: '#CC79A7',
      noData: '#94A3B8',
      lowSamples: '#CBD5E1',
    };
  }
  return {
    good: '#16A34A',
    warning: '#D97706',
    bad: '#DC2626',
    critical: '#991B1B',
    noData: '#94A3B8',
    lowSamples: '#CBD5E1',
  };
}

/** Ring-order helper: low bands outside, high bands inside (Section 16.2) */
export function computeCellRingRadii(
  cell: Cell,
  sectorBandOrder: string[],
  siteOuterRadiusM: number
): { innerM: number; outerM: number } {
  const count = Math.max(1, sectorBandOrder.length);
  if (count === 1) {
    return { innerM: Math.min(20, siteOuterRadiusM * 0.12), outerM: siteOuterRadiusM };
  }
  const slotIdx = Math.max(0, sectorBandOrder.indexOf(cell.band));
  const bandStep = (siteOuterRadiusM * 0.85) / count;
  const outerM = siteOuterRadiusM - slotIdx * bandStep;
  const innerM = Math.max(15, outerM - bandStep * 0.9);
  return { innerM, outerM };
}

export function buildKmlDocument(
  sites: Site[],
  cells: Cell[],
  kpiSummaries: KpiCellSummary[],
  worstCells: WorstCellScore[],
  problemAreas: ProblemArea[],
  violations: RuleViolation[],
  options: KmlExportOptions,
  catalog: KpiCatalogEntry[] = DEFAULT_KPI_CATALOG,
  embedImages = false
): { kml: string; featureCount: number; legendSpec: LegendSpec; warnings: string[] } {
  const warnings: string[] = [];
  const palette = getPalette(options.palette);
  const kpi = catalog.find(k => k.id === options.kpiId);
  const filteredCells = cells.filter(c => options.includeTechs.includes(c.tech) && c.lat !== null && c.lon !== null);
  const siteRadii = computeAdaptiveSiteRadii(sites, options.radiusMode);
  const allBands = [...new Set(filteredCells.map(c => c.band))].sort((a, b) => bandApproxFreqMHz(a) - bandApproxFreqMHz(b));

  const kpiMap = new Map<string, KpiCellSummary>();
  for (const s of kpiSummaries) {
    if (s.kpiId === options.kpiId) kpiMap.set(s.cellKey, s);
  }
  const wcsMap = new Map<string, WorstCellScore>();
  for (const w of worstCells) wcsMap.set(w.cellKey, w);

  const vioByCell = new Map<string, RuleViolation[]>();
  for (const v of violations) {
    for (const ck of v.cells) {
      const arr = vioByCell.get(ck) || [];
      arr.push(v);
      vioByCell.set(ck, arr);
    }
  }

  const classCounts = { good: 0, warning: 0, bad: 0, critical: 0, no_data: 0, low_samples: 0 };
  for (const c of filteredCells) {
    const s = kpiMap.get(c.cellKey);
    const st = s?.status ?? 'no_data';
    classCounts[st]++;
  }

  const topWorstList = worstCells
    .filter(w => filteredCells.some(c => c.cellKey === w.cellKey))
    .slice(0, options.topN)
    .map((w, idx) => {
      const s = kpiMap.get(w.cellKey);
      return {
        rank: idx + 1,
        cellName: w.cellName,
        value: s && s.value !== null ? `${s.value}${kpi?.unit || ''}` : `WCS ${w.wcs}`,
        samples: s?.samples ?? 0,
      };
    });

  const legendSpec: LegendSpec = {
    title: kpi ? kpi.name : 'Cell Layer Overview',
    subtitle: `${options.projectName} · ${options.periodLabel}`,
    kpiName: kpi?.name || 'None',
    thresholdSource: kpi?.thresholdSource || 'N/A',
    classes: [
      { label: 'Critical', range: kpi ? `${kpi.direction === 'higher_better' ? '≤' : '≥'} ${kpi.critical}${kpi.unit}` : '-', color: palette.critical, count: classCounts.critical },
      { label: 'Bad', range: kpi ? `${kpi.direction === 'higher_better' ? '<' : '>'} ${kpi.bad}${kpi.unit}` : '-', color: palette.bad, count: classCounts.bad },
      { label: 'Warning', range: kpi ? `${kpi.warning}–${kpi.good}${kpi.unit}` : '-', color: palette.warning, count: classCounts.warning },
      { label: 'Good', range: kpi ? `${kpi.direction === 'higher_better' ? '≥' : '≤'} ${kpi.good}${kpi.unit}` : '-', color: palette.good, count: classCounts.good },
      { label: 'Low samples', range: kpi ? `< ${kpi.minSamples}` : '-', color: palette.lowSamples, count: classCounts.low_samples },
      { label: 'No data', range: 'Missing', color: palette.noData, count: classCounts.no_data },
    ],
    topWorst: topWorstList,
    note: 'Sector shapes are symbolic representations, not predicted RF coverage.',
  };

  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(`<kml xmlns="http://www.opengis.net/kml/2.2">`);
  parts.push(`<Document>`);
  parts.push(`<name>${escapeXml(`RNIS / ${options.projectName} / ${options.periodLabel}`)}</name>`);
  parts.push(`<description>${escapeXml('RF Network Intelligence Studio offline export. Sector shapes are symbols, not coverage predictions.')}</description>`);

  const styleEntries: [string, string, string, number][] = [
    ['cls_good', palette.good, '#0f172a', 1],
    ['cls_warning', palette.warning, '#0f172a', 1],
    ['cls_bad', palette.bad, '#450a0a', 1.5],
    ['cls_critical', palette.critical, '#000000', 2.5],
    ['cls_no_data', palette.noData, '#475569', 1],
    ['cls_low_samples', palette.lowSamples, '#334155', 1.5],
    ['cls_az_unknown', '#F59E0B', '#DC2626', 2],
    ['cls_top_worst', palette.critical, '#FFFFFF', 3],
    ['cls_area_hull', '#DC2626', '#DC2626', 2.5],
    ['cls_vio_line', '#EA580C', '#EA580C', 3],
  ];
  for (const [id, fillHex, strokeHex, strokeW] of styleEntries) {
    const fillAlpha = id === 'cls_area_hull' ? '33' : id === 'cls_top_worst' ? 'd9' : 'b3';
    parts.push(`<Style id="${id}">`);
    parts.push(`<LineStyle><color>${hexToKmlColor(strokeHex, 'ff')}</color><width>${strokeW}</width></LineStyle>`);
    parts.push(`<PolyStyle><color>${hexToKmlColor(fillHex, fillAlpha)}</color></PolyStyle>`);
    parts.push(`<LabelStyle><scale>0.7</scale></LabelStyle>`);
    parts.push(`<IconStyle><scale>0.6</scale></IconStyle>`);
    parts.push(`</Style>`);
  }

  if (options.profile === 'pro' && embedImages) {
    parts.push(`<ScreenOverlay><name>Legend</name><Icon><href>files/legend.png</href></Icon><overlayXY x="0" y="0" xunits="fraction" yunits="fraction"/><screenXY x="0.01" y="0.04" xunits="fraction" yunits="fraction"/><size x="0" y="0" xunits="pixels" yunits="pixels"/></ScreenOverlay>`);
    parts.push(`<ScreenOverlay><name>Title</name><Icon><href>files/title.png</href></Icon><overlayXY x="0" y="1" xunits="fraction" yunits="fraction"/><screenXY x="0.01" y="0.98" xunits="fraction" yunits="fraction"/><size x="0" y="0" xunits="pixels" yunits="pixels"/></ScreenOverlay>`);
  } else if (options.profile === 'web_safe' && sites.length > 0) {
    const s0 = sites.find(s => s.lat !== null && s.lon !== null);
    if (s0) {
      const htmlLegend = `<table style="border-collapse:collapse;font-family:sans-serif;font-size:11px;"><tr><th colspan="2" style="text-align:left;padding:4px;">${escapeHtml(legendSpec.title)}</th></tr>${legendSpec.classes.map(cl => `<tr><td style="background:${cl.color};width:14px;">&nbsp;</td><td style="padding:2px 6px;">${escapeHtml(cl.label)} (${escapeHtml(cl.range)}): ${cl.count}</td></tr>`).join('')}</table>`;
      parts.push(`<Placemark><name>${escapeXml(`Legend: ${kpi?.name || 'Cells'} (${filteredCells.length} cells)`)}</name><description><![CDATA[${htmlLegend}]]></description><Point><coordinates>${s0.lon},${s0.lat},0</coordinates></Point></Placemark>`);
    }
  }

  let featureCount = 0;

  parts.push(`<Folder><name>Sites</name>`);
  for (const s of sites) {
    if (s.lat === null || s.lon === null) continue;
    featureCount++;
    const desc = `<b>${escapeHtml(s.siteCode)}</b> · ${escapeHtml(s.siteName)}<br/>Region: ${escapeHtml(s.region)} · Cluster: ${escapeHtml(s.cluster)}<br/>Type: ${escapeHtml(s.siteType)} · Nodes: ${escapeHtml(s.nodes.map(n => n.mrbtsId || n.wbtsId).filter(Boolean).join(', '))}`;
    parts.push(`<Placemark><name>${escapeXml(s.siteCode)}</name><description><![CDATA[${desc}]]></description><Point><coordinates>${s.lon},${s.lat},0</coordinates></Point></Placemark>`);
  }
  parts.push(`</Folder>`);

  for (const tech of options.includeTechs) {
    const tCells = filteredCells.filter(c => c.tech === tech);
    if (!tCells.length) continue;
    parts.push(`<Folder><name>${escapeXml(tech)}</name>`);
    const bands = [...new Set(tCells.map(c => c.band))].sort((a, b) => bandApproxFreqMHz(a) - bandApproxFreqMHz(b));
    for (const band of bands) {
      const bCells = tCells.filter(c => c.band === band);
      parts.push(`<Folder><name>${escapeXml(`${tech} · ${band}`)}</name>`);
      for (const c of bCells) {
        const outerBase = siteRadii.get(c.siteKey) ?? 400;
        const { innerM, outerM } = computeCellRingRadii(c, allBands, outerBase);
        const ring = buildSectorRingPolygon(c.lat!, c.lon!, c.azimuthDeg, c.beamwidthDeg, innerM, outerM, c.isOmni, 5);
        const lbl = sectorLabelPoint(c.lat!, c.lon!, c.azimuthDeg, innerM, outerM, c.isOmni);
        const ks = kpiMap.get(c.cellKey);
        const wcs = wcsMap.get(c.cellKey);
        const cVios = vioByCell.get(c.cellKey) || [];
        const styleId = c.azimuthDeg === null && !c.isOmni ? 'cls_az_unknown' : `cls_${ks?.status ?? 'no_data'}`;
        const coordStr = ring.map(([lo, la]) => `${lo},${la},0`).join(' ');
        const pciOrPsc = c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? '-';
        const earfcn = c.lte?.earfcnDl ?? c.nr?.arfcnDl ?? c.umts?.uarfcnDl ?? '-';
        const balloon = `<div style="font-family:sans-serif;font-size:11px;max-width:320px;"><b>${escapeHtml(c.cellName)}</b><table style="border-collapse:collapse;margin-top:6px;width:100%;"><tr><td>Site / MRBTS</td><td>${escapeHtml(c.siteCode)} / ${escapeHtml(c.mrbtsId || c.wbtsId || '-')}</td></tr><tr><td>Tech / Band</td><td>${escapeHtml(c.tech)} / ${escapeHtml(c.band)}</td></tr><tr><td>Azimuth / Tilt</td><td>${c.isOmni ? 'OMNI' : (c.azimuthDeg === null ? 'MISSING' : `${c.azimuthDeg}°`)} / E:${c.elecTiltDeg ?? '-'}° M:${c.mechTiltDeg ?? '-'}°</td></tr><tr><td>PCI / Carrier</td><td>${escapeHtml(pciOrPsc)} / ${escapeHtml(earfcn)}</td></tr><tr><td>${escapeHtml(kpi?.name || 'KPI')}</td><td>${ks && ks.value !== null ? `${ks.value}${kpi?.unit || ''} (${ks.status}, n=${ks.samples})` : 'No data'}</td></tr><tr><td>WCS / Violations</td><td>${wcs ? wcs.wcs : '-'} / ${cVios.length}</td></tr></table><div style="color:#64748b;font-size:10px;margin-top:4px;">Symbol only — not predicted RF coverage.</div></div>`;

        featureCount++;
        parts.push(`<Placemark>`);
        parts.push(`<name>${escapeXml(options.includeLabels ? `${c.cellName} (${pciOrPsc})` : c.cellName)}</name>`);
        parts.push(`<styleUrl>#${styleId}</styleUrl>`);
        parts.push(`<description><![CDATA[${balloon}]]></description>`);
        parts.push(`<ExtendedData><Data name="siteCode"><value>${escapeXml(c.siteCode)}</value></Data><Data name="tech"><value>${escapeXml(c.tech)}</value></Data><Data name="band"><value>${escapeXml(c.band)}</value></Data><Data name="pci"><value>${escapeXml(pciOrPsc)}</value></Data></ExtendedData>`);
        parts.push(`<MultiGeometry><Polygon><altitudeMode>clampToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>${coordStr}</coordinates></LinearRing></outerBoundaryIs></Polygon><Point><coordinates>${lbl.lon},${lbl.lat},0</coordinates></Point></MultiGeometry>`);
        parts.push(`</Placemark>`);
      }
      parts.push(`</Folder>`);
    }
    parts.push(`</Folder>`);
  }

  if (options.includeProblemAreas && problemAreas.length > 0) {
    parts.push(`<Folder><name>Problem areas</name>`);
    for (const pa of problemAreas) {
      if (pa.hullPolygon.length < 3) continue;
      featureCount++;
      const hullStr = pa.hullPolygon.map(([lo, la]) => `${lo},${la},0`).join(' ');
      const desc = `<b>${escapeHtml(pa.spatialClass)}</b><br/>${escapeHtml(pa.title)}<br/>Degraded sites: ${pa.degradedSites} / ${pa.totalSitesInHull} (${Math.round(pa.degradedShare * 100)}%)<br/>Onset: ${escapeHtml(pa.onsetTime)}`;
      parts.push(`<Placemark><name>${escapeXml(`[${pa.spatialClass}] ${pa.dominantKpiName}`)}</name><styleUrl>#cls_area_hull</styleUrl><description><![CDATA[${desc}]]></description><MultiGeometry><Polygon><altitudeMode>clampToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>${hullStr}</coordinates></LinearRing></outerBoundaryIs></Polygon><Point><coordinates>${pa.center[1]},${pa.center[0]},0</coordinates></Point></MultiGeometry></Placemark>`);
    }
    parts.push(`</Folder>`);
  }

  if (options.includeViolations && violations.length > 0) {
    const cellMap = new Map<string, Cell>();
    for (const c of cells) cellMap.set(c.cellKey, c);
    const pairVios = violations.filter(v => v.cells.length >= 2).slice(0, 500);
    if (pairVios.length > 0) {
      parts.push(`<Folder><name>Rule violations</name>`);
      for (const v of pairVios) {
        const a = cellMap.get(v.cells[0]);
        const b = cellMap.get(v.cells[1]);
        if (!a || !b || a.lat === null || a.lon === null || b.lat === null || b.lon === null) continue;
        featureCount++;
        parts.push(`<Placemark><name>${escapeXml(`${v.ruleId}: ${v.cellNames[0]} ↔ ${v.cellNames[1]}`)}</name><styleUrl>#cls_vio_line</styleUrl><description><![CDATA[${escapeHtml(v.message)}<br/><i>${escapeHtml(v.recommendation)}</i>]]></description><LineString><tessellate>1</tessellate><coordinates>${a.lon},${a.lat},0 ${b.lon},${b.lat},0</coordinates></LineString></Placemark>`);
      }
      parts.push(`</Folder>`);
    }
  }

  parts.push(`</Document></kml>`);
  const kml = parts.join('\n');

  const maxWeb = options.maxWebSafeFeatures ?? 10000;
  if (options.profile === 'web_safe' && featureCount > maxWeb) {
    warnings.push(`Web-safe export contains ${featureCount.toLocaleString()} features (exceeds Google Earth Web limit of ${maxWeb.toLocaleString()}). Filter by region or technology to split.`);
  }

  return { kml, featureCount, legendSpec, warnings };
}

export async function exportKmzBytes(
  sites: Site[],
  cells: Cell[],
  kpiSummaries: KpiCellSummary[],
  worstCells: WorstCellScore[],
  problemAreas: ProblemArea[],
  violations: RuleViolation[],
  options: KmlExportOptions,
  catalog: KpiCatalogEntry[] = DEFAULT_KPI_CATALOG
): Promise<{ bytes: Uint8Array; featureCount: number; warnings: string[] }> {
  const { kml, featureCount, legendSpec, warnings } = buildKmlDocument(
    sites, cells, kpiSummaries, worstCells, problemAreas, violations, options, catalog, options.profile === 'pro'
  );
  const files: Record<string, Uint8Array> = {
    'doc.kml': strToU8(kml),
  };
  if (options.profile === 'pro' && typeof document !== 'undefined') {
    files['files/legend.png'] = await renderLegendPng(legendSpec);
    files['files/title.png'] = await renderTitleBlockPng(options.projectName, `${options.periodLabel} · ${kpiSummaries.length > 0 ? legendSpec.kpiName : 'Inventory'}`);
  }
  const bytes = zipSync(files, { level: 6 });
  return { bytes, featureCount, warnings };
}

export function validateKmlStructure(kml: string): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!kml.includes('<kml xmlns="http://www.opengis.net/kml/2.2">')) errors.push('Missing OGC KML 2.2 namespace.');
  if (!kml.includes('<Document>') || !kml.includes('</Document>')) errors.push('Missing Document element.');
  if (!kml.endsWith('</kml>')) errors.push('Unclosed </kml> root tag.');

  const definedStyles = new Set<string>();
  const styleRe = /<Style\s+id="([^"]+)"/g;
  let sm: RegExpExecArray | null;
  while ((sm = styleRe.exec(kml)) !== null) definedStyles.add(sm[1]);

  const refRe = /<styleUrl>#([^<]+)<\/styleUrl>/g;
  let rm: RegExpExecArray | null;
  while ((rm = refRe.exec(kml)) !== null) {
    if (!definedStyles.has(rm[1])) errors.push(`Unresolved styleUrl #${rm[1]}`);
  }

  const ringRe = /<LinearRing><coordinates>([^<]+)<\/coordinates><\/LinearRing>/g;
  let lrm: RegExpExecArray | null;
  while ((lrm = ringRe.exec(kml)) !== null) {
    const coords = lrm[1].trim().split(/\s+/);
    if (coords.length < 4) errors.push('LinearRing has fewer than 4 coordinate tuples.');
    else if (coords[0] !== coords[coords.length - 1]) errors.push('LinearRing is not closed.');
  }
  return { valid: errors.length === 0, errors };
}
