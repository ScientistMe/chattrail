#!/usr/bin/env node
// Where is the agentSessionData folder that VS Code mentions to the agent? Path templates (home → ~, ids → <uuid>) and
// whether they exist on disk, plus what is inside (file-name shapes, whether a Copilot CLI id appears). No chat text.
// Usage: node probe-copilot-titles6.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = os.homedir();
const ss = path.join(home, '.copilot', 'session-state');
const cli = new Set((fs.existsSync(ss) ? fs.readdirSync(ss) : []).filter((d) => !d.startsWith('.')).map((d) => d.toLowerCase()));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const gen = (p) => p.split(home).join('~').replace(UUID, '<uuid>').replace(/[0-9a-f]{32}/g, '<hash>');
const templates = {};
const dirs = new Map(); // agentSessionData/<id> dir -> cli session that mentioned it
for (const d of cli) {
  const p = path.join(ss, d, 'events.jsonl');
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!line.includes('agentSessionData')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.type !== 'user.message') continue;
    const blob = [o.data?.transformedContent ?? '', ...(o.data?.attachments ?? []).map((a) => a?.path ?? '')].join('\n');
    for (const m of blob.matchAll(/((?:[A-Za-z]:)?[\/\\][^\s"'<>`]*?agentSessionData)[\/\\]([0-9a-f-]{36})/gi)) {
      const t = gen(m[1]);
      templates[t] = (templates[t] ?? 0) + 1;
      dirs.set(path.join(m[1], m[2]), d);
    }
  }
}
console.log('agentSessionData path templates (count):');
for (const [t, n] of Object.entries(templates).sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`  ${n}  ${t}`);
let exist = 0, withCli = 0, self = 0;
const shapes = {};
for (const [dir, owner] of dirs) {
  if (!fs.existsSync(dir)) continue;
  exist++;
  let hit = false, own = false;
  const walk = (x, depth) => {
    for (const e of fs.readdirSync(x, { withFileTypes: true })) {
      const p = path.join(x, e.name);
      const rel = path.relative(dir, p).replace(UUID, '<uuid>').replace(/\d+/g, '<n>');
      shapes[rel] = (shapes[rel] ?? 0) + 1;
      const ids = new Set((e.name.match(UUID) ?? []).map((s) => s.toLowerCase()));
      if (e.isDirectory()) { if (depth < 3) walk(p, depth + 1); }
      else if (fs.statSync(p).size < 20 * 1024 * 1024) for (const s of fs.readFileSync(p, 'utf8').match(UUID) ?? []) ids.add(s.toLowerCase());
      for (const s of ids) if (cli.has(s)) { hit = true; if (s === owner) own = true; }
    }
  };
  try { walk(dir, 0); } catch {}
  if (hit) withCli++;
  if (own) self++;
}
console.log(`\nchat folders mentioned: ${dirs.size}; existing on disk: ${exist}; containing a CLI session id: ${withCli}; containing the id of the session that mentioned it: ${self}`);
console.log('content shapes (count):');
for (const [k, n] of Object.entries(shapes).sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${n}  ${k}`);
