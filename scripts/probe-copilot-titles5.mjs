#!/usr/bin/env node
// Do VS Code's agentSessionData/<vscodeId>/ folders link a chat to its Copilot CLI session? Counts, file-name shapes only.
// Usage: node probe-copilot-titles5.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = os.homedir();
const ss = path.join(home, '.copilot', 'session-state');
const cli = new Set((fs.existsSync(ss) ? fs.readdirSync(ss) : []).filter((d) => !d.startsWith('.')).map((d) => d.toLowerCase()));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const shape = (n) => n.replace(UUID, '<uuid>').replace(/\d+/g, '<n>');
const base = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));

const roots = [];
const find = (dir, depth) => {
  let es; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of es) {
    if (!e.isDirectory()) continue;
    const p = path.join(dir, e.name);
    if (e.name === 'agentSessionData') roots.push(p);
    else if (depth < 4) find(p, depth + 1);
  }
};
for (const flavor of ['Code', 'Code - Insiders']) find(path.join(base, flavor, 'User'), 0);
console.log(`agentSessionData folders: ${roots.length}`);
for (const r of roots) console.log('  ' + path.relative(path.join(base), r).replace(/[0-9a-f]{32}/g, '<hash>'));

const names = {};
let chatDirs = 0, linked = 0, linkedByName = 0;
const where = {};
const linkedCli = new Set();
for (const r of roots) {
  for (const id of fs.readdirSync(r)) {
    const dir = path.join(r, id);
    if (!fs.statSync(dir).isDirectory()) continue;
    chatDirs++;
    let hit = false;
    const walk = (d, depth) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        const rel = shape(path.relative(dir, p));
        names[rel] = (names[rel] ?? 0) + 1;
        for (const m of e.name.match(UUID) ?? []) if (cli.has(m.toLowerCase())) { hit = true; linkedByName++; linkedCli.add(m.toLowerCase()); where[`file name ${rel}`] = (where[`file name ${rel}`] ?? 0) + 1; }
        if (e.isDirectory()) { if (depth < 3) walk(p, depth + 1); continue; }
        if (fs.statSync(p).size > 20 * 1024 * 1024) continue;
        const text = fs.readFileSync(p, 'utf8');
        for (const m of new Set((text.match(UUID) ?? []).map((x) => x.toLowerCase()))) {
          if (!cli.has(m)) continue;
          hit = true;
          linkedCli.add(m);
          let at = '(text)';
          try { const o = JSON.parse(text); const ps = []; const w = (x, q) => { if (typeof x === 'string') { if (x.toLowerCase().includes(m)) ps.push(q); } else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) w(y, Array.isArray(x) ? q + '[]' : q + '.' + k); }; w(o, '$'); at = ps.join(', ') || at; } catch {}
          where[`${rel} at ${at}`] = (where[`${rel} at ${at}`] ?? 0) + 1;
        }
      }
    };
    try { walk(dir, 0); } catch {}
    if (hit) linked++;
  }
}
console.log(`\nchat folders: ${chatDirs}; containing a Copilot CLI session id: ${linked}; distinct CLI sessions linked: ${linkedCli.size} of ${cli.size}`);
console.log('file shapes (count):');
for (const [k, n] of Object.entries(names).sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  ${n}  ${k}`);
console.log('where the CLI id appears:');
for (const [k, n] of Object.entries(where).sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${n}  ${k}`);
