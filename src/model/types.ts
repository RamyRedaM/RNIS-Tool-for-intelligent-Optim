export type Tech = '2G' | '3G' | '4G' | '5G';
export type SiteType = 'macro' | 'micro' | 'IBS' | 'small' | 'COW';
export type Severity = 'info' | 'warn' | 'error';
export type RuleBasis = 'S' | 'D' | 'E' | 'O';
export type RuleSeverity = 'critical' | 'major' | 'minor' | 'info';
export type RuleStatus = 'PASS' | 'VIOLATION' | 'NOT_APPLICABLE' | 'NOT_EVALUATED';
export type CorrelationBucket =
  | 'matched_consistent'
  | 'matched_discrepancy'
  | 'csdb_only'
  | 'dump_only'
  | 'key_conflict'
  | 'node_not_in_dump_scope';

export interface Issue {
  severity: Severity;
  code: string;
  message: string;
  source?: {
    file: string;
    sheet?: string;
    path?: string;
    row?: number;
    byteOffset?: number;
  };
  value?: string;
}

export interface Provenance {
  file: string;
  sheet?: string;
  path?: string;
  row?: number;
  originalValue?: string;
  importVersion: number;
}

export interface NodeRef {
  nodeKey: string;
  mrbtsId?: string;
  wbtsId?: string;
  techs: Tech[];
}

export interface Site {
  siteKey: string;
  siteCode: string;
  siteName: string;
  /** Codes of the same place in other databases, for example one per technology. */
  aliases?: string[];
  lat: number | null;
  lon: number | null;
  groundAltM?: number | null;
  region: string;
  cluster: string;
  city: string;
  siteType: SiteType;
  structureType?: string;
  status?: string;
  nodes: NodeRef[];
  swapSuggested?: boolean;
  coordIssue?: string;
}

export interface NetworkNode {
  nodeKey: string;
  siteKey: string;
  vendor: 'nokia' | 'ericsson' | 'huawei' | 'zte';
  mrbtsId?: string;
  enbId?: string;
  gnbId?: string;
  gnbIdLength?: number;
  rncId?: string;
  wbtsId?: string;
  swRelease?: string;
  techs: Tech[];
  source: 'csdb' | 'dump' | 'both';
}

export interface Sector {
  sectorKey: string;
  siteKey: string;
  sectorId: string;
  azimuthDeg: number | null;
  isOmni: boolean;
  isIndoor: boolean;
  beamwidthDeg: number;
  groupingMethod: 'explicit' | 'azimuth' | 'suffix' | 'unknown';
}

export interface LteParams {
  eci?: string;
  ecgi?: string;
  enbId?: string;
  pci?: number | null;
  earfcnDl?: number | null;
  earfcnUl?: number | null;
  dlFreqMHz?: number | null;
  duplex?: 'FDD' | 'TDD';
  dlBwMHz?: number | null;
  tac?: string | null;
  rsi?: number | null;
  zczc?: number | null;
  ncs?: number | null;
  highSpeedFlag?: boolean | null;
  prachConfigIndex?: number | null;
  prachFreqOffset?: number | null;
  antennaPorts?: number | null;
  rsPowerDbm?: number | null;
  pMaxDbm?: number | null;
  tddConfig?: number | null;
  tddSpecialSf?: number | null;
  deltaSs?: number | null;
  groupHopping?: boolean | null;
  a1ThresholdDbm?: number | null;
  a2ThresholdDbm?: number | null;
  a3OffsetDb?: number | null;
  hysA3Db?: number | null;
  a3TttMs?: number | null;
  a5Threshold1Dbm?: number | null;
  a5Threshold2Dbm?: number | null;
  b1NrThresholdDbm?: number | null;
  b2ReleaseThresholdDbm?: number | null;
  blindRedirThresholdDbm?: number | null;
  qRxLevMinDbm?: number | null;
  plannedRadiusKm?: number | null;
  anrActive?: boolean | null;
}

export interface NrParams {
  nci?: string;
  ncgi?: string;
  gnbId?: string;
  gnbIdLength?: number | null;
  pci?: number | null;
  arfcnDl?: number | null;
  arfcnUl?: number | null;
  dlFreqMHz?: number | null;
  ssbArfcn?: number | null;
  gscn?: number | null;
  gscnAuto?: boolean;
  scsKHz?: number | null;
  ssbScsKHz?: number | null;
  duplex?: 'FDD' | 'TDD';
  bwMHz?: number | null;
  tac?: string | null;
  rsi?: number | null;
  prachSeqLength?: 139 | 571 | 839 | 1151 | null;
  zczc?: number | null;
  ncs?: number | null;
  prachConfigIndex?: number | null;
  msg1FreqStart?: number | null;
  ssbPeriodMs?: number | null;
  ssbCount?: number | null;
  tddPattern?: string | null;
  frameOffset?: number | null;
  deployment?: 'NSA' | 'SA' | 'both';
  pMaxDbm?: number | null;
  bwpStartRb?: number | null;
  bwpNumRb?: number | null;
  bwpScsKHz?: number | null;
  a1ThresholdDbm?: number | null;
  a2ThresholdDbm?: number | null;
  a3OffsetDb?: number | null;
  a3TttMs?: number | null;
  releaseThresholdDbm?: number | null;
  pucchGroupId?: number | null;
  plannedRadiusKm?: number | null;
}

export interface UmtsParams {
  cid?: string;
  utranCellId?: string;
  rncId?: string;
  psc?: number | null;
  uarfcnDl?: number | null;
  uarfcnUl?: number | null;
  lac?: string | null;
  rac?: string | null;
  sac?: string | null;
  cpichDbm?: number | null;
  intraNbrCount?: number | null;
  interNbrCount?: number | null;
  gsmNbrCount?: number | null;
}

export interface GsmParams {
  bscId?: string;
  bcfId?: string;
  btsId?: string;
  lac?: string | null;
  rac?: string | null;
  ci?: string | null;
  bcch?: number | null;
  bsicNcc?: number | null;
  bsicBcc?: number | null;
  band?: 'GSM900' | 'DCS1800' | string;
  hoppingMode?: 'N' | 'BB' | 'RF' | string | null;
  hsn?: number | null;
  maio?: number | null;
  malId?: string | null;
  trxCount?: number | null;
  txPowerDbm?: number | null;
  freqGroup?: string | null;
  gsmNbrCount?: number | null;
}

export interface Cell {
  cellKey: string;
  nodeKey: string;
  siteKey: string;
  sectorKey: string;
  tech: Tech;
  cellName: string;
  localCellId: string;
  band: string;
  carrierLabel: string;
  adminState: 'Unlocked' | 'Locked' | 'ShuttingDown' | 'Unknown';
  operState: 'Enabled' | 'Disabled' | 'Unknown';
  plmnList: string[];
  azimuthDeg: number | null;
  isOmni: boolean;
  isIndoor: boolean;
  beamwidthDeg: number;
  mechTiltDeg: number | null;
  elecTiltDeg: number | null;
  totalTiltDeg: number | null;
  heightAglM: number | null;
  antennaModel: string;
  mrbtsId?: string;
  wbtsId?: string;
  siteCode: string;
  lat: number | null;
  lon: number | null;
  cluster: string;
  region: string;
  city: string;
  siteType: SiteType;
  source: 'csdb' | 'dump' | 'both';
  lte?: LteParams;
  nr?: NrParams;
  umts?: UmtsParams;
  gsm?: GsmParams;
  provenance: Record<string, Provenance>;
  /** Live network parameters from the dump. The CSDB values stay untouched in lte/nr/umts/gsm. */
  dumpLogical?: { lte?: LteParams; nr?: NrParams; umts?: UmtsParams; gsm?: GsmParams; adminState?: Cell['adminState'] };
  /** Parameter keys where the user chose "Keep CSDB", so the audit uses the CSDB value. */
  keptCsdbKeys?: string[];
  /** Key of the copy in service, when the dump holds this cell twice. */
  duplicateOf?: string;
  taP95Km?: number | null;
  reselectionPriority?: number | null;
  /** Original CSDB vs Dump snapshot if correlated */
  csdbSnapshot?: Record<string, string | number | null>;
  dumpSnapshot?: Record<string, string | number | null>;
}

export interface Relation {
  id: string;
  srcCellKey: string;
  tgtCellKey: string | null;
  tgtExternalId: string;
  type: 'LNREL' | 'NRREL' | 'LNRELGNBCELL' | 'ADJS' | 'ADJI' | 'ADJG' | 'ENDC';
  blocked?: boolean;
  cioDb?: number | null;
  hoAttempts?: number;
  hoSuccesses?: number;
  lastHoTime?: string | null;
  noHoDays?: number | null;
  hoAllowed?: boolean;
  removeAllowed?: boolean;
  isX2Allowed?: boolean;
  blacklistReason?: string | null;
  externalPci?: number | null;
  externalTac?: string | null;
  externalCarrier?: number | null;
  externalCellId?: string | null;
  source: 'dump' | 'demo';
}

export interface TransportLink {
  id: string;
  srcNodeKey: string;
  tgtNodeKey?: string | null;
  linkType: 'X2' | 'Xn' | 'S1' | 'NG' | 'IPSEC';
  localIp?: string | null;
  remoteIp?: string | null;
  subnet?: string | null;
  vlanId?: number | null;
  ipsecEnabled?: boolean;
  ikeProfile?: string | null;
  tunnelStatus?: 'up' | 'down' | 'planned' | 'unknown';
  certRef?: string | null;
  source: 'dump' | 'demo' | 'planned';
}

export interface NeighborHoStat {
  srcCellKey: string;
  tgtCellKey: string;
  /** Observation period, or null when the file does not state it. */
  periodDays: number | null;
  hoAttempts: number;
  /** Undefined when the file has no success column. It is never assumed to equal the attempts. */
  hoSuccesses?: number;
  tooEarly?: number;
  tooLate?: number;
  wrongCell?: number;
  pingPong?: number;
  rlfCount?: number;
  interFreq?: boolean;
  lastHoTime?: string | null;
}

export interface HourlyCellProfile {
  cellKey: string;
  ts: string; // ISO hour
  prbDlPct?: number | null;
  prbUlPct?: number | null;
  rrcUsers?: number | null;
  sgnbUsers?: number | null;
  trafficMb?: number | null;
  rtwpDbm?: number | null;
  dlPowerPct?: number | null;
  codeUtilPct?: number | null;
  hsdpaUsers?: number | null;
  availPct?: number | null;
}

export interface AlarmRecord {
  id: string;
  cellKey: string;
  severity: 'critical' | 'major' | 'minor' | 'warning';
  title: string;
  startTs: string;
  endTs?: string | null;
  active: boolean;
  maintenanceFlag?: boolean;
}

export interface BaselineCellEntry {
  siteKey: string;
  cellKey: string;
  cellName: string;
  tech: Tech;
  band: string;
  pciOrPscOrBcch?: number | null;
  rsi?: number | null;
  tacOrLac?: string | null;
}

export interface BaselineSnapshot {
  id: string;
  label: string;
  capturedAt: string;
  cells: BaselineCellEntry[];
}

export interface AscTemplatePool {
  enbIdNext: number;
  gnbIdNext: number;
  mrbtsIdNext: number;
  wbtsIdNext: number;
  bscIdDefault: string;
  tacPool4g: string;
  tacPool5g: string;
  lacPool: string;
  plmn: string;
  vlanBase: number;
  ipCidr: string;
  ipNextOffset: number;
  defaultBandwidth4gMHz: number;
  defaultBandwidth5gMHz: number;
}

export type SonPackId = 'planning' | 'anr' | 'reuse' | 'mobility' | 'diagnostics';

export type SonFunctionId =
  | 'asc'
  | 'enb_auto_plan'
  | 'gnb_auto_plan'
  | 'anr'
  | 'anr_5g'
  | 'anr_4g_irat'
  | 'anr_4g_cleanup'
  | 'pci_reuse'
  | 'pci_opt_5g'
  | 'pci_reuse_lte'
  | 'prach_opt'
  | 'prach_opt_5g'
  | 'prach_opt_lte'
  | 'bcch_gfo'
  | 'mro_lte'
  | 'mlb_wcdma'
  | 'cad'
  | 'ncdo'
  | 'energy_saving'
  | 'sleeping_cell_5g';

export type SonReadiness = 'ready' | 'partial' | 'missing_inputs';
export type SonApprovalStatus = 'pending' | 'approved' | 'held' | 'rejected';

/** Address and raw value of one change, taken from the loaded dump. Only changes with this can go into a plan XML. */
export interface SonPlanTarget {
  dn: string;
  moClass: string;
  version: string;
  operation: 'update' | 'delete';
  param?: { name: string; raw: string; rollbackRaw: string };
  /** All parameters of a deleted object, so that the rollback file can create it again. */
  deletedParams?: Record<string, string>;
}

export interface SonChangeItem {
  id: string;
  runId: string;
  functionId: SonFunctionId;
  tech: Tech | 'Multi' | 'ENDC';
  targetType: 'cell' | 'site' | 'relation' | 'node' | 'transport';
  targetKey: string;
  targetName: string;
  siteKey?: string;
  action: 'UPDATE' | 'CREATE' | 'DELETE' | 'BLACKLIST' | 'SCHEDULE' | 'RESET' | 'CHECKLIST' | 'CONFIGURE_IPSEC';
  moClass: string;
  parameter: string;
  previousValue: string;
  proposedValue: string;
  rollbackValue: string;
  reason: string;
  confidence: 'A' | 'B' | 'C';
  impactScore: number; // 0..100
  approvalStatus: SonApprovalStatus;
  plan?: SonPlanTarget;
  /** Why this change is not part of the plan XML. */
  planBlock?: string;
  /** State of the network data this change was calculated from. */
  dataKey?: string;
}

export interface SonRunSummaryMetric {
  label: string;
  before: string | number;
  after: string | number;
  unit?: string;
  delta?: string;
  good?: boolean;
}

export interface SonRunResult {
  id: string;
  functionId: SonFunctionId;
  runAt: string;
  readinessStatus: SonReadiness;
  missingInputs: string[];
  notes: string[];
  paramsUsed: Record<string, string | number | boolean>;
  metrics: SonRunSummaryMetric[];
  changes: SonChangeItem[];
  dataKey?: string;
  chartData?: {
    kind: 'bars' | 'hourly' | 'matrix' | 'sectors';
    title: string;
    labels: string[];
    seriesA: number[];
    seriesB?: number[];
    seriesALabel?: string;
    seriesBLabel?: string;
    unit?: string;
  };
}

export interface SonWorkspaceState {
  runs: Partial<Record<SonFunctionId, SonRunResult>>;
  changeQueue: SonChangeItem[];
  transportLinks: TransportLink[];
  neighborHoStats: NeighborHoStat[];
  hourlyProfiles: HourlyCellProfile[];
  alarms: AlarmRecord[];
  baselineSnapshot: BaselineSnapshot | null;
  ascPool: AscTemplatePool;
}

export interface ManagedObject {
  class: string;
  fullClass: string;
  version: string;
  dn: string;
  parentDn: string;
  params: Record<string, string>;
  lists: Record<string, Record<string, string>[]>;
  dumpId: string;
}

export interface DumpCensusClass {
  className: string;
  fullClass: string;
  count: number;
  loaded: boolean;
  versions: string[];
  category: 'common' | '4G' | '5G' | '3G' | 'other';
}

export interface DumpMetadata {
  dumpId: string;
  fileName: string;
  vendor: 'nokia' | 'ericsson' | 'huawei' | 'zte';
  format: string;
  cmDataType: string;
  dateTime: string;
  swVersions: string[];
  byteSize: number;
  classes: DumpCensusClass[];
  totalObjects: number;
  malformedOffsets: number[];
  warnings: Issue[];
}

export interface CorrelationDiff {
  field: string;
  csdbValue: string | number | null;
  dumpValue: string | number | null;
  tolerance?: number;
  severity: 'warn' | 'error' | 'info';
  resolution?: 'accepted_dump' | 'kept_csdb' | 'flagged';
}

export interface CorrelationRecord {
  id: string;
  cellKey?: string;
  csdbCellName?: string;
  dumpCellName?: string;
  dumpCellKey?: string;
  siteCode: string;
  mrbtsId?: string;
  tech: Tech;
  bucket: CorrelationBucket;
  matchMethod?: string;
  confidence?: number;
  diffs: CorrelationDiff[];
  note?: string;
}

export interface KpiSeriesPoint {
  ts: string; // ISO hour/day
  cellKey: string;
  kpiId: string;
  value: number | null;
  num?: number | null;
  den?: number | null;
  failures?: number | null;
  samples?: number | null;
}

export interface KpiCellSummary {
  cellKey: string;
  kpiId: string;
  value: number | null;
  numSum: number;
  denSum: number;
  failures: number;
  samples: number;
  weighted: boolean;
  status: 'good' | 'warning' | 'bad' | 'critical' | 'no_data' | 'low_samples';
  baseline: number | null;
  robustZ: number | null;
  degradedPeriods: number;
  totalPeriods: number;
  persistence: 'chronic' | 'new' | 'intermittent' | 'recovered' | 'healthy' | 'insufficient';
  wilsonLower?: number | null;
  wilsonUpper?: number | null;
  detectorHits: ('absolute' | 'relative' | 'statistical')[];
  /** True when at least one ENABLED detector fired (Section 13.4). Areas and rule links use this. */
  degraded?: boolean;
}

export interface WorstCellScore {
  cellKey: string;
  siteKey: string;
  cellName: string;
  siteCode: string;
  tech: Tech;
  wcs: number;
  partialData: boolean;
  availableWeightShare: number;
  dominantKpiId: string;
  persistence: KpiCellSummary['persistence'];
  contributions: { kpiId: string; name: string; severity: number; impact: number; weight: number; weightedScore: number; value: number | null; samples: number }[];
}

export type SpatialClass = 'Layer-wide' | 'Area' | 'Small group' | 'Single site' | 'Single sector' | 'Single cell';

export interface ProblemArea {
  id: string;
  spatialClass: SpatialClass;
  title: string;
  dominantKpiId: string;
  dominantKpiName: string;
  tech: Tech | 'Mixed';
  siteKeys: string[];
  cellKeys: string[];
  hullPolygon: [number, number][]; // [lon, lat]
  center: [number, number]; // [lat, lon]
  degradedSites: number;
  totalSitesInHull: number;
  degradedShare: number;
  onsetTime: string;
  simultaneousOnset: boolean;
  commonFactors: { factor: string; value: string; insideShare: number; outsideShare: number }[];
  checklist: string[];
}

export interface RuleDefinition {
  id: string;
  version: number;
  tech: Tech | 'ENDC';
  category: string;
  basis: RuleBasis;
  severity: RuleSeverity;
  title: string;
  reference: string;
  scope: 'cell' | 'pair' | 'site' | 'network';
  requires: string[];
  params: Record<string, number | string | boolean>;
  kpiImpact: string[];
  recommendation: string;
}

export interface RuleViolation {
  id: string;
  ruleId: string;
  basis: RuleBasis;
  severity: RuleSeverity;
  category: string;
  tech: Tech | 'ENDC';
  title: string;
  reference: string;
  context: 'configured' | 'geometric' | 'internal' | 'network';
  cells: string[]; // cellKeys
  cellNames: string[];
  siteCodes: string[];
  evidence: Record<string, string | number | boolean | null>;
  message: string;
  recommendation: string;
  kpiImpact: string[];
  excepted?: boolean;
  exceptionReason?: string;
  exceptionExpiry?: string;
}

export interface RuleEvaluationSummary {
  ruleId: string;
  title: string;
  tech: Tech | 'ENDC';
  basis: RuleBasis;
  severity: RuleSeverity;
  status: RuleStatus;
  evaluatedCount: number;
  totalScopeCount: number;
  notEvaluatedReason?: string;
  violationCount: number;
  exceptedCount?: number;
  /** Findings counted but not stored one by one, see MAX_STORED_PER_RULE. */
  notListed?: number;
}

export interface RuleKpiLink {
  ruleId: string;
  ruleTitle: string;
  kpiId: string;
  kpiName: string;
  bothCount: number;       // violation & degraded
  violOnlyCount: number;   // violation & healthy
  degOnlyCount: number;    // no violation & degraded
  neitherCount: number;    // no violation & healthy
  lift: number;
  ciLow: number;
  ciHigh: number;
  pValue: number;
  qValue: number;          // Benjamini-Hochberg
  hint: string;
  isProbableContributor: boolean;
}

export interface RuleException {
  id: string;
  violationId: string;
  ruleId: string;
  cells: string[];
  reason: string;
  expiryDate: string;
  createdAt: string;
}

export interface ImportTemplate {
  id: string;
  name: string;
  headers: string[];
  fingerprint: string;
  mapping: Record<string, string>; // sourceCol -> canonicalField
  tech?: Tech | 'Mixed';
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  ts: string;
  action: string;
  detail: string;
  target?: string;
  previousValue?: string;
  newValue?: string;
}

export interface JobRecord {
  id: string;
  title: string;
  status: 'running' | 'completed' | 'cancelled' | 'error';
  done: number;
  total: number | null;
  unit: string;
  note?: string;
  startedAt: string;
  finishedAt?: string;
  cancelRequested?: boolean;
}

export interface DataQualityScore {
  source: string;
  completeness: number;
  validity: number;
  uniqueness: number;
  consistency: number;
  overall: number;
  reasons: string[];
}

export interface SourceImportRecord {
  id: string;
  type: 'csdb' | 'dump' | 'kpi';
  fileName: string;
  tech: Tech | 'Mixed';
  rowsOrObjects: number;
  importedAt: string;
  version: number;
  quality?: DataQualityScore;
  warnings: Issue[];
}

export interface ParamMappingEntry {
  field: string;
  selectedClass: string;
  selectedParam: string;
  scale: number;
  offset: number;
  confidence: 'A' | 'B' | 'C';
  userVerified: boolean;
  note: string;
  coverageCount: number;
  totalCells: number;
  sampleRaw: string[];
  sampleConverted: string[];
  plausible: boolean;
}

export interface CheckpointReview {
  state: 'open' | 'done' | 'na';
  note: string;
  updated: string;
}

export interface ProjectState {
  schemaVersion: number;
  appVersion: string;
  name: string;
  author: string;
  created: string;
  modified: string;
  isDirty: boolean;
  resultsStale: boolean;
  sites: Site[];
  nodes: NetworkNode[];
  sectors: Sector[];
  cells: Cell[];
  relations: Relation[];
  mos: ManagedObject[];
  /** What the user should know about the loaded dumps, such as cells that exist twice. */
  dumpNotes?: string[];
  dumps: DumpMetadata[];
  correlations: CorrelationRecord[];
  kpiSummaries: KpiCellSummary[];
  kpiRawPoints: KpiSeriesPoint[];
  unmatchedKpiRows: { file: string; row: number; cellKey: string; reason: string }[];
  worstCells: WorstCellScore[];
  problemAreas: ProblemArea[];
  violations: RuleViolation[];
  ruleSummaries: RuleEvaluationSummary[];
  ruleKpiLinks: RuleKpiLink[];
  ruleExceptions: RuleException[];
  /** Review state and note per optimization checkpoint. */
  checkpointReviews?: Record<string, CheckpointReview>;
  paramResolver: ParamMappingEntry[];
  sources: SourceImportRecord[];
  templates: ImportTemplate[];
  userSynonyms: Record<string, string[]>;
  auditLog: AuditEntry[];
  demoMeta?: {
    kind: 'clean' | 'faulty';
    injectedFaults: { category: string; description: string; cells: string[]; expectedRule?: string; expectedSpatial?: SpatialClass }[];
  };
  geojsonOverlay?: {
    name: string;
    features: GeoJSONFeature[];
  } | null;
  son?: SonWorkspaceState;
}

export interface GeoJSONFeature {
  type: 'Feature';
  properties?: Record<string, unknown>;
  geometry: {
    type: 'Point' | 'LineString' | 'Polygon' | 'MultiPolygon' | 'MultiLineString';
    coordinates: unknown;
  };
}
