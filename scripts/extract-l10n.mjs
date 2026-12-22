// Extracts t('...') literals from src/ (host side) into l10n/bundle.l10n.json (English source keys) and reports what each language misses.
import fs from 'node:fs';
import path from 'node:path';
const out = {};
const unescape = (s) => s.replace(/\\'/g, "'").replace(/\\n/g, '\n');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) { if (e.name !== 'webview') walk(p); }
  else if (p.endsWith('.ts')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/\bt\(\s*'((?:\\'|[^'])*)'/g)) out[unescape(m[1])] = unescape(m[1]);
});
walk('src');
fs.writeFileSync('l10n/bundle.l10n.json', JSON.stringify(out, null, 2) + '\n');
console.log(Object.keys(out).length, 'strings');
for (const f of fs.readdirSync('l10n').filter((f) => /^bundle\.l10n\..+\.json$/.test(f) && f !== 'bundle.l10n.json').sort()) {
  const tr = JSON.parse(fs.readFileSync(path.join('l10n', f), 'utf8'));
  const missing = Object.keys(out).filter((k) => !(k in tr));
  const stale = Object.keys(tr).filter((k) => !(k in out));
  console.log(`${f}: ${missing.length} missing, ${stale.length} unused`);
  if (process.argv.includes('--missing') && missing.length) console.log(JSON.stringify(missing));
}
