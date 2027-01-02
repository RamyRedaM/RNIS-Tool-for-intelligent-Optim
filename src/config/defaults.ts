/**
 * All editable RNIS configuration tables (Section 4 rule 11).
 * Thresholds, dictionaries, band tables, synonyms and formulas live in config.
 */

import { parseExpr } from '../core/expr';
import { DEFAULT_CHECKPOINTS, FRAMEWORK_KPIS, type Checkpoint } from './checkpoints';

export interface BandEntryLte {
  band: string;
  fDlLow: number;
  nOffsDl: number;
  nDlMin: number;
  nDlMax: number;
  allowedBwMHz: number[];
  duplex: 'FDD' | 'TDD';
  source: string;
  verified: boolean;
}

export interface BandEntryNr {
  band: string;
  dlArfcnMin: number;
  dlArfcnMax: number;
  dlSteps: number[];
  ssbScsKHz: number[];
  gscnMin: number;
  gscnMax: number;
  gscnSteps: number[];
  fDlLow: number;
  fDlHigh: number;
  duplex: 'FDD' | 'TDD';
  allowedBwMHz: number[];
  source: string;
  verified: boolean;
}

export interface BandEntryUmts {
  band: string;
  uarfcnDlMin: number;
  uarfcnDlMax: number;
  fDlLow: number;
  source: string;
  verified: boolean;
}

export interface KpiCatalogEntry {
  id: string;
  name: string;
  tech: '2G' | '3G' | '4G' | '5G';
  family: string;
  formula: string;
  numerator: string;
  denominator: string;
  vendorBinding: string;
  unit: '%' | 'Mbps' | 'dBm' | 'dB' | 'ms' | 'MOS' | 'count' | 'ratio';
  direction: 'higher_better' | 'lower_better';
  good: number;
  bad: number;
  critical: number;
  minSamples: number;
  weight: number;
  aggregation: 'ratio_from_counters' | 'weighted_mean' | 'mean' | 'p95';
  reference: string;
  thresholdSource: string;
}

export interface ParamDictCandidate {
  class: string;
  param: string;
  scale: number;
  offset: number;
  enumMap?: Record<string, string> | null;
  confidence: 'A' | 'B' | 'C';
  note: string;
  /** Raw values up to this limit are already in engineering units, so scale is not applied. */
  engineeringUpTo?: number;
}

export interface ParamDictEntry {
  field: string;
  label: string;
  tech: 'common' | '3G' | '4G' | '5G';
  candidates: ParamDictCandidate[];
  userVerified: boolean;
  plausibleMin?: number;
  plausibleMax?: number;
}

export interface RnisConfig {
  version: string;
  countryBounds: {
    name: string;
    latMin: number;
    latMax: number;
    lonMin: number;
    lonMax: number;
  };
  azimuthDeclinationDeg: number;
  defaultTimeZone: string;
  viewerLimits: {
    webSafeMaxFeatures: number;
    proWarningFeatures: number;
  };
  bands: {
    lte: BandEntryLte[];
    nr: BandEntryNr[];
    umts: BandEntryUmts[];
  };
  synonyms: Record<string, string[]>;
  paramDictionaryNokia: ParamDictEntry[];
  kpiCatalog: KpiCatalogEntry[];
  /** Optimization framework: bottlenecks, KPIs and levers per technology. */
  checkpoints: Checkpoint[];
  ruleParams: {
    maxNeighborDistanceKm: number;
    indoorNeighborDistanceKm: number;
    siteGroupDistanceM: number;
    isdMultiplier: number;
    overshootTaIsdRatio: number;
    farRelationKmUrban: number;
    farRelationKmRural: number;
    maxRelationsLte: number;
    maxRelationsNr: number;
    maxRelationsUmts: number;
    tiltToleranceDeg: number;
    azimuthDeviationEndcDeg: number;
    a3EffectiveMinDb: number;
    a3EffectiveMaxDb: number;
    b1MinDbm: number;
    b1MaxDbm: number;
    prachGuardSamples: number;
    prachDelaySpreadUs: number;
    clusterMinSites: number;
    clusterDegradedShare: number;
    layerWideShare: number;
    layerWideMinClusters: number;
    relativeDropPct: number;
    robustZThreshold: number;
    persistenceMinN: number;
    persistenceWindowM: number;
    mod3MaxDistanceKm: number;
    missingNeighborMaxDistanceKm: number;
    ruralIsdKm: number;
    cioSymmetryMaxDb: number;
    powerToleranceDb: number;
    bcchReuseKm: number;
  };
  analysis: {
    /** Which source the rule audit trusts when CSDB and dump disagree. */
    logicalSource: 'dump' | 'csdb';
    /** 0 = all data, otherwise only the last N days of the imported KPIs. */
    periodDays: number;
    detectors: ('absolute' | 'relative' | 'statistical')[];
    disabledRules: string[];
  };
  diagnosticPatterns: {
    id: string;
    kpiPattern: string;
    lookFor: string[];
    relatedRules: string[];
  }[];
  ui: {
    accentColor: string;
    defaultPalette: 'traffic' | 'colorblind' | 'sequential' | 'diverging';
    defaultRadiusMode: 'adaptive' | 'urban' | 'suburban' | 'rural';
  };
}

export const DEFAULT_BAND_TABLES: RnisConfig['bands'] = {
  lte: [
    { band: 'B1', fDlLow: 2110, nOffsDl: 0, nDlMin: 0, nDlMax: 599, allowedBwMHz: [5, 10, 15, 20], duplex: 'FDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
    { band: 'B3', fDlLow: 1805, nOffsDl: 1200, nDlMin: 1200, nDlMax: 1949, allowedBwMHz: [1.4, 3, 5, 10, 15, 20], duplex: 'FDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
    { band: 'B7', fDlLow: 2620, nOffsDl: 2750, nDlMin: 2750, nDlMax: 3449, allowedBwMHz: [5, 10, 15, 20], duplex: 'FDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
    { band: 'B8', fDlLow: 925, nOffsDl: 3450, nDlMin: 3450, nDlMax: 3799, allowedBwMHz: [1.4, 3, 5, 10], duplex: 'FDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
    { band: 'B20', fDlLow: 791, nOffsDl: 6150, nDlMin: 6150, nDlMax: 6449, allowedBwMHz: [5, 10, 15, 20], duplex: 'FDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
    { band: 'B28', fDlLow: 758, nOffsDl: 9210, nDlMin: 9210, nDlMax: 9659, allowedBwMHz: [3, 5, 10, 15, 20], duplex: 'FDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
    { band: 'B38', fDlLow: 2570, nOffsDl: 37750, nDlMin: 37750, nDlMax: 38249, allowedBwMHz: [5, 10, 15, 20], duplex: 'TDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
    { band: 'B40', fDlLow: 2300, nOffsDl: 38650, nDlMin: 38650, nDlMax: 39649, allowedBwMHz: [5, 10, 15, 20], duplex: 'TDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
    { band: 'B41', fDlLow: 2496, nOffsDl: 39650, nDlMin: 39650, nDlMax: 41589, allowedBwMHz: [5, 10, 15, 20], duplex: 'TDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
    { band: 'B42', fDlLow: 3400, nOffsDl: 41590, nDlMin: 41590, nDlMax: 43589, allowedBwMHz: [5, 10, 15, 20], duplex: 'TDD', source: 'TS 36.101 Table 5.7.3-1 (seed)', verified: true },
  ],
  nr: [
    { band: 'n1', dlArfcnMin: 422000, dlArfcnMax: 434000, dlSteps: [20], ssbScsKHz: [15], gscnMin: 5279, gscnMax: 5419, gscnSteps: [1], fDlLow: 2110, fDlHigh: 2170, duplex: 'FDD', allowedBwMHz: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n3', dlArfcnMin: 361000, dlArfcnMax: 376000, dlSteps: [20], ssbScsKHz: [15], gscnMin: 4517, gscnMax: 4693, gscnSteps: [1], fDlLow: 1805, fDlHigh: 1880, duplex: 'FDD', allowedBwMHz: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n7', dlArfcnMin: 524000, dlArfcnMax: 538000, dlSteps: [20], ssbScsKHz: [15], gscnMin: 6554, gscnMax: 6718, gscnSteps: [1], fDlLow: 2620, fDlHigh: 2690, duplex: 'FDD', allowedBwMHz: [5, 10, 15, 20, 25, 30, 35, 40, 50], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n8', dlArfcnMin: 185000, dlArfcnMax: 192000, dlSteps: [20], ssbScsKHz: [15], gscnMin: 2318, gscnMax: 2395, gscnSteps: [1], fDlLow: 925, fDlHigh: 960, duplex: 'FDD', allowedBwMHz: [5, 10, 15, 20, 25, 30, 35], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n20', dlArfcnMin: 158200, dlArfcnMax: 164200, dlSteps: [20], ssbScsKHz: [15], gscnMin: 1982, gscnMax: 2047, gscnSteps: [1], fDlLow: 791, fDlHigh: 821, duplex: 'FDD', allowedBwMHz: [5, 10, 15, 20], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n28', dlArfcnMin: 151600, dlArfcnMax: 160600, dlSteps: [20], ssbScsKHz: [15], gscnMin: 1901, gscnMax: 2002, gscnSteps: [1], fDlLow: 758, fDlHigh: 803, duplex: 'FDD', allowedBwMHz: [5, 10, 15, 20, 25, 30], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n40', dlArfcnMin: 460000, dlArfcnMax: 480000, dlSteps: [20], ssbScsKHz: [30], gscnMin: 5762, gscnMax: 5989, gscnSteps: [1], fDlLow: 2300, fDlHigh: 2400, duplex: 'TDD', allowedBwMHz: [5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n41', dlArfcnMin: 499200, dlArfcnMax: 537999, dlSteps: [3, 6], ssbScsKHz: [15, 30], gscnMin: 6246, gscnMax: 6717, gscnSteps: [3], fDlLow: 2496, fDlHigh: 2690, duplex: 'TDD', allowedBwMHz: [10, 15, 20, 30, 40, 50, 60, 70, 80, 90, 100], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n77', dlArfcnMin: 620000, dlArfcnMax: 680000, dlSteps: [1, 2], ssbScsKHz: [30], gscnMin: 7711, gscnMax: 8329, gscnSteps: [1], fDlLow: 3300, fDlHigh: 4200, duplex: 'TDD', allowedBwMHz: [10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n78', dlArfcnMin: 620000, dlArfcnMax: 653333, dlSteps: [1, 2], ssbScsKHz: [30], gscnMin: 7711, gscnMax: 8051, gscnSteps: [1], fDlLow: 3300, fDlHigh: 3800, duplex: 'TDD', allowedBwMHz: [10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100], source: 'TS 38.101-1 (seed)', verified: true },
    { band: 'n79', dlArfcnMin: 693334, dlArfcnMax: 733333, dlSteps: [1, 2], ssbScsKHz: [30], gscnMin: 8480, gscnMax: 8880, gscnSteps: [16], fDlLow: 4400, fDlHigh: 5000, duplex: 'TDD', allowedBwMHz: [40, 50, 60, 80, 100], source: 'VERIFY against TS 38.104', verified: false },
  ],
  umts: [
    { band: 'U2100', uarfcnDlMin: 10562, uarfcnDlMax: 10838, fDlLow: 2110, source: 'TS 25.104 (seed)', verified: true },
    { band: 'U900', uarfcnDlMin: 2937, uarfcnDlMax: 3088, fDlLow: 925, source: 'TS 25.104 (seed)', verified: true },
  ],
};

/** At least 15 synonyms per key canonical field (Section 9.1) */
export const DEFAULT_SYNONYMS: Record<string, string[]> = {
  siteCode: ['site_id', 'siteid', 'site_code', 'sitecode', 'site', 'station_id', 'node_id', 'physical_site', 'tower_id', 'bts_site_id', 'site_ref', 'loc_id', 'location_id', 'st_id', 'siteno', 'site_no'],
  siteName: ['site_name', 'sitename', 'station_name', 'location_name', 'node_name', 'tower_name', 'site_desc', 'site_title', 'loc_name', 'desc', 'name_site', 'bts_name', 'site_alias', 'area_name_site', 'label_site'],
  mrbtsId: ['mrbts', 'mrbts_id', 'mrbtsid', 'mr_bts', 'sran_id', 'sbts_id', 'ne_id', 'nokia_mrbts', 'mrbts_no', 'bts_id', 'controller_node', 'nodeb_mrbts', 'parent_bts', 'mrbts_key', 'bts_ref'],
  wbtsId: ['wbts', 'wbts_id', 'wbtsid', 'rnc_wbts', 'wcdma_bts', 'umts_bts_id', 'nodeb_id', 'nb_id', 'legacy_bts', 'wbts_no', '3g_bts_id', 'rnc_node_id', 'utran_node', 'wbts_ref', 'bts3g'],
  cellName: ['cell_name', 'cellname', 'cell', 'cell_label', 'sector_name', 'lncel_name', 'nrcel_name', 'wcel_name', 'eu_cell', 'nr_cell', 'c_name', 'cname', 'eutran_cell', 'object_name', 'ln_cell_name'],
  localCellId: ['lcrid', 'lcr_id', 'local_cell_id', 'localcellid', 'cell_id', 'cellid', 'cid', 'ci', 'cell_no', 'lncel_id', 'nr_cell_id', 'cell_index', 'sector_cell_id', 'cell_num'],
  lat: ['latitude', 'lat', 'site_lat', 'lat_deg', 'y_coord', 'northing_deg', 'gps_lat', 'wgs84_lat', 'pos_lat', 'coord_lat', 'phi', 'lat_dec', 'lat_dd', 'site_latitude', 'geo_lat'],
  lon: ['longitude', 'lon', 'long', 'lng', 'site_lon', 'site_long', 'lon_deg', 'x_coord', 'easting_deg', 'gps_lon', 'wgs84_lon', 'pos_lon', 'coord_lon', 'lambda', 'geo_lon', 'long_dd'],
  azimuthDeg: ['azimuth', 'az', 'azi', 'azm', 'azim', 'bearing', 'dir', 'direction', 'heading', 'sector_az', 'ant_az', 'antenna_azimuth', 'az_deg', 'azm_deg', 'orientation', 'pointing'],
  mechTiltDeg: ['mech_tilt', 'mtilt', 'm_tilt', 'mechanical_tilt', 'mech_dt', 'm_dt', 'manual_tilt', 'bracket_tilt', 'tilt_mech', 'physical_tilt', 'ant_mtilt', 'downtilt_mech', 'tilt_m', 'm_downtilt', 'mech'],
  elecTiltDeg: ['elec_tilt', 'etilt', 'e_tilt', 'electrical_tilt', 'ret_tilt', 'ret', 'remote_tilt', 'e_dt', 'elec_dt', 'tilt_elec', 'ant_etilt', 'downtilt_elec', 'tilt_e', 'e_downtilt', 'ret_angle'],
  totalTiltDeg: ['total_tilt', 'ttilt', 't_tilt', 'tot_tilt', 'combined_tilt', 'tilt', 'downtilt', 'ant_tilt', 'overall_tilt', 'tilt_deg', 'dt', 'sum_tilt', 'eff_tilt', 'effective_tilt', 'total_dt'],
  heightAglM: ['height', 'ant_height', 'antenna_height', 'agl', 'height_agl', 'ht', 'h_agl', 'ant_ht', 'height_m', 'tower_ht', 'rad_center', 'rc_height', 'antenna_agl', 'elev_agl', 'ht_m', 'ant_elev'],
  antennaModel: ['antenna', 'ant_model', 'antenna_model', 'ant_type', 'antenna_type', 'model', 'panel_model', 'ant_code', 'ant_part', 'antenna_desc', 'rad_model', 'antenna_name', 'ant_vendor_model', 'panel', 'ant_spec'],
  beamwidthDeg: ['beamwidth', 'bw_h', 'h_bw', 'hbw', 'horiz_bw', 'horizontal_beamwidth', 'ant_bw', 'sector_bw', 'beam_width', 'hpbw', 'azimuth_bw', 'bw_deg', 'ant_hbw', 'beam_deg', 'opening_angle'],
  band: ['band', 'freq_band', 'frequency_band', 'lte_band', 'nr_band', 'umts_band', 'layer', 'carrier', 'spectrum', 'rf_band', 'op_band', 'band_name', 'freq_layer', 'carrier_band', 'band_id'],
  carrierLabel: ['carrier_label', 'carrier', 'layer', 'freq_layer', 'band_layer', 'carrier_name', 'f_layer', 'cell_layer', 'channel_label', 'sector_carrier', 'carrier_code', 'rf_layer', 'band_carrier', 'l_name', 'c_layer'],
  pci: ['pci', 'phys_cell_id', 'phycellid', 'physical_cell_id', 'nr_pci', 'lte_pci', 'psc', 'priscrcode', 'scrambling_code', 'cell_pci', 'phys_id', 'phy_id', 'pc_id', 'primary_sc', 'sc_code'],
  earfcnDl: ['earfcn', 'earfcn_dl', 'dl_earfcn', 'arfcn', 'nrarfcn', 'nr_arfcn', 'uarfcn', 'uarfcn_dl', 'dl_arfcn', 'freq_ch', 'channel', 'dl_channel', 'carrier_freq', 'rf_channel', 'dl_earfcn_nr', 'bcch', 'bcch_arfcn', 'bcch_no'],
  bsic: ['bsic', 'bs_ic', 'base_station_identity_code', 'bsic_code', 'ncc_bcc', 'nccbcc', 'gsm_bsic', '2g_bsic'],
  tac: ['tac', 'tracking_area', 'tracking_area_code', 'fivegs_tac', '5gs_tac', 'lac', 'location_area', 'ta_code', 'tac_id', 'lac_id', 'area_tac', 'lte_tac', 'nr_tac', 'ta_id', 'zone_tac'],
  rsi: ['rsi', 'root_seq', 'root_sequence', 'rootseqindex', 'prach_rsi', 'root_seq_idx', 'prach_root', 'seq_index', 'r_seq', 'prach_root_idx', 'root_index', 'rs_idx', 'nr_rsi', 'lte_rsi', 'prach_sequence'],
  zczc: ['zczc', 'prach_cs', 'prachcs', 'cyclic_shift', 'ncs_index', 'zero_corr_zone', 'zcz_config', 'prach_zcz', 'cs_config', 'zcz', 'ncs_cfg', 'cyclic_idx', 'prach_cs_idx', 'zero_correlation', 'cs_idx'],
  region: ['region', 'area', 'province', 'state', 'zone', 'territory', 'geo_region', 'emirate', 'governorate', 'district', 'market', 'sector_region', 'reg', 'reg_name', 'admin_area'],
  cluster: ['cluster', 'cl', 'cl_name', 'cluster_id', 'cluster_name', 'sub_region', 'subregion', 'group', 'opt_cluster', 'rf_cluster', 'net_cluster', 'area_cluster', 'c_cluster', 'site_cluster', 'cell_cluster'],
  city: ['city', 'town', 'municipality', 'locality', 'urban_area', 'city_name', 'suburb', 'metro', 'place', 'settlement', 'county', 'location_city', 'site_city', 'geo_city', 'town_name'],
  siteType: ['site_type', 'sitetype', 'cell_type', 'type', 'category', 'macro_micro', 'deployment', 'env', 'environment', 'morphology', 'clutter', 'class_site', 'site_class', 'infra_type', 'build_type'],
  sectorId: ['sector_id', 'sectorid', 'sector', 'sec_id', 'sec', 'sec_no', 'sector_no', 'sector_num', 's_id', 'sector_code', 'ant_sector', 'sector_index', 'sec_idx', 'face', 'branch'],
  dlBwMHz: ['bw', 'bandwidth', 'dl_bw', 'ch_bw', 'channel_bw', 'dlchbw', 'bw_mhz', 'bandwidth_mhz', 'carrier_bw', 'chbw', 'dl_bandwidth', 'rf_bw', 'mhz', 'cell_bw', 'width_mhz'],
  adminState: ['admin_state', 'adminstate', 'state', 'status', 'cell_status', 'operational_status', 'locked_unlocked', 'adm_state', 'lock_state', 'enabled', 'active_flag', 'site_status', 'cell_state', 'on_air', 'service_state'],
  tech: ['tech', 'technology', 'rat', 'network_type', 'generation', 'gen', 'air_interface', 'ran_tech', 'radio_tech', 'mode', 'nw_tech', 'cell_tech', 'tech_type', 'std'],
  enbId: ['enb_id', 'enbid', 'enodeb_id', 'enodebid', 'lnbts_id', 'lnbts', 'macro_enb', 'lte_node_id', 'enb', 'e_nb_id', 'nb4g_id', 'bts4g_id', 'lte_enb', 'enb_no', 'enb_key'],
  eci: ['eci', 'ecgi', 'e_utran_cell_id', 'eutracelid', 'eutra_cel_id', 'nci', 'ncgi', 'nr_cell_identity', 'cgi', 'global_cell_id', 'utran_cell_id', 'ucid'],
  ssbArfcn: ['ssb_arfcn', 'ssb_freq', 'ssb_frequency', 'arfcn_ssb', 'arfcn_ssb_pbch', 'nrarfcn_ssb', 'gscn', 'ssb_gscn', 'ssb_position'],
  cpichDbm: ['cpich', 'cpich_power', 'cpich_pwr', 'ptx_primary_cpich', 'pcpich', 'p_cpich_power'],
  gnbId: ['gnb_id', 'gnbid', 'gnodeb_id', 'gnodebid', 'nrbts_id', 'nrbts', 'nr_node_id', 'gnb', 'g_nb_id', 'nb5g_id', 'bts5g_id', 'nr_gnb', 'gnb_no', 'gnb_key', '5g_node_id'],
  rncId: ['rnc_id', 'rncid', 'rnc', 'controller_id', 'bsc_rnc', 'rnc_no', 'umts_rnc', '3g_rnc', 'rnc_code', 'rnc_ref', 'utran_rnc', 'rnc_key', 'parent_rnc', 'ctrl_id', 'rnc_num'],
  pMaxDbm: ['pmax', 'p_max', 'tx_power', 'power', 'max_power', 'cell_power', 'rs_power', 'power_dbm', 'tx_pwr', 'pwr_dbm', 'dl_power', 'max_tx_pwr', 'eirp', 'ref_power'],
  plannedRadiusKm: ['planned_radius', 'cell_radius', 'planned_cell_radius', 'design_radius', 'planned_radius_km', 'cell_radius_km', 'cell_range', 'planned_range'],
  taP95Km: ['ta_p95', 'ta_95', 'timing_advance_p95', 'ta_p95_km', 'p95_ta_km', 'ta_distance_p95'],
  time: ['time', 'timestamp', 'datetime', 'date_time', 'period_start', 'period_start_time', 'hour', 'date', 'ts', 'start_time', 'interval', 'begintime', 'sample_time', 'log_time', 'day'],
};

/** TS 36.331 TimeToTrigger, in the order of the enumeration. */
const TTT_MS: Record<string, string> = Object.fromEntries([0, 40, 64, 80, 100, 128, 160, 256, 320, 480, 512, 640, 1024, 1280, 2560, 5120].map((ms, i) => [String(i), String(ms)]));

export const DEFAULT_PARAM_DICTIONARY_NOKIA: ParamDictEntry[] = [
  {
    field: 'lte.pci', label: 'LTE PCI', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 503,
    candidates: [{ class: 'LNCEL', param: 'phyCellId', scale: 1, offset: 0, confidence: 'B', note: 'Physical cell ID (0–503).' }],
  },
  {
    field: 'lte.localCellId', label: 'LTE Local Cell ID', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 255,
    candidates: [
      { class: 'LNCEL', param: 'lcrId', scale: 1, offset: 0, confidence: 'B', note: 'Preferred local cell ID; LNCEL-x DN instance may differ.' },
      { class: 'LNCEL', param: 'eutraCelId', scale: 1, offset: 0, confidence: 'C', note: 'Fallback cell identity.' },
    ],
  },
  {
    field: 'lte.tac', label: 'LTE TAC', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 65535,
    candidates: [{ class: 'LNCEL', param: 'tac', scale: 1, offset: 0, confidence: 'B', note: 'Tracking area code.' }],
  },
  {
    field: 'lte.earfcnDl', label: 'LTE DL EARFCN', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 65535,
    candidates: [
      { class: 'LNCEL_FDD', param: 'earfcnDL', scale: 1, offset: 0, confidence: 'B', note: 'FDD downlink EARFCN.' },
      { class: 'LNCEL_TDD', param: 'earfcn', scale: 1, offset: 0, confidence: 'B', note: 'TDD EARFCN.' },
      { class: 'LNCEL', param: 'earfcnDL', scale: 1, offset: 0, confidence: 'C', note: 'Older release location.' },
    ],
  },
  {
    field: 'lte.dlBwMHz', label: 'LTE DL Bandwidth (MHz)', tech: '4G', userVerified: false, plausibleMin: 1.4, plausibleMax: 20,
    candidates: [
      { class: 'LNCEL_FDD', param: 'dlChBw', scale: 0.1, offset: 0, engineeringUpTo: 20, confidence: 'B', note: 'Stored in 0.1 MHz units (200 = 20 MHz).' },
      { class: 'LNCEL_TDD', param: 'chBw', scale: 0.1, offset: 0, engineeringUpTo: 20, confidence: 'B', note: 'Stored in 0.1 MHz units.' },
    ],
  },
  {
    field: 'lte.rsi', label: 'LTE PRACH RSI', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 837,
    candidates: [
      { class: 'LNCEL_FDD', param: 'rootSeqIndex', scale: 1, offset: 0, confidence: 'B', note: 'Logical root sequence index.' },
      { class: 'LNCEL_TDD', param: 'rootSeqIndex', scale: 1, offset: 0, confidence: 'C', note: 'TDD PRACH root sequence index.' },
      { class: 'LNCEL', param: 'rootSeqIndex', scale: 1, offset: 0, confidence: 'C', note: 'Older release location.' },
    ],
  },
  {
    field: 'lte.zczc', label: 'LTE PRACH CS Index (Ncs)', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 15,
    candidates: [
      { class: 'LNCEL_FDD', param: 'prachCS', scale: 1, offset: 0, confidence: 'C', note: 'Configuration index (0–15), not Ncs. Convert via TS 36.211 table.' },
      { class: 'LNCEL_TDD', param: 'prachCS', scale: 1, offset: 0, confidence: 'C', note: 'Verify on target release.' },
    ],
  },
  {
    field: 'lte.prachConfigIndex', label: 'LTE PRACH Config Index', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 63,
    candidates: [{ class: 'LNCEL_FDD', param: 'prachConfIndex', scale: 1, offset: 0, confidence: 'C', note: 'Needed to judge real PRACH time overlap.' }],
  },
  {
    field: 'lte.prachFreqOffset', label: 'LTE PRACH Freq Offset', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 94,
    candidates: [{ class: 'LNCEL_FDD', param: 'prachFreqOff', scale: 1, offset: 0, confidence: 'C', note: 'Needed to judge real PRACH frequency overlap.' }],
  },
  {
    field: 'lte.pMaxDbm', label: 'LTE pMax (dBm)', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 60,
    candidates: [{ class: 'LNCEL', param: 'pMax', scale: 0.1, offset: 0, engineeringUpTo: 60, confidence: 'B', note: 'Check scale (0.1 dB is common: 430 = 43.0 dBm).' }],
  },
  {
    field: 'lte.a1ThresholdDbm', label: 'LTE A1 Stop (dBm)', tech: '4G', userVerified: false, plausibleMin: -140, plausibleMax: -44,
    candidates: [{ class: 'LNCEL', param: 'threshold2a', scale: 1, offset: -140, confidence: 'B', note: 'A1: stops inter-frequency measurement. Stored relative to -140 dBm (21 = -119 dBm). Not threshold1, which starts intra-frequency measurement.' }],
  },
  {
    field: 'lte.a2ThresholdDbm', label: 'LTE A2 Start (dBm)', tech: '4G', userVerified: false, plausibleMin: -140, plausibleMax: -44,
    candidates: [{ class: 'LNCEL', param: 'threshold2InterFreq', scale: 1, offset: -140, confidence: 'C', note: 'Stored relative to -140 dBm. VERIFY.' }],
  },
  {
    field: 'nr.pci', label: 'NR PCI', tech: '5G', userVerified: false, plausibleMin: 0, plausibleMax: 1007,
    candidates: [{ class: 'NRCELL', param: 'physCellId', scale: 1, offset: 0, confidence: 'B', note: 'NR physical cell ID (0–1007).' }],
  },
  {
    field: 'nr.arfcnDl', label: 'NR DL ARFCN', tech: '5G', userVerified: false, plausibleMin: 0, plausibleMax: 3279165,
    candidates: [
      { class: 'NRCELL', param: 'nrarfcn', scale: 1, offset: 0, confidence: 'B', note: 'TDD NR-ARFCN.' },
      { class: 'NRCELL', param: 'nrarfcnDl', scale: 1, offset: 0, confidence: 'C', note: 'FDD downlink NR-ARFCN.' },
    ],
  },
  {
    field: 'nr.bwMHz', label: 'NR Bandwidth (MHz)', tech: '5G', userVerified: false, plausibleMin: 5, plausibleMax: 400,
    candidates: [{ class: 'NRCELL', param: 'chBw', scale: 1, offset: 0, confidence: 'C', note: 'Verify enum or MHz encoding on target release.' }],
  },
  {
    field: 'nr.gscn', label: 'NR SSB GSCN', tech: '5G', userVerified: false, plausibleMin: 2, plausibleMax: 26639,
    candidates: [{ class: 'NRCELL', param: 'gscnOrSsPbchArfcn', scale: 1, offset: 0, confidence: 'B', note: 'GSCN up to 26639, above that the SSB channel number. 0 or 1 means automatic.' }, { class: 'NRCELL', param: 'gscn', scale: 1, offset: 0, confidence: 'C', note: 'Special value may indicate auto-selection; rules skip if auto.' }],
  },
  {
    field: 'nr.rsi', label: 'NR PRACH RSI', tech: '5G', userVerified: false, plausibleMin: 0, plausibleMax: 837,
    candidates: [{ class: 'NRCELL', param: 'prachRootSequenceIndex', scale: 1, offset: 0, confidence: 'C', note: 'Range depends on preamble sequence length.' }],
  },
  {
    field: 'nr.tac', label: 'NR 5GS TAC', tech: '5G', userVerified: false, plausibleMin: 0, plausibleMax: 16777215,
    candidates: [
      { class: 'NRCELL', param: 'fiveGsTac', scale: 1, offset: 0, confidence: 'C', note: 'Direct 5GS TAC if present.' },
      { class: 'NRCELL', param: 'trackingAreaDN', scale: 1, offset: 0, confidence: 'C', note: 'DN reference to tracking area MO (resolved automatically).' },
    ],
  },
  {
    field: 'nr.ssbPeriodMs', label: 'NR SSB Period (ms)', tech: '5G', userVerified: false, plausibleMin: 5, plausibleMax: 160,
    candidates: [{ class: 'NRCELLGRP', param: 'ssBurstSetPeriod', scale: 1, offset: 0, confidence: 'C', note: 'Located on NRCELLGRP; requires cell-to-group link.' }],
  },
  {
    field: 'umts.psc', label: 'UMTS PSC', tech: '3G', userVerified: false, plausibleMin: 0, plausibleMax: 511,
    candidates: [{ class: 'WCEL', param: 'PriScrCode', scale: 1, offset: 0, confidence: 'B', note: 'Primary scrambling code (0–511).' }],
  },
  {
    field: 'umts.uarfcnDl', label: 'UMTS UARFCN DL', tech: '3G', userVerified: false, plausibleMin: 0, plausibleMax: 16383,
    candidates: [{ class: 'WCEL', param: 'UARFCN', scale: 1, offset: 0, confidence: 'B', note: 'Capitalisation varies across exports.' }],
  },
  {
    field: 'umts.lac', label: 'UMTS LAC', tech: '3G', userVerified: false, plausibleMin: 0, plausibleMax: 65535,
    candidates: [{ class: 'WCEL', param: 'LAC', scale: 1, offset: 0, confidence: 'B', note: 'Location area code.' }],
  },
  { field: 'lte.a3OffsetDb', label: 'LTE A3 Offset (dB)', tech: '4G', userVerified: false, plausibleMin: -15, plausibleMax: 15, candidates: [{ class: 'LNCEL', param: 'a3Offset', scale: 0.5, offset: 0, confidence: 'C', note: 'Stored in 0.5 dB steps. VERIFY.' }] },
  { field: 'lte.hysA3Db', label: 'LTE A3 Hysteresis (dB)', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 15, candidates: [{ class: 'LNCEL', param: 'hysA3Offset', scale: 0.5, offset: 0, confidence: 'C', note: 'Stored in 0.5 dB steps. VERIFY.' }] },
  { field: 'lte.a3TttMs', label: 'LTE A3 Time to Trigger (ms)', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 5120, candidates: [{ class: 'LNCEL', param: 'a3TimeToTrigger', scale: 1, offset: 0, enumMap: TTT_MS, confidence: 'B', note: 'Stored as a code from 0 to 15 (TS 36.331 TimeToTrigger), for example 8 = 320 ms.' }] },
  { field: 'lte.a5Threshold1Dbm', label: 'LTE A5 Serving Threshold (dBm)', tech: '4G', userVerified: false, plausibleMin: -140, plausibleMax: -44, candidates: [{ class: 'LNCEL', param: 'threshold3', scale: 1, offset: -140, confidence: 'B', note: 'Stored relative to -140 dBm.' }] },
  { field: 'lte.a5Threshold2Dbm', label: 'LTE A5 Target Threshold (dBm)', tech: '4G', userVerified: false, plausibleMin: -140, plausibleMax: -44, candidates: [{ class: 'LNCEL', param: 'threshold3a', scale: 1, offset: -140, confidence: 'B', note: 'Stored relative to -140 dBm.' }] },
  { field: 'lte.blindRedirThresholdDbm', label: 'LTE Blind Redirect Threshold (dBm)', tech: '4G', userVerified: false, plausibleMin: -140, plausibleMax: -44, candidates: [{ class: 'LNCEL', param: 'threshold4', scale: 1, offset: -140, confidence: 'B', note: 'Stored relative to -140 dBm.' }] },
  { field: 'lte.qRxLevMinDbm', label: 'LTE qRxLevMin (dBm)', tech: '4G', userVerified: false, candidates: [{ class: 'SIB', param: 'qrxlevmin', scale: 1, offset: 0, confidence: 'C', note: 'VERIFY class, name and unit.' }, { class: 'LNCEL', param: 'qrxlevmin', scale: 1, offset: 0, confidence: 'C', note: 'Older release location.' }] },
  { field: 'lte.deltaSs', label: 'LTE groupAssignmentPUSCH', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 29, candidates: [{ class: 'LNCEL', param: 'grpAssigPUSCH', scale: 1, offset: 0, confidence: 'C', note: 'VERIFY.' }, { class: 'LNCEL_FDD', param: 'grpAssigPUSCH', scale: 1, offset: 0, confidence: 'C', note: 'VERIFY.' }] },
  { field: 'lte.tddConfig', label: 'LTE TDD UL/DL Configuration', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 6, candidates: [{ class: 'LNCEL_TDD', param: 'tddFrameConf', scale: 1, offset: 0, confidence: 'B', note: 'Seen in public planning material.' }, { class: 'LNCEL_TDD', param: 'subframeAssignment', scale: 1, offset: 0, confidence: 'C', note: 'VERIFY.' }] },
  { field: 'lte.tddSpecialSf', label: 'LTE TDD Special Subframe', tech: '4G', userVerified: false, plausibleMin: 0, plausibleMax: 10, candidates: [{ class: 'LNCEL_TDD', param: 'tddSpecSubfConf', scale: 1, offset: 0, confidence: 'B', note: 'Seen in public planning material.' }, { class: 'LNCEL_TDD', param: 'specialSubframePattern', scale: 1, offset: 0, confidence: 'C', note: 'VERIFY.' }] },
  { field: 'nr.zczc', label: 'NR Zero Correlation Zone Index', tech: '5G', userVerified: false, plausibleMin: 0, plausibleMax: 15, candidates: [{ class: 'NRCELL', param: 'zeroCorrelationZoneConfig', scale: 1, offset: 0, confidence: 'C', note: 'VERIFY.' }, { class: 'NRCELL', param: 'prachCS', scale: 1, offset: 0, confidence: 'C', note: 'VERIFY.' }] },
  { field: 'nr.prachConfigIndex', label: 'NR PRACH Config Index', tech: '5G', userVerified: false, plausibleMin: 0, plausibleMax: 255, candidates: [{ class: 'NRCELL', param: 'prachConfigurationIndex', scale: 1, offset: 0, confidence: 'B', note: 'Needed to judge real PRACH overlap.' }] },
  { field: 'nr.msg1FreqStart', label: 'NR msg1 Frequency Start', tech: '5G', userVerified: false, plausibleMin: 0, plausibleMax: 274, candidates: [{ class: 'NRCELL', param: 'msg1FrequencyStart', scale: 1, offset: 0, confidence: 'B', note: 'Needed to judge real PRACH overlap.' }] },
  { field: 'nr.pMaxDbm', label: 'NR pMax (dBm)', tech: '5G', userVerified: false, plausibleMin: 0, plausibleMax: 60, candidates: [{ class: 'NRCELL', param: 'pMax', scale: 0.1, offset: 0, engineeringUpTo: 60, confidence: 'C', note: 'Check scale.' }] },
  {
    field: 'common.retTilt', label: 'RET Electrical Tilt (deg)', tech: 'common', userVerified: false, plausibleMin: -5, plausibleMax: 20,
    candidates: [{ class: 'RETU', param: 'angle', scale: 0.1, offset: 0, confidence: 'C', note: 'Often stored in 0.1 degree units. VERIFY. Shown here only, because the dump does not say which cell the RET unit belongs to.' }],
  },
];

export const DEFAULT_KPI_CATALOG: KpiCatalogEntry[] = [
  { id: 'LTE_RRC_SR', name: 'LTE RRC Setup SR', tech: '4G', family: 'Accessibility', formula: '100 * DIV(RRC.ConnEstabSucc, RRC.ConnEstabAtt)', numerator: 'RRC.ConnEstabSucc', denominator: 'RRC.ConnEstabAtt', vendorBinding: '', unit: '%', direction: 'higher_better', good: 99.5, bad: 98.5, critical: 95.0, minSamples: 100, weight: 3, aggregation: 'ratio_from_counters', reference: 'TS 32.425 / TS 32.450', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'LTE_ERAB_SR', name: 'LTE E-RAB Setup SR', tech: '4G', family: 'Accessibility', formula: '100 * DIV(ERAB.EstabInitSuccNbr, ERAB.EstabInitAttNbr)', numerator: 'ERAB.EstabInitSuccNbr', denominator: 'ERAB.EstabInitAttNbr', vendorBinding: '', unit: '%', direction: 'higher_better', good: 99.5, bad: 98.5, critical: 95.0, minSamples: 100, weight: 3, aggregation: 'ratio_from_counters', reference: 'TS 32.425 / TS 32.450', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'LTE_S1_SR', name: 'LTE S1 Signalling SR', tech: '4G', family: 'Accessibility', formula: '100 * DIV(S1SIG.ConnEstabSucc, S1SIG.ConnEstabAtt)', numerator: 'S1SIG.ConnEstabSucc', denominator: 'S1SIG.ConnEstabAtt', vendorBinding: '', unit: '%', direction: 'higher_better', good: 99.5, bad: 98.5, critical: 95.0, minSamples: 100, weight: 2, aggregation: 'ratio_from_counters', reference: 'TS 32.425', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'LTE_ERAB_DROP', name: 'LTE E-RAB Drop Rate', tech: '4G', family: 'Retainability', formula: '100 * DIV(ERAB.RelAbnormalEnb, ERAB.RelTot)', numerator: 'ERAB.RelAbnormalEnb', denominator: 'ERAB.RelTot', vendorBinding: '', unit: '%', direction: 'lower_better', good: 0.3, bad: 1.0, critical: 3.0, minSamples: 100, weight: 3, aggregation: 'ratio_from_counters', reference: 'TS 32.425 / TS 32.450', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'LTE_HOSR', name: 'LTE Intra-Freq HOSR', tech: '4G', family: 'Mobility', formula: '100 * DIV(HO.IntraFreqOutSucc, HO.IntraFreqOutAtt)', numerator: 'HO.IntraFreqOutSucc', denominator: 'HO.IntraFreqOutAtt', vendorBinding: '', unit: '%', direction: 'higher_better', good: 98.5, bad: 97.0, critical: 92.0, minSamples: 100, weight: 3, aggregation: 'ratio_from_counters', reference: 'TS 32.425', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'LTE_PRB_DL', name: 'LTE DL PRB Utilisation', tech: '4G', family: 'Capacity', formula: 'RRU.PrbTotDl', numerator: '', denominator: '', vendorBinding: '', unit: '%', direction: 'lower_better', good: 70, bad: 85, critical: 95, minSamples: 0, weight: 1, aggregation: 'mean', reference: 'TS 32.425', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'LTE_AVAIL', name: 'LTE Cell Availability', tech: '4G', family: 'Availability', formula: 'CELL.AvailPct', numerator: '', denominator: '', vendorBinding: '', unit: '%', direction: 'higher_better', good: 99.9, bad: 99.0, critical: 95.0, minSamples: 0, weight: 2, aggregation: 'mean', reference: 'TS 32.425', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'NR_SGNB_ADD_SR', name: 'NR SgNB Addition SR', tech: '5G', family: 'Accessibility', formula: '100 * DIV(SGNB.AddSucc, SGNB.AddAtt)', numerator: 'SGNB.AddSucc', denominator: 'SGNB.AddAtt', vendorBinding: '', unit: '%', direction: 'higher_better', good: 98.5, bad: 97.0, critical: 92.0, minSamples: 100, weight: 3, aggregation: 'ratio_from_counters', reference: 'TS 28.552 / TS 28.554', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'NR_ABNORM_REL', name: 'NR Abnormal Release Rate', tech: '5G', family: 'Retainability', formula: '100 * DIV(NR.RelAbnormal, NR.RelTot)', numerator: 'NR.RelAbnormal', denominator: 'NR.RelTot', vendorBinding: '', unit: '%', direction: 'lower_better', good: 0.5, bad: 1.5, critical: 4.0, minSamples: 100, weight: 3, aggregation: 'ratio_from_counters', reference: 'TS 28.552', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'NR_PRB_DL', name: 'NR DL PRB Utilisation', tech: '5G', family: 'Capacity', formula: 'RRU.PrbTotDl', numerator: '', denominator: '', vendorBinding: '', unit: '%', direction: 'lower_better', good: 70, bad: 85, critical: 95, minSamples: 0, weight: 1, aggregation: 'mean', reference: 'TS 28.552', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'UMTS_CS_DROP', name: 'UMTS CS Drop Rate', tech: '3G', family: 'Retainability', formula: '100 * DIV(RAB.CsRelAbnormal, RAB.CsRelTot)', numerator: 'RAB.CsRelAbnormal', denominator: 'RAB.CsRelTot', vendorBinding: '', unit: '%', direction: 'lower_better', good: 0.5, bad: 1.2, critical: 3.0, minSamples: 50, weight: 2, aggregation: 'ratio_from_counters', reference: 'TS 32.405 (VERIFY)', thresholdSource: 'engineering default, not 3GPP' },
  { id: 'UMTS_PS_DROP', name: 'UMTS PS Drop Rate', tech: '3G', family: 'Retainability', formula: '100 * DIV(RAB.PsRelAbnormal, RAB.PsRelTot)', numerator: 'RAB.PsRelAbnormal', denominator: 'RAB.PsRelTot', vendorBinding: '', unit: '%', direction: 'lower_better', good: 0.8, bad: 2.0, critical: 5.0, minSamples: 50, weight: 2, aggregation: 'ratio_from_counters', reference: 'TS 32.405 (VERIFY)', thresholdSource: 'engineering default, not 3GPP' },
  ...FRAMEWORK_KPIS,
];

export const DEFAULT_CONFIG: RnisConfig = {
  version: '2.0.0',
  countryBounds: {
    name: 'UAE (Default)',
    latMin: 22.5,
    latMax: 26.5,
    lonMin: 51.0,
    lonMax: 56.5,
  },
  azimuthDeclinationDeg: 0,
  defaultTimeZone: 'Asia/Dubai',
  viewerLimits: {
    webSafeMaxFeatures: 10000,
    proWarningFeatures: 60000,
  },
  bands: DEFAULT_BAND_TABLES,
  synonyms: DEFAULT_SYNONYMS,
  paramDictionaryNokia: DEFAULT_PARAM_DICTIONARY_NOKIA,
  kpiCatalog: DEFAULT_KPI_CATALOG,
  checkpoints: DEFAULT_CHECKPOINTS,
  ruleParams: {
    maxNeighborDistanceKm: 5,
    indoorNeighborDistanceKm: 0.1,
    siteGroupDistanceM: 300,
    isdMultiplier: 3,
    overshootTaIsdRatio: 3.0,
    farRelationKmUrban: 4,
    farRelationKmRural: 12,
    maxRelationsLte: 64,
    maxRelationsNr: 64,
    maxRelationsUmts: 32,
    tiltToleranceDeg: 0.5,
    azimuthDeviationEndcDeg: 30,
    a3EffectiveMinDb: 1,
    a3EffectiveMaxDb: 8,
    b1MinDbm: -120,
    b1MaxDbm: -95,
    prachGuardSamples: 2,
    prachDelaySpreadUs: 5.2,
    clusterMinSites: 3,
    clusterDegradedShare: 0.4,
    layerWideShare: 0.3,
    layerWideMinClusters: 3,
    relativeDropPct: 2.0,
    robustZThreshold: 3.0,
    persistenceMinN: 3,
    persistenceWindowM: 7,
    mod3MaxDistanceKm: 1.8,
    missingNeighborMaxDistanceKm: 2.5,
    ruralIsdKm: 3,
    cioSymmetryMaxDb: 3,
    powerToleranceDb: 3,
    bcchReuseKm: 3,
  },
  analysis: {
    logicalSource: 'dump',
    periodDays: 0,
    detectors: ['absolute', 'relative', 'statistical'],
    disabledRules: [],
  },
  diagnosticPatterns: [
    { id: 'DP1', kpiPattern: 'Low handover success to one target', lookFor: ['PCI confusion', 'Stale external data', 'One-way relation', 'Blocked handover'], relatedRules: ['LTE-PCI-003', 'LTE-NBR-005', 'LTE-NBR-002', 'LTE-NBR-006'] },
    { id: 'DP2', kpiPattern: 'Low RRC or random access success with normal load', lookFor: ['Root sequence overlap', 'Ncs too small', 'Uplink interference'], relatedRules: ['LTE-RSI-002', 'LTE-RSI-003', 'NR-RSI-002', 'NR-RSI-003'] },
    { id: 'DP3', kpiPattern: 'Low RRC success with high PRB or user load', lookFor: ['Capacity bottleneck', 'Admission control limits'], relatedRules: [] },
    { id: 'DP4', kpiPattern: 'High UL noise over several neighbouring sites', lookFor: ['External interference', 'TDD misalignment', 'PIM (if single site/band)'], relatedRules: ['LTE-TDD-001', 'NR-TDD-001', 'NR-TDD-002'] },
    { id: 'DP5', kpiPattern: 'High drop rate with high timing advance', lookFor: ['Overshooting', 'Missing neighbour'], relatedRules: ['LTE-PHY-001', 'LTE-NBR-001'] },
    { id: 'DP6', kpiPattern: 'Low CQI with normal RSRP and low load', lookFor: ['PCI mod 3 or pilot overlap', 'Overlapping coverage'], relatedRules: ['LTE-PCI-004', 'NR-PCI-004'] },
    { id: 'DP7', kpiPattern: 'Low SgNB addition success', lookFor: ['Missing LTE anchor relation', 'NR PCI confusion', 'B1 threshold', 'X2/Xn state'], relatedRules: ['ENDC-001', 'ENDC-002', 'ENDC-004'] },
    { id: 'DP8', kpiPattern: 'Availability drop on many sites at once', lookFor: ['Transport hub failure', 'Power outage'], relatedRules: [] },
  ],
  ui: {
    accentColor: '#0071e3',
    defaultPalette: 'traffic',
    defaultRadiusMode: 'adaptive',
  },
};


type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Complete a saved or edited config with defaults, so older project files never leave a setting undefined. */
export function mergeConfig(saved: unknown, base: RnisConfig = DEFAULT_CONFIG): RnisConfig {
  const merge = (b: unknown, s: unknown): unknown => {
    if (s === undefined || s === null) return b;
    if (isPlain(b) && isPlain(s)) {
      const out: Plain = { ...b };
      for (const k of Object.keys(s)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        out[k] = merge(b[k], s[k]);
      }
      return out;
    }
    return s;
  };
  const m = merge(base, saved) as RnisConfig;
  // Fields of older versions that never changed a result
  const without = <T extends object>(list: T[], ...keys: string[]): T[] => (Array.isArray(list) ? list.map(x => Object.fromEntries(Object.entries(x).filter(([k]) => !keys.includes(k))) as T) : list);
  m.kpiCatalog = without(m.kpiCatalog, 'warning');
  m.paramDictionaryNokia = without(m.paramDictionaryNokia, 'releaseFrom', 'releaseTo');
  m.bands = { ...m.bands, lte: without(m.bands.lte, 'fUlLow', 'nOffsUl') };
  // Dictionary fields added in later versions must be available to older projects.
  const have = new Set(m.paramDictionaryNokia.map(e => e.field));
  // Two entries were wrong before 2.6. Projects that still hold the old default get the correction; edited entries stay.
  const fix: Record<string, string> = { 'nr.gscn': 'gscn', 'lte.a3TttMs': 'a3TimeToTrigger' };
  m.paramDictionaryNokia = m.paramDictionaryNokia.map(e => {
    const c = e.candidates;
    const old = !e.userVerified && c.length === 1 && c[0].param === fix[e.field] && c[0].scale === 1 && c[0].offset === 0 && !c[0].enumMap;
    return (old && base.paramDictionaryNokia.find(b => b.field === e.field)) || e;
  });
  // A file from before the checkpoints also lacks the KPIs they use. Later files keep exactly what the user left in the catalog.
  const older = isPlain(saved) && saved.checkpoints === undefined;
  const kpis = new Set(m.kpiCatalog.map(k => k.id));
  return {
    ...m, paramDictionaryNokia: [...m.paramDictionaryNokia, ...base.paramDictionaryNokia.filter(e => !have.has(e.field))],
    kpiCatalog: older ? [...m.kpiCatalog, ...base.kpiCatalog.filter(k => !kpis.has(k.id))] : m.kpiCatalog,
  };
}

const kindOf = (v: unknown): string => (v === null ? 'empty' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'a group' : typeof v === 'string' ? 'a text' : typeof v === 'number' ? 'a number' : 'true or false');
/** Compares a list with the entries the tool ships: the same fields, each with a type that is known for it. */
function checkShape(list: unknown[], model: unknown[], where: string, errs: string[], name: (v: Plain, i: number) => string): void {
  const kinds = new Map<string, Set<string>>(), count = new Map<string, number>(), inner = new Map<string, unknown[]>();
  for (const m of model as Plain[]) for (const [k, v] of Object.entries(m)) {
    if (v === undefined) continue;
    (kinds.get(k) ?? kinds.set(k, new Set()).get(k)!).add(kindOf(v)); count.set(k, (count.get(k) ?? 0) + 1);
    if (Array.isArray(v)) inner.set(k, [...(inner.get(k) ?? []), ...v]);
  }
  list.forEach((v, i) => {
    if (!isPlain(v)) { errs.push(`${where} ${i + 1} must be a group of fields.`); return; }
    const n = name(v, i);
    for (const [k, types] of kinds) {
      const x = v[k];
      if (x === undefined) { if (count.get(k) === model.length) errs.push(`${n}: "${k}" is missing.`); continue; }
      if (!types.has(kindOf(x)) || (typeof x === 'number' && !Number.isFinite(x))) { errs.push(`${n}: "${k}" must be ${[...types].join(' or ')}.`); continue; }
      const items = inner.get(k);
      if (!Array.isArray(x) || !items?.length) continue;
      if (items.every(isPlain)) checkShape(x, items, `${n}, ${k}`, errs, (_, j) => `${n}, ${k} ${j + 1}`);
      else if (x.some(y => typeof y !== typeof items[0] || (typeof y === 'number' && !Number.isFinite(y)))) errs.push(`${n}: every entry of "${k}" must be ${kindOf(items[0])}.`);
    }
  });
}

/** Validate one settings section. Returns plain-language problems; an empty list means it can be applied. */
export function validateConfigSection(section: keyof RnisConfig, value: unknown, base: RnisConfig = DEFAULT_CONFIG): string[] {
  const errs: string[] = [];
  const def = base[section];
  if (Array.isArray(def) !== Array.isArray(value) || typeof def !== typeof value || value === null) return [`"${section}" must be ${Array.isArray(def) ? 'a list' : `of type ${typeof def}`}.`];
  if (isPlain(def) && isPlain(value)) {
    for (const k of Object.keys(value)) if (!(k in def) && section !== 'synonyms') errs.push(`Unknown setting "${k}".`);
    for (const k of Object.keys(def)) {
      const v = (value as Plain)[k];
      if (v === undefined) { if (section !== 'synonyms') errs.push(`Missing setting "${k}".`); continue; }
      const d = (def as Plain)[k];
      if (typeof d === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) errs.push(`"${k}" must be a number.`);
      else if (Array.isArray(d) !== Array.isArray(v) || typeof d !== typeof v) errs.push(`"${k}" has the wrong type.`);
    }
  }
  if (errs.length) return errs;
  if (section === 'ruleParams') {
    const p = value as RnisConfig['ruleParams'];
    for (const [k, v] of Object.entries(p)) if (v < 0 && !k.startsWith('b1') && !k.startsWith('a3')) errs.push(`"${k}" cannot be negative.`);
    if (p.a3EffectiveMinDb > p.a3EffectiveMaxDb) errs.push('a3EffectiveMinDb must not exceed a3EffectiveMaxDb.');
    if (p.b1MinDbm > p.b1MaxDbm) errs.push('b1MinDbm must not exceed b1MaxDbm.');
    if (p.clusterMinSites < 2) errs.push('clusterMinSites must be at least 2.');
    for (const k of ['clusterDegradedShare', 'layerWideShare'] as const) if (p[k] > 1) errs.push(`"${k}" is a share from 0 to 1.`);
    if (p.persistenceMinN > p.persistenceWindowM) errs.push('persistenceMinN must not exceed persistenceWindowM.');
  }
  if (section === 'countryBounds') {
    const c = value as RnisConfig['countryBounds'];
    if (c.latMin >= c.latMax || c.lonMin >= c.lonMax) errs.push('Minimum must be below maximum.');
    if (c.latMin < -90 || c.latMax > 90 || c.lonMin < -180 || c.lonMax > 180) errs.push('Bounds must be valid latitude and longitude.');
  }
  if (section === 'analysis') {
    const a = value as RnisConfig['analysis'];
    if (!['dump', 'csdb'].includes(a.logicalSource)) errs.push('logicalSource must be "dump" or "csdb".');
    if (a.periodDays < 0) errs.push('periodDays cannot be negative.');
    if (a.detectors.some(d => !['absolute', 'relative', 'statistical'].includes(d))) errs.push('detectors may contain absolute, relative, statistical.');
  }
  if (section === 'viewerLimits') for (const [k, v] of Object.entries(value as RnisConfig['viewerLimits'])) if (v < 1) errs.push(`"${k}" must be at least 1.`);
  if (section === 'synonyms') for (const [k, v] of Object.entries(value as Plain)) if (!Array.isArray(v) || v.some(x => typeof x !== 'string' || !x.trim())) errs.push(`"${k}" must be a list of column names.`);
  if (section === 'bands') {
    for (const t of ['lte', 'nr', 'umts'] as const) checkShape((value as RnisConfig['bands'])[t], base.bands[t], `${t} band`, errs, (v, i) => String(v.band || `${t} band ${i + 1}`));
    if (errs.length) return errs;
    const { lte, nr, umts } = value as RnisConfig['bands'];
    const range = (n: string, lo: number, hi: number, what: string) => { if (lo < 0 || lo > hi) errs.push(`${n}: the lowest ${what} must not exceed the highest.`); };
    const some = (n: string, v: number[], what: string) => { if (!v.length || v.some(x => x <= 0)) errs.push(`${n}: "${what}" needs at least one number above 0.`); };
    for (const b of lte) { range(b.band, b.nDlMin, b.nDlMax, 'channel'); some(b.band, b.allowedBwMHz, 'allowedBwMHz'); }
    for (const b of nr) { range(b.band, b.dlArfcnMin, b.dlArfcnMax, 'channel'); range(b.band, b.gscnMin, b.gscnMax, 'GSCN'); range(b.band, b.fDlLow, b.fDlHigh, 'frequency'); some(b.band, b.allowedBwMHz, 'allowedBwMHz'); some(b.band, b.dlSteps, 'dlSteps'); some(b.band, b.gscnSteps, 'gscnSteps'); }
    for (const b of umts) range(b.band, b.uarfcnDlMin, b.uarfcnDlMax, 'channel');
    for (const b of [...lte, ...nr]) if (!['FDD', 'TDD'].includes(b.duplex)) errs.push(`${b.band}: "duplex" must be FDD or TDD.`);
  }
  if (section === 'paramDictionaryNokia') {
    checkShape(value as unknown[], base.paramDictionaryNokia, 'Parameter', errs, (v, i) => String(v.label || v.field || `Parameter ${i + 1}`));
    if (errs.length) return errs;
    const known = new Set(base.paramDictionaryNokia.map(e => e.field)), seen = new Set<string>();
    for (const e of value as ParamDictEntry[]) {
      if (!known.has(e.field)) errs.push(`"${e.field}" is not a field of the tool.`);
      if (seen.has(e.field)) errs.push(`Duplicate field "${e.field}".`);
      seen.add(e.field);
      if (!e.candidates.length) errs.push(`${e.label}: at least one class and parameter is needed.`);
      for (const c of e.candidates) { if (!c.class || !c.param) errs.push(`${e.label}: class and parameter cannot be blank.`); if (c.scale === 0) errs.push(`${e.label}: the scale cannot be 0.`); if (!['A', 'B', 'C'].includes(c.confidence)) errs.push(`${e.label}: confidence must be A, B or C.`); }
      if (e.plausibleMin !== undefined && e.plausibleMax !== undefined && e.plausibleMin > e.plausibleMax) errs.push(`${e.label}: plausibleMin must not exceed plausibleMax.`);
    }
  }
  if (section === 'diagnosticPatterns') checkShape(value as unknown[], base.diagnosticPatterns, 'Pattern', errs, (v, i) => String(v.id || `Pattern ${i + 1}`));
  if (section === 'kpiCatalog') {
    const ids = new Set<string>();
    (value as KpiCatalogEntry[]).forEach((k, i) => {
      const n = k?.id || `entry ${i + 1}`;
      if (!k?.id) errs.push(`KPI ${i + 1} has no id.`);
      if (ids.has(k?.id)) errs.push(`Duplicate KPI id "${k.id}".`);
      ids.add(k?.id);
      for (const f of ['good', 'bad', 'critical', 'minSamples', 'weight'] as const) if (typeof k?.[f] !== 'number' || !Number.isFinite(k[f])) errs.push(`${n}: "${f}" must be a number.`);
      if (!k?.name || typeof k.name !== 'string') errs.push(`${n}: a name is needed.`);
      for (const f of ['id', 'family', 'formula', 'numerator', 'denominator', 'vendorBinding', 'reference', 'thresholdSource'] as const) if (typeof k?.[f] !== 'string') errs.push(`${n}: "${f}" must be a text.`);
      if (!['2G', '3G', '4G', '5G'].includes(k?.tech)) errs.push(`${n}: tech must be 2G, 3G, 4G or 5G.`);
      if (!['higher_better', 'lower_better'].includes(k?.direction)) errs.push(`${n}: direction must be higher_better or lower_better.`);
      if (!['ratio_from_counters', 'weighted_mean', 'mean', 'p95'].includes(k?.aggregation)) errs.push(`${n}: aggregation must be ratio_from_counters, weighted_mean, mean or p95.`);
      if (!['%', 'Mbps', 'dBm', 'dB', 'ms', 'MOS', 'count', 'ratio'].includes(k?.unit)) errs.push(`${n}: unit must be %, Mbps, dBm, dB, ms, MOS, count or ratio.`);
      if (k?.minSamples < 0 || k?.weight < 0) errs.push(`${n}: minSamples and weight cannot be negative.`);
      if (typeof k?.formula === 'string' && k.formula) try { parseExpr(k.formula); } catch (e) { errs.push(`${n}: the formula cannot be read. ${(e as Error).message}`); }
      if (k?.direction === 'higher_better' && !(k.good >= k.bad && k.bad >= k.critical)) errs.push(`${n}: needs good >= bad >= critical.`);
      if (k?.direction === 'lower_better' && !(k.good <= k.bad && k.bad <= k.critical)) errs.push(`${n}: needs good <= bad <= critical.`);
    });
  }
  if (section === 'checkpoints') {
    const ids = new Set<string>();
    const pctOk = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
    (value as Checkpoint[]).forEach((c, i) => {
      const n = c?.name || c?.id || `Checkpoint ${i + 1}`;
      if (!c?.id) errs.push(`Checkpoint ${i + 1} has no id.`);
      if (ids.has(c?.id)) errs.push(`Duplicate checkpoint id "${c.id}".`);
      ids.add(c?.id);
      if (!c?.name) errs.push(`${n}: a name is needed.`);
      if (!['2G', '3G', '4G', '5G'].includes(c?.tech)) errs.push(`${n}: tech must be 2G, 3G, 4G or 5G.`);
      if (!['bottleneck', 'kpi', 'lever'].includes(c?.group)) errs.push(`${n}: group must be bottleneck, kpi or lever.`);
      if (typeof c?.enabled !== 'boolean') errs.push(`${n}: enabled must be true or false.`);
      for (const f of ['id', 'name', 'action'] as const) if (typeof c?.[f] !== 'string') errs.push(`${n}: ${f} must be a text.`);
      for (const f of ['kpis', 'rules', 'links', 'son'] as const) if (!Array.isArray(c?.[f]) || c[f].some(x => typeof x !== 'string')) errs.push(`${n}: "${f}" must be a list of ids.`);
      if (!pctOk(c?.warnPct) || !pctOk(c?.failPct)) errs.push(`${n}: the cell shares must be numbers from 0 to 100.`);
      else if (c.warnPct > c.failPct) errs.push(`${n}: the Watch share must not exceed the Act share.`);
    });
  }
  return errs;
}
