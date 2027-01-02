import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { ProjectState, Issue } from '../model/types';
import { mergeConfig, type RnisConfig } from '../config/defaults';
import { sha256Hex } from './security';
import { loadObjects, saveObjects } from '../dump/moStore';

/**
 * .rnisproj ZIP project packer/unpacker (Section 12).
 * - Full save (includes raw MOs and raw KPI points) or Lite save.
 * - SHA-256 manifest verification on open (partial recovery if one part is damaged).
 * - Optional WebCrypto AES-256-GCM encryption with PBKDF2-SHA-256 (600,000 iterations).
 */

export const RNIS_SCHEMA_VERSION = 2;
export const RNIS_APP_VERSION = '2.8.1';

interface ProjectManifest {
  schemaVersion: number;
  appVersion: string;
  mode: 'full' | 'lite';
  created: string;
  modified: string;
  author: string;
  projectName: string;
  files: Record<string, string>; // path -> sha256
  encrypted?: boolean;
}

const ENC_MAGIC = new TextEncoder().encode('RNISENC1');

async function deriveAesKey(password: string, salt: Uint8Array, iterations = 600000): Promise<CryptoKey> {
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);
  return globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltCopy.buffer, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function packProject(
  state: ProjectState,
  config: RnisConfig,
  options: { mode: 'full' | 'lite'; password?: string } = { mode: 'full' }
): Promise<Uint8Array> {
  const parts: Record<string, Uint8Array> = {
    'config/config.json': strToU8(JSON.stringify(config)),
    'config/templates.json': strToU8(JSON.stringify({ templates: state.templates, userSynonyms: state.userSynonyms })),
    'csdb/canonical.json': strToU8(JSON.stringify({
      sites: state.sites,
      nodes: state.nodes,
      sectors: state.sectors,
      cells: state.cells,
      relations: state.relations,
      sources: state.sources,
      paramResolver: state.paramResolver,
    })),
    'results/analysis.json': strToU8(JSON.stringify({
      correlations: state.correlations,
      kpiSummaries: state.kpiSummaries,
      unmatchedKpiRows: state.unmatchedKpiRows,
      worstCells: state.worstCells,
      problemAreas: state.problemAreas,
      violations: state.violations,
      ruleSummaries: state.ruleSummaries,
      ruleKpiLinks: state.ruleKpiLinks,
      ruleExceptions: state.ruleExceptions,
      checkpointReviews: state.checkpointReviews,
      demoMeta: state.demoMeta,
      geojsonOverlay: state.geojsonOverlay,
      resultsStale: state.resultsStale,
      dumpNotes: state.dumpNotes,
    })),
    'audit/log.ndjson': strToU8(state.auditLog.map(a => JSON.stringify(a)).join('\n')),
  };

  if (state.son) {
    parts['results/son.json'] = strToU8(JSON.stringify(state.son));
  }

  if (options.mode === 'full') {
    const packed = saveObjects(state.mos);
    parts['dump/objects.json'] = strToU8(JSON.stringify({ dumps: state.dumps, mos: packed ? packed.plain : state.mos }));
    if (packed) { parts['dump/packed.json'] = strToU8(packed.json); parts['dump/packed.bin'] = packed.bin; }
    parts['kpi/raw.json'] = strToU8(JSON.stringify({ points: state.kpiRawPoints }));
  } else {
    parts['dump/objects.json'] = strToU8(JSON.stringify({ dumps: state.dumps, mos: [] }));
  }

  const hashes: Record<string, string> = {};
  for (const [path, bytes] of Object.entries(parts)) {
    hashes[path] = await sha256Hex(bytes);
  }

  const manifest: ProjectManifest = {
    schemaVersion: RNIS_SCHEMA_VERSION,
    appVersion: RNIS_APP_VERSION,
    mode: options.mode,
    created: state.created,
    modified: new Date().toISOString(),
    author: state.author,
    projectName: state.name,
    files: hashes,
  };
  parts['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

  const zipped = zipSync(parts, { level: 6 });

  if (options.password && options.password.length > 0) {
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(options.password, salt, 600000);
    const cipherBuf = await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      key,
      zipped
    );
    const cipher = new Uint8Array(cipherBuf);
    const out = new Uint8Array(ENC_MAGIC.length + salt.length + nonce.length + cipher.length);
    out.set(ENC_MAGIC, 0);
    out.set(salt, ENC_MAGIC.length);
    out.set(nonce, ENC_MAGIC.length + salt.length);
    out.set(cipher, ENC_MAGIC.length + salt.length + nonce.length);
    return out;
  }

  return zipped;
}

export function isEncryptedProjectBytes(bytes: Uint8Array): boolean {
  if (bytes.length < ENC_MAGIC.length) return false;
  for (let i = 0; i < ENC_MAGIC.length; i++) {
    if (bytes[i] !== ENC_MAGIC[i]) return false;
  }
  return true;
}

export async function unpackProject(
  rawBytes: Uint8Array,
  password?: string
): Promise<{ state: ProjectState; config: RnisConfig | null; warnings: Issue[]; integrityOk: boolean }> {
  let zipBytes = rawBytes;
  const warnings: Issue[] = [];
  let integrityOk = true;

  if (isEncryptedProjectBytes(rawBytes)) {
    if (!password) {
      throw new Error('PASSWORD_REQUIRED');
    }
    const salt = rawBytes.slice(ENC_MAGIC.length, ENC_MAGIC.length + 16);
    const nonce = rawBytes.slice(ENC_MAGIC.length + 16, ENC_MAGIC.length + 28);
    const cipher = rawBytes.slice(ENC_MAGIC.length + 28);
    const key = await deriveAesKey(password, salt, 600000);
    try {
      const plainBuf = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher);
      zipBytes = new Uint8Array(plainBuf);
    } catch {
      throw new Error('Invalid password or corrupted encrypted project file.');
    }
  }

  let archive: ReturnType<typeof unzipSync>;
  try { archive = unzipSync(zipBytes); } catch { throw new Error('This is not a valid .rnisproj file, or it is damaged.'); }
  if (!archive['manifest.json']) {
    throw new Error('Invalid .rnisproj archive: missing manifest.json');
  }
  const manifest = JSON.parse(strFromU8(archive['manifest.json'])) as ProjectManifest;
  if (manifest.schemaVersion > RNIS_SCHEMA_VERSION) {
    throw new Error(`This project was created by a newer schema version (${manifest.schemaVersion}). Current version supports up to ${RNIS_SCHEMA_VERSION}.`);
  }

  // Verify SHA-256 hashes for every part
  for (const [path, expected] of Object.entries(manifest.files || {})) {
    const entry = archive[path];
    if (!entry) {
      integrityOk = false;
      warnings.push({ severity: 'error', code: 'PROJ_PART_MISSING', message: `Missing archive part: ${path}` });
      continue;
    }
    const actual = await sha256Hex(entry);
    if (actual !== expected) {
      integrityOk = false;
      warnings.push({ severity: 'error', code: 'PROJ_HASH_MISMATCH', message: `Integrity check failed for ${path} (expected ${expected.slice(0, 8)}..., got ${actual.slice(0, 8)}...)` });
    }
  }

  const safeParse = <T,>(path: string, fallback: T): T => {
    try {
      if (!archive[path]) return fallback;
      return JSON.parse(strFromU8(archive[path])) as T;
    } catch (e) {
      integrityOk = false;
      warnings.push({ severity: 'error', code: 'PROJ_PARSE_ERROR', message: `Failed to parse ${path}: ${(e as Error).message}` });
      return fallback;
    }
  };

  const savedConfig = safeParse<unknown>('config/config.json', null);
  const config = savedConfig ? mergeConfig(savedConfig) : null;
  const tmplData = safeParse<{ templates: ProjectState['templates']; userSynonyms: ProjectState['userSynonyms'] }>('config/templates.json', { templates: [], userSynonyms: {} });
  const csdb = safeParse<Partial<ProjectState>>('csdb/canonical.json', {});
  const dump = safeParse<{ dumps: ProjectState['dumps']; mos: ProjectState['mos'] }>('dump/objects.json', { dumps: [], mos: [] });
  if (archive['dump/packed.json'] && archive['dump/packed.bin']) {
    const packed = safeParse<Parameters<typeof loadObjects>[0] | null>('dump/packed.json', null);
    try { if (packed) dump.mos = [...(dump.mos || []), ...loadObjects(packed, archive['dump/packed.bin'])]; }
    catch (e) { integrityOk = false; warnings.push({ severity: 'error', code: 'PROJ_PARSE_ERROR', message: `Failed to read the dump objects: ${(e as Error).message}` }); }
  }
  const kpiRaw = safeParse<{ points: ProjectState['kpiRawPoints'] }>('kpi/raw.json', { points: [] });
  const results = safeParse<Partial<ProjectState>>('results/analysis.json', {});

  let auditLog: ProjectState['auditLog'] = [];
  if (archive['audit/log.ndjson']) {
    const lines = strFromU8(archive['audit/log.ndjson']).split('\n').filter(Boolean);
    auditLog = lines.map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean) as ProjectState['auditLog'];
  }

  const state: ProjectState = {
    schemaVersion: RNIS_SCHEMA_VERSION,
    appVersion: RNIS_APP_VERSION,
    name: manifest.projectName || 'Loaded Project',
    author: manifest.author || '',
    created: manifest.created || new Date().toISOString(),
    modified: manifest.modified || new Date().toISOString(),
    isDirty: false,
    // A lite file has no raw data, so its results cannot be recalculated and are kept as they are
    resultsStale: Boolean(results.resultsStale) || (manifest.appVersion !== RNIS_APP_VERSION && Boolean(csdb.cells?.length) && manifest.mode === 'full'),
    sites: csdb.sites || [],
    nodes: csdb.nodes || [],
    sectors: csdb.sectors || [],
    cells: csdb.cells || [],
    relations: csdb.relations || [],
    sources: csdb.sources || [],
    paramResolver: csdb.paramResolver || [],
    dumps: dump.dumps || [],
    mos: dump.mos || [],
    dumpNotes: results.dumpNotes,
    kpiRawPoints: kpiRaw.points || [],
    correlations: results.correlations || [],
    kpiSummaries: results.kpiSummaries || [],
    unmatchedKpiRows: results.unmatchedKpiRows || [],
    worstCells: results.worstCells || [],
    problemAreas: results.problemAreas || [],
    violations: results.violations || [],
    ruleSummaries: results.ruleSummaries || [],
    ruleKpiLinks: results.ruleKpiLinks || [],
    ruleExceptions: results.ruleExceptions || [],
    checkpointReviews: results.checkpointReviews,
    demoMeta: results.demoMeta,
    geojsonOverlay: results.geojsonOverlay ?? null,
    templates: tmplData.templates || [],
    userSynonyms: tmplData.userSynonyms || {},
    son: safeParse<ProjectState['son']>('results/son.json', undefined),
    auditLog,
  };

  return { state, config, warnings, integrityOk };
}
