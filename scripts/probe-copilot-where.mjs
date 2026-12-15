// Read-only probe: where does this machine keep recent chat sessions? Lists folders (hashes/ids masked) that
// contain files modified in the last N days, plus chat-related keys in VS Code's state databases (key names
// and value sizes only). No chat content is printed. Usage: node probe-copilot-where.mjs [days=25]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const days = Number(process.argv[2] || 25);
const since = Date.now() - days * 86_400_000;
const home = os.homedir();
const base = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));
const mask = (p) => p.replace(home, '~').replace(/[0-9a-f]{32}/gi, '<hash>').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>');
const SKIP = /^(CachedData|CachedExtensionVSIXs|CachedProfilesData|Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|Crashpad|logs|History|Service Worker|WebStorage|blob_storage|Shared Dictionary|clp|CachedConfigurations|node_modules|\.git|extensions|danieleciattaglia\.chattrail)$/;
const groups = new Map();
function walk(dir, depth) {
  if (depth < 0) return;
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.test(e.name)) walk(p, depth - 1); continue; }
    let st; try { st = fs.statSync(p); } catch { continue; }
    if (st.mtimeMs < since || st.size < 2000) continue;
    const key = mask(path.join(path.dirname(p), '*' + path.extname(p)));
    const g = groups.get(key) ?? { n: 0, bytes: 0, newest: 0 };
    g.n++; g.bytes += st.size; g.newest = Math.max(g.newest, st.mtimeMs);
    groups.set(key, g);
  }
}
const roots = [];
for (const flavor of ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf']) roots.push(path.join(base, flavor, 'User'));
roots.push(path.join(home, '.copilot'), path.join(home, '.vscode'), path.join(home, '.vscode-insiders'), path.join(home, '.config', 'github-copilot'));
for (const r of roots) if (fs.existsSync(r)) walk(r, 7);
const rows = [...groups.entries()].sort((a, b) => b[1].newest - a[1].newest);
console.log(`# Folders with files changed in the last ${days} days (count, size, newest)`);
for (const [k, g] of rows.slice(0, 60)) console.log(`${String(g.n).padStart(5)}  ${(g.bytes / 1e6).toFixed(1).padStart(8)} MB  ${new Date(g.newest).toISOString().slice(0, 10)}  ${k}`);
// chat-related keys in state.vscdb (needs Node 22.5+; the DB is copied first, never opened in place)
let sqlite; try { sqlite = await import('node:sqlite'); } catch { console.log('\n(node:sqlite not available: state DB keys skipped)'); }
if (sqlite) {
  console.log('\n# Chat-related keys in state.vscdb (key, value size)');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
  for (const r of roots.slice(0, 5)) {
    const dbs = [path.join(r, 'globalStorage', 'state.vscdb')];
    try { for (const h of fs.readdirSync(path.join(r, 'workspaceStorage'))) dbs.push(path.join(r, 'workspaceStorage', h, 'state.vscdb')); } catch {}
    const seen = new Map();
    for (const db of dbs) {
      try {
        if (fs.statSync(db).mtimeMs < since) continue;
        const c = path.join(tmp, 'x.vscdb'); fs.copyFileSync(db, c);
        const d = new sqlite.DatabaseSync(c, { readOnly: true });
        for (const row of d.prepare("SELECT key, length(value) AS n FROM ItemTable WHERE key LIKE '%chat%' OR key LIKE '%copilot%' OR key LIKE '%session%'").all()) {
          const k = mask(db).replace(/state\.vscdb$/, '') + ' :: ' + row.key;
          const kk = k.replace(/workspaceStorage\/<hash>\//, 'workspaceStorage/*/');
          const s = seen.get(kk) ?? { n: 0, max: 0 }; s.n++; s.max = Math.max(s.max, row.n); seen.set(kk, s);
        }
        d.close();
      } catch {}
    }
    for (const [k, s] of [...seen.entries()].sort((a, b) => b[1].max - a[1].max).slice(0, 40)) console.log(`${String(s.n).padStart(4)} db  max ${String(s.max).padStart(9)} B  ${k}`);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
