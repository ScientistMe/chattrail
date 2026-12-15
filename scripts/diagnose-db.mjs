// Read-only diagnostics of ChatTrail's own index on this machine: counts per source, date ranges, workspaces of
// Copilot sessions, parse state of ~/.copilot/session-state files. No chat content. Usage: node diagnose-db.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const home = os.homedir();
const base = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));
for (const ext of ['.vscode', '.vscode-insiders', '.cursor', '.windsurf']) {
  try { for (const n of fs.readdirSync(path.join(home, ext, 'extensions'))) if (n.startsWith('danieleciattaglia.chattrail')) console.log(`installed: ${ext}/extensions/${n}`); } catch {}
}
for (const flavor of ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf']) {
  const dir = path.join(base, flavor, 'User', 'globalStorage', 'danieleciattaglia.chattrail');
  if (!fs.existsSync(path.join(dir, 'cache.db'))) continue;
  console.log(`\n# ${flavor}: ${dir.replace(home, '~')}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-'));
  for (const f of ['cache.db', 'cache.db-wal', 'cache.db-shm']) if (fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(dir, f), path.join(tmp, f));
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(tmp, 'cache.db'), { readOnly: true });
  console.log('sessions per source (count, oldest update, newest update, archived-only):');
  for (const r of db.prepare("SELECT source, count(*) n, min(updated_at) a, max(updated_at) b, sum((flags & 4) > 0) arch FROM sessions GROUP BY source ORDER BY source").all()) console.log(`  ${r.source.padEnd(14)} ${String(r.n).padStart(5)}  ${String(r.a).slice(0, 10)} → ${String(r.b).slice(0, 10)}  archived=${r.arch}`);
  console.log('Copilot sessions per workspace name (source, workspace, count, newest):');
  for (const r of db.prepare("SELECT source, workspace_name w, count(*) n, max(updated_at) b FROM sessions WHERE source LIKE 'copilot%' GROUP BY source, workspace_name ORDER BY b DESC LIMIT 30").all()) console.log(`  ${r.source.padEnd(14)} ${String(r.w ?? '-').padEnd(40)} ${String(r.n).padStart(4)}  ${String(r.b).slice(0, 10)}`);
  const ps = db.prepare("SELECT adapter_version v, count(*) n, sum(session_ids = '[]') empty FROM parse_state WHERE source_key LIKE '%session-state%' GROUP BY adapter_version").all();
  console.log(`parse_state for ~/.copilot/session-state: ${ps.length ? ps.map((r) => `adapter v${r.v}: ${r.n} files, ${r.empty} without sessions`).join('; ') : 'none (never scanned)'}`);
  const cp = db.prepare("SELECT adapter_version v, count(*) n, sum(session_ids = '[]') empty FROM parse_state WHERE source_key LIKE '%chatSessions%' GROUP BY adapter_version").all();
  console.log(`parse_state for chatSessions: ${cp.map((r) => `adapter v${r.v}: ${r.n} files, ${r.empty} without sessions`).join('; ') || 'none'}`);
  try { console.log(`archive entries: ${Object.keys(JSON.parse(db.prepare("SELECT v FROM kv WHERE k='archive.index'").get()?.v ?? '{}')).length}`); } catch {}
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
