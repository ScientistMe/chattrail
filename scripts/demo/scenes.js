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
  for (let i = 0; i < 150 && store.all().length < 12; i++) await sleep(100);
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
  for (let i = 0; i < Number(process.env.DEMO_WIDEN || 6); i++) await exec(process.env.DEMO_WIDEN_CMD || 'workbench.action.increaseViewWidth');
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
      mark('resume.start');
      await sleep(700);
      void exec('chattrail.resumeWith', ids.rate);
      await sleep(3500);
      await exec('workbench.action.closeQuickOpen');
      await sleep(500);
      mark('resume.end');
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
  };
  for (const [name, fn] of Object.entries(scenes)) if (!ONLY.length || ONLY.includes(name)) await fn();
  // cleanup metadata so a re-run starts clean
  for (const id of Object.values(ids)) if (id) meta.update(id, (m) => Object.assign(m, { favorite: false, tags: [], folderIds: [], status: 'open', compact: undefined }));
  mark('done');
};
