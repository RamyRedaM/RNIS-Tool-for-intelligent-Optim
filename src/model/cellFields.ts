import type { Cell } from './types';

/** The three identity columns shown in tables. For 2G: BSIC (NCC and BCC digits), BCCH channel and LAC. */
export const cellCode = (c: Cell): number | string | null => c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? (c.gsm?.bsicNcc != null && c.gsm.bsicBcc != null ? `${c.gsm.bsicNcc}${c.gsm.bsicBcc}` : null);
export const cellCarrier = (c: Cell): number | null => c.lte?.earfcnDl ?? c.nr?.arfcnDl ?? c.umts?.uarfcnDl ?? c.gsm?.bcch ?? null;
export const cellArea = (c: Cell): string | null => c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? c.gsm?.lac ?? null;
