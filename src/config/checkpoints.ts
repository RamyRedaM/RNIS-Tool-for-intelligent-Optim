import type { KpiCatalogEntry } from './defaults';

/**
 * Default optimization framework for 2G, 3G, 4G and 5G: bottlenecks, core KPIs and levers.
 * Everything here is a starting point. Thresholds are engineering defaults, not 3GPP limits, and can be edited on the screen.
 */

export type CheckpointTech = '2G' | '3G' | '4G' | '5G';
export type CheckpointGroup = 'bottleneck' | 'kpi' | 'lever';

export interface Checkpoint {
  id: string;
  tech: CheckpointTech;
  group: CheckpointGroup;
  name: string;
  enabled: boolean;
  /** Evidence: KPI ids of the KPI catalog, rule ids of the rule audit, and ids of other checkpoints. None of them = manual check. */
  kpis: string[];
  rules: string[];
  links: string[];
  /** Share of evaluated cells past the limit (or with a finding) above which the checkpoint is Watch or Act. */
  warnPct: number;
  failPct: number;
  action: string;
  /** SON functions that help with this checkpoint. */
  son: string[];
}

type K = KpiCatalogEntry;
const S = 'engineering default, not 3GPP';
/** Success or failure ratio from two counters. */
const ratio = (id: string, name: string, tech: CheckpointTech, family: string, num: string, den: string, good: number, bad: number, critical: number, reference: string, weight = 0): K => ({
  id, name, tech, family, formula: `100 * DIV(${num}, ${den})`, numerator: num, denominator: den, vendorBinding: '', unit: '%', direction: good > critical ? 'higher_better' : 'lower_better',
  good, warning: bad, bad, critical, minSamples: 50, weight, aggregation: 'ratio_from_counters', reference, thresholdSource: S,
});
/** Ready-made value, averaged over the period. */
const level = (id: string, name: string, tech: CheckpointTech, family: string, field: string, unit: K['unit'], good: number, bad: number, critical: number, reference: string, weight = 0): K => ({
  id, name, tech, family, formula: field, numerator: '', denominator: '', vendorBinding: '', unit, direction: good > critical ? 'higher_better' : 'lower_better',
  good, warning: bad, bad, critical, minSamples: 0, weight, aggregation: 'mean', reference, thresholdSource: S,
});

/**
 * KPIs added for the framework. Counter names are neutral: bind your own in the KPI Catalog or map the column in the import.
 * The new 3G, 4G and 5G KPIs have weight 0, so the Worst Cell Score stays comparable with earlier results. Raise the weight to include them.
 */
export const FRAMEWORK_KPIS: K[] = [
  ratio('GSM_CSSR', 'GSM Call Setup SR', '2G', 'Accessibility', 'GSM.CallSetupSucc', 'GSM.CallSetupAtt', 98.5, 97, 94, 'VERIFY', 3),
  ratio('GSM_SDCCH_CONG', 'GSM SDCCH Congestion', '2G', 'Capacity', 'GSM.SdcchBlocked', 'GSM.SdcchAtt', 0.5, 1, 3, 'VERIFY', 2),
  ratio('GSM_TCH_CONG', 'GSM TCH Congestion', '2G', 'Capacity', 'GSM.TchBlocked', 'GSM.TchAtt', 1, 2, 5, 'VERIFY', 2),
  ratio('GSM_SDCCH_DROP', 'GSM SDCCH Drop Rate', '2G', 'Retainability', 'GSM.SdcchDrop', 'GSM.SdcchSeiz', 0.5, 1.5, 3, 'VERIFY', 2),
  ratio('GSM_TCH_DROP', 'GSM TCH Drop Rate', '2G', 'Retainability', 'GSM.TchDrop', 'GSM.TchSeiz', 0.8, 1.5, 3, 'VERIFY', 3),
  level('GSM_RXLEV', 'GSM RxLev DL', '2G', 'Coverage', 'GSM.RxLevDl', 'dBm', -85, -95, -102, 'TS 45.008', 1),
  ratio('GSM_RXQUAL', 'GSM RxQual 0-4 Share', '2G', 'Quality', 'GSM.RxQual0to4', 'GSM.RxQualSamples', 97, 95, 90, 'TS 45.008', 2),
  ratio('GSM_HOSR', 'GSM Handover SR', '2G', 'Mobility', 'GSM.HoSucc', 'GSM.HoAtt', 97, 95, 90, 'VERIFY', 2),

  ratio('UMTS_RRC_SR', 'UMTS RRC Setup SR', '3G', 'Accessibility', 'RRC.SuccConnEstab', 'RRC.AttConnEstab', 99, 98, 95, 'TS 32.405 (VERIFY)'),
  ratio('UMTS_RAB_SR', 'UMTS RAB Setup SR', '3G', 'Accessibility', 'RAB.SuccEstab', 'RAB.AttEstab', 99, 98, 95, 'TS 32.405 (VERIFY)'),
  ratio('UMTS_SHO_SR', 'UMTS Soft Handover SR', '3G', 'Mobility', 'SHO.Succ', 'SHO.Att', 99, 98, 95, 'TS 32.405 (VERIFY)'),
  level('UMTS_SHO_OVERHEAD', 'UMTS Soft Handover Overhead', '3G', 'Capacity', 'SHO.OverheadPct', '%', 35, 45, 60, 'VERIFY'),
  level('UMTS_HSDPA_THP', 'UMTS HSDPA User Throughput', '3G', 'Throughput', 'HSDPA.UserThpMbps', 'Mbps', 3, 1.5, 0.7, 'VERIFY'),
  level('UMTS_HSUPA_THP', 'UMTS HSUPA User Throughput', '3G', 'Throughput', 'HSUPA.UserThpMbps', 'Mbps', 1, 0.5, 0.2, 'VERIFY'),
  level('UMTS_CODE_UTIL', 'UMTS Code Utilisation', '3G', 'Capacity', 'UMTS.CodeUtilPct', '%', 70, 85, 95, 'VERIFY'),
  level('UMTS_PWR_UTIL', 'UMTS DL Power Utilisation', '3G', 'Capacity', 'UMTS.DlPowerPct', '%', 70, 85, 95, 'VERIFY'),
  level('UMTS_ECNO', 'UMTS CPICH Ec/No', '3G', 'Quality', 'UMTS.CpichEcNo', 'dB', -10, -13, -16, 'TS 25.215'),

  level('LTE_RSRP', 'LTE RSRP', '4G', 'Coverage', 'LTE.RsrpDbm', 'dBm', -95, -105, -115, 'TS 36.214'),
  level('LTE_RSRQ', 'LTE RSRQ', '4G', 'Quality', 'LTE.RsrqDb', 'dB', -11, -14, -18, 'TS 36.214'),
  level('LTE_SINR', 'LTE SINR', '4G', 'Quality', 'LTE.SinrDb', 'dB', 10, 3, 0, 'TS 36.214'),
  level('LTE_CQI', 'LTE Average CQI', '4G', 'Quality', 'LTE.CqiAvg', 'count', 9, 7, 5, 'TS 36.213'),
  ratio('VOLTE_CSSR', 'VoLTE Call Setup SR', '4G', 'Accessibility', 'VoLTE.SetupSucc', 'VoLTE.SetupAtt', 99, 98, 95, 'VERIFY'),
  ratio('VOLTE_DROP', 'VoLTE Drop Rate', '4G', 'Retainability', 'VoLTE.Drop', 'VoLTE.Rel', 0.5, 1, 2.5, 'VERIFY'),
  level('VOLTE_MOS', 'VoLTE MOS', '4G', 'Quality', 'VoLTE.Mos', 'MOS', 3.8, 3.5, 3, 'ITU-T P.863'),
  level('VOLTE_DELAY', 'VoLTE Packet Delay', '4G', 'Latency', 'VoLTE.PacketDelayMs', 'ms', 50, 80, 100, 'TS 23.203 (QCI 1 budget 100 ms)'),
  ratio('LTE_CSFB_SR', 'LTE CSFB SR', '4G', 'Accessibility', 'CSFB.Succ', 'CSFB.Att', 98.5, 97, 93, 'VERIFY'),
  ratio('LTE_SRVCC_SR', 'LTE SRVCC SR', '4G', 'Mobility', 'SRVCC.Succ', 'SRVCC.Att', 97, 95, 90, 'VERIFY'),

  ratio('NR_RRC_SR', 'NR Session Setup SR (RRC)', '5G', 'Accessibility', 'NR.RrcSetupSucc', 'NR.RrcSetupAtt', 99, 98, 95, 'TS 28.552'),
  ratio('NR_PDU_SR', 'NR PDU Session Setup SR', '5G', 'Accessibility', 'NR.PduSessionSucc', 'NR.PduSessionAtt', 99, 98, 95, 'TS 28.552'),
  ratio('NR_SCG_DROP', 'NR SCG Drop Rate', '5G', 'Retainability', 'NR.ScgRelAbnormal', 'NR.ScgRelTot', 1, 2, 5, 'VERIFY'),
  level('NR_SS_RSRP', 'NR SS-RSRP', '5G', 'Coverage', 'NR.SsRsrpDbm', 'dBm', -95, -105, -115, 'TS 38.215'),
  level('NR_SS_SINR', 'NR SS-SINR', '5G', 'Quality', 'NR.SsSinrDb', 'dB', 10, 3, 0, 'TS 38.215'),
  ratio('NR_BEAM_SR', 'NR Beam Success Rate', '5G', 'Mobility', 'NR.BeamSucc', 'NR.BeamAtt', 98, 95, 90, 'VERIFY'),
  level('NR_LATENCY', 'NR User Plane Latency', '5G', 'Latency', 'NR.LatencyMs', 'ms', 15, 25, 40, 'VERIFY'),
  level('NR_BLER', 'NR DL Initial BLER', '5G', 'Quality', 'NR.InitialBlerPct', '%', 11, 15, 25, 'usual link adaptation target 10%'),
  level('NR_SLICE_SLA', 'NR Slice SLA Compliance', '5G', 'Slicing', 'NR.SliceSlaPct', '%', 99, 97, 95, 'operator SLA'),
];

type Extra = Partial<Pick<Checkpoint, 'kpis' | 'rules' | 'links' | 'son' | 'warnPct' | 'failPct'>>;
const pack = (tech: CheckpointTech, group: CheckpointGroup, letter: string, rows: [string, string, Extra?][]): Checkpoint[] => rows.map(([name, action, x], i) => ({
  id: `${tech}-${letter}${i + 1}`, tech, group, name, enabled: true, kpis: [], rules: [], links: [], son: [], warnPct: 2, failPct: 5, action, ...x,
}));

export const DEFAULT_CHECKPOINTS: Checkpoint[] = [
  // ---------------------------------------------------------------- 2G
  ...pack('2G', 'bottleneck', 'B', [
    ['Co-channel and adjacent interference', 'Replan BCCH and BSIC, then check tilt of the strongest interferer.', { kpis: ['GSM_RXQUAL'], rules: ['GSM-BCH-001', 'GSM-BSI-001'], son: ['bcch_gfo'], warnPct: 0 }],
    ['Signalling and traffic congestion', 'Compare SDCCH and TCH load in the busy hour before adding TRX.', { kpis: ['GSM_SDCCH_CONG', 'GSM_TCH_CONG'] }],
    ['Legacy footprint cost', 'Compare traffic, energy, licence and maintenance cost per 2G site with its remaining users.'],
  ]),
  ...pack('2G', 'kpi', 'K', [
    ['Call setup success rate (CSSR)', 'Split into SDCCH access, SDCCH drop and TCH assignment.', { kpis: ['GSM_CSSR'] }],
    ['SDCCH congestion', 'Check location updates and SMS load, then SDCCH sizing.', { kpis: ['GSM_SDCCH_CONG'] }],
    ['TCH congestion', 'Check half rate, TRX faults and load sharing.', { kpis: ['GSM_TCH_CONG'] }],
    ['SDCCH drop rate', 'Check coverage and interference on the BCCH TRX.', { kpis: ['GSM_SDCCH_DROP'] }],
    ['TCH drop rate', 'Split by cause: radio, handover, Abis.', { kpis: ['GSM_TCH_DROP'] }],
    ['RxLev', 'Check tilt, power and feeder loss.', { kpis: ['GSM_RXLEV'] }],
    ['RxQual', 'Good level with bad quality points to interference.', { kpis: ['GSM_RXQUAL'] }],
    ['Handover success rate (HOSR)', 'Check missing neighbours and equal BCCH and BSIC.', { kpis: ['GSM_HOSR'] }],
  ]),
  ...pack('2G', 'lever', 'L', [
    ['BCCH and BSIC reuse', 'Run the BCCH plan with your own channel list.', { links: ['2G-B1'], son: ['bcch_gfo'] }],
    ['Downtilt', 'Lower tilt only where level is good and quality is bad.', { links: ['2G-B1', '2G-K6', '2G-K7'] }],
    ['TRX and dynamic SDCCH sizing', 'Size from busy hour Erlang per cell.', { links: ['2G-B2'] }],
    ['LAC boundary and reselection tuning', 'Move the boundary away from busy roads and review reselection hysteresis.', { rules: ['GSM-LAC-001'], links: ['2G-K2'], warnPct: 0 }],
    ['Targeted sunsetting', 'List sites where 3G, 4G or 5G already covers the 2G users and devices.'],
  ]),
  // ---------------------------------------------------------------- 3G
  ...pack('3G', 'bottleneck', 'B', [
    ['Pilot pollution', 'Find areas with more than three pilots of similar strength and reduce tilt or CPICH of the weakest server.', { kpis: ['UMTS_ECNO'] }],
    ['Code and power exhaustion', 'Move traffic to a second carrier or LTE before raising power.', { kpis: ['UMTS_CODE_UTIL', 'UMTS_PWR_UTIL'], son: ['mlb_wcdma'] }],
    ['Soft handover overhead', 'Reduce the active set window step by step.', { kpis: ['UMTS_SHO_OVERHEAD'] }],
  ]),
  ...pack('3G', 'kpi', 'K', [
    ['RRC setup success', 'Check uplink noise, CE and admission.', { kpis: ['UMTS_RRC_SR'] }],
    ['RAB setup success', 'Check code, power and Iub blocking.', { kpis: ['UMTS_RAB_SR'] }],
    ['CS drop rate', 'Check missing neighbours and inter-system handover.', { kpis: ['UMTS_CS_DROP'] }],
    ['PS drop rate', 'Check HSDPA mobility and uplink noise.', { kpis: ['UMTS_PS_DROP'] }],
    ['Soft handover success (HOSR)', 'Check scrambling codes and neighbour lists.', { kpis: ['UMTS_SHO_SR'] }],
    ['HSDPA throughput', 'Check codes, power left for HSDPA and Iub.', { kpis: ['UMTS_HSDPA_THP'] }],
    ['HSUPA throughput', 'Check uplink noise and CE.', { kpis: ['UMTS_HSUPA_THP'] }],
  ]),
  ...pack('3G', 'lever', 'L', [
    ['Scrambling code planning', 'Remove equal codes among neighbours.', { rules: ['UMTS-PSC-001', 'UMTS-PSC-002'], son: ['pci_reuse'], warnPct: 0 }],
    ['CPICH, DL power and closed-loop power control', 'Balance CPICH against traffic power, then check power control targets.', { links: ['3G-B1', '3G-B2'] }],
    ['Active set and handover windows', 'Tune 1a, 1b and 1c windows in small steps.', { rules: ['UMTS-NBR-001'], links: ['3G-B3', '3G-K5'] }],
    ['Refarming', 'Check that the remaining 3G load fits before a carrier moves to LTE or NR.'],
  ]),
  // ---------------------------------------------------------------- 4G
  ...pack('4G', 'bottleneck', 'B', [
    ['PCI collisions', 'Replan PCI, then clean relations that store the old value.', { rules: ['LTE-PCI-002', 'LTE-PCI-003', 'LTE-PCI-004'], son: ['pci_reuse_lte'], warnPct: 0 }],
    ['PRB saturation', 'Balance layers first, then plan carriers or sectors.', { kpis: ['LTE_PRB_DL'] }],
    ['VoLTE and CSFB call setup and handovers', 'Separate radio, core and target layer failures.', { kpis: ['VOLTE_CSSR', 'LTE_CSFB_SR', 'LTE_HOSR'] }],
  ]),
  ...pack('4G', 'kpi', 'K', [
    ['RRC setup success', 'Check PRACH, uplink noise and admission.', { kpis: ['LTE_RRC_SR'] }],
    ['E-RAB setup success', 'Split radio and core causes.', { kpis: ['LTE_ERAB_SR'] }],
    ['E-RAB drop rate', 'Check coverage edge, missing neighbours and interference.', { kpis: ['LTE_ERAB_DROP'] }],
    ['PRB utilisation', 'Use the busy hour, not the daily mean.', { kpis: ['LTE_PRB_DL'] }],
    ['RSRP', 'Check tilt, power and missing sites.', { kpis: ['LTE_RSRP'] }],
    ['RSRQ', 'Low RSRQ with good RSRP points to load or overlap.', { kpis: ['LTE_RSRQ'] }],
    ['SINR', 'Check overlap and PCI mod 3.', { kpis: ['LTE_SINR'] }],
    ['VoLTE MOS', 'Check packet loss, jitter and codec.', { kpis: ['VOLTE_MOS'] }],
    ['VoLTE latency', 'Check scheduling, TTI bundling and transport.', { kpis: ['VOLTE_DELAY'] }],
    ['VoLTE drop rate', 'Check handover and SRVCC thresholds.', { kpis: ['VOLTE_DROP'] }],
  ]),
  ...pack('4G', 'lever', 'L', [
    ['PCI and ANR hygiene', 'Fix PCI, then missing, one-way and outdated relations.', { rules: ['LTE-NBR-001', 'LTE-NBR-002', 'LTE-NBR-005', 'LTE-NBR-006'], links: ['4G-B1'], son: ['pci_reuse_lte', 'anr', 'anr_4g_cleanup'], warnPct: 0 }],
    ['ICIC and eICIC', 'Use where RSRP is good but SINR at the cell edge is bad.', { links: ['4G-K6', '4G-K7'] }],
    ['CIO, A3 and A5 mobility offsets', 'Change one step per week and compare too-early and too-late handovers.', { kpis: ['LTE_HOSR'], rules: ['LTE-MOB-001', 'LTE-MOB-002', 'LTE-MOB-005'], son: ['mro_lte'] }],
    ['CQI, MCS and scheduler tuning', 'Check CQI against SINR before changing the scheduler.', { kpis: ['LTE_CQI'], links: ['4G-B2', '4G-K7'] }],
    ['VoLTE SRVCC and CSFB thresholds', 'Align thresholds with real 3G and 2G coverage.', { kpis: ['LTE_SRVCC_SR'], links: ['4G-B3'], son: ['anr_4g_irat'] }],
  ]),
  // ---------------------------------------------------------------- 5G
  ...pack('5G', 'bottleneck', 'B', [
    ['Beam mismatch', 'Compare beam failures with the SSB beam pattern and the site environment.', { kpis: ['NR_BEAM_SR'] }],
    ['EN-DC anchor and leg drops', 'Check the anchor relation and X2 first, then the thresholds.', { kpis: ['NR_SGNB_ADD_SR', 'NR_SCG_DROP'], rules: ['ENDC-001', 'ENDC-002', 'ENDC-003'], son: ['anr_5g'], warnPct: 0 }],
    ['DSS trade-offs', 'Compare LTE and NR throughput on the shared carrier before and after DSS.'],
    ['Slice SLA drift', 'Compare the SLA per slice with PRB shares and core path.', { kpis: ['NR_SLICE_SLA'] }],
  ]),
  ...pack('5G', 'kpi', 'K', [
    ['NR session setup success', 'Check PRACH, coverage and admission.', { kpis: ['NR_RRC_SR'] }],
    ['NR retainability', 'Check coverage edge and SCG release thresholds.', { kpis: ['NR_ABNORM_REL'] }],
    ['PDU session setup success', 'Split radio, SMF and UPF causes.', { kpis: ['NR_PDU_SR'] }],
    ['SS-RSRP', 'Check SSB power, tilt and beam pattern.', { kpis: ['NR_SS_RSRP'] }],
    ['SS-SINR', 'Check SSB overlap and TDD alignment.', { kpis: ['NR_SS_SINR'] }],
    ['Beam success', 'Check beam recovery and SSB period.', { kpis: ['NR_BEAM_SR'] }],
    ['Latency', 'Split radio, transport and UPF.', { kpis: ['NR_LATENCY'] }],
    ['BLER', 'Check link adaptation target and interference.', { kpis: ['NR_BLER'] }],
  ]),
  ...pack('5G', 'lever', 'L', [
    ['SSB and CSI-RS beam shaping, Massive MIMO weights', 'Choose the beam pattern per environment: high-rise, street or open area.', { rules: ['NR-SSB-001', 'NR-SSB-002', 'NR-FRQ-003'], links: ['5G-B1', '5G-K4', '5G-K5'], warnPct: 0 }],
    ['NSA anchor and SCG addition or change tuning', 'Align B1 addition with the release threshold.', { rules: ['ENDC-004', 'ENDC-005', 'ENDC-006'], links: ['5G-B2'], son: ['anr_5g'], warnPct: 0 }],
    ['DSS power and RB guards', 'Set minimum shares for LTE and NR and review them each month.'],
    ['Slice, UPF and edge placement', 'Move the UPF closer only where the latency target needs it.', { links: ['5G-B4', '5G-K7'] }],
  ]),
];
