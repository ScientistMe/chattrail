// Runs inside the demo VS Code instance (extension host). Each scene writes <name>.start / <name>.end
// marker files; record.mjs captures window frames between them. Demo data is synthetic.
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const MARK = process.env.DEMO_MARK_DIR;
const ONLY = (process.env.DEMO_SCENES || '').split(',').filter(Boolean);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = (c, ...a) => vscode.commands.executeCommand(c, ...a);
const mark = (name) => fs.writeFileSync(path.join(MARK, name), String(Date.now()));

exports.run = async function run() {
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'chattrail');
  const api = await ext.activate();
  const { tree, meta, store, searchPanel } = api._test;
  for (let i = 0, n = -1, same = 0; i < 300 && same < 15; i++) {
    same = store.all().length === n && n >= 12 ? same + 1 : 0; // the whole library is indexed
    n = store.all().length;
    await sleep(200);
  }
  const byTitle = (re) => store.all().find((r) => re.test(r.title));
  const ids = {
    rate: byTitle(/rate limiting/i)?.id,
    flaky: byTitle(/checkout e2e/i)?.id,
    oauth: byTitle(/OAuth/i)?.id,
    dark: byTitle(/dark mode/i)?.id,
    ci: byTitle(/CI takes/i)?.id,
  };
  const panel = (patch) => {
    searchPanel['apply']({ ...searchPanel.current, ...patch }, false);
    searchPanel['postInit']();
  };
  const typeText = async (text, delay = 160) => {
    for (let i = 1; i <= text.length; i++) {
      searchPanel.setText(text.slice(0, i));
      await sleep(delay);
    }
  };
  const resetAll = async () => {
    searchPanel.reset();
    panel({ sort: 'updated', desc: true, group: 'date' });
    await exec('workbench.action.closeAllEditors');
  };

  // layout: wide sidebar, nothing else open
  await exec('workbench.action.closeAuxiliaryBar');
  await exec('workbench.action.closePanel');
  await exec('workbench.view.extension.chattrail');
  await exec('chattrail.sessions.focus');
  for (let i = 0; i < Number(process.env.DEMO_WIDEN || 3); i++) await exec(process.env.DEMO_WIDEN_CMD || 'workbench.action.decreaseViewWidth');
  await resetAll();
  await sleep(2500);

  const scenes = {
    async still() {
      // static hero: live search results next to the reader opened on a hit
      await typeText('redis', 0);
      await sleep(800);
      const node = tree.getChildren().flatMap((g) => tree.getChildren(g)).find((n) => n.type === 'session' && n.row.id === ids.rate);
      const hit = node && tree.getChildren(node).find((h) => h.type === 'hit');
      if (hit) {
        const cmd = tree.getTreeItem(hit).command;
        await exec(cmd.command, ...cmd.arguments);
      }
      await sleep(2500);
      mark('still.start');
      await sleep(600);
      mark('still.end');
      await resetAll();
    },
    async search() {
      mark('search.start');
      await sleep(900);
      await typeText('rate limit');
      await sleep(1600);
      const node = tree.getChildren().flatMap((g) => tree.getChildren(g)).find((n) => n.type === 'session' && n.row.id === ids.rate);
      const hit = node && tree.getChildren(node).find((h) => h.type === 'hit');
      if (hit) {
        const cmd = tree.getTreeItem(hit).command;
        await exec(cmd.command, ...cmd.arguments);
      }
      await sleep(3500);
      mark('search.end');
      await resetAll();
    },
    async organize() {
      mark('organize.start');
      await sleep(900);
      await exec('chattrail.toggleFavorite', ids.dark, undefined, true);
      await sleep(1300);
      await exec('chattrail.addTag', ids.rate, undefined, ['api', 'security']);
      await sleep(1300);
      await exec('chattrail.setStatus', ids.flaky, undefined, 'resolved');
      await sleep(1300);
      await exec('chattrail.moveToFolder', ids.rate, undefined, 'Clients/ACME');
      await exec('chattrail.moveToFolder', ids.oauth, undefined, 'Clients/ACME');
      await sleep(1800);
      panel({ group: 'tag' });
      await sleep(2200);
      mark('organize.end');
      await resetAll();
    },
    async sort() {
      mark('sort.start');
      await sleep(900);
      panel({ group: 'none' });
      await sleep(1400);
      panel({ sort: 'created', desc: false });
      await sleep(1600);
      panel({ sort: 'created', desc: true });
      await sleep(1400);
      panel({ group: 'source' });
      await sleep(1600);
      panel({ source: 'codex' });
      await sleep(1800);
      mark('sort.end');
      await resetAll();
    },
    async reader() {
      mark('reader.start');
      await exec('chattrail.openSession', ids.oauth);
      await sleep(2500);
      await exec('chattrail.openSession', ids.oauth, 5);
      await sleep(2500);
      mark('reader.end');
      await resetAll();
    },
    async resume() {
      // a Copilot chat of this very workspace: every target, then the stored chat reopens in the Chat view
      const id = 'c0b11070-1111-4000-8000-000000000001';
      const dir = path.join(api._test.storageDir, 'chatSessions');
      fs.mkdirSync(dir, { recursive: true });
      const at = Date.now() - 20 * 60_000;
      const turns = [
        ['Our webhook handler processes the same event twice. How do I make it idempotent?', 'Store the **event id** with a unique constraint and insert it in the same transaction as the side effect:\n\n```sql\ncreate table processed_events (\n  event_id text primary key,\n  seen_at timestamptz not null default now()\n);\n```\n\nIf the insert conflicts, answer `200` and skip the work.'],
        ['And for how long should we keep the ids?', 'Longer than the retry window of the sender. If it retries for 3 days, **30 days** is a safe margin; a nightly job can delete older rows.'],
      ];
      fs.writeFileSync(path.join(dir, `${id}.jsonl`), JSON.stringify({ kind: 0, v: {
        version: 3, creationDate: at, customTitle: 'Idempotent webhook handler', initialLocation: 'panel', responderUsername: 'GitHub Copilot', sessionId: id,
        requests: turns.map(([q, a], i) => ({
          requestId: `request_${i}`, responseId: `response_${i}`, timestamp: at + i * 120_000, modelId: 'copilot/gpt-5.1',
          message: { text: q, parts: [{ kind: 'text', text: q, range: { start: 0, endExclusive: q.length }, editorRange: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: q.length + 1 } }] },
          variableData: { variables: [] }, response: [{ value: a }], result: { metadata: {} }, modelState: { value: 1, completedAt: at + i * 120_000 + 9000 }, followups: [], contentReferences: [], codeCitations: [],
        })),
      } }) + '\n');
      await exec('chattrail.refresh');
      for (let i = 0; i < 50 && !store.get('copilot:' + id); i++) await sleep(200);
      await sleep(1200);
      mark('resume.start');
      await sleep(900);
      void exec('chattrail.resumeWith', 'copilot:' + id);
      await sleep(3200);
      await exec('workbench.action.acceptSelectedQuickOpenItem');
      await sleep(5000);
      mark('resume.end');
      await exec('workbench.action.closeAuxiliaryBar');
      await resetAll();
    },
    async compact() {
      // reader without summary -> ✨ Compact -> summary box on top -> Share context menu
      await exec('chattrail.openSession', ids.rate);
      await sleep(1500);
      mark('compact.start');
      await sleep(1800);
      await exec('chattrail.compactSession', ids.rate);
      await sleep(4200);
      void exec('chattrail.shareSummary', ids.rate);
      await sleep(3200);
      await exec('workbench.action.closeQuickOpen');
      await sleep(400);
      mark('compact.end');
      await resetAll();
    },
    async dashboard() {
      await exec('workbench.action.closeSidebar');
      const p = await exec('chattrail.openDashboard');
      await sleep(400);
      p.panel.webview.html = p.panel.webview.html; // replay the entrance animation inside the recording
      mark('dashboard.start');
      await sleep(3600);
      for (const y of [520, 1040, 1560]) {
        p.panel.webview.postMessage({ type: 'demoScroll', y });
        await sleep(2300);
      }
      mark('dashboard.end');
      await exec('workbench.view.extension.chattrail');
      await resetAll();
    },
    async insights() {
      await exec('workbench.action.closeSidebar');
      const p = await exec('chattrail.showUnfinished');
      await sleep(1200);
      mark('insights.start');
      await sleep(2600);
      await exec('chattrail.recap', 'lastWeek');
      await sleep(2800);
      await exec('chattrail.findSimilar');
      await sleep(500);
      p.show('similar', { text: 'rate limiting with Redis for API clients' });
      await sleep(3000);
      await exec('chattrail.fileHistory', vscode.Uri.file('/demo/shop-api/src/middleware/rateLimit.ts'));
      await sleep(2800);
      for (const [title, text, tags, favorite] of [
        ['Security review', 'Review {{file}} as a security engineer. List each problem with its severity, the line, and the smallest fix.', ['review', 'security'], true],
        ['Tests first', 'Before changing {{module}}, write tests that describe the current behavior. Then make the change.', ['tests'], false],
        ['Explain a stack trace', 'Explain this error in plain words, then give the most likely cause and how to verify it:\n\n{{stack trace}}', ['debug'], false],
      ]) meta.savePrompt({ title, text, tags, favorite, uses: favorite ? 12 : 3 });
      await exec('chattrail.openPrompts');
      await sleep(3000);
      mark('insights.end');
      await exec('workbench.view.extension.chattrail');
      await resetAll();
    },
  };
  // layout checks, only when asked by name: Italian labels, then a narrow editor
  const checks = {
    async layout() {
      const it = JSON.parse(fs.readFileSync(path.join(ext.extensionPath, 'l10n', 'bundle.l10n.it.json'), 'utf8'));
      const p = await exec('chattrail.openDashboard');
      p.panel.webview.html = p.panel.webview.html.replace(/:"((?:[^"\\]|\\.)*)"/g, (all, s) => {
        const tr = it[JSON.parse(`"${s}"`)];
        return tr ? ':' + JSON.stringify(tr) : all;
      });
      await sleep(2500);
      mark('layout.start');
      await sleep(1500);
      for (const y of [520, 1040, 1560]) { p.panel.webview.postMessage({ type: 'demoScroll', y }); await sleep(1300); }
      await exec('workbench.action.closeSidebar');
      p.panel.webview.postMessage({ type: 'demoScroll', y: 0 });
      await sleep(1500);
      for (const v of ['unfinished', 'recap', 'similar', 'files', 'prompts']) { p.show(v, {}); await sleep(1300); }
      mark('layout.end');
    },
  };
  for (const [name, fn] of [...Object.entries(scenes), ...Object.entries(checks).filter(([n]) => ONLY.includes(n))]) if (!ONLY.length || ONLY.includes(name)) await fn();
  // cleanup metadata so a re-run starts clean
  for (const id of Object.values(ids)) if (id) meta.update(id, (m) => Object.assign(m, { favorite: false, tags: [], folderIds: [], status: 'open', compact: undefined }));
  mark('done');
};
