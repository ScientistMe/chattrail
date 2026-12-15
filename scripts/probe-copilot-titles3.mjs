#!/usr/bin/env node
// How does a VS Code agent-host chat id map to a ~/.copilot/session-state/<id> folder? Counts only: no titles, no text.
// Usage: node probe-copilot-titles3.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { DatabaseSync } = await import('node:sqlite');
const home = os.homedir();
const ss = path.join(home, '.copilot', 'session-state');
const folders = (fs.existsSync(ss) ? fs.readdirSync(ss) : []).filter((d) => !d.startsWith('.'));
const folderSet = new Set(folders);
const UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;

// 1. VS Code side: ids from chat.ChatSessionStore.index (key id + entry.sessionId) and agentSessions.model.cache (resource)
const base = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));
const vs = new Map(); // vscode id -> {created?, from}
const keyForms = {};
const form = (s) => s.replace(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, '<uuid>').replace(/[A-Za-z0-9+/=_-]{20,}/g, '<token>');
for (const flavor of ['Code', 'Code - Insiders']) {
  const wsDir = path.join(base, flavor, 'User', 'workspaceStorage');
  if (!fs.existsSync(wsDir)) continue;
  for (const w of fs.readdirSync(wsDir)) {
    const f = path.join(wsDir, w, 'state.vscdb');
    if (!fs.existsSync(f)) continue;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-probe3-'));
    const copy = path.join(tmp, 'state.vscdb');
    fs.copyFileSync(f, copy);
    if (fs.existsSync(f + '-wal')) fs.copyFileSync(f + '-wal', copy + '-wal');
    const db = new DatabaseSync(copy);
    const get = (k) => { const r = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(k); return r ? JSON.parse(typeof r.value === 'string' ? r.value : Buffer.from(r.value).toString('utf8')) : undefined; };
    const idx = get('chat.ChatSessionStore.index');
    for (const [k, e] of Object.entries(idx?.entries ?? {})) {
      if (!k.startsWith('agent-host-copilotcli:')) continue;
      const kf = 'index key ' + form(k) + ' | entry.sessionId ' + form(String(e.sessionId ?? '-'));
      keyForms[kf] = (keyForms[kf] ?? 0) + 1;
      const id = k.replace(/^agent-host-copilotcli:\/+/, '');
      const rec = vs.get(id) ?? { from: new Set(), created: e.timing?.created, other: new Set() };
      rec.from.add('index');
      if (e.sessionId && e.sessionId !== id) rec.other.add(String(e.sessionId));
      vs.set(id, rec);
    }
    const cache = get('agentSessions.model.cache');
    for (const e of Array.isArray(cache) ? cache : []) {
      if (e.providerType !== 'agent-host-copilotcli') continue;
      const r = String(e.resource ?? '');
      keyForms['cache resource ' + form(r)] = (keyForms['cache resource ' + form(r)] ?? 0) + 1;
      const id = r.replace(/^[\w-]+:\/+/, '');
      const rec = vs.get(id) ?? { from: new Set(), created: e.timing?.created, other: new Set() };
      rec.from.add('cache');
      rec.created ??= e.timing?.created;
      vs.set(id, rec);
    }
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
console.log(`session-state folders: ${folders.length}; VS Code agent-host chats: ${vs.size}`);
console.log('id forms (count):');
for (const [k, n] of Object.entries(keyForms)) console.log(`  ${n}  ${k}`);

// 2. direct: VS Code id (or entry.sessionId) equal to a folder name
let direct = 0, viaSessionId = 0;
for (const [id, r] of vs) { if (folderSet.has(id)) direct++; else if ([...r.other].some((x) => folderSet.has(x))) viaSessionId++; }
console.log(`\nVS Code id == folder name: ${direct}; entry.sessionId == folder name: ${viaSessionId}`);

// 3. VS Code id written somewhere inside ~/.copilot (which file / event / field)
const vsIds = new Set(vs.keys());
const where = {};
let foundIds = new Set();
const note = (k, id) => { where[k] = (where[k] ?? 0) + 1; foundIds.add(id); };
for (const d of folders) {
  for (const f of ['workspace.yaml', 'events.jsonl']) {
    const p = path.join(ss, d, f);
    if (!fs.existsSync(p) || fs.statSync(p).size > 300 * 1024 * 1024) continue;
    const text = fs.readFileSync(p, 'utf8');
    const hits = [...new Set(text.match(UUID) ?? [])].filter((x) => vsIds.has(x) && x !== d);
    if (!hits.length) continue;
    if (f === 'workspace.yaml') {
      for (const id of hits) for (const l of text.split('\n')) if (l.includes(id)) note(`workspace.yaml key "${(/^\s*([\w-]+):/.exec(l) ?? [, '?'])[1]}"`, id);
    } else {
      for (const line of text.split('\n')) {
        const ids = hits.filter((x) => line.includes(x));
        if (!ids.length) continue;
        let o; try { o = JSON.parse(line); } catch { continue; }
        const paths = [];
        const walk = (x, p) => { if (typeof x === 'string') { if (ids.some((i) => x.includes(i))) paths.push(p); } else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) walk(y, Array.isArray(x) ? p + '[]' : p + '.' + k); };
        walk(o, '$');
        for (const id of ids) note(`events.jsonl ${o.type} at ${[...new Set(paths)].join(', ')}`, id);
      }
    }
  }
}
const store = path.join(home, '.copilot', 'session-store.db');
if (fs.existsSync(store)) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-probe3-'));
  for (const x of ['', '-wal']) if (fs.existsSync(store + x)) fs.copyFileSync(store + x, path.join(tmp, 's.db' + x));
  const db = new DatabaseSync(path.join(tmp, 's.db'));
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'search_index%'").all()) {
    for (const c of db.prepare(`PRAGMA table_info("${name}")`).all().map((c) => c.name)) {
      let n = 0;
      for (const id of vsIds) { try { if (db.prepare(`SELECT 1 FROM "${name}" WHERE CAST("${c}" AS TEXT) LIKE ? LIMIT 1`).get(`%${id}%`)) { n++; foundIds.add(id); } } catch {} }
      if (n) where[`session-store.db ${name}.${c}`] = n;
    }
  }
  db.close();
}
console.log(`\nVS Code ids found inside ~/.copilot: ${foundIds.size} of ${vs.size}`);
for (const [k, n] of Object.entries(where).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${n}  ${k}`);

// 4. by creation time: VS Code timing.created vs session.start / workspace.yaml created_at
const starts = [];
for (const d of folders) {
  let t;
  try {
    const y = fs.readFileSync(path.join(ss, d, 'workspace.yaml'), 'utf8');
    const m = /^created_at:\s*['"]?([^'"\n]+)/m.exec(y);
    if (m) t = Date.parse(m[1]);
  } catch {}
  if (t) starts.push(t);
}
const tol = [1000, 5000, 30000];
const counts = tol.map((ms) => [...vs.values()].filter((r) => typeof r.created === 'number' && starts.filter((s) => Math.abs(s - r.created) <= ms).length === 1).length);
console.log(`\nmatched by creation time (exactly one folder within ±1s / ±5s / ±30s): ${counts.join(' / ')} of ${[...vs.values()].filter((r) => typeof r.created === 'number').length} with a time`);
