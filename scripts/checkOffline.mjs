import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const FORBIDDEN_PATTERNS = [
  { name: 'External <script src>', regex: /<script\b[^>]*\bsrc=["']https?:\/\//i },
  { name: 'External <link href>', regex: /<link\b[^>]*\bhref=["']https?:\/\//i },
  { name: 'Google Fonts reference', regex: /fonts\.googleapis\.com|fonts\.gstatic\.com/i },
  { name: 'External CDN reference', regex: /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i },
  { name: 'Online map tile reference', regex: /tile\.openstreetmap\.org|mt[0-3]\.google\.com|api\.mapbox\.com/i },
  { name: 'Google Maps loader', regex: /maps\.googleapis\.com/i },
  { name: 'React development build', regex: /react-dom[-.\w/]*development|react-stack-bottom-frame/i },
  { name: 'Dynamic eval() call', regex: /\beval\s*\(/ },
  { name: 'Dynamic new Function()', regex: /\bnew\s+Function\s*\(/ },
  { name: 'External fetch() URL', regex: /\bfetch\s*\(\s*["']https?:\/\//i },
  { name: 'External WebSocket()', regex: /\bnew\s+WebSocket\s*\(\s*["']wss?:\/\//i },
];

export function checkOfflineFile(filePath, { onlineMap = false } = {}) {
  const html = fs.readFileSync(filePath, 'utf8');
  const violations = [];
  for (const rule of FORBIDDEN_PATTERNS) {
    if (onlineMap && ['Google Maps loader', 'Google Fonts reference'].includes(rule.name)) continue;
    const m = html.match(rule.regex);
    if (m) {
      violations.push({ name: rule.name, snippet: m[0] });
    }
  }
  // A key must never be shipped inside a file
  if (/AIza[\w-]{35}/.test(html)) violations.push({ name: 'Google API key inside the file', snippet: '' });
  const hasRootDiv = /<div\s+id=["']root["']><\/div>/.test(html);
  const hasInlineScript = /<script\b[^>]*type=["']module["'][^>]*>[\s\S]+<\/script>/i.test(html);
  const hasInlineStyle = /<style>[\s\S]+<\/style>/i.test(html);

  if (!hasRootDiv) violations.push({ name: 'Missing #root mount', snippet: '' });
  if (!hasInlineScript) violations.push({ name: 'Missing inlined module script', snippet: '' });
  if (!hasInlineStyle) violations.push({ name: 'Missing inlined stylesheet', snippet: '' });

  if (!/Content-Security-Policy/.test(html)) violations.push({ name: 'Missing content security policy', snippet: '' });

  const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  if (violations.length > 0) {
    console.error(`[checkOffline] FAIL (${filePath}, ${sizeKb} KB):`);
    for (const v of violations) {
      console.error(`  - ${v.name}${v.snippet ? `: "${v.snippet}"` : ''}`);
    }
    return false;
  }
  console.log(`[checkOffline] PASS (${filePath}, ${sizeKb} KB) 0 blocking external tags, 0 forbidden calls${onlineMap ? ', Google Maps allowed on request' : ''}.`);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const target = process.argv[2] || path.join(process.cwd(), 'dist', 'RNIS.html');
  process.exit(checkOfflineFile(target) ? 0 : 1);
}
