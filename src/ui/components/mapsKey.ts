/**
 * Google Maps API key for this browser. It is never part of a project file, a report or the activity log.
 * A key typed by the user stays in the browser tab, and on the computer only if the user asks for it.
 */
const STORE = 'rnis.googleMapsKey';
const builtIn = (() => {
  const k = (import.meta.env?.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
  return k === 'MY_GOOGLE_MAPS_API_KEY' ? '' : k; // the placeholder of .env.example is not a key
})();
const read = (s: () => Storage) => { try { return s().getItem(STORE) ?? ''; } catch { return ''; } };
const write = (s: () => Storage, v: string | null) => { try { if (v === null) s().removeItem(STORE); else s().setItem(STORE, v); } catch { /* storage can be blocked, then the key lives in memory only */ } };
let typed = '';
if (typeof window !== 'undefined' && !builtIn) typed = read(() => window.sessionStorage) || read(() => window.localStorage);

/** With a typed key nothing is requested from Google until the user switches the map on. */
let switchedOn = Boolean(builtIn);

export const hasBuiltInKey = (): boolean => Boolean(builtIn);
export const getMapsKey = (): string => builtIn || typed;
export const isKeyRemembered = (): boolean => read(() => window.localStorage) !== '';
export const googleIsOn = (): boolean => switchedOn && getMapsKey() !== '' && navigator.onLine !== false;
export const switchGoogle = (on: boolean): void => { switchedOn = on; };
export function saveMapsKey(key: string, remember: boolean): void {
  typed = key;
  write(() => window.sessionStorage, key);
  write(() => window.localStorage, remember ? key : null);
}
export function forgetMapsKey(): void {
  typed = ''; switchedOn = false;
  write(() => window.sessionStorage, null); write(() => window.localStorage, null);
}
/** Google browser keys are 39 characters and start with "AIza". Catches a pasted project ID or a cut key before Google is called. */
export const looksLikeMapsKey = (k: string): boolean => /^AIza[\w-]{35}$/.test(k);
