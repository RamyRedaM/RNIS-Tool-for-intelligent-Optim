import { computeEci, computeNci, computeUtranCellId, parseCoordinate } from '../model/identifiers';
import {
  convertRsrpThreshold, earfcnToFreqMHz, gscnToFreqMHz, hexToKmlColor,
  nrArfcnToFreqMHz, prachRootsNeeded, prachRootsUsed,
} from '../model/bands';
import { geodesicDestination } from '../geo/geodesy';
import { computeWorstCellScoreValue } from '../kpi/kpiEngine';
import { computeLift } from '../rules/engine';

/**
 * In-app Self-Test Suite implementing all golden values from Section 24.1.
 */

export interface GoldenTestResult {
  name: string;
  input: string;
  expected: string;
  actual: string;
  pass: boolean;
}

export function runGoldenSelfTests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];
  const check = (name: string, input: string, expected: string, actual: string, pass: boolean) => {
    results.push({ name, input, expected, actual, pass });
  };

  const eci = computeEci(123456, 11);
  check('ECI', 'eNB 123456, cell 11', '31604747', String(eci), eci === 31604747);

  const nci22 = computeNci(123456, 22, 1);
  check('NCI (len 22)', 'gNB 123456, len 22, cell 1', '2022703105', String(nci22), nci22 === 2022703105);

  const nci24 = computeNci(123456, 24, 1);
  check('NCI (len 24)', 'gNB 123456, len 24, cell 1', '505675777', String(nci24), nci24 === 505675777);

  const utran = computeUtranCellId(301, 12345);
  check('UTRAN Cell ID', 'RNC 301, CId 12345', '19738681', String(utran), utran === 19738681);

  const e1300 = earfcnToFreqMHz(1300);
  check('EARFCN 1300', '1300', 'B3 1815.0', e1300 ? `${e1300.band} ${e1300.freqMHz.toFixed(1)}` : 'null', e1300?.band === 'B3' && e1300.freqMHz === 1815);
  const e6300 = earfcnToFreqMHz(6300);
  check('EARFCN 6300', '6300', 'B20 806.0', e6300 ? `${e6300.band} ${e6300.freqMHz.toFixed(1)}` : 'null', e6300?.band === 'B20' && e6300.freqMHz === 806);
  const e2850 = earfcnToFreqMHz(2850);
  check('EARFCN 2850', '2850', 'B7 2630.0', e2850 ? `${e2850.band} ${e2850.freqMHz.toFixed(1)}` : 'null', e2850?.band === 'B7' && e2850.freqMHz === 2630);

  check('NR-ARFCN 428000', '428000', '2140.000', String(nrArfcnToFreqMHz(428000)?.toFixed(3)), nrArfcnToFreqMHz(428000) === 2140);
  check('NR-ARFCN 518598', '518598', '2592.990', String(nrArfcnToFreqMHz(518598)?.toFixed(3)), nrArfcnToFreqMHz(518598) === 2592.99);
  check('NR-ARFCN 636666', '636666', '3549.990', String(nrArfcnToFreqMHz(636666)?.toFixed(3)), nrArfcnToFreqMHz(636666) === 3549.99);
  check('NR-ARFCN 2079167', '2079167', '28000.080', String(nrArfcnToFreqMHz(2079167)?.toFixed(3)), nrArfcnToFreqMHz(2079167) === 28000.08);

  const g5279 = gscnToFreqMHz(5279);
  check('GSCN 5279', '5279', '2112.05 / 422410', g5279 ? `${g5279.freqMHz} / ${g5279.ssbArfcn}` : 'null', g5279?.freqMHz === 2112.05 && g5279?.ssbArfcn === 422410);
  const g6312 = gscnToFreqMHz(6312);
  check('GSCN 6312', '6312', '2524.95 / 504990', g6312 ? `${g6312.freqMHz} / ${g6312.ssbArfcn}` : 'null', g6312?.freqMHz === 2524.95 && g6312?.ssbArfcn === 504990);
  const g7711 = gscnToFreqMHz(7711);
  check('GSCN 7711', '7711', '3305.28 / 620352', g7711 ? `${g7711.freqMHz} / ${g7711.ssbArfcn}` : 'null', g7711?.freqMHz === 3305.28 && g7711?.ssbArfcn === 620352);
  const g7880 = gscnToFreqMHz(7880);
  check('GSCN 7880', '7880', '3548.64 / 636576', g7880 ? `${g7880.freqMHz} / ${g7880.ssbArfcn}` : 'null', g7880?.freqMHz === 3548.64 && g7880?.ssbArfcn === 636576);

  const r839 = [prachRootsNeeded(839, 13), prachRootsNeeded(839, 46), prachRootsNeeded(839, 119), prachRootsNeeded(839, 0)];
  check('Roots needed (L=839)', 'Ncs 13/46/119/0', '1/4/10/64', r839.join('/'), r839.join('/') === '1/4/10/64');
  const r139 = [prachRootsNeeded(139, 13), prachRootsNeeded(139, 46)];
  check('Roots needed (L=139)', 'Ncs 13/46', '7/22', r139.join('/'), r139.join('/') === '7/22');

  const wrap = prachRootsUsed(834, 10, 839).join(',');
  check('Root wrap-around', 'RSI 834, 10 roots', '834,835,836,837,0,1,2,3,4,5', wrap, wrap === '834,835,836,837,0,1,2,3,4,5');

  const rsrp = convertRsrpThreshold(21, -140);
  check('RSRP threshold', 'stored 21, offset -140', '-119 dBm', `${rsrp} dBm`, rsrp === -119);

  const kmlC = hexToKmlColor('#C92A2A', 'b3');
  check('KML colour', '#C92A2A, alpha b3', 'b32a2ac9', kmlC, kmlC === 'b32a2ac9');

  const dms = parseCoordinate('25°12\'17.28"N');
  check('DMS parser', '25°12\'17.28"N', '25.2048', String(dms), dms === 25.2048);

  const d0 = geodesicDestination(25.2048, 55.2708, 0, 400);
  check('Destination 0°', '25.2048, 55.2708, 0°, 400m', '25.2083973, 55.2708000', `${d0.lat.toFixed(7)}, ${d0.lon.toFixed(7)}`, Math.abs(d0.lat - 25.2083973) < 1e-6 && Math.abs(d0.lon - 55.2708) < 1e-6);

  const d90 = geodesicDestination(25.2048, 55.2708, 90, 400);
  check('Destination 90°', '25.2048, 55.2708, 90°, 400m', '25.2047999, 55.2747758', `${d90.lat.toFixed(7)}, ${d90.lon.toFixed(7)}`, Math.abs(d90.lat - 25.2047999) < 1e-6 && Math.abs(d90.lon - 55.2747758) < 1e-6);

  const d240 = geodesicDestination(25.2048, 55.2708, 240, 400);
  check('Destination 240°', '25.2048, 55.2708, 240°, 400m', '25.2030013, 55.2673569', `${d240.lat.toFixed(7)}, ${d240.lon.toFixed(7)}`, Math.abs(d240.lat - 25.2030013) < 1e-6 && Math.abs(d240.lon - 55.2673569) < 1e-6);

  const wcs = computeWorstCellScoreValue([
    { weight: 3, severity: 0.8, failures: 250, p95Failures: 1000 },
    { weight: 2, severity: 0.3, failures: 40, p95Failures: 400 },
  ]);
  check('WCS', 'w3/s0.8/F250/P1000 + w2/s0.3/F40/P400', '45.82', String(wcs), Math.abs(wcs - 45.82) < 0.05);

  const lift = computeLift(30, 100, 60, 1000);
  check('Lift', '30/100 degraded, 60/1000 overall', '5.0', lift.toFixed(1), Math.abs(lift - 5.0) < 1e-6);

  return results;
}
