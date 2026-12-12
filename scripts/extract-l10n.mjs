// Extracts t('...') literals from src/ (host side) into l10n/bundle.l10n.json (English source keys).
import fs from 'node:fs';
import path from 'node:path';
const out = {};
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) { if (e.name !== 'webview') walk(p); }
  else if (p.endsWith('.ts')) {
    const s = fs.readFileSync(p, 'utf8');
    for (const m of s.matchAll(/\bt\(\s*'((?:\\'|[^'])*)'/g)) out[m[1].replace(/\\'/g, "'").replace(/\\n/g, '\n')] = m[1].replace(/\\'/g, "'").replace(/\\n/g, '\n');
  }
});
walk('src');
fs.mkdirSync('l10n', { recursive: true });
fs.writeFileSync('l10n/bundle.l10n.json', JSON.stringify(out, null, 2) + '\n');
const it = fs.existsSync('l10n/bundle.l10n.it.json') ? JSON.parse(fs.readFileSync('l10n/bundle.l10n.it.json', 'utf8')) : {};
const missing = Object.keys(out).filter((k) => !(k in it));
console.log(Object.keys(out).length, 'strings,', missing.length, 'missing in it');
if (process.argv.includes('--missing')) console.log(JSON.stringify(missing, null, 0));
