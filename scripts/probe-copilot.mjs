// Read-only probe for Copilot Chat session files: prints date, size, longest line and type for the
// 15 most recent files. No chat content is printed. Usage: node probe-copilot.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const home = os.homedir();
const base = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));
const files = [];
for (const flavor of ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf']) {
  const user = path.join(base, flavor, 'User');
  const dirs = [path.join(user, 'globalStorage', 'emptyWindowChatSessions')];
  try { for (const h of fs.readdirSync(path.join(user, 'workspaceStorage'))) dirs.push(path.join(user, 'workspaceStorage', h, 'chatSessions')); } catch {}
  for (const d of dirs) { try { for (const f of fs.readdirSync(d)) if (/\.jsonl?$/.test(f)) { const p = path.join(d, f); files.push({ p, flavor, st: fs.statSync(p) }); } } catch {} }
}
files.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
console.log(`Copilot chat files: ${files.length}`);
for (const { p, flavor, st } of files.slice(0, 15)) {
  const longest = Math.max(...fs.readFileSync(p, 'utf8').split('\n').map((l) => l.length));
  console.log(`${new Date(st.mtimeMs).toISOString().slice(0, 10)}  ${flavor.padEnd(14)} ${path.extname(p).padEnd(6)} size=${String(st.size).padStart(9)}  longestLine=${String(longest).padStart(9)}${longest > 1_000_000 ? '  <-- over 1,000,000' : ''}`);
}
