#!/usr/bin/env node
// Dry run of ChatTrail's Copilot CLI ↔ VS Code title matching (same rules as src/adapters/vscodeChatTitles.ts).
// Counts only: no titles, no chat text. Usage: node probe-copilot-titles4.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { DatabaseSync } = await import('node:sqlite');
const home = os.homedir();
const ss = path.join(home, '.copilot', 'session-state');
const TIME_MATCH_MS = 5000;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const idOf = (uri) => (/^agent-host-copilotcli:\/+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(uri) ?? [])[1]?.toLowerCase();

// VS Code chats
const chats = new Map();
const put = (id, c) => { const p = chats.get(id); if (!p || (c.fromIndex && !p.fromIndex)) chats.set(id, { ...c, created: c.created ?? p?.created }); else if (p.created === undefined) p.created = c.created; };
const base = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));
for (const flavor of ['Code', 'Code - Insiders']) {
  const wsDir = path.join(base, flavor, 'User', 'workspaceStorage');
  if (!fs.existsSync(wsDir)) continue;
  for (const w of fs.readdirSync(wsDir)) {
    const f = path.join(wsDir, w, 'state.vscdb');
    if (!fs.existsSync(f)) continue;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-probe4-'));
    fs.copyFileSync(f, path.join(tmp, 's.db'));
    if (fs.existsSync(f + '-wal')) fs.copyFileSync(f + '-wal', path.join(tmp, 's.db-wal'));
    const db = new DatabaseSync(path.join(tmp, 's.db'));
    const get = (k) => { const r = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(k); return r ? JSON.parse(typeof r.value === 'string' ? r.value : Buffer.from(r.value).toString('utf8')) : undefined; };
    for (const [k, e] of Object.entries(get('chat.ChatSessionStore.index')?.entries ?? {})) { const id = idOf(k); if (id && typeof e.title === 'string' && e.title.trim()) put(id, { created: e.timing?.created || undefined, fromIndex: true }); }
    const cache = get('agentSessions.model.cache');
    for (const e of Array.isArray(cache) ? cache : []) { const id = typeof e.resource === 'string' && idOf(e.resource); if (id && typeof e.label === 'string' && e.label.trim()) put(id, { created: e.timing?.created || undefined, fromIndex: false }); }
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Copilot CLI sessions: created time + VS Code ids mentioned by main-thread prompts
const rows = [];
const segBefore = {};
for (const d of (fs.existsSync(ss) ? fs.readdirSync(ss) : []).filter((x) => !x.startsWith('.'))) {
  const p = path.join(ss, d, 'events.jsonl');
  if (!fs.existsSync(p)) continue;
  const refs = {};
  let created;
  const users = [];
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!line.includes('"session.start"') && !line.includes('"user.message"')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.type === 'session.start') created ??= Date.parse(o.data?.startTime ?? o.timestamp);
    if (o.type === 'user.message') users.push(o);
  }
  const mainOnly = users.some((e) => !e.agentId);
  for (const o of users) {
    if (mainOnly && o.agentId) continue;
    const blob = [typeof o.data?.transformedContent === 'string' ? o.data.transformedContent : '', ...(Array.isArray(o.data?.attachments) ? o.data.attachments.map((a) => a?.path ?? '') : [])].join('\n');
    for (const id of new Set((blob.match(UUID) ?? []).map((x) => x.toLowerCase()))) {
      if (id === d.toLowerCase()) continue;
      refs[id] = (refs[id] ?? 0) + 1;
      if (chats.has(id)) for (const m of blob.matchAll(new RegExp(`([^/\\\\\\s]+)[/\\\\]${id}`, 'gi'))) { const s = /^[\w.-]{1,40}$/.test(m[1]) ? m[1] : '(other)'; segBefore[s] = (segBefore[s] ?? 0) + 1; }
    }
  }
  rows.push({ id: d, created, refs });
}

// same rules as matchHostTitles
const byChat = new Map();
for (const r of rows) {
  const c = Object.entries(r.refs).filter(([id]) => chats.has(id)).sort((a, b) => b[1] - a[1]);
  if (!c.length || (c[1] && c[1][1] === c[0][1])) continue;
  const prev = byChat.get(c[0][0]);
  if (!prev || c[0][1] > prev.n) byChat.set(c[0][0], { row: r.id, n: c[0][1], tie: false });
  else if (c[0][1] === prev.n) prev.tie = true;
}
const content = new Map();
for (const [chat, m] of byChat) if (!m.tie) content.set(m.row, chat);
const near = (t, c) => c.created !== undefined && Math.abs(t - c.created) <= TIME_MATCH_MS;
const timeMatch = (r, exclude) => {
  if (!(r.created > 0)) return undefined;
  const cs = [...chats].filter(([id, c]) => !exclude.has(id) && near(r.created, c));
  if (cs.length !== 1) return undefined;
  if (rows.filter((o) => o.created > 0 && near(o.created, cs[0][1])).length !== 1) return undefined;
  return cs[0][0];
};
const used = new Set(content.values());
let byTime = 0, agree = 0, disagree = 0, both = 0;
for (const r of rows) {
  const t = timeMatch(r, new Set());
  if (content.has(r.id)) { if (t) { both++; t === content.get(r.id) ? agree++ : disagree++; } }
  else if (timeMatch(r, used)) byTime++;
}
const noRefs = rows.filter((r) => !Object.keys(r.refs).some((id) => chats.has(id))).length;
console.log(`Copilot CLI sessions: ${rows.length}; VS Code agent-host chats with a title: ${chats.size}`);
console.log(`matched by the id in their prompts: ${content.size}; then by creation time: ${byTime}; total with a title: ${content.size + byTime}`);
console.log(`sessions whose prompts mention no known chat: ${noRefs}; ties/ambiguous by content: ${[...byChat.values()].filter((m) => m.tie).length}`);
console.log(`cross-check where both methods apply: ${both} (agree ${agree}, disagree ${disagree})`);
console.log(`path folder right before the id: ${JSON.stringify(segBefore)}`);
