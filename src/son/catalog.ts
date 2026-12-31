import type {
  AscTemplatePool,
  ProjectState,
  SonFunctionId,
  SonPackId,
  SonReadiness,
  SonWorkspaceState,
} from '../model/types';

export interface SonPackMeta {
  id: SonPackId;
  label: string;
  shortLabel: string;
  description: string;
}

export interface SonParamField {
  key: string;
  label: string;
  type: 'number' | 'text' | 'boolean' | 'select';
  defaultValue: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: { value: string; label: string }[];
  hint?: string;
}

export interface SonFunctionMeta {
  id: SonFunctionId;
  pack: SonPackId;
  name: string;
  shortName: string;
  techLabel: string;
  description: string;
  actionKind: string;
  requiredSummary: string[];
  params: SonParamField[];
}

export const DEFAULT_ASC_POOL: AscTemplatePool = {
  enbIdNext: 120001,
  gnbIdNext: 220001,
  mrbtsIdNext: 320001,
  wbtsIdNext: 4501,
  bscIdDefault: 'BSC01',
  tacPool4g: '1010-1099',
  tacPool5g: '5010-5099',
  lacPool: '2010-2099',
  plmn: '424-02',
  vlanBase: 2100,
  ipCidr: '10.42.0.0/16',
  ipNextOffset: 10,
  defaultBandwidth4gMHz: 20,
  defaultBandwidth5gMHz: 100,
};

export function createEmptySonState(): SonWorkspaceState {
  return {
    runs: {},
    changeQueue: [],
    transportLinks: [],
    neighborHoStats: [],
    hourlyProfiles: [],
    alarms: [],
    baselineSnapshot: null,
    ascPool: { ...DEFAULT_ASC_POOL },
  };
}

export function ensureSonState(project: ProjectState): SonWorkspaceState {
  return project.son ?? createEmptySonState();
}

export const SON_PACKS: SonPackMeta[] = [
  {
    id: 'planning',
    label: 'Planning & Auto-Creation',
    shortLabel: 'Plan & ASC',
    description: 'Automated site creation, initial eNB/gNB PCI & PRACH planning, and new cell orchestration.',
  },
  {
    id: 'anr',
    label: 'Neighbor Management (ANR)',
    shortLabel: 'ANR',
    description: 'Multi-RAT ANR, 5G C_ANR with IPSec transport, 4G IRAT, and LTE relation blacklisting/cleanup.',
  },
  {
    id: 'reuse',
    label: 'Radio Code & Frequency Reuse',
    shortLabel: 'PCI / PRACH / BCCH',
    description: 'Conflict-free PCI, PRACH root sequence, and GSM BCCH/BSIC frequency reuse optimization.',
  },
  {
    id: 'mobility',
    label: 'Mobility & Load Balancing',
    shortLabel: 'MRO & MLB',
    description: 'LTE intra/inter-frequency mobility robustness tuning and WCDMA carrier load balancing.',
  },
  {
    id: 'diagnostics',
    label: 'Diagnostics, Energy & Self-Healing',
    shortLabel: 'CAD / ES / Heal',
    description: 'Crossed antenna detection, 4G/5G energy-saving schedules, and 5G sleeping cell resolution.',
  },
];

export const SON_FUNCTIONS: SonFunctionMeta[] = [
  // Pack 1 — Planning & Auto-Creation
  {
    id: 'asc',
    pack: 'planning',
    name: 'Automatic Site Creation (ASC)',
    shortName: 'ASC',
    techLabel: '2G / 3G / 4G / 5G',
    description: 'Drafts a new site: node IDs that are not in use, plus PCI, PSC, BCCH and root sequences that are free within 4 km. Carrier and area code follow the nearest cell. IP and VLAN stay open.',
    actionKind: 'Site Draft',
    requiredSummary: ['Site code and coordinates', 'Existing inventory'],
    params: [
      { key: 'siteCode', label: 'New Site Code', type: 'text', defaultValue: 'DXB099', hint: 'Unique site identifier' },
      { key: 'lat', label: 'Latitude', type: 'number', defaultValue: 25.215, min: -90, max: 90, step: 0.0001 },
      { key: 'lon', label: 'Longitude', type: 'number', defaultValue: 55.295, min: -180, max: 180, step: 0.0001 },
      { key: 'sectors', label: 'Sectors', type: 'number', defaultValue: 3, min: 1, max: 6, step: 1 },
      { key: 'include2g', label: 'Include 2G GSM', type: 'boolean', defaultValue: true },
      { key: 'include3g', label: 'Include 3G UMTS', type: 'boolean', defaultValue: true },
      { key: 'include4g', label: 'Include 4G LTE', type: 'boolean', defaultValue: true },
      { key: 'include5g', label: 'Include 5G NR', type: 'boolean', defaultValue: true },
    ],
  },
  {
    id: 'enb_auto_plan',
    pack: 'planning',
    name: 'eNB Auto Planning',
    shortName: 'eNB Auto Plan',
    techLabel: '4G LTE',
    description: 'Plans PCI and PRACH root sequences for the chosen LTE sites. All other cells stay as they are and are respected.',
    actionKind: 'Initial PCI/PRACH Plan',
    requiredSummary: ['4G LTE cells with EARFCN & coordinates'],
    params: [
      { key: 'targetFilter', label: 'Site Codes (blank = last 3 in the inventory)', type: 'text', defaultValue: '', hint: 'Comma-separated site codes to replan' },
      { key: 'reuseDistKm', label: 'Min Reuse Distance', type: 'number', defaultValue: 3.5, min: 0.5, max: 20, step: 0.5, unit: 'km' },
      { key: 'enforceMod3', label: 'Enforce PCI mod 3', type: 'boolean', defaultValue: true },
    ],
  },
  {
    id: 'gnb_auto_plan',
    pack: 'planning',
    name: 'gNB Auto Planning',
    shortName: 'gNB Auto Plan',
    techLabel: '5G NR',
    description: 'Plans PCI and PRACH root sequences for the chosen 5G sites. All other cells stay as they are and are respected.',
    actionKind: 'Initial gNB Plan',
    requiredSummary: ['5G NR cells with SSB/ARFCN & coordinates'],
    params: [
      { key: 'targetFilter', label: 'Site Codes (blank = last 3 in the inventory)', type: 'text', defaultValue: '' },
      { key: 'reuseDistKm', label: 'Min Reuse Distance', type: 'number', defaultValue: 3.5, min: 0.5, max: 20, step: 0.5, unit: 'km' },
      { key: 'enforceMod3', label: 'Enforce PCI mod 3', type: 'boolean', defaultValue: true },
    ],
  },
  {
    id: 'ncdo',
    pack: 'planning',
    name: 'New Cell Detection and Orchestration (NCDO)',
    shortName: 'NCDO',
    techLabel: '2G / 3G / 4G / 5G',
    description: 'Compares the inventory with a saved baseline and lists new, changed and removed cells with their tasks.',
    actionKind: 'Orchestration Checklist',
    requiredSummary: ['Current cell inventory', 'Baseline snapshot (previous dump/CSDB)'],
    params: [
      { key: 'requireCoords', label: 'Flag Missing Coordinates', type: 'boolean', defaultValue: true },
      { key: 'requireNeighbors', label: 'Flag Zero-Neighbor Cells', type: 'boolean', defaultValue: true },
    ],
  },

  // Pack 2 — Neighbor Management (ANR)
  {
    id: 'anr',
    pack: 'anr',
    name: 'ANR (Automatic Neighbor Relation)',
    shortName: 'ANR',
    techLabel: '2G / 3G / 4G / 5G',
    description: 'Finds one-way relations and cells of the same band that face each other without a relation. The nearest pairs come first.',
    actionKind: 'Neighbor Add Plan',
    requiredSummary: ['Cells with coordinates & azimuth', 'Existing relations'],
    params: [
      { key: 'maxDistKm', label: 'Max Candidate Distance', type: 'number', defaultValue: 2.8, min: 0.5, max: 15, step: 0.2, unit: 'km' },
      { key: 'addReciprocal', label: 'Add Missing Return Relations', type: 'boolean', defaultValue: true },
      { key: 'maxPerCell', label: 'Max Proposals / Cell', type: 'number', defaultValue: 6, min: 1, max: 20, step: 1 },
    ],
  },
  {
    id: 'anr_5g',
    pack: 'anr',
    name: 'ANR_5G (C_ANR & IPSec configuration)',
    shortName: 'ANR_5G + IPSec',
    techLabel: 'LTE-NR / NR-NR',
    description: 'Finds 5G cells without an LTE anchor or without 5G neighbours, and lists nodes without IPsec in the loaded data.',
    actionKind: 'Neighbour and IPsec List',
    requiredSummary: ['4G & 5G cells', 'IPsec objects from the dump (optional)'],
    params: [
      { key: 'maxDistKm', label: 'Max Relation Distance', type: 'number', defaultValue: 2.5, min: 0.5, max: 10, step: 0.2, unit: 'km' },
      { key: 'enableIpsec', label: 'List Nodes Without IPsec', type: 'boolean', defaultValue: true },
      { key: 'ikeProfile', label: 'IKE / IPSec Profile Name', type: 'text', defaultValue: 'IKEv2_5G_CORP' },
    ],
  },
  {
    id: 'anr_4g_irat',
    pack: 'anr',
    name: 'ANR_4G IRAT',
    shortName: 'ANR_4G IRAT',
    techLabel: 'LTE-WCDMA / LTE-GSM',
    description: 'Discovers missing co-sited and facing inter-RAT relations from LTE to WCDMA (3G) and GSM (2G) layers.',
    actionKind: 'IRAT ADJ Plan',
    requiredSummary: ['4G LTE cells', '3G UMTS and/or 2G GSM cells with coordinates'],
    params: [
      { key: 'includeWcdma', label: 'Include LTE-WCDMA (LNRELW)', type: 'boolean', defaultValue: true },
      { key: 'includeGsm', label: 'Include LTE-GSM (LNRELG)', type: 'boolean', defaultValue: true },
      { key: 'maxDistKm', label: 'Max IRAT Distance', type: 'number', defaultValue: 2.2, min: 0.3, max: 10, step: 0.2, unit: 'km' },
    ],
  },
  {
    id: 'anr_4g_cleanup',
    pack: 'anr',
    name: 'ANR_4G Blacklisting and Cleanup',
    shortName: 'ANR_4G Cleanup',
    techLabel: 'LTE-LTE',
    description: 'Identifies zero-HO stale relations, ultra-far overshooters, and chronically failing pairs for safe blacklisting or deletion.',
    actionKind: 'Blacklist / Cleanup Plan',
    requiredSummary: ['LTE-LTE relations (LNREL)', 'Per-neighbor HO matrix (recommended)'],
    params: [
      { key: 'noHoDays', label: 'Stale No-HO Window', type: 'number', defaultValue: 14, min: 3, max: 90, step: 1, unit: 'days' },
      { key: 'farDistKm', label: 'Overshooting Distance Limit', type: 'number', defaultValue: 4.0, min: 1, max: 25, step: 0.5, unit: 'km' },
      { key: 'minHoSrPct', label: 'Blacklist HO SR Below', type: 'number', defaultValue: 85, min: 50, max: 98, step: 1, unit: '%' },
      { key: 'minAttempts', label: 'Min HO Attempts', type: 'number', defaultValue: 25, min: 5, max: 500, step: 5 },
    ],
  },

  // Pack 3 — Radio Code & Frequency Reuse
  {
    id: 'pci_reuse',
    pack: 'reuse',
    name: 'PCI_Reuse Optimization',
    shortName: 'PCI Reuse (All)',
    techLabel: '3G / 4G / 5G',
    description: 'Removes PCI and PSC collisions, confusion and mod 3 clashes. Only cells with a conflict are changed.',
    actionKind: 'PCI/PSC Retune Plan',
    requiredSummary: ['Cells with PCI/PSC, carrier & coordinates'],
    params: [
      { key: 'reuseDistKm', label: 'Target Reuse Distance', type: 'number', defaultValue: 4.0, min: 1, max: 20, step: 0.5, unit: 'km' },
      { key: 'enforceMod3', label: 'Avoid Co-sited mod 3', type: 'boolean', defaultValue: true },
      { key: 'maxRetunes', label: 'Max Retunes', type: 'number', defaultValue: 60, min: 1, max: 5000, step: 1 },
    ],
  },
  {
    id: 'pci_opt_5g',
    pack: 'reuse',
    name: 'PCI_Optimization_5G',
    shortName: 'PCI Opt 5G',
    techLabel: '5G NR',
    description: '5G PCI planning (0 to 1007): collision, confusion, mod 3 and mod 4. Mod 30 breaks ties.',
    actionKind: 'NR PCI Plan',
    requiredSummary: ['5G NR cells with PCI, SSB/ARFCN & coordinates'],
    params: [
      { key: 'reuseDistKm', label: 'Target Reuse Distance', type: 'number', defaultValue: 4.0, min: 1, max: 20, step: 0.5, unit: 'km' },
      { key: 'enforceMod3', label: 'Avoid mod 3 Clashes', type: 'boolean', defaultValue: true },
      { key: 'enforceMod4', label: 'Prefer mod 4 Separation', type: 'boolean', defaultValue: true },
      { key: 'maxRetunes', label: 'Max Retunes', type: 'number', defaultValue: 60, min: 1, max: 5000, step: 1 },
    ],
  },
  {
    id: 'pci_reuse_lte',
    pack: 'reuse',
    name: 'PCI_Reuse LTE',
    shortName: 'PCI Reuse LTE',
    techLabel: '4G LTE',
    description: 'LTE PCI planning (0 to 503): collision, confusion, mod 3 and, if chosen, mod 6.',
    actionKind: 'LTE PCI Plan',
    requiredSummary: ['4G LTE cells with PCI, EARFCN & coordinates'],
    params: [
      { key: 'reuseDistKm', label: 'Target Reuse Distance', type: 'number', defaultValue: 4.0, min: 1, max: 20, step: 0.5, unit: 'km' },
      { key: 'enforceMod3', label: 'Avoid mod 3 Clashes', type: 'boolean', defaultValue: true },
      { key: 'enforceMod6', label: 'Avoid mod 6 (sites with 4+ sectors)', type: 'boolean', defaultValue: false },
      { key: 'maxRetunes', label: 'Max Retunes', type: 'number', defaultValue: 60, min: 1, max: 5000, step: 1 },
    ],
  },
  {
    id: 'prach_opt',
    pack: 'reuse',
    name: 'PRACH Optimization',
    shortName: 'PRACH Opt (All)',
    techLabel: '4G / 5G',
    description: 'Unified cyclic root-sequence allocator supporting L=839 (mod 838) and L=139 (mod 138) plus Ncs radius checks.',
    actionKind: 'PRACH RSI / Ncs Plan',
    requiredSummary: ['4G/5G cells with RSI, ZCZC & coordinates'],
    params: [
      { key: 'reuseDistKm', label: 'Min Root Reuse Distance', type: 'number', defaultValue: 3.5, min: 1, max: 15, step: 0.5, unit: 'km' },
      { key: 'autoUpsizeNcs', label: 'Auto-upsize Undersized Ncs', type: 'boolean', defaultValue: true },
    ],
  },
  {
    id: 'prach_opt_5g',
    pack: 'reuse',
    name: 'PRACH_Optimization_5G',
    shortName: 'PRACH Opt 5G',
    techLabel: '5G NR',
    description: '5G root sequence and zero correlation zone planning for sequence lengths 839 and 139.',
    actionKind: 'NR PRACH Plan',
    requiredSummary: ['5G NR cells with RSI, ZCZC & coordinates'],
    params: [
      { key: 'reuseDistKm', label: 'Min Root Reuse Distance', type: 'number', defaultValue: 3.5, min: 1, max: 15, step: 0.5, unit: 'km' },
      { key: 'autoUpsizeNcs', label: 'Auto-upsize Undersized Ncs', type: 'boolean', defaultValue: true },
    ],
  },
  {
    id: 'prach_opt_lte',
    pack: 'reuse',
    name: 'PRACH_Optimization_LTE',
    shortName: 'PRACH Opt LTE',
    techLabel: '4G LTE',
    description: 'LTE root sequence planning modulo 838, with a cyclic shift that fits the planned cell radius. High-speed cells are left out.',
    actionKind: 'LTE PRACH Plan',
    requiredSummary: ['4G LTE cells with RSI, ZCZC & coordinates'],
    params: [
      { key: 'reuseDistKm', label: 'Min Root Reuse Distance', type: 'number', defaultValue: 3.5, min: 1, max: 15, step: 0.5, unit: 'km' },
      { key: 'autoUpsizeNcs', label: 'Auto-upsize Undersized Ncs', type: 'boolean', defaultValue: true },
    ],
  },
  {
    id: 'bcch_gfo',
    pack: 'reuse',
    name: 'BCCH Frequency Reuse Optimization (GFO)',
    shortName: 'BCCH (GFO)',
    techLabel: '2G GSM',
    description: 'Removes co-channel and adjacent BCCH clashes and cells with the same BCCH and BSIC.',
    actionKind: 'GSM BCCH / BSIC Plan',
    requiredSummary: ['2G GSM cells with BCCH, BSIC & coordinates'],
    params: [
      { key: 'reuseDistKm', label: 'Min Co-Channel Distance', type: 'number', defaultValue: 3.0, min: 0.5, max: 15, step: 0.5, unit: 'km' },
      { key: 'avoidAdjacent', label: 'Avoid Adjacent ARFCN (±1)', type: 'boolean', defaultValue: true },
      { key: 'allowedArfcn', label: 'Allowed BCCH Channels (blank = already in use)', type: 'text', defaultValue: '', hint: 'For example 1-20, 45' },
    ],
  },

  // Pack 4 — Mobility & Load Balancing
  {
    id: 'mro_lte',
    pack: 'mobility',
    name: 'Mobility Robustness Optimization (MRO Intra-Inter Frequency LTE)',
    shortName: 'MRO LTE',
    techLabel: '4G LTE',
    description: 'Finds pairs with too-early, too-late or ping-pong handovers and proposes one small step for offset, hysteresis or threshold.',
    actionKind: 'MRO Parameter Plan',
    requiredSummary: ['4G LTE cells with mobility params', 'Neighbor HO stats (early/late/ping-pong)'],
    params: [
      { key: 'maxStepDb', label: 'Max CIO / Offset Step', type: 'number', defaultValue: 2, min: 1, max: 4, step: 1, unit: 'dB' },
      { key: 'earlyLateThresh', label: 'Min Failure Count', type: 'number', defaultValue: 15, min: 5, max: 200, step: 5 },
      { key: 'includeInterFreq', label: 'Include Inter-Frequency A5', type: 'boolean', defaultValue: true },
    ],
  },
  {
    id: 'mlb_wcdma',
    pack: 'mobility',
    name: 'Load Balancing (MLB WCDMA)',
    shortName: 'MLB WCDMA',
    techLabel: '3G UMTS',
    description: 'Finds 3G cells that are overloaded in their busiest hours and a co-sector 3G or LTE cell with free capacity.',
    actionKind: 'WCDMA Offload Plan',
    requiredSummary: ['3G UMTS cells', 'Hourly load profile (RTWP, DL power, code util)'],
    params: [
      { key: 'highLoadPct', label: 'Congestion Threshold', type: 'number', defaultValue: 75, min: 50, max: 95, step: 5, unit: '%' },
      { key: 'lowLoadPct', label: 'Target Headroom Load', type: 'number', defaultValue: 45, min: 10, max: 70, step: 5, unit: '%' },
      { key: 'maxRtwpDbm', label: 'Uplink Noise Limit (RTWP)', type: 'number', defaultValue: -94, min: -105, max: -75, step: 1, unit: 'dBm' },
    ],
  },

  // Pack 5 — Diagnostics, Energy & Self-Healing
  {
    id: 'cad',
    pack: 'diagnostics',
    name: 'Crossed Antenna Detection (CAD)',
    shortName: 'CAD',
    techLabel: '2G / 3G / 4G',
    description: 'Compares handover directions with the sector azimuths to find crossed feeders on sites with three sectors.',
    actionKind: 'Swapped Feeder Report',
    requiredSummary: ['Cells with coordinates & azimuth', 'Per-neighbor HO attempt matrix'],
    params: [
      { key: 'minHoAttempts', label: 'Min Site HO Samples', type: 'number', defaultValue: 100, min: 20, max: 2000, step: 20 },
      { key: 'minConfidencePct', label: 'Flag Gain Threshold', type: 'number', defaultValue: 15, min: 5, max: 60, step: 5, unit: '%' },
    ],
  },
  {
    id: 'energy_saving',
    pack: 'diagnostics',
    name: 'Energy Saving Management',
    shortName: 'Energy Saving',
    techLabel: '4G / 5G',
    description: 'Finds hours in which a capacity layer can sleep without overloading the lowest LTE layer of the sector.',
    actionKind: 'Sleep / Wake Schedule',
    requiredSummary: ['4G/5G co-sited layers', 'Multi-day hourly PRB/RRC load profiles'],
    params: [
      { key: 'sleepPrbPct', label: 'Sleep PRB Trigger', type: 'number', defaultValue: 18, min: 5, max: 40, step: 1, unit: '%' },
      { key: 'wakePrbPct', label: 'Anchor Wake Trigger', type: 'number', defaultValue: 55, min: 30, max: 85, step: 5, unit: '%' },
      { key: 'minSleepHours', label: 'Min Consecutive Hours', type: 'number', defaultValue: 4, min: 2, max: 10, step: 1, unit: 'h' },
    ],
  },
  {
    id: 'sleeping_cell_5g',
    pack: 'diagnostics',
    name: '5G Sleeping Cell Detection and Resolution',
    shortName: '5G Sleeping Cell',
    techLabel: '5G NR',
    description: 'Finds unlocked 5G cells without traffic while LTE in the same sector is busy. Locked cells and cells with alarms are left out.',
    actionKind: 'Self-Healing Playbook',
    requiredSummary: ['5G NR cells', 'Hourly RRC/SgNB/traffic profiles (+ optional alarms)'],
    params: [
      { key: 'zeroHours', label: 'Min Zero-Traffic Hours', type: 'number', defaultValue: 3, min: 1, max: 12, step: 1, unit: 'h' },
      { key: 'neighborBusyUsers', label: 'Co-Sector Busy Threshold', type: 'number', defaultValue: 8, min: 1, max: 50, step: 1, unit: 'users' },
    ],
  },
];

export const SON_FUNCTION_BY_ID: Record<SonFunctionId, SonFunctionMeta> = Object.fromEntries(
  SON_FUNCTIONS.map((f) => [f.id, f]),
) as Record<SonFunctionId, SonFunctionMeta>;

export interface SonReadinessReport {
  status: SonReadiness;
  missing: string[];
  available: string[];
}

export function evaluateSonReadiness(project: ProjectState, fnId: SonFunctionId): SonReadinessReport {
  const son = ensureSonState(project);
  const cells2g = project.cells.filter((c) => c.tech === '2G' && c.gsm);
  const cells3g = project.cells.filter((c) => c.tech === '3G' && c.umts);
  const cells4g = project.cells.filter((c) => c.tech === '4G' && c.lte);
  const cells5g = project.cells.filter((c) => c.tech === '5G' && c.nr);
  const located = project.cells.filter((c) => c.lat !== null && c.lon !== null).length;
  const relLte = project.relations.filter((r) => r.type === 'LNREL').length;
  const hasHoStats = son.neighborHoStats.length > 0;
  const techOf = new Map(project.cells.map((c) => [c.cellKey, c.tech]));
  let hasHourly4g5g = false, hasHourly5g = false, hasHourly3g = false;
  for (const h of son.hourlyProfiles) {
    const t = techOf.get(h.cellKey);
    if ((t === '4G' || t === '5G') && h.prbDlPct != null) hasHourly4g5g = true;
    if (t === '5G' && (h.sgnbUsers ?? h.rrcUsers ?? h.trafficMb) != null) hasHourly5g = true;
    if (t === '3G' && (h.dlPowerPct ?? h.codeUtilPct ?? h.rtwpDbm) != null) hasHourly3g = true;
  }

  const missing: string[] = [];
  const available: string[] = [];
  const check = (ok: boolean, yes: string, no: string) => {
    if (ok) available.push(yes); else missing.push(no);
  };

  switch (fnId) {
    case 'asc':
            if (project.cells.length > 0) available.push(`${project.cells.length} existing cells checked for ID conflicts`);
      return { status: missing.length ? 'missing_inputs' : 'ready', missing, available };
    case 'enb_auto_plan':
    case 'pci_reuse_lte':
      check(cells4g.length > 0, `${cells4g.length} LTE cells`, 'Import 4G LTE CSDB or dump');
      check(located > 0, `${located} located cells`, 'Site coordinates (lat/lon)');
      break;
    case 'gnb_auto_plan':
    case 'pci_opt_5g':
      check(cells5g.length > 0, `${cells5g.length} 5G NR cells`, 'Import 5G NR CSDB or dump');
      check(located > 0, `${located} located cells`, 'Site coordinates (lat/lon)');
      break;
    case 'prach_opt_lte':
      check(cells4g.some((c) => c.lte?.rsi != null), 'LTE RSI/ZCZC data loaded', '4G LTE PRACH RSI/ZCZC fields');
      break;
    case 'prach_opt_5g':
      check(cells5g.some((c) => c.nr?.rsi != null), 'NR RSI/ZCZC data loaded', '5G NR PRACH RSI/ZCZC fields');
      break;
    case 'prach_opt':
      check(cells4g.some((c) => c.lte?.rsi != null) || cells5g.some((c) => c.nr?.rsi != null), '4G/5G PRACH RSI data loaded', '4G or 5G PRACH RSI/ZCZC fields');
      break;
    case 'pci_reuse':
      check(cells3g.length + cells4g.length + cells5g.length > 0, `${cells3g.length + cells4g.length + cells5g.length} 3G/4G/5G cells`, 'Import 3G, 4G, or 5G cells');
      check(located > 0, `${located} located cells`, 'Site coordinates (lat/lon)');
      break;
    case 'bcch_gfo':
      check(cells2g.some((c) => c.gsm?.bcch != null), `${cells2g.length} GSM cells with BCCH`, 'Import 2G GSM cells with BCCH/BSIC');
      break;
    case 'anr':
      check(project.cells.length > 0, `${project.cells.length} cells loaded`, 'Import cell inventory');
      check(located > 0, `${located} located cells`, 'Site coordinates (lat/lon)');
      break;
    case 'anr_5g':
      check(cells4g.length > 0 && cells5g.length > 0, `${cells4g.length} 4G + ${cells5g.length} 5G cells`, 'Import both 4G LTE and 5G NR cells');
      if (son.transportLinks.length > 0) available.push(`${son.transportLinks.length} X2/Xn/IPSec transport links`);
      break;
    case 'anr_4g_irat':
      check(cells4g.length > 0, `${cells4g.length} 4G LTE cells`, 'Import 4G LTE cells');
      check(cells3g.length > 0 || cells2g.length > 0, `${cells3g.length} 3G + ${cells2g.length} 2G cells`, 'Import 3G UMTS and/or 2G GSM cells');
      break;
    case 'anr_4g_cleanup':
      check(relLte > 0, `${relLte} LTE-LTE (LNREL) relations`, 'Import LTE-LTE neighbor relations (LNREL)');
      if (!hasHoStats) {
        return {
          status: relLte > 0 ? 'partial' : 'missing_inputs',
          missing: relLte > 0 ? ['Per-neighbor HO statistics (distance/status checks still available)'] : ['LTE-LTE relations (LNREL)', 'Per-neighbor HO statistics'],
          available,
        };
      }
      available.push(`${son.neighborHoStats.length} neighbor HO pairs`);
      break;
    case 'mro_lte':
      check(cells4g.length > 0, `${cells4g.length} LTE cells`, 'Import 4G LTE cells');
      check(hasHoStats, `${son.neighborHoStats.length} neighbor HO records`, 'Import per-neighbor HO stats (early/late/ping-pong)');
      break;
    case 'mlb_wcdma':
      check(cells3g.length > 0, `${cells3g.length} 3G UMTS cells`, 'Import 3G UMTS cells');
      check(hasHourly3g, 'Hourly 3G load/power/code profiles', 'Import hourly 3G load profiles (RTWP/DL power/code)');
      break;
    case 'cad':
      check(cells2g.length + cells3g.length + cells4g.length > 0, `${cells2g.length + cells3g.length + cells4g.length} 2G/3G/4G cells`, 'Import 2G, 3G, or 4G cells');
      check(hasHoStats, `${son.neighborHoStats.length} neighbor HO pairs`, 'Import bidirectional neighbor HO matrix');
      break;
    case 'ncdo':
      check(project.cells.length > 0, `${project.cells.length} current cells`, 'Import current cell inventory');
      check(Boolean(son.baselineSnapshot), son.baselineSnapshot ? `Baseline: ${son.baselineSnapshot.label}` : '', 'Capture or load a baseline snapshot');
      break;
    case 'energy_saving':
      check(cells4g.length + cells5g.length > 0, `${cells4g.length + cells5g.length} 4G/5G cells`, 'Import 4G/5G cells');
      check(hasHourly4g5g, 'Hourly 4G/5G PRB/RRC profiles', 'Import hourly multi-day PRB/RRC profiles');
      break;
    case 'sleeping_cell_5g':
      check(cells5g.length > 0, `${cells5g.length} 5G NR cells`, 'Import 5G NR cells');
      check(hasHourly5g, 'Hourly 5G RRC/SgNB/traffic profiles', 'Import hourly 5G traffic/user profiles');
      if (son.alarms.length > 0) available.push(`${son.alarms.length} alarm/maintenance records`);
      break;
  }

  // A function without a required input must not run, even if other inputs are there
  return {
    status: missing.length === 0 ? 'ready' : 'missing_inputs',
    missing,
    available,
  };
}
