// Read-only probe of the Copilot agent-host session format (~/.copilot/session-state). Prints STRUCTURE only:
// file names/sizes, event types with counts, field names with value types (strings as str(<length>)), and the
// values of a few enum-like fields (type/kind/role/toolName/status…) when they look like identifiers.
// No message text, paths or code are printed. Usage: node probe-copilot-schema.mjs [sessions=3]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root = path.join(process.env.PROBE_HOME || os.homedir(), '.copilot');
const N = Number(process.argv[2] || 3);
const ENUM = new Set(['type', 'kind', 'role', 'toolName', 'name', 'status', 'producer', 'source', 'mode', 'reason', 'model', 'newModel', 'previousModel', 'selectedModel', 'agentMode', 'format', 'mimeType']);
const IDENT = /^[\w.\-:/@]{1,48}$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d/;
const mask = (s) => s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>').replace(/\d{5,}/g, '<n>');
function shape(v, acc, key, depth) {
  if (v === null) return 'null';
  if (Array.isArray(v)) { const el = {}; for (const x of v.slice(0, 50)) merge(el, '[]', shape(x, acc, key, depth + 1)); return { array: el['[]'] ?? 'empty' }; }
  if (typeof v === 'object') {
    if (depth > 6) return '{…}';
    const o = {};
    for (const [k, x] of Object.entries(v)) o[/^[0-9a-f-]{20,}$|^\d+$/i.test(k) ? '<key>' : k] = shape(x, acc, k, depth + 1);
    return o;
  }
  if (typeof v === 'string') {
    if (ENUM.has(key) && IDENT.test(v) && !v.includes('/home') && !v.includes('Users')) { (acc[key] ??= new Set()).add(v); return `enum`; }
    return ISO.test(v) ? 'iso-date' : /^[0-9a-f-]{32,36}$/i.test(v) ? 'uuid' : `str`;
  }
  return typeof v === 'number' && v > 1e12 && v < 4e12 ? 'epoch-ms' : typeof v;
}
function merge(dst, k, s) {
  if (dst[k] === undefined) { dst[k] = s; return; }
  const a = dst[k];
  if (a && typeof a === 'object' && s && typeof s === 'object' && !('array' in a) && !('array' in s)) { for (const [kk, vv] of Object.entries(s)) merge(a, kk, vv); return; }
  if (JSON.stringify(a) !== JSON.stringify(s) && typeof a === 'string' && typeof s === 'string' && !a.split('|').includes(s)) dst[k] = a + '|' + s;
}
const ss = path.join(root, 'session-state');
let dirs = [];
try { dirs = fs.readdirSync(ss).filter((n) => !n.startsWith('.')).map((n) => path.join(ss, n)).map((p) => ({ p, st: fs.statSync(p) })).sort((a, b) => b.st.mtimeMs - a.st.mtimeMs); } catch { console.log('no ' + ss); process.exit(0); }
console.log(`session-state entries: ${dirs.length} (${dirs.filter((d) => d.st.isDirectory()).length} folders, ${dirs.filter((d) => d.st.isFile()).length} files)`);
const exts = {};
for (const d of dirs) if (d.st.isFile()) exts[path.extname(d.p)] = (exts[path.extname(d.p)] ?? 0) + 1;
if (Object.keys(exts).length) console.log('top-level files by extension:', JSON.stringify(exts));
const types = {}, fields = {}, enums = {};
for (const d of dirs.filter((x) => x.st.isDirectory()).slice(0, N)) {
  console.log(`\n## ${mask(path.basename(d.p))}  modified ${new Date(d.st.mtimeMs).toISOString().slice(0, 10)}`);
  for (const f of fs.readdirSync(d.p, { withFileTypes: true })) {
    const p = path.join(d.p, f.name);
    if (f.isDirectory()) { let n = 0; try { n = fs.readdirSync(p).length; } catch {} console.log(`  ${mask(f.name)}/  (${n} entries)`); continue; }
    const size = fs.statSync(p).size;
    let extra = '';
    if (/\.ya?ml$/.test(f.name)) extra = '  keys: ' + fs.readFileSync(p, 'utf8').split('\n').map((l) => /^([\w-]+):/.exec(l)?.[1]).filter(Boolean).join(', ');
    console.log(`  ${mask(f.name)}  ${size} B${extra}`);
    if (!f.name.endsWith('.jsonl')) continue;
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let o; try { o = JSON.parse(line); } catch { types['<bad json>'] = (types['<bad json>'] ?? 0) + 1; continue; }
      const t = String(o.type ?? o.kind ?? '<no type>');
      types[t] = (types[t] ?? 0) + 1;
      fields[t] ??= {};
      for (const [k, v] of Object.entries(o)) merge(fields[t], k, shape(v, enums, k, 0));
    }
  }
}
console.log('\n# Event types (count)');
for (const [t, n] of Object.entries(types).sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(7)}  ${IDENT.test(t) ? t : '<non-identifier>'}`);
console.log('\n# Fields per event type');
for (const [t, f] of Object.entries(fields)) console.log(`${IDENT.test(t) ? t : '<non-identifier>'}: ${JSON.stringify(f)}`);
console.log('\n# Enum-like values');
for (const [k, s] of Object.entries(enums)) console.log(`${k}: ${[...s].slice(0, 40).join(', ')}`);
// session store DB(s): tables, columns, row counts (copied first, never opened in place)
let sqlite; try { sqlite = await import('node:sqlite'); } catch {}
if (sqlite) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
  for (const f of fs.readdirSync(root).filter((n) => n.endsWith('.db'))) {
    try {
      const c = path.join(tmp, f); fs.copyFileSync(path.join(root, f), c);
      for (const ext of ['-wal', '-shm']) if (fs.existsSync(path.join(root, f + ext))) fs.copyFileSync(path.join(root, f + ext), c + ext);
      const d = new sqlite.DatabaseSync(c, { readOnly: true });
      console.log(`\n# ${f}`);
      for (const { name } of d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
        const cols = d.prepare(`PRAGMA table_info("${name}")`).all().map((x) => `${x.name}:${x.type}`).join(', ');
        const n = d.prepare(`SELECT count(*) AS n FROM "${name}"`).get().n;
        console.log(`  ${name} (${n} rows): ${cols}`);
      }
      d.close();
    } catch (e) { console.log(`  ${f}: ${e.message}`); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
