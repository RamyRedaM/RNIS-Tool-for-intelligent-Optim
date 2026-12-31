import React, { useState } from 'react';
import { forgetMapsKey, getMapsKey, isKeyRemembered, looksLikeMapsKey, saveMapsKey } from './mapsKey';

/** Asks for the Google Maps API key and says what Google will see. */
export const MapsKeyPanel: React.FC<{ onReady: () => void; onCancel: () => void }> = ({ onReady, onCancel }) => {
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(isKeyRemembered());
  const [error, setError] = useState('');
  const stored = getMapsKey() !== '';
  // Google loads its script once per page, so another key needs a fresh page
  const loaded = typeof (window as unknown as { google?: { maps?: unknown } }).google?.maps !== 'undefined';
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const k = key.trim();
    if (!looksLikeMapsKey(k)) { setError('This does not look like a Google Maps API key. It has 39 characters and starts with AIza.'); return; }
    saveMapsKey(k, remember);
    if (loaded) { setKey(''); setError('Key saved. Save your project, then reload the page to use the new key.'); return; }
    onReady();
  };
  return (
    <form onSubmit={submit} role="dialog" aria-label="Google Maps API key" className="absolute top-3 left-3 z-40 w-96 max-w-[calc(100%-1.5rem)] p-4 rounded-xl bg-white dark:bg-[#1d1d1f] border border-black/[0.1] dark:border-white/[0.14] shadow-xl space-y-3 text-xs text-slate-700 dark:text-slate-300">
      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Google satellite background</div>
      <p>Google sees which area you view, and your internet address. Site names, KPIs and parameters stay on this computer.</p>
      <label className="flex flex-col gap-1">Google Maps API key
        <input autoFocus type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => { setKey(e.target.value); setError(''); }} placeholder={stored ? 'A key is stored. Enter another one to replace it' : ''} className="h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900 font-mono" />
      </label>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember on this computer</label>
      <p className="text-slate-500">Create the key in the Google Cloud console with Maps JavaScript API and billing enabled. Limit it to that API and set a daily quota. A website restriction does not work for a file opened from disk.</p>
      {error && <div role="alert" className="text-red-600 dark:text-red-400">{error}</div>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!key.trim()} className="h-8 px-3 rounded font-medium bg-[var(--rnis-accent)] text-white disabled:opacity-40">Show satellite map</button>
        <button type="button" onClick={onCancel} className="h-8 px-3 rounded border border-slate-200 dark:border-slate-700">Cancel</button>
        {stored && <button type="button" onClick={() => { forgetMapsKey(); onCancel(); }} className="h-8 px-3 rounded text-red-600 dark:text-red-400">Delete stored key</button>}
      </div>
    </form>
  );
};
