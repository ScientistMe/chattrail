#!/usr/bin/env node
// Why do Copilot CLI sessions miss their VS Code title? Counts, field names and types only: no chat text, no titles.
// Usage: node probe-copilot-titles2.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { DatabaseSync } = await import('node:sqlite');
const home = os.homedir();
const ss = path.join(home, '.copilot', 'session-state');
const ids = new Set((fs.existsSync(ss) ? fs.readdirSync(ss) : []).filter((d) => !d.startsWith('.')));
console.log(`copilot session-state folders: ${ids.size}`);

const base = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));
const shape = (v, depth = 0) => {
  if (Array.isArray(v)) return `array(${v.length})` + (v.length && depth < 3 ? ` of ${shape(v[0], depth + 1)}` : '');
  if (v && typeof v === 'object') return depth >= 3 ? 'object' : `{${Object.keys(v).slice(0, 25).map((k) => `${k}: ${shape(v[k], depth + 1)}`).join(', ')}}`;
  return typeof v;
};
const idsIn = (text) => new Set([...text.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)].map((m) => m[0]).filter((x) => ids.has(x)));

const covered = { index: new Set(), cache: new Set() };
for (const flavor of ['Code', 'Code - Insiders', 'VSCodium']) {
  const ws = path.join(base, flavor, 'User', 'workspaceStorage');
  if (!fs.existsSync(ws)) continue;
  for (const w of fs.readdirSync(ws)) {
    const f = path.join(ws, w, 'state.vscdb');
    if (!fs.existsSync(f)) continue;
    const files = ['', '-wal', '-shm'].filter((x) => fs.existsSync(f + x)).map((x) => `state.vscdb${x}(${fs.statSync(f + x).size})`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-probe2-'));
    const copy = path.join(tmp, 'state.vscdb');
    fs.copyFileSync(f, copy);
    if (fs.existsSync(f + '-wal')) fs.copyFileSync(f + '-wal', copy + '-wal');
    // exactly what ChatTrail 0.2.2 does: read-only open of the copy
    let ro = 'ok';
    try { const d = new DatabaseSync(copy, { readOnly: true }); d.prepare('SELECT COUNT(*) FROM ItemTable').get(); d.close(); } catch (e) { ro = 'FAILS: ' + e.message; }
    let db;
    try { db = new DatabaseSync(copy); } catch (e) { console.log(`${w}: cannot open copy (${e.message})`); continue; }
    const get = (k) => { const r = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(k); return r ? (typeof r.value === 'string' ? r.value : Buffer.from(r.value).toString('utf8')) : undefined; };
    const idx = get('chat.ChatSessionStore.index');
    const cache = get('agentSessions.model.cache');
    if (!idx && !cache) { db.close(); continue; }
    console.log(`\n# workspace ${w}  files: ${files.join(' ')}  read-only open: ${ro}`);
    if (idx) {
      const v = JSON.parse(idx);
      const keys = Object.keys(v.entries ?? {});
      const schemes = {};
      for (const k of keys) { const s = (/^([\w-]+):/.exec(k) ?? [, '(none)'])[1]; schemes[s] = (schemes[s] ?? 0) + 1; }
      const agent = keys.filter((k) => k.startsWith('agent-host-copilotcli:'));
      const withTitle = agent.filter((k) => typeof v.entries[k]?.title === 'string' && v.entries[k].title.trim());
      for (const k of withTitle) for (const id of idsIn(k)) covered.index.add(id);
      console.log(`chat.ChatSessionStore.index: ${keys.length} entries, by scheme ${JSON.stringify(schemes)}; agent-host with title: ${withTitle.length}`);
      if (agent[0]) console.log(`  entry shape: ${shape(v.entries[agent[0]])}`);
    }
    if (cache) {
      const v = JSON.parse(cache);
      console.log(`agentSessions.model.cache: ${shape(v)}`);
      if (Array.isArray(v)) {
        let withLabel = 0;
        const providers = {};
        for (const e of v) {
          const s = JSON.stringify(e);
          const found = idsIn(s);
          if (typeof e?.label === 'string' && e.label.trim() && found.size) { withLabel++; for (const id of found) covered.cache.add(id); }
          const p = String(e?.providerType ?? e?.provider ?? e?.resource?.scheme ?? (typeof e?.resource === 'string' ? e.resource.split(':')[0] : '?'));
          providers[p] = (providers[p] ?? 0) + 1;
        }
        console.log(`  entries with a label and a known session id: ${withLabel}; by provider/scheme ${JSON.stringify(providers)}`);
        const ex = v.find((e) => idsIn(JSON.stringify(e)).size);
        if (ex) {
          // where the session id sits, as a field path
          const paths = [];
          const walk = (x, p) => { if (typeof x === 'string') { if (idsIn(x).size) { const i = x.search(/[0-9a-f]{8}-[0-9a-f]{4}-/); paths.push(`${p} = ${x.slice(Math.max(0, i - 40), i).replace(/[^\w:/.-]/g, '?')}<id>`); } } else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) walk(y, `${p}.${k}`); };
          walk(ex, '$');
          console.log(`  session id found at: ${paths.join(' | ')}`);
        }
      }
    }
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
const all = new Set([...covered.index, ...covered.cache]);
console.log(`\nsessions with a title: in ChatSessionStore.index ${covered.index.size}, in agentSessions.model.cache ${covered.cache.size}, in either ${all.size} of ${ids.size}`);
