import { DEFAULT_BAND_TABLES, type BandEntryLte, type BandEntryNr } from '../config/defaults';

/**
 * 3GPP radio number conversions and PRACH math (Sections 7.2 & 15.7).
 */

/** LTE DL frequency in MHz from EARFCN */
export function earfcnToFreqMHz(earfcnDl: number, tables: BandEntryLte[] = DEFAULT_BAND_TABLES.lte): { band: string; freqMHz: number; verified: boolean } | null {
  if (!Number.isFinite(earfcnDl) || earfcnDl < 0) return null;
  for (const b of tables) {
    if (earfcnDl >= b.nDlMin && earfcnDl <= b.nDlMax) {
      const f = b.fDlLow + 0.1 * (earfcnDl - b.nOffsDl);
      return { band: b.band, freqMHz: Number(f.toFixed(3)), verified: b.verified };
    }
  }
  return null;
}

/** NR-ARFCN to frequency in MHz (TS 38.104 clause 5.4.2.1) */
export function nrArfcnToFreqMHz(n: number): number | null {
  if (!Number.isFinite(n) || n < 0 || n > 3279165) return null;
  if (n <= 599999) {
    return Number((0.005 * n).toFixed(3));
  }
  if (n <= 2016666) {
    return Number((3000 + 0.015 * (n - 600000)).toFixed(3));
  }
  return Number((24250.08 + 0.06 * (n - 2016667)).toFixed(3));
}

/** Frequency in MHz to NR-ARFCN */
export function freqMHzToNrArfcn(freqMHz: number): number | null {
  if (!Number.isFinite(freqMHz) || freqMHz < 0) return null;
  if (freqMHz < 3000) {
    return Math.round(freqMHz / 0.005);
  }
  if (freqMHz <= 24250) {
    return Math.round(600000 + (freqMHz - 3000) / 0.015);
  }
  return Math.round(2016667 + (freqMHz - 24250.08) / 0.06);
}

/** Find ALL candidate NR bands for an NR-ARFCN (never silently pick one when overlapping, e.g. n77/n78) */
export function nrArfcnCandidateBands(n: number, tables: BandEntryNr[] = DEFAULT_BAND_TABLES.nr): BandEntryNr[] {
  return tables.filter(b => n >= b.dlArfcnMin && n <= b.dlArfcnMax);
}

/**
 * GSCN to SSB frequency in MHz and SSB NR-ARFCN (TS 38.104 clause 5.4.3.1).
 * Golden checks:
 *   5279 -> 2112.05 MHz, SSB ARFCN 422410
 *   6312 -> 2524.95 MHz, SSB ARFCN 504990
 *   7711 -> 3305.28 MHz, SSB ARFCN 620352
 *   7880 -> 3548.64 MHz, SSB ARFCN 636576
 */
export function gscnToFreqMHz(gscn: number): { freqMHz: number; ssbArfcn: number } | null {
  if (!Number.isInteger(gscn) || gscn < 2 || gscn > 26639) return null;
  let freqMHz: number;
  if (gscn <= 7498) {
    // GSCN = 3N + (M - 3)/2 where M in {1, 3, 5}
    // Check M = 1 (-1), M = 3 (0), M = 5 (+1)
    let found = false;
    freqMHz = 0;
    for (const m of [1, 3, 5]) {
      const offset = (m - 3) / 2;
      const threeN = gscn - offset;
      if (threeN % 3 === 0) {
        const N = threeN / 3;
        freqMHz = N * 1.2 + m * 0.05;
        found = true;
        break;
      }
    }
    if (!found) return null;
  } else if (gscn <= 22255) {
    freqMHz = 3000 + (gscn - 7499) * 1.44;
  } else {
    freqMHz = 24250.08 + (gscn - 22256) * 17.28;
  }
  freqMHz = Number(freqMHz.toFixed(3));
  const ssbArfcn = freqMHzToNrArfcn(freqMHz);
  if (ssbArfcn === null) return null;
  return { freqMHz, ssbArfcn };
}

/**
 * Ncs tables for unrestricted sets (Section 15.7):
 * L = 839 at 1.25 kHz (TS 36.211 Table 5.7.2-2)
 */
export const NCS_TABLE_839: Record<number, number> = {
  0: 0, 1: 13, 2: 15, 3: 18, 4: 22, 5: 26, 6: 32, 7: 38,
  8: 46, 9: 59, 10: 76, 11: 93, 12: 119, 13: 167, 14: 279, 15: 419,
};

/** L = 139 unrestricted set (TS 38.211 Table 6.3.3.1-7, seed — verify on latest release) */
export const NCS_TABLE_139: Record<number, number> = {
  0: 0, 1: 2, 2: 4, 3: 6, 4: 8, 5: 10, 6: 12, 7: 13,
  8: 15, 9: 17, 10: 19, 11: 23, 12: 27, 13: 34, 14: 46, 15: 69,
};

export function prachRootsNeeded(seqLength: 839 | 139, ncs: number): number {
  if (ncs <= 0) return 64;
  const preamblesPerRoot = Math.floor(seqLength / ncs);
  if (preamblesPerRoot <= 0) return 64;
  return Math.ceil(64 / preamblesPerRoot);
}

export function prachRootsUsed(rsi: number, rootsNeeded: number, seqLength: 839 | 139 = 839): number[] {
  const mod = seqLength === 839 ? 838 : 138;
  const out: number[] = [];
  for (let i = 0; i < rootsNeeded; i++) {
    out.push(((rsi + i) % mod + mod) % mod);
  }
  return out;
}

/** Max cell radius in km for L=839 at 1.25 kHz (T_seq = 800 us) */
export function prachMaxRadiusKm(ncs: number, guardSamples = 2, delaySpreadUs = 5.2, seqLength = 839, tSeqUs = 800): number | null {
  if (ncs <= 0) return null;
  const r = (((ncs - guardSamples) * tSeqUs) / seqLength - delaySpreadUs) / 6.671;
  return Number(Math.max(0, r).toFixed(2));
}

export function zczcToNcs(zczc: number, seqLength: 839 | 139 = 839): number | null {
  const table = seqLength === 839 ? NCS_TABLE_839 : NCS_TABLE_139;
  return Object.prototype.hasOwnProperty.call(table, zczc) ? table[zczc] : null;
}

/** Convert #RRGGBB hex + alpha byte (00..ff) or opacity (0..1) to KML aabbggrr */
export function hexToKmlColor(hex: string, alphaHexOrOpacity: string | number = 'b3'): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 'b3808080';
  const rr = clean.slice(0, 2).toLowerCase();
  const gg = clean.slice(2, 4).toLowerCase();
  const bb = clean.slice(4, 6).toLowerCase();
  let aa: string;
  if (typeof alphaHexOrOpacity === 'string') {
    aa = alphaHexOrOpacity.toLowerCase().padStart(2, '0').slice(0, 2);
  } else {
    aa = Math.round(Math.max(0, Math.min(1, alphaHexOrOpacity)) * 255).toString(16).padStart(2, '0');
  }
  return `${aa}${bb}${gg}${rr}`;
}

/** Stored RSRP threshold conversion (e.g. stored 21, offset -140 => -119 dBm) */
export function convertRsrpThreshold(rawStored: number, offsetDbm = -140, scale = 1): number {
  return rawStored * scale + offsetDbm;
}

/** Convert band string to numeric approximate frequency for ring ordering (low outside, high inside) */
export function bandApproxFreqMHz(band: string, tech?: string): number {
  const b = (band || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const map: Record<string, number> = {
    B28: 700, N28: 700,
    B20: 800, L800: 800, N20: 800,
    B8: 900, U900: 900, G900: 900, N8: 900,
    B3: 1800, L1800: 1800, G1800: 1800, N3: 1800,
    B1: 2100, U2100: 2100, L2100: 2100, N1: 2100,
    B40: 2300, L2300: 2300, N40: 2300,
    B41: 2500, B38: 2600, N41: 2500,
    B7: 2600, L2600: 2600, N7: 2600,
    B42: 3500, N78: 3500, N77: 3700,
    N79: 4700, N257: 28000,
  };
  if (map[b]) return map[b];
  if (tech === '2G') return 900;
  if (tech === '3G') return 2100;
  if (tech === '4G') return 1800;
  if (tech === '5G') return 3500;
  return 2000;
}
