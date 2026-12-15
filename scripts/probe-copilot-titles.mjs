#!/usr/bin/env node
// Where does VS Code / Copilot keep the short title of a Copilot chat?
// Usage: node probe-copilot-titles.mjs "<a title exactly as VS Code shows it>"
// Read-only: databases are copied to a temp folder before opening. Prints only WHERE the text
// is found (file, table.column, key, JSON path) and schemas, never chat content.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const needle = (process.argv[2] ?? '').trim();
if (!needle) {
  console.error('Usage: node probe-copilot-titles.mjs "<title as shown in Copilot Chat>"');
  process.exit(1);
}
const low = needle.toLowerCase();
const home = os.homedir();
const { DatabaseSync } = await import('node:sqlite');
const found = [];
const hit = (where) => { found.push(where); console.log('FOUND  ' + where); };

function openCopy(file) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-probe-'));
  for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(file + ext)) fs.copyFileSync(file + ext, path.join(tmp, path.basename(file) + ext));
  return new DatabaseSync(path.join(tmp, path.basename(file)), { readOnly: true });
}
/** JSON paths (array indices collapsed to []) whose string value contains the needle. */
function jsonPaths(v, p = '$', out = new Set()) {
  if (typeof v === 'string') { if (v.toLowerCase().includes(low)) out.add(p); }
  else if (Array.isArray(v)) v.forEach((x) => jsonPaths(x, p + '[]', out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) jsonPaths(x, p + '.' + k, out);
  return out;
}
const where = (text) => {
  try { return [...jsonPaths(JSON.parse(text))].join(', ') || '(raw text)'; } catch { return '(not JSON)'; }
};

// 1. Copilot CLI session-state
const ss = path.join(home, '.copilot', 'session-state');
let dirs = [];
try { dirs = fs.readdirSync(ss).filter((d) => !d.startsWith('.')); } catch {}
console.log(`# ~/.copilot/session-state: ${dirs.length} sessions`);
const yamlKeys = new Map();
for (const d of dirs) {
  for (const f of fs.existsSync(path.join(ss, d)) ? fs.readdirSync(path.join(ss, d)) : []) {
    const full = path.join(ss, d, f);
    if (!fs.statSync(full).isFile()) continue;
    if (f === 'workspace.yaml') for (const m of fs.readFileSync(full, 'utf8').matchAll(/^([a-z_]+):/gm)) yamlKeys.set(m[1], (yamlKeys.get(m[1]) ?? 0) + 1);
    if (fs.statSync(full).size > 200 * 1024 * 1024) continue;
    const text = fs.readFileSync(full, 'utf8');
    if (!text.toLowerCase().includes(low)) continue;
    if (f.endsWith('.jsonl')) {
      for (const line of text.split('\n')) {
        if (!line.toLowerCase().includes(low)) continue;
        let type = '?'; try { type = JSON.parse(line).type; } catch {}
        hit(`session-state/${d}/${f}  event=${type}  at ${where(line)}`);
      }
    } else if (f === 'workspace.yaml') {
      const key = text.split('\n').filter((l) => l.toLowerCase().includes(low)).map((l) => (/^([a-z_]+):/.exec(l) ?? [])[1] ?? '(continuation line)');
      hit(`session-state/${d}/workspace.yaml  keys: ${key.join(', ')}`);
    } else hit(`session-state/${d}/${f}`);
  }
}
console.log('workspace.yaml keys (sessions having them): ' + [...yamlKeys].map(([k, n]) => `${k}(${n})`).join(', '));

// 2. Copilot CLI session-store.db
const store = path.join(home, '.copilot', 'session-store.db');
if (fs.existsSync(store)) {
  console.log('\n# ~/.copilot/session-store.db');
  const db = openCopy(store);
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
    let cols = [];
    try { cols = db.prepare(`PRAGMA table_info("${name}")`).all().map((c) => c.name); } catch { continue; }
    let n = '?'; try { n = db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get().n; } catch {}
    console.log(`table ${name} (${n} rows): ${cols.join(', ')}`);
    for (const c of cols) {
      try {
        const r = db.prepare(`SELECT COUNT(*) n FROM "${name}" WHERE lower(CAST("${c}" AS TEXT)) LIKE ?`).get(`%${low}%`);
        if (r.n) hit(`session-store.db  ${name}.${c}  (${r.n} rows)`);
      } catch {}
    }
  }
}

// 3. VS Code state databases (global + per workspace)
const base = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));
for (const flavor of ['Code', 'Code - Insiders', 'VSCodium']) {
  const user = path.join(base, flavor, 'User');
  if (!fs.existsSync(user)) continue;
  const dbs = [path.join(user, 'globalStorage', 'state.vscdb')];
  try { for (const w of fs.readdirSync(path.join(user, 'workspaceStorage'))) dbs.push(path.join(user, 'workspaceStorage', w, 'state.vscdb')); } catch {}
  console.log(`\n# ${flavor}: ${dbs.length} state databases`);
  const chatKeys = new Set();
  for (const file of dbs) {
    if (!fs.existsSync(file)) continue;
    let db; try { db = openCopy(file); } catch { continue; }
    const label = path.relative(user, file);
    try {
      for (const r of db.prepare('SELECT key, value FROM ItemTable').all()) {
        const key = String(r.key);
        if (/chat|agent|copilot|session/i.test(key)) chatKeys.add(key);
        const v = typeof r.value === 'string' ? r.value : Buffer.from(r.value ?? '').toString('utf8');
        if (v.toLowerCase().includes(low)) hit(`${label}  key=${key}  at ${where(v)}`);
      }
    } catch {}
  }
  console.log('chat/agent/session keys seen: ' + [...chatKeys].sort().join(', '));
  // per-workspace chat files (old store, new op-logs, editing sessions…)
  try {
    for (const w of fs.readdirSync(path.join(user, 'workspaceStorage'))) {
      const wdir = path.join(user, 'workspaceStorage', w);
      const walk = (dir, depth) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) { if (depth < 3 && /chat|copilot|agent/i.test(full)) walk(full, depth + 1); continue; }
          if (!/\.(json|jsonl)$/.test(e.name) || fs.statSync(full).size > 100 * 1024 * 1024) continue;
          const text = fs.readFileSync(full, 'utf8');
          if (!text.toLowerCase().includes(low)) continue;
          const at = e.name.endsWith('.jsonl') ? [...new Set(text.split('\n').filter((l) => l.toLowerCase().includes(low)).map(where))].join(' | ') : where(text);
          hit(`${path.relative(user, full)}  at ${at}`);
        }
      };
      walk(wdir, 0);
    }
  } catch {}
}
console.log(`\n${found.length} places found.`);
