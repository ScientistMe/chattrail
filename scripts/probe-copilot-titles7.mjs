#!/usr/bin/env node
// <VS Code data>/agentSessionData/<vscodeId>/session.db: which table/column holds the Copilot CLI session id, and how many
// sessions does it link (and to a VS Code title)? Schemas and counts only, no chat text. Usage: node probe-copilot-titles7.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { DatabaseSync } = await import('node:sqlite');
const home = os.homedir();
const ss = path.join(home, '.copilot', 'session-state');
const cli = new Set((fs.existsSync(ss) ? fs.readdirSync(ss) : []).filter((d) => !d.startsWith('.')).map((d) => d.toLowerCase()));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const base = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));

// VS Code titles (same as ChatTrail 0.2.3)
const idOf = (uri) => (/^agent-host-copilotcli:\/+([0-9a-f-]{36})$/i.exec(uri) ?? [])[1]?.toLowerCase();
const titled = new Set();
for (const flavor of ['Code', 'Code - Insiders']) {
  const wsDir = path.join(base, flavor, 'User', 'workspaceStorage');
  if (!fs.existsSync(wsDir)) continue;
  for (const w of fs.readdirSync(wsDir)) {
    const f = path.join(wsDir, w, 'state.vscdb');
    if (!fs.existsSync(f)) continue;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-p7-'));
    fs.copyFileSync(f, path.join(tmp, 's.db'));
    if (fs.existsSync(f + '-wal')) fs.copyFileSync(f + '-wal', path.join(tmp, 's.db-wal'));
    const db = new DatabaseSync(path.join(tmp, 's.db'));
    const get = (k) => { const r = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(k); return r ? JSON.parse(typeof r.value === 'string' ? r.value : Buffer.from(r.value).toString('utf8')) : undefined; };
    for (const [k, e] of Object.entries(get('chat.ChatSessionStore.index')?.entries ?? {})) { const id = idOf(k); if (id && e.title) titled.add(id); }
    const c = get('agentSessions.model.cache');
    for (const e of Array.isArray(c) ? c : []) { const id = typeof e.resource === 'string' && idOf(e.resource); if (id && e.label) titled.add(id); }
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const schemas = {};
const where = {};
const linked = new Map(); // cli id -> vscode id
let folders = 0, withDb = 0, multi = 0;
for (const flavor of ['Code', 'Code - Insiders']) {
  const root = path.join(base, flavor, 'agentSessionData');
  if (!fs.existsSync(root)) continue;
  console.log(`folder: ${root.split(home).join('~')}`);
  for (const vid of fs.readdirSync(root)) {
    const dbf = path.join(root, vid, 'session.db');
    folders++;
    if (!fs.existsSync(dbf)) continue;
    withDb++;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-p7-'));
    for (const x of ['', '-wal']) if (fs.existsSync(dbf + x)) fs.copyFileSync(dbf + x, path.join(tmp, 's.db' + x));
    let db; try { db = new DatabaseSync(path.join(tmp, 's.db')); } catch { continue; }
    const found = new Set();
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
      const cols = db.prepare(`PRAGMA table_info("${name}")`).all().map((c) => `${c.name}:${c.type || '?'}`);
      let n = '?'; try { n = db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get().n; } catch {}
      const sk = `${name}(${cols.join(', ')})`;
      schemas[sk] = (schemas[sk] ?? 0) + 1;
      for (const c of cols.map((x) => x.split(':')[0])) {
        let rows = []; try { rows = db.prepare(`SELECT CAST("${c}" AS TEXT) v FROM "${name}" LIMIT 5000`).all(); } catch {}
        for (const r of rows) for (const m of String(r.v ?? '').match(UUID) ?? []) {
          const id = m.toLowerCase();
          if (!cli.has(id)) continue;
          found.add(id);
          let at = `${name}.${c}`;
          try { const o = JSON.parse(String(r.v)); const ps = []; const w = (x, q) => { if (typeof x === 'string') { if (x.toLowerCase().includes(id)) ps.push(q); } else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) w(y, Array.isArray(x) ? q + '[]' : q + '.' + k); }; w(o, '$'); if (ps.length) at += ' ' + [...new Set(ps)].join(','); } catch {}
          where[at] = (where[at] ?? 0) + 1;
        }
      }
    }
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    if (found.size > 1) multi++;
    for (const id of found) if (!linked.has(id)) linked.set(id, vid.toLowerCase());
  }
}
console.log(`chat folders: ${folders}; with session.db: ${withDb}; linking more than one CLI session: ${multi}`);
console.log(`CLI sessions linked: ${linked.size} of ${cli.size}; of those with a VS Code title: ${[...linked.values()].filter((v) => titled.has(v)).length}`);
console.log('session.db tables (count of DBs):');
for (const [k, n] of Object.entries(schemas).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${n}  ${k}`);
console.log('where the CLI id is:');
for (const [k, n] of Object.entries(where).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${n}  ${k}`);
