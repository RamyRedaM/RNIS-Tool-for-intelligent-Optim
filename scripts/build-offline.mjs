import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { checkOfflineFile } from './checkOffline.mjs';

const rootDir = process.cwd();
// "online" builds the online map edition: the same tool plus Google Maps, which starts only when the user enters a key
const online = process.argv.includes('--online-map');
const outDir = online ? 'build/online-map' : 'dist';
const distDir = path.join(rootDir, outDir);
const indexPath = path.join(distDir, 'index.html');
const outPath = path.join(distDir, online ? 'RNIS-online-map.html' : 'RNIS.html');

console.log('[RNIS offline build] Running Vite production build...');
const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
// NODE_ENV is set here because an inherited "development" would ship the slow React development build
execFileSync(process.execPath, [viteBin, 'build', '--mode', 'production', '--outDir', outDir], { stdio: 'inherit', cwd: rootDir, env: { ...process.env, NODE_ENV: 'production', RNIS_OFFLINE: online ? '' : '1', VITE_GOOGLE_MAPS_API_KEY: '' } });

if (!fs.existsSync(indexPath)) {
  throw new Error(`Expected ${indexPath} after vite build`);
}

const chunks = fs.readdirSync(path.join(distDir, 'assets')).filter((f) => f.endsWith('.js'));
if (chunks.length !== 1) throw new Error(`Expected one script chunk, found ${chunks.join(', ')}. Extra chunks cannot load from file://`);

let html = fs.readFileSync(indexPath, 'utf8');

// Inline CSS stylesheets cleanly (function replacer avoids $& / $' expansion bugs)
html = html.replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi, (full, href) => {
  if (/^https?:\/\//i.test(href)) return full;
  const rel = href.replace(/^\//, '');
  const cssPath = path.join(distDir, rel);
  if (!fs.existsSync(cssPath)) {
    throw new Error(`Referenced CSS asset missing: ${cssPath}`);
  }
  const css = fs.readFileSync(cssPath, 'utf8').replace(/<\/style/gi, '<\\/style');
  return `<style>${css}</style>`;
});

// Inline module script bundles cleanly (also supports href appearing before rel edge-case above)
html = html.replace(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi, (full, href) => {
  if (/^https?:\/\//i.test(href)) return full;
  const rel = href.replace(/^\//, '');
  const cssPath = path.join(distDir, rel);
  if (!fs.existsSync(cssPath)) return full;
  const css = fs.readFileSync(cssPath, 'utf8').replace(/<\/style/gi, '<\\/style');
  return `<style>${css}</style>`;
});

html = html.replace(/<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["'][^>]*><\/script>/gi, (full, src) => {
  if (/^https?:\/\//i.test(src)) return full;
  const rel = src.replace(/^\//, '');
  const jsPath = path.join(distDir, rel);
  if (!fs.existsSync(jsPath)) {
    throw new Error(`Referenced JS asset missing: ${jsPath}`);
  }
  const js = fs.readFileSync(jsPath, 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<script type="module">${js}</script>`;
});

// Remove any leftover Vite favicon/modulepreload links pointing to relative dist files
html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*\/?>/gi, '');

// Content security policy: only the script inlined above may run, and no network connection is possible
const hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => `'sha256-${createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
// The online map edition may reach Google Maps and nothing else. Source: developers.google.com/maps/documentation/javascript/content-security-policy
const g = 'https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com https://*.ggpht.com';
const csp = online ? `default-src 'none'; script-src ${hashes.join(' ')} 'unsafe-eval' blob: ${g}; worker-src blob: data:; style-src 'unsafe-inline' https://fonts.googleapis.com; img-src data: blob: ${g}; font-src data: https://fonts.gstatic.com; connect-src data: blob: https://*.googleapis.com https://*.google.com https://*.gstatic.com; frame-src https://*.google.com; form-action 'none'; base-uri 'none'` : `default-src 'none'; script-src ${hashes.join(' ')} blob:; worker-src blob: data:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
html = html.replace(/<meta charset="UTF-8"\s*\/?>/i, (m) => `${m}\n    <meta http-equiv="Content-Security-Policy" content="${csp}">`);
if (!html.includes('Content-Security-Policy')) throw new Error('Could not insert the content security policy');

fs.writeFileSync(outPath, html, 'utf8');
const stats = fs.statSync(outPath);
console.log(`[RNIS offline build] Wrote ${outPath} (${(stats.size / 1024).toFixed(1)} KB)`);

const ok = checkOfflineFile(outPath, { onlineMap: online });
if (!ok) {
  process.exit(1);
}

// Publish downloadable offline HTML copies under releases/ (not gitignored) for GitHub README links
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkg.version;
const releasesDir = path.join(rootDir, 'releases');
fs.mkdirSync(releasesDir, { recursive: true });
const versionedPath = path.join(releasesDir, online ? `RNIS-v${version}-online-map.html` : `RNIS-v${version}.html`);
const latestPath = path.join(releasesDir, online ? 'RNIS-online-map.html' : 'RNIS-offline.html');
fs.copyFileSync(outPath, versionedPath);
fs.copyFileSync(outPath, latestPath);
console.log(`[RNIS offline build] Published ${versionedPath} and ${latestPath}`);

