import { DEFAULT_CONFIG, DEFAULT_KPI_CATALOG, type KpiCatalogEntry, type RnisConfig } from '../config/defaults';
import { SpatialGridIndex, angleDiffDeg, bearingDegrees, haversineMeters } from '../geo/geodesy';
import { earfcnToFreqMHz, gscnToFreqMHz, nrArfcnCandidateBands, nrArfcnToFreqMHz, prachMaxRadiusKm, prachRootsNeeded, prachRootsUsed, zczcToNcs } from '../model/bands';
import type {
  Cell, KpiCellSummary, Relation, RuleDefinition, RuleEvaluationSummary,
  RuleException, RuleKpiLink, RuleViolation, Site,
} from '../model/types';
import { uid } from '../core/security';
import { secondCopies } from '../model/identifiers';

/**
 * 3GPP planning rule engine (Section 15): LTE, NR, EN-DC and UMTS packs, plus lift, Fisher exact test and BH correction.
 * A rule with missing inputs reports NOT_EVALUATED, never PASS. Coverage counts cells, not pairs.
 */

export const RULE_CATALOG: RuleDefinition[] = [
  // LTE pack
  { id: 'LTE-PCI-001', version: 1, tech: '4G', category: 'PCI', basis: 'S', severity: 'critical', title: 'LTE PCI range (0-503)', reference: 'TS 36.211 cl. 6.11', scope: 'cell', requires: ['lte.pci'], params: {}, kpiImpact: ['LTE_RRC_SR', 'LTE_HOSR'], recommendation: 'Reassign PCI inside 0..503.' },
  { id: 'LTE-PCI-002', version: 1, tech: '4G', category: 'PCI', basis: 'D', severity: 'critical', title: 'LTE PCI collision', reference: 'TS 36.211 cl. 6.11', scope: 'pair', requires: ['lte.pci', 'lte.earfcnDl', 'lat', 'lon'], params: { maxDistanceKm: 5 }, kpiImpact: ['LTE_RRC_SR', 'LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Change PCI on one offending cell to avoid same PCI on co-channel neighbours.' },
  { id: 'LTE-PCI-003', version: 1, tech: '4G', category: 'PCI', basis: 'D', severity: 'critical', title: 'LTE PCI confusion', reference: 'TS 36.300', scope: 'cell', requires: ['lte.pci', 'lte.earfcnDl', 'lat', 'lon'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Replan PCI so no serving cell sees two co-channel neighbours with identical PCI.' },
  { id: 'LTE-PCI-004', version: 1, tech: '4G', category: 'PCI', basis: 'D', severity: 'major', title: 'LTE PCI mod 3 clash', reference: 'TS 36.211 cl. 6.10.1', scope: 'pair', requires: ['lte.pci', 'lte.earfcnDl'], params: {}, kpiImpact: ['LTE_ERAB_DROP', 'LTE_HOSR'], recommendation: 'Assign distinct PCI mod 3 values across co-sited/facing co-channel sectors.' },
  { id: 'LTE-PCI-005', version: 1, tech: '4G', category: 'PCI', basis: 'D', severity: 'minor', title: 'LTE PCI mod 6 clash (1-port)', reference: 'TS 36.211 cl. 6.10.1.2', scope: 'pair', requires: ['lte.pci', 'lte.antennaPorts'], params: {}, kpiImpact: ['LTE_ERAB_DROP'], recommendation: 'Separate PCI mod 6 on 1-port co-channel cells.' },
  { id: 'LTE-RSI-001', version: 1, tech: '4G', category: 'PRACH', basis: 'S', severity: 'critical', title: 'LTE RSI range (0-837)', reference: 'TS 36.211 cl. 5.7.2', scope: 'cell', requires: ['lte.rsi'], params: {}, kpiImpact: ['LTE_RRC_SR'], recommendation: 'Set PRACH rootSeqIndex within 0..837.' },
  { id: 'LTE-RSI-002', version: 1, tech: '4G', category: 'PRACH', basis: 'D', severity: 'major', title: 'LTE root sequence overlap (mod 838)', reference: 'TS 36.211 cl. 5.7.2', scope: 'pair', requires: ['lte.rsi', 'lte.zczc', 'lte.earfcnDl'], params: {}, kpiImpact: ['LTE_RRC_SR'], recommendation: 'Shift rootSeqIndex with sufficient guard roots considering wrap-around at 838.' },
  { id: 'LTE-RSI-003', version: 1, tech: '4G', category: 'PRACH', basis: 'D', severity: 'major', title: 'LTE Ncs smaller than cell range', reference: 'TS 36.211 Table 5.7.2-2', scope: 'cell', requires: ['lte.zczc', 'lte.plannedRadiusKm'], params: {}, kpiImpact: ['LTE_RRC_SR'], recommendation: 'Increase prachCS (Ncs) so max supported radius covers planned cell range.' },
  { id: 'LTE-TAC-001', version: 1, tech: '4G', category: 'Mobility', basis: 'E', severity: 'major', title: 'LTE TAC site consistency and islands', reference: 'TS 23.401', scope: 'site', requires: ['lte.tac'], params: {}, kpiImpact: ['LTE_S1_SR'], recommendation: 'Verify intentional TAC boundary; align co-sited cells to one TAC.' },
  { id: 'LTE-FRQ-001', version: 1, tech: '4G', category: 'Frequency', basis: 'S', severity: 'critical', title: 'LTE EARFCN / BW validity', reference: 'TS 36.101 Table 5.7.3-1', scope: 'cell', requires: ['lte.earfcnDl', 'lte.dlBwMHz'], params: {}, kpiImpact: ['LTE_AVAIL'], recommendation: 'Verify EARFCN falls in band and channel bandwidth is permitted.' },
  { id: 'LTE-TDD-001', version: 1, tech: '4G', category: 'TDD', basis: 'D', severity: 'critical', title: 'LTE TDD frame configuration mismatch', reference: 'TS 36.211 cl. 4.2', scope: 'pair', requires: ['lte.tddConfig'], params: {}, kpiImpact: ['LTE_ERAB_DROP', 'LTE_RRC_SR'], recommendation: 'Synchronise UL/DL subframe assignment and special subframe across neighbouring TDD cells.' },
  { id: 'LTE-NBR-001', version: 1, tech: '4G', category: 'Neighbours', basis: 'E', severity: 'major', title: 'Missing geometric LTE neighbour', reference: 'Engineering Practice', scope: 'pair', requires: ['lat', 'lon', 'azimuthDeg', 'lte.earfcnDl'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Add bidirectional LNREL between facing co-channel cells.' },
  { id: 'LTE-NBR-002', version: 1, tech: '4G', category: 'Neighbours', basis: 'E', severity: 'minor', title: 'One-way LTE neighbour relation', reference: 'Engineering Practice', scope: 'pair', requires: ['relations'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Add reciprocal relation unless asymmetric offloading is intentional.' },
  { id: 'LTE-NBR-003', version: 1, tech: '4G', category: 'Neighbours', basis: 'E', severity: 'minor', title: 'Far LTE neighbour relation', reference: 'Engineering Practice', scope: 'pair', requires: ['relations', 'lat', 'lon'], params: {}, kpiImpact: ['LTE_ERAB_DROP'], recommendation: 'Review overshooting or prune unnecessary long-distance relation.' },
  { id: 'LTE-NBR-005', version: 1, tech: '4G', category: 'Neighbours', basis: 'D', severity: 'major', title: 'Stale external PCI/TAC in relation', reference: 'Engineering Practice', scope: 'pair', requires: ['relations.externalPci'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Update external neighbour definition to match target live PCI/TAC.' },
  { id: 'LTE-NBR-006', version: 1, tech: '4G', category: 'Neighbours', basis: 'E', severity: 'major', title: 'Handover blocked on close neighbour', reference: 'Engineering Practice', scope: 'pair', requires: ['relations'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Confirm whether handover blacklist is intentional.' },
  { id: 'LTE-MOB-003', version: 1, tech: '4G', category: 'Mobility', basis: 'D', severity: 'major', title: 'LTE A1 stop below A2 start', reference: 'TS 36.331 cl. 5.5.4.2-3', scope: 'cell', requires: ['lte.a1ThresholdDbm', 'lte.a2ThresholdDbm'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Set A1 stop threshold at or above A2 start threshold to avoid measurement loop.' },
  { id: 'LTE-MOB-001', version: 1, tech: '4G', category: 'Mobility', basis: 'O', severity: 'minor', title: 'LTE A3 effective margin outside policy', reference: 'TS 36.331 cl. 5.5.4.4', scope: 'cell', requires: ['lte.a3OffsetDb', 'lte.hysA3Db'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Review A3 offset + hysteresis against operator golden mobility policy.' },

  { id: 'LTE-PCI-006', version: 1, tech: '4G', category: 'PCI', basis: 'D', severity: 'minor', title: 'LTE uplink DMRS sequence group clash', reference: 'TS 36.211 cl. 5.5.1.3', scope: 'pair', requires: ['lte.pci', 'lte.deltaSs'], params: {}, kpiImpact: ['LTE_ERAB_DROP'], recommendation: 'Change PCI or groupAssignmentPUSCH so the effective sequence groups differ.' },
  { id: 'LTE-RSI-004', version: 1, tech: '4G', category: 'PRACH', basis: 'D', severity: 'major', title: 'LTE high-speed flag differs between neighbours', reference: 'TS 36.211 cl. 5.7.2', scope: 'pair', requires: ['lte.highSpeedFlag'], params: {}, kpiImpact: ['LTE_RRC_SR'], recommendation: 'Use the same restricted or unrestricted set on neighbouring cells, or separate their root sequences.' },
  { id: 'LTE-ID-001', version: 1, tech: '4G', category: 'Identity', basis: 'S', severity: 'critical', title: 'LTE eNB ID, cell ID and ECI uniqueness', reference: 'TS 36.413 cl. 9.2.1.37', scope: 'cell', requires: ['lte.enbId'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Correct the duplicate or out-of-range identity.' },
  { id: 'LTE-FRQ-002', version: 1, tech: '4G', category: 'Frequency', basis: 'D', severity: 'major', title: 'LTE co-sited carriers overlap', reference: 'TS 36.101', scope: 'pair', requires: ['lte.earfcnDl', 'lte.dlBwMHz'], params: {}, kpiImpact: ['LTE_ERAB_DROP'], recommendation: 'Correct EARFCN or bandwidth so carriers on one sector do not partially overlap.' },
  { id: 'LTE-NBR-004', version: 1, tech: '4G', category: 'Neighbours', basis: 'O', severity: 'minor', title: 'LTE neighbour count outside limits', reference: 'Vendor limit', scope: 'cell', requires: ['relations'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Add neighbours to cells with none, and prune lists above the vendor limit.' },
  { id: 'LTE-MOB-002', version: 1, tech: '4G', category: 'Mobility', basis: 'E', severity: 'minor', title: 'LTE cell individual offsets not symmetric', reference: 'TS 36.331', scope: 'pair', requires: ['relations.cioDb'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Set reciprocal offsets on both directions unless load steering is intended.' },
  { id: 'LTE-MOB-004', version: 1, tech: '4G', category: 'Mobility', basis: 'D', severity: 'major', title: 'LTE coverage thresholds in wrong order', reference: 'TS 36.331, vendor guide', scope: 'cell', requires: ['lte.a2ThresholdDbm', 'lte.a5Threshold1Dbm'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Keep blind redirect below A5 threshold 1, and A5 threshold 1 below A2 start.' },
  { id: 'LTE-MOB-005', version: 1, tech: '4G', category: 'Mobility', basis: 'E', severity: 'minor', title: 'LTE A5 target threshold below serving threshold', reference: 'TS 36.331 cl. 5.5.4.6', scope: 'cell', requires: ['lte.a5Threshold1Dbm', 'lte.a5Threshold2Dbm'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Raise A5 threshold 2 to threshold 1 or above, unless a load or priority policy explains it.' },
  { id: 'LTE-IDL-001', version: 1, tech: '4G', category: 'Idle mode', basis: 'S', severity: 'major', title: 'LTE qRxLevMin range', reference: 'TS 36.331', scope: 'cell', requires: ['lte.qRxLevMinDbm'], params: {}, kpiImpact: ['LTE_RRC_SR'], recommendation: 'Set qRxLevMin between -140 and -44 dBm.' },
  { id: 'LTE-PWR-001', version: 1, tech: '4G', category: 'Power', basis: 'O', severity: 'minor', title: 'LTE power differs between sectors', reference: 'TS 36.104, vendor', scope: 'site', requires: ['lte.pMaxDbm'], params: {}, kpiImpact: ['LTE_ERAB_DROP'], recommendation: 'Confirm that unequal power on one site and carrier is intended.' },
  { id: 'LTE-PHY-001', version: 1, tech: '4G', category: 'Coverage', basis: 'E', severity: 'major', title: 'LTE overshooting', reference: 'Engineering Practice', scope: 'cell', requires: ['taP95Km', 'lat', 'lon'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Review tilt and power. Users connect from far beyond the first neighbour ring.' },

  // NR pack
  { id: 'NR-PCI-001', version: 1, tech: '5G', category: 'PCI', basis: 'S', severity: 'critical', title: 'NR PCI range (0-1007)', reference: 'TS 38.211 cl. 7.4.2.1', scope: 'cell', requires: ['nr.pci'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Reassign NR PCI inside 0..1007.' },
  { id: 'NR-PCI-002', version: 1, tech: '5G', category: 'PCI', basis: 'D', severity: 'critical', title: 'NR PCI collision', reference: 'TS 38.211 cl. 7.4.2', scope: 'pair', requires: ['nr.pci', 'nr.ssbArfcn', 'lat', 'lon'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Reassign NR PCI on co-channel neighbouring cell.' },
  { id: 'NR-PCI-003', version: 1, tech: '5G', category: 'PCI', basis: 'D', severity: 'critical', title: 'NR PCI confusion', reference: 'TS 38.300', scope: 'cell', requires: ['nr.pci', 'nr.ssbArfcn'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Resolve duplicate NR PCI among neighbours.' },
  { id: 'NR-PCI-004', version: 1, tech: '5G', category: 'PCI', basis: 'D', severity: 'major', title: 'NR PCI mod 3 clash', reference: 'TS 38.211 cl. 7.4.2.2', scope: 'pair', requires: ['nr.pci', 'nr.ssbArfcn'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Separate NR PCI mod 3 on facing/co-sited cells.' },
  { id: 'NR-FRQ-003', version: 1, tech: '5G', category: 'SSB', basis: 'S', severity: 'major', title: 'NR GSCN raster validity', reference: 'TS 38.104 Table 5.4.3.3-1', scope: 'cell', requires: ['nr.gscn'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Ensure GSCN falls inside the valid band raster range (NSA-only info if off-raster).' },
  { id: 'NR-TDD-001', version: 1, tech: '5G', category: 'TDD', basis: 'D', severity: 'critical', title: 'NR TDD pattern mismatch', reference: 'TS 38.213 cl. 11.1', scope: 'pair', requires: ['nr.tddPattern'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Align TDD slot pattern and frame offset across neighbouring NR cells.' },
  { id: 'NR-SSB-001', version: 1, tech: '5G', category: 'SSB', basis: 'S', severity: 'major', title: 'NR SSB period valid set', reference: 'TS 38.331', scope: 'cell', requires: ['nr.ssbPeriodMs'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'SSB periodicity must be 5, 10, 20, 40, 80, or 160 ms.' },
  { id: 'NR-MOB-002', version: 1, tech: '5G', category: 'Mobility', basis: 'D', severity: 'major', title: 'NR A1 stop below A2 start', reference: 'TS 38.331 cl. 5.5.4.2-3', scope: 'cell', requires: ['nr.a1ThresholdDbm', 'nr.a2ThresholdDbm'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Ensure NR A1 stop >= A2 start.' },

  { id: 'NR-PCI-005', version: 1, tech: '5G', category: 'PCI', basis: 'D', severity: 'minor', title: 'NR PCI mod 4 clash (PBCH DM-RS)', reference: 'TS 38.211 cl. 7.4.3.1', scope: 'pair', requires: ['nr.pci', 'nr.ssbArfcn'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Separate PCI mod 4 where mod 3 is already clean.' },
  { id: 'NR-PCI-006', version: 1, tech: '5G', category: 'PCI', basis: 'D', severity: 'minor', title: 'NR uplink sequence group clash (mod 30)', reference: 'TS 38.211 cl. 6.3.2.2, 6.4.1', scope: 'pair', requires: ['nr.pci'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Change PCI, or configure separate hopping IDs.' },
  { id: 'NR-RSI-001', version: 1, tech: '5G', category: 'PRACH', basis: 'S', severity: 'critical', title: 'NR root sequence range', reference: 'TS 38.211 cl. 6.3.3.1', scope: 'cell', requires: ['nr.rsi', 'nr.prachSeqLength'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Use 0..837 for length 839 and 0..137 for length 139.' },
  { id: 'NR-RSI-002', version: 1, tech: '5G', category: 'PRACH', basis: 'D', severity: 'major', title: 'NR root sequence overlap', reference: 'TS 38.211 cl. 6.3.3.1', scope: 'pair', requires: ['nr.rsi', 'nr.zczc', 'nr.prachSeqLength'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Shift the root sequence index, or separate PRACH time or frequency.' },
  { id: 'NR-RSI-003', version: 1, tech: '5G', category: 'PRACH', basis: 'D', severity: 'major', title: 'NR Ncs smaller than cell range', reference: 'TS 38.211 Tables 6.3.3.1-5 to -7', scope: 'cell', requires: ['nr.zczc', 'nr.plannedRadiusKm'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Increase the zero correlation zone index.' },
  { id: 'NR-FRQ-001', version: 1, tech: '5G', category: 'Frequency', basis: 'S', severity: 'critical', title: 'NR-ARFCN raster and band', reference: 'TS 38.104 cl. 5.4.2', scope: 'cell', requires: ['nr.arfcnDl'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Choose an NR-ARFCN on the channel raster, with the full channel inside the band.' },
  { id: 'NR-FRQ-002', version: 1, tech: '5G', category: 'Frequency', basis: 'S', severity: 'major', title: 'NR bandwidth for the band', reference: 'TS 38.104 Table 5.3.5-1', scope: 'cell', requires: ['nr.arfcnDl', 'nr.bwMHz'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Use a bandwidth allowed for the band. Check the table against your 3GPP release.' },
  { id: 'NR-FRQ-004', version: 1, tech: '5G', category: 'SSB', basis: 'D', severity: 'critical', title: 'NR SSB outside the carrier', reference: 'TS 38.104 cl. 5.4.3', scope: 'cell', requires: ['nr.gscn', 'nr.arfcnDl', 'nr.bwMHz', 'nr.ssbScsKHz'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Move the SSB so all 20 resource blocks lie inside the carrier.' },
  { id: 'NR-FRQ-005', version: 1, tech: '5G', category: 'SSB', basis: 'E', severity: 'major', title: 'NR SSB frequency differs on one carrier', reference: 'TS 38.300', scope: 'pair', requires: ['nr.ssbArfcn', 'nr.arfcnDl'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Align the SSB frequency so neighbours stay intra-frequency.' },
  { id: 'NR-ID-001', version: 1, tech: '5G', category: 'Identity', basis: 'S', severity: 'critical', title: 'NR gNB ID, cell ID and NCI uniqueness', reference: 'TS 38.413 cl. 9.3.1.6', scope: 'cell', requires: ['nr.gnbId', 'nr.gnbIdLength'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Correct the gNB ID length, value, or duplicate identity.' },
  { id: 'NR-ID-002', version: 1, tech: '5G', category: 'Identity', basis: 'O', severity: 'minor', title: 'NR mixed gNB ID lengths', reference: 'Operator policy', scope: 'network', requires: ['nr.gnbIdLength'], params: {}, kpiImpact: [], recommendation: 'Use one gNB ID length across the network.' },
  { id: 'NR-TAC-001', version: 1, tech: '5G', category: 'Mobility', basis: 'E', severity: 'major', title: 'NR TAC range and site consistency', reference: 'TS 23.003, 23.501', scope: 'site', requires: ['nr.tac'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Align co-sited cells to one TAC, or confirm the boundary.' },
  { id: 'NR-SSB-002', version: 1, tech: '5G', category: 'SSB', basis: 'E', severity: 'minor', title: 'NR SSB period differs between neighbours', reference: 'TS 38.331', scope: 'pair', requires: ['nr.ssbPeriodMs'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Align SSB period and measurement timing on one layer.' },
  { id: 'NR-BWP-001', version: 1, tech: '5G', category: 'BWP', basis: 'S', severity: 'major', title: 'NR BWP outside the carrier', reference: 'TS 38.211 cl. 4.4.5', scope: 'cell', requires: ['nr.bwpStartRb', 'nr.bwpNumRb', 'nr.bwMHz'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Correct the BWP start or size.' },
  { id: 'NR-NBR-001', version: 1, tech: '5G', category: 'Neighbours', basis: 'E', severity: 'major', title: 'Missing geometric NR neighbour', reference: 'Engineering Practice', scope: 'pair', requires: ['relations', 'lat', 'lon', 'azimuthDeg'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Add the relation between facing co-channel NR cells.' },
  { id: 'NR-NBR-002', version: 1, tech: '5G', category: 'Neighbours', basis: 'E', severity: 'minor', title: 'One-way NR neighbour relation', reference: 'Engineering Practice', scope: 'pair', requires: ['relations'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Add the reciprocal relation.' },
  { id: 'NR-NBR-003', version: 1, tech: '5G', category: 'Neighbours', basis: 'E', severity: 'minor', title: 'Far NR neighbour relation', reference: 'Engineering Practice', scope: 'pair', requires: ['relations', 'lat', 'lon'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Review overshooting, or remove the relation.' },
  { id: 'NR-NBR-004', version: 1, tech: '5G', category: 'Neighbours', basis: 'O', severity: 'minor', title: 'NR neighbour count outside limits', reference: 'Vendor limit', scope: 'cell', requires: ['relations'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Add neighbours to cells with none, and prune lists above the vendor limit.' },
  { id: 'NR-NBR-005', version: 1, tech: '5G', category: 'Neighbours', basis: 'D', severity: 'major', title: 'Stale external data in NR relation', reference: 'Engineering Practice', scope: 'pair', requires: ['relations.externalPci'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Update the stored PCI to match the live target cell.' },
  { id: 'NR-NBR-006', version: 1, tech: '5G', category: 'Neighbours', basis: 'E', severity: 'major', title: 'Handover blocked on NR neighbour', reference: 'Engineering Practice', scope: 'pair', requires: ['relations'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Confirm that the block is intended.' },
  { id: 'NR-MOB-001', version: 1, tech: '5G', category: 'Mobility', basis: 'O', severity: 'minor', title: 'NR A3 offset outside policy', reference: 'TS 38.331 cl. 5.5.4.4', scope: 'cell', requires: ['nr.a3OffsetDb'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Review the A3 offset against operator policy.' },
  { id: 'NR-PWR-001', version: 1, tech: '5G', category: 'Power', basis: 'O', severity: 'minor', title: 'NR power differs between sectors', reference: 'TS 38.104, vendor', scope: 'site', requires: ['nr.pMaxDbm'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Confirm that unequal power on one site and carrier is intended.' },

  // EN-DC pack
  { id: 'ENDC-001', version: 1, tech: 'ENDC', category: 'EN-DC', basis: 'E', severity: 'major', title: 'NSA NR cell missing LTE anchor relation', reference: 'TS 37.340', scope: 'cell', requires: ['nr.deployment'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Add LTE anchor relation (LNRELGNBCELL) to enable EN-DC dual connectivity.' },
  { id: 'ENDC-002', version: 1, tech: 'ENDC', category: 'EN-DC', basis: 'D', severity: 'critical', title: 'NR PCI confusion at LTE anchor', reference: 'TS 37.340', scope: 'cell', requires: ['relations'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Resolve duplicate NR PCI among EN-DC targets of the same LTE anchor.' },
  { id: 'ENDC-006', version: 1, tech: 'ENDC', category: 'EN-DC', basis: 'E', severity: 'minor', title: 'EN-DC anchor azimuth deviation > 30°', reference: 'Engineering Practice', scope: 'pair', requires: ['azimuthDeg'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Verify sector pairing between LTE anchor and co-sited NR cell.' },

  { id: 'ENDC-003', version: 1, tech: 'ENDC', category: 'EN-DC', basis: 'D', severity: 'major', title: 'Stale NR data stored on the LTE anchor', reference: 'Engineering Practice', scope: 'pair', requires: ['relations.externalPci'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Update the NR PCI stored on the LTE side.' },
  { id: 'ENDC-004', version: 1, tech: 'ENDC', category: 'EN-DC', basis: 'O', severity: 'minor', title: 'B1-NR threshold outside policy', reference: 'TS 36.331 cl. 5.5.4.7', scope: 'cell', requires: ['lte.b1NrThresholdDbm'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Bring the NR addition threshold into the policy window.' },
  { id: 'ENDC-005', version: 1, tech: 'ENDC', category: 'EN-DC', basis: 'E', severity: 'major', title: 'NR release threshold not below addition threshold', reference: 'TS 38.331, 36.331', scope: 'pair', requires: ['lte.b1NrThresholdDbm', 'nr.releaseThresholdDbm'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Keep the release threshold below the addition threshold to avoid an add and release loop.' },

  // UMTS pack
  { id: 'UMTS-PSC-001', version: 1, tech: '3G', category: 'PSC', basis: 'S', severity: 'critical', title: 'UMTS PSC range (0-511)', reference: 'TS 25.213', scope: 'cell', requires: ['umts.psc'], params: {}, kpiImpact: ['UMTS_CS_DROP', 'UMTS_PS_DROP'], recommendation: 'Reassign PSC inside 0..511.' },
  { id: 'UMTS-PSC-002', version: 1, tech: '3G', category: 'PSC', basis: 'D', severity: 'critical', title: 'UMTS PSC collision or confusion', reference: 'TS 25.331', scope: 'pair', requires: ['umts.psc', 'umts.uarfcnDl', 'lat', 'lon'], params: {}, kpiImpact: ['UMTS_CS_DROP', 'UMTS_PS_DROP'], recommendation: 'Change PSC on co-channel neighbouring 3G cell.' },
  { id: 'UMTS-NBR-001', version: 1, tech: '3G', category: 'Neighbours', basis: 'S', severity: 'major', title: 'UMTS neighbour list > 32', reference: 'TS 25.331', scope: 'cell', requires: ['umts.intraNbrCount'], params: {}, kpiImpact: ['UMTS_CS_DROP'], recommendation: 'Prune neighbour list to <= 32 entries per 3GPP limit.' },
  { id: 'UMTS-FRQ-001', version: 1, tech: '3G', category: 'Frequency', basis: 'S', severity: 'critical', title: 'UMTS UARFCN and band', reference: 'TS 25.104', scope: 'cell', requires: ['umts.uarfcnDl'], params: {}, kpiImpact: ['UMTS_CS_DROP'], recommendation: 'Correct the UARFCN.' },
  { id: 'UMTS-LAC-001', version: 1, tech: '3G', category: 'Mobility', basis: 'E', severity: 'major', title: 'UMTS LAC site consistency', reference: 'Engineering Practice', scope: 'site', requires: ['umts.lac'], params: {}, kpiImpact: ['UMTS_CS_DROP'], recommendation: 'Align co-sited cells to one LAC, or confirm the boundary.' },

  // GSM pack
  { id: 'GSM-BCH-001', version: 1, tech: '2G', category: 'BCCH', basis: 'E', severity: 'major', title: 'GSM BCCH reuse too close', reference: 'Engineering Practice', scope: 'pair', requires: ['gsm.bcch', 'lat', 'lon'], params: {}, kpiImpact: ['GSM_RXQUAL', 'GSM_TCH_DROP'], recommendation: 'Give one of the cells another BCCH channel.' },
  { id: 'GSM-BSI-001', version: 1, tech: '2G', category: 'BSIC', basis: 'D', severity: 'critical', title: 'GSM same BCCH and BSIC', reference: 'TS 23.003, 45.008', scope: 'pair', requires: ['gsm.bcch', 'gsm.bsicNcc', 'gsm.bsicBcc', 'lat', 'lon'], params: {}, kpiImpact: ['GSM_HOSR', 'GSM_TCH_DROP'], recommendation: 'Change the BCC of one of the cells.' },
  { id: 'GSM-FRQ-001', version: 1, tech: '2G', category: 'Frequency', basis: 'S', severity: 'critical', title: 'GSM BCCH channel number range', reference: 'TS 45.005 cl. 2', scope: 'cell', requires: ['gsm.bcch'], params: {}, kpiImpact: ['GSM_CSSR'], recommendation: 'Correct the ARFCN.' },
  { id: 'GSM-LAC-001', version: 1, tech: '2G', category: 'Mobility', basis: 'E', severity: 'major', title: 'GSM LAC site consistency', reference: 'Engineering Practice', scope: 'site', requires: ['gsm.lac'], params: {}, kpiImpact: ['GSM_SDCCH_CONG'], recommendation: 'Align co-sited cells to one LAC, or confirm the boundary.' },
];

type Ev = RuleViolation['evidence'];
const has = <T,>(v: T | null | undefined): v is T => v !== null && v !== undefined;
const today = () => new Date().toISOString().slice(0, 10);

/** An exception covers exactly the same set of cells for the same rule, until its expiry date. */
export function activeExceptionFor(ruleId: string, cells: string[], exceptions: RuleException[], day = today()): RuleException | undefined {
  return exceptions.find(e => e.ruleId === ruleId && e.expiryDate >= day && e.cells.length === cells.length && e.cells.every(c => cells.includes(c)));
}

/** Millions of stored findings would exhaust the browser's memory. All are counted, this many per rule are kept in detail. */
export const MAX_STORED_PER_RULE = 5000;

/** Technology whose cells a rule counts. EN-DC rules count 5G cells, except the threshold check on the LTE anchor. */
export const ruleScopeTech = (id: string, tech: RuleDefinition['tech']): '2G' | '3G' | '4G' | '5G' => (id === 'ENDC-004' ? '4G' : tech === 'ENDC' ? '5G' : tech);

export const countFindings = (summaries: RuleEvaluationSummary[]): number => summaries.reduce((a, s) => a + s.violationCount, 0);

export function evaluateRules(
  sites: Site[],
  cells: Cell[],
  relations: Relation[],
  config: RnisConfig = DEFAULT_CONFIG,
  exceptions: RuleException[] = [],
  maxStored = MAX_STORED_PER_RULE
): { violations: RuleViolation[]; summaries: RuleEvaluationSummary[]; cellsByRule: Map<string, Set<string>> } {
  const rp = config.ruleParams;
  const disabled = new Set(config.analysis?.disabledRules ?? []);
  const defs = new Map(RULE_CATALOG.map(r => [r.id, r]));
  const violations: RuleViolation[] = [];
  const evaluated = new Map<string, Set<string>>();
  const why = new Map<string, string>();
  const cellByKey = new Map(cells.map(c => [c.cellKey, c]));
  const lte = cells.filter(c => c.tech === '4G' && c.lte);
  const nr = cells.filter(c => c.tech === '5G' && c.nr);
  const umts = cells.filter(c => c.tech === '3G' && c.umts);
  const gsm = cells.filter(c => c.tech === '2G' && c.gsm);

  /** Record that a rule had the inputs it needs for these cells. */
  const ev = (id: string, ...cs: Cell[]) => {
    let s = evaluated.get(id);
    if (!s) { s = new Set(); evaluated.set(id, s); }
    for (const c of cs) s.add(c.cellKey);
  };
  const excIdx = new Map<string, RuleException[]>();
  for (const e of exceptions) excIdx.set(e.ruleId, [...(excIdx.get(e.ruleId) ?? []), e]);
  const cellsByRule = new Map<string, Set<string>>();
  const stored = new Map<string, number>();
  const seen = new Set<string>();
  const flag = (id: string, cs: Cell[], context: RuleViolation['context'], evidence: Ev, message: string, severity?: RuleViolation['severity']) => {
    if (disabled.has(id)) return;
    const keys = cs.map(c => c.cellKey);
    // A to B and B to A are one finding
    const sig = `${id}|${[...keys].sort().join('|')}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    const d = defs.get(id)!;
    const exc = excIdx.size ? activeExceptionFor(id, keys, excIdx.get(id) ?? []) : undefined;
    if (!exc) {
      let s = cellsByRule.get(id);
      if (!s) { s = new Set(); cellsByRule.set(id, s); }
      for (const k of keys) s.add(k);
      const n = stored.get(id) ?? 0;
      stored.set(id, n + 1);
      if (n >= maxStored) return;
    }
    violations.push({
      id: uid('vio'), ruleId: id, basis: d.basis, severity: severity ?? d.severity, category: d.category, tech: d.tech, title: d.title, reference: d.reference,
      recommendation: d.recommendation, kpiImpact: d.kpiImpact, context, cells: keys, cellNames: cs.map(c => c.cellName), siteCodes: cs.map(c => c.siteCode),
      evidence, message, excepted: Boolean(exc), exceptionReason: exc?.reason, exceptionExpiry: exc?.expiryDate,
    });
  };

  // ---------- Geometry and relations ----------
  // A site with swapped coordinates is a data error. Judging distances from it would only add false findings.
  const misplaced = new Set(sites.filter(s => s.swapSuggested).map(s => s.siteKey));
  const located = (c: Cell): c is Cell & { lat: number; lon: number } => c.lat !== null && c.lon !== null && !misplaced.has(c.siteKey);
  const siteGrid = new SpatialGridIndex<{ key: string; lat: number; lon: number }>(0.05);
  const sitePts = sites.filter(s => s.lat !== null && s.lon !== null && !misplaced.has(s.siteKey)).map(s => ({ key: s.siteKey, lat: s.lat!, lon: s.lon! }));
  for (const s of sitePts) siteGrid.insert(s.lat, s.lon, s);
  const isdCache = new Map<string, number | null>();
  /** Local inter-site distance: mean distance to the three nearest sites, in metres. */
  const localIsd = (c: Cell): number | null => {
    if (!located(c)) return null;
    const cached = isdCache.get(c.siteKey);
    if (cached !== undefined) return cached;
    let v: number | null = null;
    for (const radius of [3000, 12000, 50000]) {
      const d = siteGrid.queryRadius(c.lat, c.lon, radius).filter(s => s.key !== c.siteKey).map(s => haversineMeters(c.lat, c.lon, s.lat, s.lon)).filter(x => x > 50).sort((a, b) => a - b).slice(0, 3);
      if (d.length === 3 || (d.length && radius === 50000)) { v = d.reduce((a, b) => a + b, 0) / d.length; break; }
    }
    isdCache.set(c.siteKey, v);
    return v;
  };
  const reach = (c: Cell): number => {
    const isd = localIsd(c);
    return Math.min(rp.maxNeighborDistanceKm * 1000, isd === null ? Infinity : Math.max(500, isd * rp.isdMultiplier));
  };
  const facing = (a: Cell, b: Cell, distM: number): boolean => {
    if (a.siteKey === b.siteKey) return true;
    if (a.isIndoor || b.isIndoor) return distM <= rp.indoorNeighborDistanceKm * 1000;
    const looks = (x: Cell, y: Cell) => {
      if (x.isOmni) return true;
      if (x.azimuthDeg === null || !located(x) || !located(y)) return false;
      return angleDiffDeg(x.azimuthDeg, bearingDegrees(x.lat, x.lon, y.lat, y.lon)) <= x.beamwidthDeg / 2 + 30;
    };
    return looks(a, b) && looks(b, a);
  };

  const relKeys = new Set<string>();
  const relBySrc = new Map<string, Relation[]>();
  for (const r of relations) {
    if (r.tgtCellKey) relKeys.add(`${r.srcCellKey}|${r.tgtCellKey}`);
    const a = relBySrc.get(r.srcCellKey);
    if (a) a.push(r); else relBySrc.set(r.srcCellKey, [r]);
  }
  /** The same radio cell listed under a second controller is not its own neighbour. */
  const copies = secondCopies(cells);
  const secondCopy = (c: Cell) => copies.has(c.cellKey);
  const related = (a: Cell, b: Cell) => relKeys.has(`${a.cellKey}|${b.cellKey}`) || relKeys.has(`${b.cellKey}|${a.cellKey}`);

  interface Pair { a: Cell; b: Cell; distM: number; rel: boolean; face: boolean; sameSite: boolean }
  /** Visit each co-channel pair once: configured neighbours at any distance, plus geometric neighbours within reach. */
  const forPairs = (list: Cell[], carrier: (c: Cell) => number | string | null | undefined, visit: (p: Pair) => void) => {
    const byCarrier = new Map<string, Cell[]>();
    for (const c of list) { const k = carrier(c); if (has(k) && !secondCopy(c)) { const s = String(k); const arr = byCarrier.get(s); if (arr) arr.push(c); else byCarrier.set(s, [c]); } }
    for (const group of byCarrier.values()) {
      const grid = new SpatialGridIndex<Cell>(0.03);
      const order = new Map(group.map((c, i) => [c.cellKey, i]));
      for (const c of group) if (located(c)) grid.insert(c.lat, c.lon, c);
      for (const a of group) {
        const ia = order.get(a.cellKey)!;
        const others = new Set<Cell>();
        if (located(a)) for (const b of grid.queryRadius(a.lat, a.lon, reach(a))) others.add(b);
        for (const r of relBySrc.get(a.cellKey) ?? []) { const b = r.tgtCellKey ? cellByKey.get(r.tgtCellKey) : undefined; if (b && order.has(b.cellKey)) others.add(b); }
        for (const b of others) {
          if (b === a) continue;
          // Visit from the lower index only, unless the other side cannot see this one
          if (order.get(b.cellKey)! < ia && located(b) && located(a) && haversineMeters(a.lat, a.lon, b.lat, b.lon) <= reach(b)) continue;
          const distM = located(a) && located(b) ? haversineMeters(a.lat, a.lon, b.lat, b.lon) : NaN;
          visit({ a, b, distM, rel: related(a, b), face: Number.isFinite(distM) && facing(a, b, distM), sameSite: a.siteKey === b.siteKey });
        }
      }
    }
  };
  const ctx = (p: Pair): RuleViolation['context'] => (p.rel ? 'configured' : 'geometric');
  const m = (d: number) => (Number.isFinite(d) ? `${Math.round(d)} m apart` : 'distance unknown');
  const close = (p: Pair) => p.sameSite || (p.face && p.distM <= rp.mod3MaxDistanceKm * 1000);

  /** Same code on two neighbours of one cell. */
  const confusion = (id: string, list: Cell[], carrier: (c: Cell) => number | string | null | undefined, code: (c: Cell) => number | null | undefined, label: string) => {
    const nbrs = new Map<Cell, Map<string, { b: Cell; rel: boolean }>>();
    const add = (a: Cell, b: Cell, rel: boolean) => { let s = nbrs.get(a); if (!s) { s = new Map(); nbrs.set(a, s); } s.set(b.cellKey, { b, rel }); };
    for (const c of list) if (has(code(c)) && has(carrier(c)) && (located(c) || relBySrc.has(c.cellKey))) ev(id, c);
    forPairs(list, carrier, (p) => {
      // First tier only. Configured relations always count.
      const near = p.sameSite || (p.face && p.distM <= rp.missingNeighborMaxDistanceKm * 1000);
      if (relKeys.has(`${p.a.cellKey}|${p.b.cellKey}`) || near) add(p.a, p.b, relKeys.has(`${p.a.cellKey}|${p.b.cellKey}`));
      if (relKeys.has(`${p.b.cellKey}|${p.a.cellKey}`) || near) add(p.b, p.a, relKeys.has(`${p.b.cellKey}|${p.a.cellKey}`));
    });
    for (const [c, set] of nbrs) {
      const by = new Map<number, { b: Cell; rel: boolean }[]>();
      for (const x of set.values()) { const v = code(x.b); if (has(v)) by.set(v, [...(by.get(v) ?? []), x]); }
      for (const [v, xs] of by) if (xs.length > 1) flag(id, [c, ...xs.map(x => x.b)], xs.some(x => x.rel) ? 'configured' : 'geometric', { [label.toLowerCase()]: v, neighbours: xs.length }, `${c.cellName} sees ${xs.length} co-channel neighbours with ${label} ${v}.`);
    }
  };

  /** Site TAC or LAC mix, and single-code sites surrounded by another code. */
  const areaCode = (id: string, list: Cell[], code: (c: Cell) => string | null | undefined, label: string) => {
    const bySite = new Map<string, Cell[]>();
    for (const c of list) if (code(c)) bySite.set(c.siteKey, [...(bySite.get(c.siteKey) ?? []), c]);
    const single = new Map<string, string>();
    for (const [sk, cs] of bySite) {
      ev(id, ...cs);
      const codes = [...new Set(cs.map(c => String(code(c))))];
      if (codes.length === 1) single.set(sk, codes[0]);
      else flag(id, cs, 'internal', { codes: codes.join(', ') }, `Mixed ${label} values (${codes.join(', ')}) on site ${cs[0].siteCode}.`);
    }
    for (const [sk, own] of single) {
      const c = bySite.get(sk)![0];
      if (!located(c)) continue;
      const near = siteGrid.queryRadius(c.lat, c.lon, reach(c)).filter(s => s.key !== sk).map(s => single.get(s.key)).filter(has);
      if (near.length >= 3 && near.every(x => x === near[0]) && near[0] !== own) flag(id, bySite.get(sk)!, 'geometric', { own, neighbours: near[0], sitesCompared: near.length }, `${label} island: site ${c.siteCode} uses ${own}, and all ${near.length} surrounding sites use ${near[0]}.`);
    }
  };
  const powerSpread = (id: string, list: Cell[], carrier: (c: Cell) => unknown, p: (c: Cell) => number | null | undefined) => {
    const g = new Map<string, Cell[]>();
    for (const c of list) if (has(p(c)) && has(carrier(c))) { const k = `${c.siteKey}|${String(carrier(c))}`; g.set(k, [...(g.get(k) ?? []), c]); }
    for (const cs of g.values()) {
      if (cs.length < 2) continue;
      ev(id, ...cs);
      const v = cs.map(c => p(c)!);
      const lo = Math.min(...v), hi = Math.max(...v);
      if (hi - lo > rp.powerToleranceDb) flag(id, cs, 'internal', { minDbm: lo, maxDbm: hi, toleranceDb: rp.powerToleranceDb }, `Power differs by ${(hi - lo).toFixed(1)} dB between sectors of ${cs[0].siteCode} on ${cs[0].band}.`);
    }
  };
  const rootOverlap = (id: string, p: Pair, L: 839 | 139, A: { rsi?: number | null; z?: number | null; cfg?: number | null; f?: number | null }, B: typeof A) => {
    if (!has(A.rsi) || !has(B.rsi) || !has(A.z) || !has(B.z)) return;
    const na = zczcToNcs(A.z, L), nb = zczcToNcs(B.z, L);
    if (na === null || nb === null) return;
    ev(id, p.a, p.b);
    if (!(p.rel || p.face || p.sameSite)) return;
    const rb = new Set(prachRootsUsed(B.rsi, prachRootsNeeded(L, nb), L));
    const shared = prachRootsUsed(A.rsi, prachRootsNeeded(L, na), L).filter(r => rb.has(r));
    if (!shared.length) return;
    const known = has(A.cfg) && has(B.cfg) && has(A.f) && has(B.f);
    if (known && (A.cfg !== B.cfg || A.f !== B.f)) return; // separated in time or frequency
    flag(id, [p.a, p.b], ctx(p), { rsiA: A.rsi, rsiB: B.rsi, sharedRoots: shared.slice(0, 8).join(','), prachResourcesKnown: known }, `${shared.length} shared PRACH root(s), ${m(p.distM)}${known ? '' : '. PRACH time and frequency are unknown, so confirm them first'}.`);
  };
  /** Missing, one-way, far, count, stale and blocked neighbours for one technology. */
  const neighbours = (prefix: 'LTE' | 'NR', list: Cell[], types: Relation['type'][], carrier: (c: Cell) => number | null | undefined, pci: (c: Cell) => number | null | undefined, tac: (c: Cell) => string | null | undefined, limit: number, anr: (c: Cell) => boolean) => {
    const rels = relations.filter(r => types.includes(r.type));
    if (!rels.length) {
      for (const n of ['001', '002', '003', '004', '005', '006']) why.set(`${prefix}-NBR-${n}`, 'No neighbour relations are loaded. Import a dump that contains the relation objects.');
      return;
    }
    const out = new Map<string, number>();
    for (const r of rels) out.set(r.srcCellKey, (out.get(r.srcCellKey) ?? 0) + 1);
    // Only cells whose own configuration is loaded can be judged for missing neighbours
    const known = (c: Cell) => out.has(c.cellKey) || c.source !== 'csdb' || Boolean(c.dumpLogical);
    for (const c of list) {
      if (!known(c)) continue;
      ev(`${prefix}-NBR-004`, c);
      const n = out.get(c.cellKey) ?? 0;
      if (n > limit) flag(`${prefix}-NBR-004`, [c], 'configured', { relations: n, limit }, `${n} relations exceed the limit of ${limit}.`);
      else if (n === 0 && !anr(c)) flag(`${prefix}-NBR-004`, [c], 'configured', { relations: 0 }, `${c.cellName} has no neighbour relations.`);
    }
    forPairs(list, carrier, (p) => {
      if (p.sameSite || !p.face || p.distM > rp.missingNeighborMaxDistanceKm * 1000 || !known(p.a) || !known(p.b) || (anr(p.a) && anr(p.b))) return;
      ev(`${prefix}-NBR-001`, p.a, p.b);
      if (!p.rel) flag(`${prefix}-NBR-001`, [p.a, p.b], 'geometric', { distanceM: Math.round(p.distM) }, `Facing co-channel cells, ${m(p.distM)}, have no relation in either direction.`);
    });
    for (const r of rels) {
      const s = cellByKey.get(r.srcCellKey), t2 = r.tgtCellKey ? cellByKey.get(r.tgtCellKey) : undefined;
      if (!s || !t2) continue;
      if (known(t2)) {
        ev(`${prefix}-NBR-002`, s, t2);
        if (!relKeys.has(`${t2.cellKey}|${s.cellKey}`)) flag(`${prefix}-NBR-002`, [s, t2], 'configured', { direction: `${s.cellName} to ${t2.cellName}` }, `One-way relation: ${s.cellName} to ${t2.cellName} has no return relation.`);
      }
      if (located(s) && located(t2)) {
        ev(`${prefix}-NBR-003`, s, t2);
        const km = haversineMeters(s.lat, s.lon, t2.lat, t2.lon) / 1000;
        const isd = localIsd(s);
        const limKm = isd !== null && isd >= rp.ruralIsdKm * 1000 ? rp.farRelationKmRural : rp.farRelationKmUrban;
        if (km > limKm) flag(`${prefix}-NBR-003`, [s, t2], 'configured', { distanceKm: Number(km.toFixed(2)), limitKm: limKm }, `Relation spans ${km.toFixed(2)} km (limit ${limKm} km here).`);
      }
      if (has(r.externalPci) && has(pci(t2))) {
        ev(`${prefix}-NBR-005`, s, t2);
        const tacBad = has(r.externalTac) && has(tac(t2)) && String(r.externalTac) !== String(tac(t2));
        const carBad = has(r.externalCarrier) && has(carrier(t2)) && r.externalCarrier !== carrier(t2);
        if (r.externalPci !== pci(t2) || tacBad || carBad) flag(`${prefix}-NBR-005`, [s, t2], 'configured', { storedPci: r.externalPci, livePci: pci(t2)!, storedTac: r.externalTac ?? null, liveTac: tac(t2) ?? null }, `Stored neighbour data is out of date: PCI ${r.externalPci}, live PCI ${pci(t2)}${tacBad ? `; TAC ${r.externalTac}, live ${tac(t2)}` : ''}${carBad ? '; carrier differs' : ''}.`);
      }
      if (r.blocked !== undefined) {
        ev(`${prefix}-NBR-006`, s, t2);
        if (r.blocked) flag(`${prefix}-NBR-006`, [s, t2], 'configured', { blocked: true }, `Handover is forbidden from ${s.cellName} to ${t2.cellName}.`);
      }
    }
  };

  // ---------- LTE ----------
  const seenEci = new Map<string, Cell>();
  for (const c of lte) {
    const l = c.lte!;
    if (has(l.pci)) { ev('LTE-PCI-001', c); if (l.pci < 0 || l.pci > 503 || !Number.isInteger(l.pci)) flag('LTE-PCI-001', [c], 'internal', { pci: l.pci }, `PCI ${l.pci} is outside 0 to 503.`); }
    if (has(l.rsi)) { ev('LTE-RSI-001', c); if (l.rsi < 0 || l.rsi > 837) flag('LTE-RSI-001', [c], 'internal', { rsi: l.rsi }, `Root sequence index ${l.rsi} is outside 0 to 837.`); }
    if (has(l.zczc) && has(l.plannedRadiusKm)) {
      const ncs = zczcToNcs(l.zczc, 839);
      const r = ncs === null || l.highSpeedFlag ? null : prachMaxRadiusKm(ncs, rp.prachGuardSamples, rp.prachDelaySpreadUs);
      if (r !== null) { ev('LTE-RSI-003', c); if (r < l.plannedRadiusKm) flag('LTE-RSI-003', [c], 'internal', { zczc: l.zczc, ncs, maxRadiusKm: r, plannedRadiusKm: l.plannedRadiusKm }, `Ncs ${ncs} supports ${r} km, less than the planned ${l.plannedRadiusKm} km.`); }
    }
    if (has(l.earfcnDl)) {
      const info = earfcnToFreqMHz(l.earfcnDl, config.bands.lte);
      const b = info ? config.bands.lte.find(x => x.band === info.band) : undefined;
      if (l.earfcnDl < 0 || l.earfcnDl > 262143) { ev('LTE-FRQ-001', c); flag('LTE-FRQ-001', [c], 'internal', { earfcnDl: l.earfcnDl }, `EARFCN ${l.earfcnDl} is not a legal value.`); }
      else if (!b || !b.verified) why.set('LTE-FRQ-001', `EARFCN ${l.earfcnDl} is not in the configured band table, so it cannot be judged. Add the band in Settings.`);
      else if (has(l.dlBwMHz)) {
        ev('LTE-FRQ-001', c);
        const hi = b.fDlLow + (b.nDlMax - b.nDlMin + 1) * 0.1;
        if (!b.allowedBwMHz.includes(l.dlBwMHz)) flag('LTE-FRQ-001', [c], 'internal', { band: b.band, earfcnDl: l.earfcnDl, dlBwMHz: l.dlBwMHz }, `${l.dlBwMHz} MHz is not allowed in band ${b.band}.`);
        else if (info!.freqMHz - l.dlBwMHz / 2 < b.fDlLow - 1e-6 || info!.freqMHz + l.dlBwMHz / 2 > hi + 1e-6) flag('LTE-FRQ-001', [c], 'internal', { band: b.band, centreMHz: info!.freqMHz, dlBwMHz: l.dlBwMHz }, `The ${l.dlBwMHz} MHz carrier at ${info!.freqMHz} MHz extends outside band ${b.band}.`);
      }
    }
    if (l.enbId && /^\d+$/.test(l.enbId)) {
      ev('LTE-ID-001', c);
      const e = Number(l.enbId), ci = Number(c.localCellId);
      if (e > 268435455) flag('LTE-ID-001', [c], 'internal', { enbId: l.enbId }, `eNB ID ${l.enbId} is longer than 28 bits.`);
      else if (Number.isFinite(ci) && (ci < 0 || ci > 255)) flag('LTE-ID-001', [c], 'internal', { cellId: ci }, `Cell ID ${ci} is outside 0 to 255.`);
      else {
        const k = `${[...c.plmnList].sort().join(',')}|${e}:${c.localCellId}`;
        const o = seenEci.get(k);
        if (o) flag('LTE-ID-001', [o, c], 'network', { enbId: l.enbId, cellId: c.localCellId }, `Two cells share eNB ${l.enbId}, cell ${c.localCellId}.`);
        else seenEci.set(k, c);
      }
    }
    const { a1ThresholdDbm: a1, a2ThresholdDbm: a2, a5Threshold1Dbm: a51, a5Threshold2Dbm: a52, blindRedirThresholdDbm: br } = l;
    if (has(a1) && has(a2)) { ev('LTE-MOB-003', c); if (a1 < a2) flag('LTE-MOB-003', [c], 'internal', { a1Dbm: a1, a2Dbm: a2 }, `A1 stop (${a1} dBm) is below A2 start (${a2} dBm).`); }
    if (has(l.a3OffsetDb) && has(l.hysA3Db)) { ev('LTE-MOB-001', c); const e = l.a3OffsetDb + l.hysA3Db; if (e < rp.a3EffectiveMinDb || e > rp.a3EffectiveMaxDb) flag('LTE-MOB-001', [c], 'internal', { a3OffsetDb: l.a3OffsetDb, hysteresisDb: l.hysA3Db, effectiveDb: e }, `Effective A3 margin ${e} dB is outside ${rp.a3EffectiveMinDb} to ${rp.a3EffectiveMaxDb} dB.`); }
    if (has(a2) && has(a51)) {
      ev('LTE-MOB-004', c);
      if (a51 >= a2) flag('LTE-MOB-004', [c], 'internal', { a5Threshold1Dbm: a51, a2StartDbm: a2 }, `A5 threshold 1 (${a51} dBm) is not below A2 start (${a2} dBm), so handover can be due before measurements begin.`);
      else if (has(br) && br >= a51) flag('LTE-MOB-004', [c], 'internal', { blindRedirectDbm: br, a5Threshold1Dbm: a51 }, `Blind redirect (${br} dBm) is not below A5 threshold 1 (${a51} dBm).`);
    }
    if (has(a51) && has(a52)) { ev('LTE-MOB-005', c); if (a52 < a51) flag('LTE-MOB-005', [c], 'internal', { threshold1Dbm: a51, threshold2Dbm: a52 }, `A5 target threshold (${a52} dBm) is below the serving threshold (${a51} dBm).`); }
    if (has(l.qRxLevMinDbm)) { ev('LTE-IDL-001', c); if (l.qRxLevMinDbm < -140 || l.qRxLevMinDbm > -44) flag('LTE-IDL-001', [c], 'internal', { qRxLevMinDbm: l.qRxLevMinDbm }, `qRxLevMin ${l.qRxLevMinDbm} dBm is outside -140 to -44 dBm.`); }
    if (has(l.b1NrThresholdDbm)) { ev('ENDC-004', c); if (l.b1NrThresholdDbm < rp.b1MinDbm || l.b1NrThresholdDbm > rp.b1MaxDbm) flag('ENDC-004', [c], 'internal', { b1Dbm: l.b1NrThresholdDbm }, `B1-NR threshold ${l.b1NrThresholdDbm} dBm is outside ${rp.b1MinDbm} to ${rp.b1MaxDbm} dBm.`); }
    const isd = localIsd(c);
    if (has(c.taP95Km) && isd !== null) { ev('LTE-PHY-001', c); if (c.taP95Km * 1000 > rp.overshootTaIsdRatio * isd) flag('LTE-PHY-001', [c], 'internal', { taP95Km: c.taP95Km, localIsdKm: Number((isd / 1000).toFixed(2)) }, `95% timing advance distance ${c.taP95Km} km exceeds ${rp.overshootTaIsdRatio} x the local site distance (${(isd / 1000).toFixed(2)} km).`); }
  }
  const lteCar = (c: Cell) => c.lte!.earfcnDl;
  forPairs(lte, lteCar, (p) => {
    const A = p.a.lte!, B = p.b.lte!;
    if (has(A.pci) && has(B.pci)) {
      ev('LTE-PCI-002', p.a, p.b); ev('LTE-PCI-004', p.a, p.b);
      const e = { pciA: A.pci, pciB: B.pci, earfcnDl: A.earfcnDl ?? null, distanceM: Number.isFinite(p.distM) ? Math.round(p.distM) : null };
      if (A.pci === B.pci) { if (p.rel || p.face || p.sameSite) flag('LTE-PCI-002', [p.a, p.b], ctx(p), e, `Same PCI ${A.pci} on EARFCN ${A.earfcnDl}, ${m(p.distM)}.`); }
      else if (close(p)) {
        if (A.pci % 3 === B.pci % 3) flag('LTE-PCI-004', [p.a, p.b], ctx(p), { ...e, mod3: A.pci % 3 }, `PCI ${A.pci} and ${B.pci} share mod 3 = ${A.pci % 3}, ${m(p.distM)}.`, p.sameSite ? 'major' : 'minor');
        if ((A.antennaPorts === 1 || B.antennaPorts === 1) && A.pci % 6 === B.pci % 6) flag('LTE-PCI-005', [p.a, p.b], ctx(p), { ...e, mod6: A.pci % 6 }, `PCI ${A.pci} and ${B.pci} share mod 6 on a 1-port cell.`);
      }
      if (A.antennaPorts === 1 || B.antennaPorts === 1) ev('LTE-PCI-005', p.a, p.b);
      if (has(A.deltaSs) && has(B.deltaSs) && !A.groupHopping && !B.groupHopping) {
        ev('LTE-PCI-006', p.a, p.b);
        const u = (x: typeof A) => ((x.pci! % 30) + x.deltaSs!) % 30;
        if (close(p) && u(A) === u(B)) flag('LTE-PCI-006', [p.a, p.b], ctx(p), { ...e, group: u(A) }, `Both cells use uplink sequence group ${u(A)}, ${m(p.distM)}.`);
      }
    }
    if (has(A.highSpeedFlag) && has(B.highSpeedFlag)) { ev('LTE-RSI-004', p.a, p.b); if (A.highSpeedFlag !== B.highSpeedFlag && (p.rel || p.face) && !p.sameSite) flag('LTE-RSI-004', [p.a, p.b], ctx(p), { a: A.highSpeedFlag, b: B.highSpeedFlag }, `One cell uses the restricted PRACH set and the other does not, ${m(p.distM)}.`); }
    if (!A.highSpeedFlag && !B.highSpeedFlag) rootOverlap('LTE-RSI-002', p, 839, { rsi: A.rsi, z: A.zczc, cfg: A.prachConfigIndex, f: A.prachFreqOffset }, { rsi: B.rsi, z: B.zczc, cfg: B.prachConfigIndex, f: B.prachFreqOffset });
    if (has(A.tddConfig) && has(B.tddConfig)) {
      ev('LTE-TDD-001', p.a, p.b);
      const special = has(A.tddSpecialSf) && has(B.tddSpecialSf) && A.tddSpecialSf !== B.tddSpecialSf;
      if (A.tddConfig !== B.tddConfig || special) flag('LTE-TDD-001', [p.a, p.b], ctx(p), { ulDlA: A.tddConfig, ulDlB: B.tddConfig, specialA: A.tddSpecialSf ?? null, specialB: B.tddSpecialSf ?? null }, `TDD frame settings differ, ${m(p.distM)}.`);
    }
  });
  confusion('LTE-PCI-003', lte, lteCar, c => c.lte!.pci, 'PCI');
  areaCode('LTE-TAC-001', lte, c => c.lte!.tac, 'TAC');
  powerSpread('LTE-PWR-001', lte, lteCar, c => c.lte!.pMaxDbm);
  const bySector = new Map<string, Cell[]>();
  for (const c of lte) if (has(c.lte!.earfcnDl) && has(c.lte!.dlBwMHz)) bySector.set(c.sectorKey, [...(bySector.get(c.sectorKey) ?? []), c]);
  for (const cs of bySector.values()) for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    const fa = earfcnToFreqMHz(cs[i].lte!.earfcnDl!, config.bands.lte), fb = earfcnToFreqMHz(cs[j].lte!.earfcnDl!, config.bands.lte);
    if (!fa || !fb) continue;
    ev('LTE-FRQ-002', cs[i], cs[j]);
    const gap = Math.abs(fa.freqMHz - fb.freqMHz), need = (cs[i].lte!.dlBwMHz! + cs[j].lte!.dlBwMHz!) / 2;
    if (gap > 0 && gap < need - 0.3) flag('LTE-FRQ-002', [cs[i], cs[j]], 'internal', { centreA: fa.freqMHz, centreB: fb.freqMHz, overlapMHz: Number((need - gap).toFixed(1)) }, `Carriers overlap by ${(need - gap).toFixed(1)} MHz on one sector.`);
  }
  neighbours('LTE', lte, ['LNREL'], lteCar, c => c.lte!.pci, c => c.lte!.tac, rp.maxRelationsLte, c => Boolean(c.lte!.anrActive));
  const cio = new Map(relations.filter(r => r.type === 'LNREL' && has(r.cioDb) && r.tgtCellKey).map(r => [`${r.srcCellKey}|${r.tgtCellKey}`, r]));
  for (const r of cio.values()) {
    const back = cio.get(`${r.tgtCellKey}|${r.srcCellKey}`), s = cellByKey.get(r.srcCellKey), t2 = cellByKey.get(r.tgtCellKey!);
    if (!back || !s || !t2) continue;
    ev('LTE-MOB-002', s, t2);
    if (Math.abs(r.cioDb! + back.cioDb!) > rp.cioSymmetryMaxDb) flag('LTE-MOB-002', [s, t2], 'configured', { forwardDb: r.cioDb!, backwardDb: back.cioDb!, limitDb: rp.cioSymmetryMaxDb }, `Cell individual offsets ${r.cioDb} dB and ${back.cioDb} dB do not balance.`);
  }

  // ---------- NR ----------
  const seenNci = new Map<string, Cell>();
  const lens = new Map<number, Cell[]>();
  for (const c of nr) {
    const n = c.nr!;
    if (has(n.pci)) { ev('NR-PCI-001', c); if (n.pci < 0 || n.pci > 1007 || !Number.isInteger(n.pci)) flag('NR-PCI-001', [c], 'internal', { pci: n.pci }, `PCI ${n.pci} is outside 0 to 1007.`); }
    const inTable = has(n.arfcnDl) ? nrArfcnCandidateBands(n.arfcnDl, config.bands.nr) : [];
    const named = inTable.filter(b => c.band.toLowerCase().split('/').includes(b.band));
    const bands = (named.length ? named : inTable).filter(b => b.verified);
    if (has(n.arfcnDl)) {
      if (n.arfcnDl < 0 || n.arfcnDl > 3279165) { ev('NR-FRQ-001', c); flag('NR-FRQ-001', [c], 'internal', { nrarfcn: n.arfcnDl }, `NR-ARFCN ${n.arfcnDl} is not a legal value.`); }
      else if (!bands.length) why.set('NR-FRQ-001', `NR-ARFCN ${n.arfcnDl} is not in a verified band of the configured table, so it cannot be judged.`);
      else {
        ev('NR-FRQ-001', c);
        const f = nrArfcnToFreqMHz(n.arfcnDl)!;
        const onRaster = bands.some(b => b.dlSteps.some(s => (n.arfcnDl! - b.dlArfcnMin) % s === 0));
        const inBand = !has(n.bwMHz) || bands.some(b => f - n.bwMHz! / 2 >= b.fDlLow - 0.02 && f + n.bwMHz! / 2 <= b.fDlHigh + 0.02);
        if (!onRaster) flag('NR-FRQ-001', [c], 'internal', { nrarfcn: n.arfcnDl, bands: bands.map(b => b.band).join('/') }, `NR-ARFCN ${n.arfcnDl} is not on the channel raster.`);
        else if (!inBand) flag('NR-FRQ-001', [c], 'internal', { centreMHz: f, bwMHz: n.bwMHz! }, `The ${n.bwMHz} MHz channel at ${f} MHz extends outside the band.`);
        if (has(n.bwMHz)) { ev('NR-FRQ-002', c); if (!bands.some(b => b.allowedBwMHz.includes(n.bwMHz!))) flag('NR-FRQ-002', [c], 'internal', { bwMHz: n.bwMHz, bands: bands.map(b => b.band).join('/') }, `${n.bwMHz} MHz is not in the bandwidth table for ${bands.map(b => b.band).join('/')}.`); }
      }
    }
    if (n.gscnAuto) why.set('NR-FRQ-003', 'The SSB position is set to automatic, so the dump does not show it.');
    else if (has(n.gscn)) {
      if (!bands.length) why.set('NR-FRQ-003', 'The carrier is not in a verified band of the configured table.');
      else {
        ev('NR-FRQ-003', c);
        const ok = bands.some(b => n.gscn! >= b.gscnMin && n.gscn! <= b.gscnMax && b.gscnSteps.some(s => (n.gscn! - b.gscnMin) % s === 0));
        // Off-raster SSB is allowed on cells that are never used for initial access
        const nsa = n.deployment === 'NSA';
        if (!ok) flag('NR-FRQ-003', [c], 'internal', { gscn: n.gscn, bands: bands.map(b => b.band).join('/'), deployment: n.deployment ?? 'unknown' }, `GSCN ${n.gscn} is not on the raster of ${bands.map(b => b.band).join('/')}${nsa ? '. For an NSA-only cell this is information, not a violation' : ''}.`, nsa ? 'info' : undefined);
        const f = gscnToFreqMHz(n.gscn), cf = has(n.arfcnDl) ? nrArfcnToFreqMHz(n.arfcnDl) : null;
        if (f && cf !== null && has(n.bwMHz) && has(n.ssbScsKHz)) {
          ev('NR-FRQ-004', c);
          const half = (240 * n.ssbScsKHz) / 2000;
          if (Math.abs(f.freqMHz - cf) + half > n.bwMHz / 2) flag('NR-FRQ-004', [c], 'internal', { ssbMHz: f.freqMHz, carrierMHz: cf, bwMHz: n.bwMHz }, `The SSB at ${f.freqMHz} MHz does not fit inside the ${n.bwMHz} MHz carrier at ${cf} MHz.`);
        }
      }
    }
    if (has(n.rsi) && has(n.prachSeqLength)) { ev('NR-RSI-001', c); const max = n.prachSeqLength - 2; if (n.rsi < 0 || n.rsi > max) flag('NR-RSI-001', [c], 'internal', { rsi: n.rsi, sequenceLength: n.prachSeqLength }, `Root sequence index ${n.rsi} is outside 0 to ${max} for length ${n.prachSeqLength}.`); }
    if (has(n.zczc) && has(n.plannedRadiusKm) && (n.prachSeqLength === 839 || (n.prachSeqLength === 139 && has(n.scsKHz)))) {
      const L = n.prachSeqLength, ncs = zczcToNcs(n.zczc, L);
      const r = ncs === null ? null : prachMaxRadiusKm(ncs, rp.prachGuardSamples, rp.prachDelaySpreadUs, L, L === 839 ? 800 : 1000 / n.scsKHz!);
      if (r !== null) { ev('NR-RSI-003', c); if (r < n.plannedRadiusKm) flag('NR-RSI-003', [c], 'internal', { zczc: n.zczc, ncs, maxRadiusKm: r, plannedRadiusKm: n.plannedRadiusKm }, `Ncs ${ncs} supports ${r} km, less than the planned ${n.plannedRadiusKm} km.`); }
    }
    if (has(n.ssbPeriodMs)) { ev('NR-SSB-001', c); if (![5, 10, 20, 40, 80, 160].includes(n.ssbPeriodMs)) flag('NR-SSB-001', [c], 'internal', { ssbPeriodMs: n.ssbPeriodMs }, `${n.ssbPeriodMs} ms is not a legal SSB period.`); }
    if (has(n.a1ThresholdDbm) && has(n.a2ThresholdDbm)) { ev('NR-MOB-002', c); if (n.a1ThresholdDbm < n.a2ThresholdDbm) flag('NR-MOB-002', [c], 'internal', { a1Dbm: n.a1ThresholdDbm, a2Dbm: n.a2ThresholdDbm }, `A1 stop (${n.a1ThresholdDbm} dBm) is below A2 start (${n.a2ThresholdDbm} dBm).`); }
    if (has(n.a3OffsetDb)) { ev('NR-MOB-001', c); if (n.a3OffsetDb < rp.a3EffectiveMinDb || n.a3OffsetDb > rp.a3EffectiveMaxDb) flag('NR-MOB-001', [c], 'internal', { a3OffsetDb: n.a3OffsetDb }, `A3 offset ${n.a3OffsetDb} dB is outside ${rp.a3EffectiveMinDb} to ${rp.a3EffectiveMaxDb} dB.`); }
    if (n.gnbId && /^\d+$/.test(n.gnbId) && has(n.gnbIdLength)) {
      ev('NR-ID-001', c);
      lens.set(n.gnbIdLength, [...(lens.get(n.gnbIdLength) ?? []), c]);
      const ci = Number(c.localCellId);
      if (n.gnbIdLength < 22 || n.gnbIdLength > 32) flag('NR-ID-001', [c], 'internal', { gnbIdLength: n.gnbIdLength }, `gNB ID length ${n.gnbIdLength} is outside 22 to 32 bits.`);
      else if (Number(n.gnbId) >= 2 ** n.gnbIdLength) flag('NR-ID-001', [c], 'internal', { gnbId: n.gnbId, gnbIdLength: n.gnbIdLength }, `gNB ID ${n.gnbId} does not fit in ${n.gnbIdLength} bits.`);
      else if (Number.isFinite(ci) && ci >= 2 ** (36 - n.gnbIdLength)) flag('NR-ID-001', [c], 'internal', { cellId: ci, gnbIdLength: n.gnbIdLength }, `Cell ID ${ci} does not fit in the remaining ${36 - n.gnbIdLength} bits.`);
      else {
        const k = `${[...c.plmnList].sort().join(',')}|${n.gnbId}:${c.localCellId}`, o = seenNci.get(k);
        if (o) flag('NR-ID-001', [o, c], 'network', { gnbId: n.gnbId, cellId: c.localCellId }, `Two cells share gNB ${n.gnbId}, cell ${c.localCellId}.`); else seenNci.set(k, c);
      }
    }
    if (has(n.tac) && /^\d+$/.test(n.tac) && Number(n.tac) > 16777215) flag('NR-TAC-001', [c], 'internal', { tac: n.tac }, `TAC ${n.tac} is longer than 24 bits.`);
    if (has(n.bwpStartRb) && has(n.bwpNumRb) && has(n.bwMHz) && has(n.scsKHz)) { ev('NR-BWP-001', c); const maxRb = Math.floor((n.bwMHz * 1000) / (12 * n.scsKHz)); if (n.bwpStartRb < 0 || n.bwpStartRb + n.bwpNumRb > maxRb) flag('NR-BWP-001', [c], 'internal', { startRb: n.bwpStartRb, numRb: n.bwpNumRb, carrierRbMax: maxRb }, `BWP ends at RB ${n.bwpStartRb + n.bwpNumRb}, beyond the carrier (about ${maxRb} RB).`); }
  }
  if (lens.size) for (const cs of lens.values()) ev('NR-ID-002', ...cs);
  if (lens.size > 1) { const minority = [...lens.entries()].sort((a, b) => a[1].length - b[1].length)[0]; flag('NR-ID-002', minority[1].slice(0, 50), 'network', { lengths: [...lens.keys()].join(', ') }, `The network mixes gNB ID lengths ${[...lens.keys()].sort().join(', ')}. ${minority[1].length} cell(s) use ${minority[0]} bits.`); }
  /** SSB frequency if known. With an automatic SSB, cells on the same carrier are still compared on the carrier. */
  const nrCar = (c: Cell) => c.nr!.ssbArfcn ?? (has(c.nr!.arfcnDl) ? -c.nr!.arfcnDl! : null);
  forPairs(nr, nrCar, (p) => {
    const A = p.a.nr!, B = p.b.nr!;
    if (has(A.pci) && has(B.pci)) {
      ev('NR-PCI-002', p.a, p.b); ev('NR-PCI-004', p.a, p.b); ev('NR-PCI-005', p.a, p.b); ev('NR-PCI-006', p.a, p.b);
      const e = { pciA: A.pci, pciB: B.pci, distanceM: Number.isFinite(p.distM) ? Math.round(p.distM) : null, ssbKnown: has(A.ssbArfcn) };
      if (A.pci === B.pci) { if (p.rel || p.face || p.sameSite) flag('NR-PCI-002', [p.a, p.b], ctx(p), e, `Same PCI ${A.pci}, ${m(p.distM)}.`); }
      else if (close(p)) {
        if (A.pci % 3 === B.pci % 3) flag('NR-PCI-004', [p.a, p.b], ctx(p), { ...e, mod3: A.pci % 3 }, `PCI ${A.pci} and ${B.pci} share mod 3 = ${A.pci % 3}, ${m(p.distM)}.`, p.sameSite ? 'major' : 'minor');
        // Low value on wide networks, so only co-sited pairs are listed
        if (p.sameSite && A.pci % 4 === B.pci % 4) flag('NR-PCI-005', [p.a, p.b], ctx(p), { ...e, mod4: A.pci % 4 }, `PCI ${A.pci} and ${B.pci} share mod 4 = ${A.pci % 4} on one site.`);
        const u = (x: typeof A) => (x.pucchGroupId ?? x.pci!) % 30;
        if (u(A) === u(B)) flag('NR-PCI-006', [p.a, p.b], ctx(p), { ...e, group: u(A) }, `Both cells use uplink sequence group ${u(A)}, ${m(p.distM)}.`);
      }
    }
    if (has(A.ssbPeriodMs) && has(B.ssbPeriodMs)) { ev('NR-SSB-002', p.a, p.b); if (A.ssbPeriodMs !== B.ssbPeriodMs && (p.rel || p.face)) flag('NR-SSB-002', [p.a, p.b], ctx(p), { a: A.ssbPeriodMs, b: B.ssbPeriodMs }, `SSB periods differ: ${A.ssbPeriodMs} ms and ${B.ssbPeriodMs} ms.`); }
  });
  forPairs(nr, c => c.nr!.arfcnDl, (p) => {
    const A = p.a.nr!, B = p.b.nr!;
    if (A.tddPattern && B.tddPattern) { ev('NR-TDD-001', p.a, p.b); const off = has(A.frameOffset) && has(B.frameOffset) && A.frameOffset !== B.frameOffset; if (A.tddPattern !== B.tddPattern || off) flag('NR-TDD-001', [p.a, p.b], ctx(p), { patternA: A.tddPattern, patternB: B.tddPattern, offsetA: A.frameOffset ?? null, offsetB: B.frameOffset ?? null }, `TDD pattern or frame offset differs, ${m(p.distM)}.`); }
    if (has(A.ssbArfcn) && has(B.ssbArfcn)) { ev('NR-FRQ-005', p.a, p.b); if (A.ssbArfcn !== B.ssbArfcn && (p.rel || p.face)) flag('NR-FRQ-005', [p.a, p.b], ctx(p), { ssbA: A.ssbArfcn, ssbB: B.ssbArfcn }, `Same carrier but different SSB frequencies, ${m(p.distM)}.`); }
    if (A.prachSeqLength === B.prachSeqLength && (A.prachSeqLength === 839 || A.prachSeqLength === 139)) rootOverlap('NR-RSI-002', p, A.prachSeqLength, { rsi: A.rsi, z: A.zczc, cfg: A.prachConfigIndex, f: A.msg1FreqStart }, { rsi: B.rsi, z: B.zczc, cfg: B.prachConfigIndex, f: B.msg1FreqStart });
  });
  confusion('NR-PCI-003', nr, nrCar, c => c.nr!.pci, 'PCI');
  areaCode('NR-TAC-001', nr, c => c.nr!.tac, 'TAC');
  powerSpread('NR-PWR-001', nr, c => c.nr!.arfcnDl, c => c.nr!.pMaxDbm);
  neighbours('NR', nr, ['NRREL'], c => c.nr!.arfcnDl, c => c.nr!.pci, c => c.nr!.tac, rp.maxRelationsNr, () => false);

  // ---------- EN-DC ----------
  const endc = relations.filter(r => r.type === 'ENDC' || r.type === 'LNRELGNBCELL');
  if (!endc.length) for (const id of ['ENDC-001', 'ENDC-002', 'ENDC-003', 'ENDC-005', 'ENDC-006']) why.set(id, 'No LTE to NR relations are loaded.');
  else {
    const anchored = new Set(endc.flatMap(r => [r.srcCellKey, r.tgtCellKey ?? '']));
    for (const c of nr) if (c.nr!.deployment === 'NSA' || c.nr!.deployment === 'both') { ev('ENDC-001', c); if (!anchored.has(c.cellKey)) flag('ENDC-001', [c], 'configured', { deployment: c.nr!.deployment }, `NSA cell ${c.cellName} has no LTE anchor relation.`); }
    const byAnchor = new Map<Cell, Cell[]>();
    for (const r of endc) {
      const l = cellByKey.get(r.srcCellKey), n = r.tgtCellKey ? cellByKey.get(r.tgtCellKey) : undefined;
      if (!l || !n || n.tech !== '5G') continue;
      byAnchor.set(l, [...(byAnchor.get(l) ?? []), n]);
      if (l.siteKey === n.siteKey && l.azimuthDeg !== null && n.azimuthDeg !== null) { ev('ENDC-006', n); const d = angleDiffDeg(l.azimuthDeg, n.azimuthDeg); if (d > rp.azimuthDeviationEndcDeg) flag('ENDC-006', [l, n], 'configured', { lteAzimuth: l.azimuthDeg, nrAzimuth: n.azimuthDeg }, `Anchor and NR sector differ by ${Math.round(d)} degrees.`); }
      if (has(r.externalPci) && has(n.nr?.pci)) { ev('ENDC-003', n); if (r.externalPci !== n.nr!.pci) flag('ENDC-003', [l, n], 'configured', { storedPci: r.externalPci, livePci: n.nr!.pci! }, `The LTE side stores NR PCI ${r.externalPci}, but the live PCI is ${n.nr!.pci}.`); }
      if (has(l.lte?.b1NrThresholdDbm) && has(n.nr?.releaseThresholdDbm)) { ev('ENDC-005', n); if (n.nr!.releaseThresholdDbm! >= l.lte!.b1NrThresholdDbm!) flag('ENDC-005', [l, n], 'configured', { addDbm: l.lte!.b1NrThresholdDbm!, releaseDbm: n.nr!.releaseThresholdDbm! }, `Release at ${n.nr!.releaseThresholdDbm} dBm is not below addition at ${l.lte!.b1NrThresholdDbm} dBm.`); }
    }
    for (const [l, ns] of byAnchor) {
      const by = new Map<string, Cell[]>();
      for (const n of new Set(ns)) { ev('ENDC-002', n); if (has(n.nr!.pci)) { const k = `${nrCar(n)}|${n.nr!.pci}`; by.set(k, [...(by.get(k) ?? []), n]); } }
      for (const xs of by.values()) if (xs.length > 1) flag('ENDC-002', [l, ...xs], 'configured', { nrPci: xs[0].nr!.pci!, targets: xs.length }, `Anchor ${l.cellName} has ${xs.length} NR neighbours with PCI ${xs[0].nr!.pci}.`);
    }
  }

  // ---------- UMTS ----------
  for (const c of umts) {
    const u = c.umts!;
    if (has(u.psc)) { ev('UMTS-PSC-001', c); if (u.psc < 0 || u.psc > 511) flag('UMTS-PSC-001', [c], 'internal', { psc: u.psc }, `PSC ${u.psc} is outside 0 to 511.`); }
    if (has(u.uarfcnDl)) {
      if (config.bands.umts.some(b => u.uarfcnDl! >= b.uarfcnDlMin && u.uarfcnDl! <= b.uarfcnDlMax)) ev('UMTS-FRQ-001', c);
      else if (u.uarfcnDl < 0 || u.uarfcnDl > 16383) { ev('UMTS-FRQ-001', c); flag('UMTS-FRQ-001', [c], 'internal', { uarfcnDl: u.uarfcnDl }, `UARFCN ${u.uarfcnDl} is not a legal value.`); }
      else why.set('UMTS-FRQ-001', `UARFCN ${u.uarfcnDl} is not in the configured band table, so it cannot be judged.`);
    }
    const counts = [u.intraNbrCount, u.interNbrCount, u.gsmNbrCount].filter(has);
    if (counts.length) { ev('UMTS-NBR-001', c); const hi = Math.max(...counts); if (hi > rp.maxRelationsUmts) flag('UMTS-NBR-001', [c], 'internal', { neighbours: hi, limit: rp.maxRelationsUmts }, `Neighbour list has ${hi} entries (limit ${rp.maxRelationsUmts}).`); }
  }
  forPairs(umts, c => c.umts!.uarfcnDl, (p) => {
    const A = p.a.umts!, B = p.b.umts!;
    if (!has(A.psc) || !has(B.psc)) return;
    ev('UMTS-PSC-002', p.a, p.b);
    if (A.psc === B.psc && (p.rel || p.face || p.sameSite)) flag('UMTS-PSC-002', [p.a, p.b], ctx(p), { psc: A.psc, uarfcn: A.uarfcnDl ?? null }, `Same PSC ${A.psc} on UARFCN ${A.uarfcnDl}, ${m(p.distM)}.`);
  });
  confusion('UMTS-PSC-002', umts, c => c.umts!.uarfcnDl, c => c.umts!.psc, 'PSC');
  areaCode('UMTS-LAC-001', umts, c => c.umts!.lac, 'LAC');

  // ---------- GSM ----------
  const validArfcn = (n: number) => (n >= 0 && n <= 124) || (n >= 128 && n <= 251) || (n >= 259 && n <= 293) || (n >= 306 && n <= 340) || (n >= 438 && n <= 511) || (n >= 512 && n <= 885) || (n >= 955 && n <= 1023);
  const gsmGrid = new SpatialGridIndex<Cell>(0.03);
  const gsmSite = new Map<string, Cell[]>();
  for (const c of gsm) {
    const g = c.gsm!;
    if (!has(g.bcch)) continue;
    ev('GSM-FRQ-001', c);
    if (!validArfcn(g.bcch)) flag('GSM-FRQ-001', [c], 'internal', { bcch: g.bcch }, `BCCH ${g.bcch} is not a GSM channel number.`);
    if (located(c)) gsmGrid.insert(c.lat, c.lon, c);
    gsmSite.set(c.siteKey, [...(gsmSite.get(c.siteKey) ?? []), c]);
  }
  for (const a of gsm) {
    const A = a.gsm!;
    if (!has(A.bcch)) continue;
    const near = new Set<Cell>(gsmSite.get(a.siteKey));
    if (located(a)) for (const b of gsmGrid.queryRadius(a.lat, a.lon, rp.bcchReuseKm * 3000)) near.add(b);
    for (const b of near) {
      if (b === a) continue;
      const B = b.gsm!, d = located(a) && located(b) ? haversineMeters(a.lat, a.lon, b.lat, b.lon) : NaN, sameSite = a.siteKey === b.siteKey;
      const close = sameSite || d <= rp.bcchReuseKm * 1000, gap = Math.abs(A.bcch - B.bcch!);
      if (close) { ev('GSM-BCH-001', a, b); if (gap <= 1) flag('GSM-BCH-001', [a, b], sameSite ? 'internal' : 'geometric', { bcchA: A.bcch, bcchB: B.bcch!, limitKm: rp.bcchReuseKm }, `${gap ? 'Adjacent' : 'Same'} BCCH (${A.bcch} and ${B.bcch}), ${sameSite ? 'same site' : m(d)}.`, gap ? 'minor' : undefined); }
      if (!has(A.bsicNcc) || !has(A.bsicBcc) || !has(B.bsicNcc) || !has(B.bsicBcc)) continue;
      ev('GSM-BSI-001', a, b);
      if (gap === 0 && A.bsicNcc === B.bsicNcc && A.bsicBcc === B.bsicBcc) flag('GSM-BSI-001', [a, b], sameSite ? 'internal' : 'geometric', { bcch: A.bcch, bsic: `${A.bsicNcc}${A.bsicBcc}` }, `Same BCCH ${A.bcch} and BSIC ${A.bsicNcc}${A.bsicBcc}, ${sameSite ? 'same site' : m(d)}.`);
    }
  }
  areaCode('GSM-LAC-001', gsm, c => c.gsm!.lac, 'LAC');

  // ---------- Coverage ----------
  const waived = new Map<string, number>();
  for (const v of violations) if (v.excepted) waived.set(v.ruleId, (waived.get(v.ruleId) ?? 0) + 1);
  const inScope = { '2G': gsm.length, '3G': umts.length, '4G': lte.length, '5G': nr.length };
  const scopeOf = (r: RuleDefinition) => inScope[ruleScopeTech(r.id, r.tech)];
  const summaries = RULE_CATALOG.map((r): RuleEvaluationSummary => {
    const total = scopeOf(r), n = evaluated.get(r.id)?.size ?? 0, v = stored.get(r.id) ?? 0;
    const off = disabled.has(r.id);
    return {
      ruleId: r.id, title: r.title, tech: r.tech, basis: r.basis, severity: r.severity,
      status: total === 0 ? 'NOT_APPLICABLE' : off ? 'NOT_EVALUATED' : v > 0 ? 'VIOLATION' : n === 0 ? 'NOT_EVALUATED' : 'PASS',
      evaluatedCount: off ? 0 : Math.min(n, total), totalScopeCount: total, violationCount: v, exceptedCount: waived.get(r.id) ?? 0, notListed: Math.max(0, v - maxStored) || undefined,
      notEvaluatedReason: off ? 'Switched off in Settings.' : n >= total ? undefined : why.get(r.id) ?? `Needs ${r.requires.join(', ')}${r.scope === 'pair' ? ' on two comparable cells' : ''}.`,
    };
  });
  const sev = { critical: 0, major: 1, minor: 2, info: 3 };
  const bas = { S: 0, D: 1, E: 2, O: 3 };
  violations.sort((a, b) => sev[a.severity] - sev[b.severity] || bas[a.basis] - bas[b.basis] || a.ruleId.localeCompare(b.ruleId));
  return { violations, summaries, cellsByRule };
}

/** Log-factorial cache for fast exact Fisher's test */
const logFactCache: number[] = [0, 0];
function logFact(n: number): number {
  for (let i = logFactCache.length; i <= n; i++) {
    logFactCache[i] = logFactCache[i - 1] + Math.log(i);
  }
  return logFactCache[n] ?? 0;
}

function hypergeometricP(a: number, b: number, c: number, d: number): number {
  const n = a + b + c + d;
  return Math.exp(logFact(a + b) + logFact(c + d) + logFact(a + c) + logFact(b + d) - logFact(n) - logFact(a) - logFact(b) - logFact(c) - logFact(d));
}

export function fishersExactP(a: number, b: number, c: number, d: number): number {
  const pObs = hypergeometricP(a, b, c, d);
  const r1 = a + b, r2 = c + d, c1 = a + c;
  const minA = Math.max(0, c1 - r2);
  const maxA = Math.min(r1, c1);
  let pSum = 0;
  for (let x = minA; x <= maxA; x++) {
    const p = hypergeometricP(x, r1 - x, c1 - x, r2 - (c1 - x));
    if (p <= pObs + 1e-12) pSum += p;
  }
  return Math.min(1, pSum);
}

/**
 * Pure Lift calculation (Section 15.8 & Golden Check Section 24.1):
 *   X on 30 of 100 degraded cells and 60 of 1,000 cells overall -> lift = 5.0
 */
export function computeLift(xAndDegraded: number, totalDegraded: number, xTotal: number, totalAll: number): number {
  if (totalDegraded <= 0 || xTotal <= 0 || totalAll <= 0) return 0;
  const pXGivenDeg = xAndDegraded / totalDegraded;
  const pX = xTotal / totalAll;
  return Number((pXGivenDeg / pX).toFixed(3));
}

export function computeRuleKpiLinks(
  violations: RuleViolation[],
  kpiSummaries: KpiCellSummary[],
  catalog: KpiCatalogEntry[] = DEFAULT_KPI_CATALOG,
  minBothCount = 5,
  cellsByRule?: Map<string, Set<string>>
): RuleKpiLink[] {
  const violCellsByRule = cellsByRule ?? new Map<string, Set<string>>();
  if (!cellsByRule) for (const v of violations) {
    if (v.excepted) continue;
    const set = violCellsByRule.get(v.ruleId) || new Set<string>();
    for (const ck of v.cells) set.add(ck);
    violCellsByRule.set(v.ruleId, set);
  }

  const degByKpi = new Map<string, Set<string>>();
  const evalByKpi = new Map<string, Set<string>>();
  for (const s of kpiSummaries) {
    if (s.status === 'no_data' || s.status === 'low_samples') continue;
    const eSet = evalByKpi.get(s.kpiId) || new Set<string>();
    eSet.add(s.cellKey);
    evalByKpi.set(s.kpiId, eSet);
    if (s.degraded ?? (s.status === 'bad' || s.status === 'critical')) {
      const dSet = degByKpi.get(s.kpiId) || new Set<string>();
      dSet.add(s.cellKey);
      degByKpi.set(s.kpiId, dSet);
    }
  }

  const links: RuleKpiLink[] = [];
  for (const rule of RULE_CATALOG) {
    const vCells = violCellsByRule.get(rule.id);
    if (!vCells || vCells.size === 0) continue;
    for (const kpiId of rule.kpiImpact) {
      const eCells = evalByKpi.get(kpiId);
      const dCells = degByKpi.get(kpiId);
      if (!eCells || !dCells || eCells.size === 0) continue;

      let both = 0, violOnly = 0, degOnly = 0, neither = 0;
      for (const ck of eCells) {
        const hasV = vCells.has(ck);
        const isD = dCells.has(ck);
        if (hasV && isD) both++;
        else if (hasV) violOnly++;
        else if (isD) degOnly++;
        else neither++;
      }
      if (both < minBothCount) continue;

      const totalDeg = both + degOnly;
      const totalV = both + violOnly;
      const totalAll = eCells.size;
      const lift = computeLift(both, totalDeg, totalV, totalAll);
      const seLog = Math.sqrt(Math.max(0.001, (1 / both) - (1 / totalDeg) + (1 / totalV) - (1 / totalAll)));
      const ciLow = Number((lift * Math.exp(-1.96 * seLog)).toFixed(2));
      const ciHigh = Number((lift * Math.exp(1.96 * seLog)).toFixed(2));
      const pValue = fishersExactP(both, violOnly, degOnly, neither);
      const kpiName = catalog.find(k => k.id === kpiId)?.name || kpiId;

      links.push({
        ruleId: rule.id,
        ruleTitle: rule.title,
        kpiId,
        kpiName,
        bothCount: both,
        violOnlyCount: violOnly,
        degOnlyCount: degOnly,
        neitherCount: neither,
        lift,
        ciLow,
        ciHigh,
        pValue: Number(pValue.toFixed(5)),
        qValue: pValue,
        hint: lift >= 1.5 && ciLow > 1 ? `Probable contributor: ${both} degraded cells also have ${rule.id}. This is an association, not a confirmed root cause.` : `Weak or no association: ${both} degraded cells also have ${rule.id}.`,
        isProbableContributor: lift >= 1.5 && ciLow > 1,
      });
    }
  }

  // Benjamini-Hochberg FDR adjustment
  const sorted = [...links].sort((a, b) => a.pValue - b.pValue);
  const m = sorted.length;
  for (let i = 0; i < m; i++) {
    sorted[i].qValue = Number(Math.min(1, (sorted[i].pValue * m) / (i + 1)).toFixed(5));
  }
  for (let i = m - 2; i >= 0; i--) {
    sorted[i].qValue = Math.min(sorted[i].qValue, sorted[i + 1].qValue);
  }
  return sorted.sort((a, b) => b.lift - a.lift);
}

