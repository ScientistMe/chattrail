// Dev-only: runs every adapter against the real data of this machine and prints counts (no content).
import { AdapterRegistry } from '../src/adapters/registry';
(async () => {
  const opts = { maxLineLengthChars: 1_000_000 };
  for (const a of new AdapterRegistry().all()) {
    let files = 0, sessions = 0, turns = 0, warns = 0, errs = 0, newestFile = 0, newestSession = ''; const t0 = Date.now();
    for await (const f of a.discover(opts)) {
      files++; newestFile = Math.max(newestFile, f.mtimeMs);
      try { const r = await a.parse(f, opts); sessions += r.sessions.length; warns += r.warnings.length;
        for (const s of r.sessions) { turns += s.turns.length; if (s.updatedAt > newestSession) newestSession = s.updatedAt; }
        if (process.argv[2] === a.id && r.sessions[0]) { const s = r.sessions[0]; console.log(JSON.stringify({ title: s.title.slice(0,40), ws: s.workspace?.name, models: s.models, p: s.stats.promptCount, r: s.stats.responseCount, labels: s.turns.slice(0,6).map(t=>t.label+':'+t.parts.map(p=>p.kind).join(',')), flags: s.flags, branch: s.git?.branch })); }
      } catch (e) { errs++; console.error(a.id, f.path, (e as Error).message); }
    }
    console.log(`${a.id}: files=${files} sessions=${sessions} turns=${turns} warnings=${warns} errors=${errs} newestFile=${newestFile ? new Date(newestFile).toISOString().slice(0, 10) : '-'} newestSession=${newestSession.slice(0, 10) || '-'} ${Date.now()-t0}ms`);
  }
})();
