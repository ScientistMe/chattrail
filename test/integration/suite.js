// Runs inside VS Code (extension host). Plain JS + node:assert to avoid a second test framework.
// Exercises every user-facing feature through the real commands and checks BOTH the stored
// metadata and what the Sessions tree actually renders (labels, groups, folders, messages).
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what, ms = 10000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${what} (last: ${last})`);
}
const exec = (cmd, ...args) => vscode.commands.executeCommand(cmd, ...args);

exports.run = async function run() {
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'chattrail');
  assert.ok(ext, 'extension found');
  const t0 = Date.now();
  const api = await ext.activate();
  console.log('[it] activated in', Date.now() - t0, 'ms');
  assert.strictEqual(api.apiVersion, 1);
  assert.ok(api._test, 'test hook exposed (CHATTRAIL_TEST=1)');
  const { tree, view, meta, store, searchPanel } = api._test;

  // ---- tree helpers: what the user sees ----
  const item = (n) => tree.getTreeItem(n);
  const label = (n) => {
    const l = item(n).label;
    return typeof l === 'string' ? l : l.label;
  };
  const roots = () => tree.getChildren();
  const rootLabels = () => roots().map(label);
  const findRoot = (l) => roots().find((n) => label(n) === l);
  const kids = (n) => tree.getChildren(n);
  const sessionIdsUnder = (n) => kids(n).filter((x) => x.type === 'session').map((x) => x.row.id);
  const allTreeIds = () => {
    const ids = new Set();
    const walk = (n, depth) => {
      for (const c of tree.getChildren(n)) {
        if (c.type === 'session') ids.add(c.row.id);
        else if (depth < 6) walk(c, depth + 1);
      }
    };
    walk(undefined, 0);
    return ids;
  };
  const sessionItemIn = (n, id) => kids(n).find((x) => x.type === 'session' && x.row.id === id);

  const failures = [];
  const only = process.env.IT_ONLY ? new RegExp(process.env.IT_ONLY) : undefined; // quick loop while developing
  const step = async (name, fn) => {
    if (only && !only.test(name) && !/^fixtures indexed/.test(name)) return;
    try {
      await fn();
      console.log('[it] ✓', name);
    } catch (e) {
      failures.push(name);
      console.log('[it] ✗', name, '\n', e && e.stack ? e.stack : e);
    }
    // reset view state between steps
    searchPanel.reset();
    searchPanel['apply']({ ...searchPanel.current, sort: 'updated', desc: true, group: 'date' }, false);
    tree.containsIds = undefined;
    tree.setQuery('');
    tree.setGroupBy('date');
  };

  const commands = await vscode.commands.getCommands(true);
  const pkgCmds = ext.packageJSON.contributes.commands.map((c) => c.command);
  await step('every contributed command is registered', () => {
    const missing = pkgCmds.filter((c) => !commands.includes(c));
    assert.deepStrictEqual(missing, []);
  });

  // ---- indexing ----
  const A = 'claude:11111111-aaaa-bbbb-cccc-000000000001';
  let B = '';
  const WS = 'claude:99999999-aaaa-bbbb-cccc-000000000009';
  await step('fixtures indexed from every source', async () => {
    await waitFor(() => api.getSession(A) && api.getSession(WS) && api.search('backoff').results.length, 'indexing');
    await waitFor(() => new Set(store.all().map((r) => r.source)).size >= 5, 'all sources');
    const sources = new Set(store.all().map((r) => r.source));
    for (const s of ['claude', 'codex', 'copilot', 'continue', 'cline']) assert.ok(sources.has(s), `source ${s} indexed`);
  });
  B = (store.all().find((r) => r.source === 'copilot') || {}).id;
  assert.ok(B, 'second session for multi-select tests');
  const total = store.all().length;
  console.log('[it] sessions indexed:', total);
  const codexIds = store.all().filter((r) => r.source === 'codex').map((r) => r.id);

  await step('tree shows date groups with all sessions', () => {
    assert.ok(rootLabels().length > 0, 'root not empty');
    assert.strictEqual(allTreeIds().size, total);
  });

  // ---- favorites (FR-SES-030) ----
  await step('favorite: toggle on → ★ label, Favorites group, fav context', async () => {
    await exec('chattrail.toggleFavorite', A);
    assert.strictEqual(meta.get(A).favorite, true);
    const fav = findRoot('Favorites');
    assert.ok(fav, 'Favorites group visible: ' + rootLabels().join(', '));
    assert.deepStrictEqual(sessionIdsUnder(fav), [A]);
    const it = item(sessionItemIn(fav, A));
    assert.ok(String(it.label).startsWith('★ '), 'star in label: ' + it.label);
    assert.ok(/;fav/.test(it.contextValue), 'fav context for the filled-star inline button');
  });
  await step('favorite: unfavorite → group disappears', async () => {
    await exec('chattrail.unfavorite', A);
    assert.strictEqual(meta.get(A).favorite, false);
    assert.ok(!findRoot('Favorites'), 'Favorites group gone');
    await exec('chattrail.toggleFavorite', A);
    await exec('chattrail.toggleFavorite', A);
    assert.strictEqual(meta.get(A).favorite, false, 'toggle twice = off');
  });
  await step('favorite: multi-selection', async () => {
    const nodes = [A, B].map((id) => ({ type: 'session', row: store.get ? store.get(id) : store.all().find((r) => r.id === id), parentKey: 'x' }));
    await exec('chattrail.toggleFavorite', nodes[0], nodes);
    assert.ok(meta.get(A).favorite && meta.get(B).favorite);
    assert.deepStrictEqual(new Set(sessionIdsUnder(findRoot('Favorites'))), new Set([A, B]));
    await exec('chattrail.toggleFavorite', nodes[0], nodes);
    assert.ok(!meta.get(A).favorite && !meta.get(B).favorite);
  });

  // ---- pin (FR-SES-012) ----
  await step('pin: Pinned group on top; pinned favorite not duplicated', async () => {
    await exec('chattrail.togglePin', A);
    await exec('chattrail.toggleFavorite', A);
    assert.strictEqual(rootLabels()[0], 'Pinned');
    assert.deepStrictEqual(sessionIdsUnder(findRoot('Pinned')), [A]);
    assert.ok(!findRoot('Favorites'), 'pinned favorite shown once (in Pinned)');
    await exec('chattrail.togglePin', A);
    await exec('chattrail.toggleFavorite', A);
    assert.ok(!findRoot('Pinned'));
  });

  // ---- status / color ----
  await step('status: resolved → ✓ label and status grouping', async () => {
    await exec('chattrail.setStatus', A, undefined, 'resolved');
    assert.strictEqual(meta.get(A).status, 'resolved');
    tree.setGroupBy('status');
    const g = findRoot('Resolved');
    assert.ok(g, 'Resolved group: ' + rootLabels().join(', '));
    assert.deepStrictEqual(sessionIdsUnder(g), [A]);
    assert.ok(String(item(sessionItemIn(g, A)).label).startsWith('✓ '));
    await exec('chattrail.setStatus', A, undefined, 'open');
  });
  await step('color label', async () => {
    await exec('chattrail.setColor', A, undefined, 'red');
    assert.strictEqual(meta.get(A).color, 'red');
    await exec('chattrail.setColor', A, undefined, '(none)');
    assert.strictEqual(meta.get(A).color, undefined);
  });

  // ---- tags (FR-SES-050..053) ----
  await step('tags: add normalized, shown in description, group by tag, filter by tag', async () => {
    await exec('chattrail.addTag', A, undefined, ['Auth', 'area:API', 'auth']);
    assert.deepStrictEqual(meta.get(A).tags.slice().sort(), ['area:api', 'auth']);
    assert.ok(String(item(roots().flatMap(kids).find((n) => n.type === 'session' && n.row.id === A)).description).includes('#auth'));
    tree.setGroupBy('tag');
    assert.deepStrictEqual(sessionIdsUnder(findRoot('#auth')), [A]);
    await exec('chattrail.quickFilter', 'tag:auth');
    assert.deepStrictEqual([...allTreeIds()], [A]);
    await exec('chattrail.clearFilters');
    assert.strictEqual(allTreeIds().size, total);
  });
  await step('tags: rename/delete via service, remove via command', async () => {
    meta.renameTag('auth', 'security');
    assert.ok(meta.get(A).tags.includes('security') && !meta.get(A).tags.includes('auth'));
    await exec('chattrail.removeTag', A, undefined, ['security', 'area:api']);
    assert.deepStrictEqual(meta.get(A).tags, []);
  });

  // ---- folders (FR-SES-040..044) ----
  let acme;
  await step('folders: create nested path → visible under "Folders" in default grouping', async () => {
    await exec('chattrail.createFolder', undefined, 'Clients/ACME');
    const clients = meta.getFolders().find((f) => f.name === 'Clients' && !f.parentId);
    acme = meta.getFolders().find((f) => f.name === 'ACME');
    assert.ok(clients && acme && acme.parentId === clients.id, 'nested folders created');
    const root = findRoot('Folders');
    assert.ok(root, 'Folders node visible: ' + rootLabels().join(', '));
    const top = kids(root);
    assert.deepStrictEqual(top.map(label), ['Clients']);
    assert.deepStrictEqual(kids(top[0]).map(label), ['ACME']);
    assert.strictEqual(item(root).contextValue, 'foldersRoot');
    assert.strictEqual(item(top[0]).contextValue, 'folder');
  });
  await step('folders: move sessions, counts, subfolder, rename', async () => {
    await exec('chattrail.moveToFolder', A, undefined, 'Clients/ACME');
    await exec('chattrail.moveToFolder', B, undefined, 'Clients/ACME');
    assert.deepStrictEqual(meta.get(A).folderIds, [acme.id]);
    const clientsNode = kids(findRoot('Folders'))[0];
    const acmeNode = kids(clientsNode).find((n) => n.type === 'folder');
    assert.deepStrictEqual(new Set(sessionIdsUnder(acmeNode)), new Set([A, B]));
    assert.strictEqual(item(acmeNode).description, '2');
    assert.strictEqual(item(clientsNode).description, '2', 'parent folder counts sessions in subfolders');
    assert.strictEqual(item(findRoot('Folders')).description, '2', 'Folders root counts filed sessions');
    await exec('chattrail.createFolder', acmeNode, 'Login');
    const login = meta.getFolders().find((f) => f.name === 'Login');
    assert.strictEqual(login.parentId, acme.id);
    assert.ok(kids(acmeNode).some((n) => n.type === 'folder' && label(n) === 'Login'), 'subfolder shown');
    await exec('chattrail.renameFolder', acmeNode, 'Acme Corp');
    assert.ok(kids(kids(findRoot('Folders'))[0]).some((n) => label(n) === 'Acme Corp'));
    assert.strictEqual(meta.folderPath(login.id), 'Clients/Acme Corp/Login');
  });
  await step('folders: group by folder shows folders + (no folder)', () => {
    tree.setGroupBy('folder');
    const labels = rootLabels();
    assert.ok(labels.includes('Clients') && labels.includes('(no folder)'), labels.join(', '));
    const loose = findRoot('(no folder)');
    assert.strictEqual(sessionIdsUnder(loose).length, Math.min(total - 2, 50));
  });
  await step('folders: filter by folder name', async () => {
    await exec('chattrail.quickFilter', 'folder:acme');
    assert.deepStrictEqual(new Set(allTreeIds()), new Set([A, B]));
  });
  await step('folders: remove from folder, delete folder keeps sessions', async () => {
    await exec('chattrail.moveToFolder', B, undefined, null);
    assert.deepStrictEqual(meta.get(B).folderIds, []);
    const clientsNode = kids(findRoot('Folders'))[0];
    await exec('chattrail.deleteFolder', clientsNode, true);
    assert.ok(!meta.getFolders().some((f) => f.name === 'Clients' || f.name === 'Login'), 'folder subtree deleted');
    assert.deepStrictEqual(meta.get(A).folderIds, [], 'sessions unlinked');
    assert.ok(api.getSession(A), 'session never deleted');
    assert.ok(!findRoot('Folders'), 'Folders node hidden when empty');
  });

  // ---- smart folders (FR-SES-022) ----
  await step('smart folder from current filter', async () => {
    await exec('chattrail.quickFilter', 'source:codex');
    assert.deepStrictEqual(new Set(allTreeIds()), new Set(codexIds));
    await exec('chattrail.saveSmartFolder', 'Codex only');
    await exec('chattrail.clearFilters');
    const sf = kids(findRoot('Folders')).find((n) => label(n) === 'Codex only');
    assert.ok(sf, 'smart folder visible');
    assert.strictEqual(item(sf).contextValue, 'smartFolder');
    assert.deepStrictEqual(new Set(sessionIdsUnder(sf)), new Set(codexIds));
    await exec('chattrail.deleteFolder', sf, true);
  });

  // ---- description, title, links, hide ----
  await step('rename session → tree label; empty resets', async () => {
    await exec('chattrail.rename', A, 'My retry work');
    assert.ok(roots().flatMap(kids).some((n) => n.type === 'session' && label(n) === 'My retry work'));
    await exec('chattrail.rename', A, '');
    assert.strictEqual(meta.get(A).customTitle, undefined);
  });
  await step('description is searchable', async () => {
    await exec('chattrail.editDescription', A, 'Note about **zebrafish** experiments');
    assert.ok(meta.get(A).description.includes('zebrafish'));
    await exec('chattrail.quickFilter', 'zebrafish');
    assert.deepStrictEqual([...allTreeIds()], [A]);
  });
  await step('link sessions (bidirectional)', async () => {
    await exec('chattrail.linkSession', A, B, 'follow-up');
    assert.ok(meta.get(A).links.some((l) => l.sessionId === B), 'A→B');
    const back = meta.get(B).links.some((l) => l.sessionId === A) || (meta.backlinks && meta.backlinks(B).includes(A));
    assert.ok(back, 'B knows about A');
  });
  await step('hide / unhide', async () => {
    await exec('chattrail.hideSession', B);
    assert.ok(!allTreeIds().has(B), 'hidden from tree');
    await exec('chattrail.quickFilter', 'is:hidden');
    assert.ok(allTreeIds().has(B), 'is:hidden shows it');
    await exec('chattrail.unhideSession', B);
    assert.ok(!allTreeIds().has(B), 'no longer matches is:hidden');
    await exec('chattrail.clearFilters');
    assert.ok(allTreeIds().has(B), 'visible again');
  });

  // ---- filters / grouping ----
  await step('full-text "contains" filter', async () => {
    await exec('chattrail.filterContains', 'backoff');
    assert.ok(allTreeIds().has(A) && allTreeIds().size < total);
  });
  await step('group by every mode renders without errors', () => {
    for (const g of ['date', 'source', 'workspace', 'branch', 'workItem', 'tag', 'folder', 'status', 'none']) {
      tree.setGroupBy(g);
      const ids = allTreeIds();
      assert.ok(ids.size > 0, `groupBy ${g} not empty`);
      for (const n of roots()) item(n); // must not throw
    }
    tree.setGroupBy('source');
    assert.ok(rootLabels().includes('Claude Code') || rootLabels().some((l) => /claude/i.test(l)), rootLabels().join(', '));
  });

  // ---- workspace scope + message ----
  await step('scope=workspace: only this workspace, explanatory message, curated sections still visible', async () => {
    await exec('chattrail.toggleFavorite', A, undefined, true);
    await vscode.workspace.getConfiguration('chattrail').update('scope', 'workspace', vscode.ConfigurationTarget.Global);
    await waitFor(() => !allTreeIds().has(B), 'scope applied');
    const ids = allTreeIds();
    assert.ok(ids.has(WS), 'workspace session visible');
    assert.ok(ids.has(A), 'favorite visible across workspaces');
    rootLabels();
    assert.ok(view.message && /Showing \d+ of \d+/.test(view.message), 'scope message: ' + view.message);
    await exec('chattrail.toggleScope');
    await waitFor(() => allTreeIds().size === total, 'scope all');
    rootLabels();
    assert.ok(!view.message, 'no message in scope=all: ' + view.message);
    await exec('chattrail.toggleFavorite', A, undefined, false);
  });

  await step('detect sources reports folders, counts and view visibility', async () => {
    await exec('chattrail.detectSources');
    const doc = await waitFor(() => vscode.window.activeTextEditor && /detected sources/.test(vscode.window.activeTextEditor.document.getText()) && vscode.window.activeTextEditor.document, 'diagnostics doc');
    const text = doc.getText();
    assert.ok(/Sessions in the index: \d+/.test(text), text);
    assert.ok(/✓ `[^`]+projects` — \d+ files, newest modified \d{4}-\d\d-\d\d/.test(text), text);
    assert.ok(/Indexed sessions: [1-9]\d*, most recent activity \d{4}/.test(text), text);
    await exec('workbench.action.closeActiveEditor');
  });

  // ---- export / import ----
  await step('export markdown opens a document', async () => {
    await exec('chattrail.exportMarkdown', A);
    const doc = await waitFor(() => vscode.window.activeTextEditor && vscode.window.activeTextEditor.document, 'markdown editor');
    assert.strictEqual(doc.languageId, 'markdown');
    assert.ok(doc.getText().includes('backoff'));
    await exec('workbench.action.closeActiveEditor');
  });
  await step('metadata export → change → import (replace) restores', async () => {
    await exec('chattrail.addTag', A, undefined, ['keepme']);
    const file = path.join(process.env.CHATTRAIL_HOME, 'meta-export.json');
    await exec('chattrail.exportMetadata', file);
    assert.ok(fs.existsSync(file));
    await exec('chattrail.removeTag', A, undefined, ['keepme']);
    assert.ok(!meta.get(A).tags.includes('keepme'));
    await exec('chattrail.importMetadata', file, 'replace');
    assert.ok(meta.get(A).tags.includes('keepme'), 'restored by import');
  });
  await step('metadata JSON mirror written to data dir', async () => {
    meta.flush && meta.flush();
    const dataDir = path.join(process.env.CHATTRAIL_HOME, 'data');
    const mirror = await waitFor(() => fs.existsSync(path.join(dataDir, 'metadata.json')) && fs.readFileSync(path.join(dataDir, 'metadata.json'), 'utf8'), 'mirror', 5000);
    assert.ok(mirror.includes('keepme'));
  });

  // ---- other window writes the DB (multi-window sync) ----
  await step('change made by another window shows up here', async () => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(process.env.CHATTRAIL_HOME, 'data', 'cache.db'));
    const row = db.prepare('SELECT json FROM metadata WHERE session_id = ?').get(A);
    const m = JSON.parse(row.json);
    m.tags = [...m.tags, 'fromotherwindow'];
    db.prepare('UPDATE metadata SET json = ?, updated_at = ? WHERE session_id = ?').run(JSON.stringify(m), new Date().toISOString(), A);
    db.close();
    await waitFor(() => meta.get(A).tags.includes('fromotherwindow'), 'sync from DB', 6000);
  });

  // ---- sidebar search & filter panel (B2/B3/B4) ----
  const sessionNodes = () => {
    const out = [];
    const walk = (n, depth) => {
      for (const c of tree.getChildren(n)) {
        if (c.type === 'session') out.push(c);
        else if (c.type !== 'hit' && depth < 6) walk(c, depth + 1);
      }
    };
    walk(undefined, 0);
    return out;
  };
  await step('search panel view is contributed and focusable', async () => {
    const views = ext.packageJSON.contributes.views.chattrail.map((v) => v.id);
    assert.deepStrictEqual(views, ['chattrail.searchPanel', 'chattrail.sessions']);
    await exec('chattrail.search');
  });
  await step('live search: partial word filters the list and nests matching lines', () => {
    searchPanel.setText('backo');
    const ids = allTreeIds();
    assert.ok(ids.has(A), 'session with "backoff" shown');
    assert.ok(ids.size < store.all().length, `sessions without matches hidden (${ids.size}/${store.all().length})`);
    const node = sessionNodes().find((n) => n.row.id === A);
    const it = item(node);
    assert.strictEqual(it.collapsibleState, vscode.TreeItemCollapsibleState.Expanded, 'expanded to show matches');
    assert.ok(it.id.endsWith(':q:backo'), 'search-specific id so VS Code does not reuse a remembered collapsed state: ' + it.id);
    assert.ok(/match/.test(String(it.description)), 'match count in description: ' + it.description);
    const hits = kids(node);
    assert.ok(hits.length > 0 && hits.every((h) => h.type === 'hit'), 'children are matching lines');
    const hi = item(hits[0]);
    assert.ok(hi.label.highlights.length > 0, 'matched word highlighted');
    assert.ok(/backoff/i.test(hi.label.label), hi.label.label);
    assert.deepStrictEqual(hi.command.arguments.slice(0, 1), [A]);
    assert.strictEqual(hi.command.arguments[2], 'backo');
  });
  await step('search looks in every workspace even when the list is scoped', async () => {
    await vscode.workspace.getConfiguration('chattrail').update('scope', 'workspace', vscode.ConfigurationTarget.Global);
    await waitFor(() => !allTreeIds().has(A), 'scoped');
    searchPanel.setText('backoff');
    assert.ok(allTreeIds().has(A), 'hit from another workspace visible');
    searchPanel.setText('');
    await vscode.workspace.getConfiguration('chattrail').update('scope', 'all', vscode.ConfigurationTarget.Global);
    await waitFor(() => allTreeIds().has(A), 'unscoped');
  });
  await step('search with no match empties the list; clearing restores it', () => {
    searchPanel.setText('zzzqqqnotthere');
    assert.strictEqual(allTreeIds().size, 0);
    assert.ok(/No sessions match/.test(view.message || ''), 'explains the empty list instead of the "no sessions yet" welcome: ' + view.message);
    const welcome = ext.packageJSON.contributes.viewsWelcome.find((w) => w.view === 'chattrail.sessions');
    assert.strictEqual(welcome.when, '!chattrail.hasSessions');
    searchPanel.setText('');
    assert.strictEqual(allTreeIds().size, store.all().length);
  });
  await step('clicking a matching line opens the reader at that turn', async () => {
    searchPanel.setText('backoff');
    const hit = kids(sessionNodes().find((n) => n.row.id === A))[0];
    const cmd = item(hit).command;
    await exec(cmd.command, ...cmd.arguments);
    await waitFor(() => {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      return tab && tab.input && tab.input.viewType && tab.input.viewType.includes('chattrail.reader');
    }, 'reader tab', 5000);
    await exec('workbench.action.closeActiveEditor');
  });
  await step('filters panel: source + favorites compose with search', () => {
    searchPanel['apply']({ ...searchPanel.current, source: 'codex' }, false);
    assert.deepStrictEqual(new Set(allTreeIds()), new Set(codexIds));
    searchPanel['apply']({ ...searchPanel.current, source: '', fav: true }, false);
    assert.deepStrictEqual([...allTreeIds()], [], 'no favorites at this point');
  });
  const isSorted = (vals, desc) => vals.every((v, i) => i === 0 || (desc ? vals[i - 1] >= v : vals[i - 1] <= v));
  await step('sort: last modified / created, ascending and descending (B4)', () => {
    for (const [sort, field] of [['updated', 'updatedAt'], ['created', 'createdAt']]) {
      for (const desc of [true, false]) {
        searchPanel['apply']({ ...searchPanel.current, sort, desc, group: 'none' }, false);
        const vals = roots().filter((n) => n.type === 'session').map((n) => n.row[field]);
        assert.ok(vals.length === store.all().length, 'flat list');
        assert.ok(isSorted(vals, desc), `${sort} ${desc ? 'desc' : 'asc'}: ${vals.join(', ')}`);
      }
    }
  });
  await step('sort by date keeps date groups in the same direction', () => {
    searchPanel['apply']({ ...searchPanel.current, sort: 'updated', desc: false, group: 'date' }, false);
    const groups = roots().filter((n) => n.type === 'group').map(label);
    const order = ['Older', 'This month', 'This week', 'Yesterday', 'Today'].filter((g) => groups.includes(g));
    assert.deepStrictEqual(groups.filter((g) => order.includes(g)), order, groups.join(', '));
  });

  // ---- live indexing of a new file ----
  await step('new session file is picked up by the watcher', async () => {
    const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', '-work-api');
    const id = '77777777-aaaa-bbbb-cccc-000000000007';
    const ts = new Date().toISOString();
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), [
      { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'Freshly written platypus question' }, uuid: 'n1', timestamp: ts, cwd: '/work/api', sessionId: id },
      { parentUuid: 'n1', isSidechain: false, type: 'assistant', message: { model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'text', text: 'Answer.' }] }, uuid: 'n2', timestamp: ts, cwd: '/work/api', sessionId: id },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n');
    await waitFor(() => api.getSession('claude:' + id), 'watcher indexing', 15000);
    await waitFor(() => allTreeIds().has('claude:' + id), 'tree refresh', 5000);
  });

  // ---- resume / reader ----
  await step('context pack copied with marker and secrets redacted', async () => {
    await exec('chattrail.copyContextPack', A);
    const clip = await vscode.env.clipboard.readText();
    assert.ok(clip.startsWith(`<!-- chattrail:resume:${A}`), 'marker');
    assert.ok(!clip.includes('sk-ant-REDACTME'), 'redacted');
  });
  await step('copy CLI resume command', async () => {
    await exec('chattrail.copyResumeCommand', A);
    const clip = await vscode.env.clipboard.readText();
    assert.ok(clip.includes('11111111-aaaa-bbbb-cccc-000000000001'), clip);
  });
  await step('reader opens in a tab', async () => {
    await exec('chattrail.openSession', A);
    await waitFor(() => {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      return tab && tab.input && tab.input.viewType && tab.input.viewType.includes('chattrail.reader');
    }, 'reader tab', 5000);
  });

  // ---- compaction ----
  await step('compact without AI stores a searchable local summary', async () => {
    await vscode.workspace.getConfiguration('chattrail').update('llm.model', 'none', vscode.ConfigurationTarget.Global);
    await exec('chattrail.compactSession', A);
    const c = await waitFor(() => meta.get(A).compact, 'compact stored');
    assert.strictEqual(c.mode, 'heuristic');
    assert.ok(c.markdown.includes('### '), c.markdown);
    assert.strictEqual(c.sourceUpdatedAt, store.get(A).updatedAt);
  });
  await step('share context: summary and pack are redacted, file is saved', async () => {
    await exec('chattrail.shareSummary', A, 'copySummary');
    const clip = await vscode.env.clipboard.readText();
    assert.ok(clip.startsWith('# '), clip.slice(0, 80));
    assert.ok(!clip.includes('sk-ant-REDACTME'), 'summary redacted');
    const file = path.join(process.env.CHATTRAIL_HOME, 'shared.md');
    await exec('chattrail.shareSummary', A, 'save', file);
    assert.ok(fs.readFileSync(file, 'utf8').startsWith('# '));
    await exec('chattrail.shareSummary', A, 'copyPack');
    const pack = await vscode.env.clipboard.readText();
    assert.ok(pack.startsWith(`<!-- chattrail:resume:${A}`), pack.slice(0, 80));
    assert.ok(!pack.includes('sk-ant-REDACTME'), 'pack redacted');
  });
  await step('continue from summary builds the pack from the summary', async () => {
    await vscode.workspace.getConfiguration('chattrail').update('resume.previewPack', 'never', vscode.ConfigurationTarget.Global);
    await vscode.env.clipboard.writeText('');
    await exec('chattrail.continueFromSummary', A, 'clipboard', 'clipboard');
    const pack = await waitFor(async () => (await vscode.env.clipboard.readText()) || undefined, 'pack in clipboard');
    const first = meta.get(A).compact.markdown.split('\n').find((l) => l.trim());
    assert.ok(pack.includes(first), 'summary in pack');
    assert.ok(!/^## Relevant commands/m.test(pack), 'no heuristic pack sections');
    await vscode.workspace.getConfiguration('chattrail').update('resume.previewPack', undefined, vscode.ConfigurationTarget.Global);
    await vscode.workspace.getConfiguration('chattrail').update('llm.model', undefined, vscode.ConfigurationTarget.Global);
  });
  await step('compress archive command runs', async () => {
    await exec('chattrail.compactArchive');
  });

  // ---- Claude: reopen, and restore a chat Claude deleted ----
  await step('claude chat deleted by the tool is restored after a confirmation and reopened', async () => {
    const cfg = vscode.workspace.getConfiguration('chattrail');
    const calls = [];
    const fake = vscode.commands.registerCommand('claude-vscode.editor.open', (...a) => void calls.push(a));
    const resume = api._test.resume;
    const sid = 'claude:99999999-aaaa-bbbb-cccc-000000000009';
    const projects = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects');
    const file = path.join(projects, process.env.CHATTRAIL_IT_WS.replace(/[^A-Za-z0-9]/g, '-'), '99999999-aaaa-bbbb-cccc-000000000009.jsonl');
    const last = () => meta.get(sid).resumeHistory.at(-1);
    try {
      await cfg.update('resume.recipes', { 'claude-ext': { requiresExtension: '' } }, vscode.ConfigurationTarget.Global);
      // no editor tab changes here, as when Claude opens in the side bar: it must still count as done
      await exec('chattrail.resume', sid);
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0][0], '99999999-aaaa-bbbb-cccc-000000000009');
      assert.ok(!calls[0].includes(null), 'null makes the real command throw: ' + JSON.stringify(calls[0]));
      assert.deepStrictEqual(calls[0][5], { programmatic: 'honor-preferred-location' });
      assert.ok(last().ok && last().strategy === 'native', JSON.stringify(last()));

      const before = fs.readFileSync(file, 'utf8');
      fs.rmSync(file);
      await api._test.indexer.reindexPath('claude', file);
      assert.ok(api._test.repo.getRow(sid).flags.isArchivedOnly, 'archived copy only');
      let asked = 0;
      resume.askRestore = async () => void asked++; // dismissed
      await exec('chattrail.resume', sid);
      assert.ok(asked === 1 && calls.length === 1 && !fs.existsSync(file), 'nothing happens without a yes');
      resume.askRestore = async (_detail, yes) => (asked++, yes);
      await exec('chattrail.resume', sid);
      assert.strictEqual(asked, 2);
      assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'identical file');
      assert.ok(!api._test.repo.getRow(sid).flags.isArchivedOnly, 'no longer archived only');
      assert.strictEqual(calls.length, 2);
      assert.ok(last().ok && last().strategy === 'native', JSON.stringify(last()));
    } finally {
      delete resume.askRestore;
      fake.dispose();
      await cfg.update('resume.recipes', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  // ---- native resume of a Copilot chat (FR-RES-001) ----
  const chatTab = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((x) => x.label === 'Synthetic regex chat');
  await step('Copilot chat: reopened by address, moved to the sidebar', async () => {
    const id = 'eeee0000-0000-4000-8000-0000000000ee';
    const dir = path.join(api._test.storageDir, 'chatSessions');
    fs.mkdirSync(dir, { recursive: true });
    const q = 'Explain this regex';
    const file = path.join(dir, `${id}.jsonl`);
    fs.writeFileSync(file, JSON.stringify({ kind: 0, v: {
      version: 3, creationDate: Date.now(), customTitle: 'Synthetic regex chat', initialLocation: 'panel', responderUsername: 'GitHub Copilot', sessionId: id,
      requests: [{ requestId: 'request_1', responseId: 'response_1', timestamp: Date.now(), message: { text: q, parts: [{ kind: 'text', text: q, range: { start: 0, endExclusive: q.length }, editorRange: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: q.length + 1 } }] },
        variableData: { variables: [] }, response: [{ value: 'It matches digits.' }], result: { metadata: {} }, modelState: { value: 1, completedAt: Date.now() }, followups: [], contentReferences: [], codeCitations: [] }],
    } }) + '\n');
    await exec('chattrail.refresh');
    const sid = 'copilot:' + id;
    const row = await waitFor(() => store.get(sid), 'chat indexed');
    const native = (r) => api._test.resume.options(r).find((o) => o.targetId === 'copilot-chat' && o.strategy === 'native');
    assert.ok(native(row) && native(row).available, 'native resume offered: ' + JSON.stringify(native(row)));
    assert.strictEqual(api._test.resume.bestOption(row).strategy, 'native');
    const cfg = vscode.workspace.getConfiguration('chattrail');
    await cfg.update('resume.copilotOpenIn', 'editor', vscode.ConfigurationTarget.Global);
    await exec('chattrail.resume', sid);
    await waitFor(chatTab, 'chat editor with the stored title');
    assert.strictEqual(meta.get(sid).resumeHistory.at(-1).ok, true);
    assert.strictEqual(meta.get(sid).resumeHistory.at(-1).strategy, 'native');
    await cfg.update('resume.copilotOpenIn', undefined, vscode.ConfigurationTarget.Global);
    await exec('chattrail.resume', sid);
    await waitFor(() => !chatTab(), 'moved to the chat view');
    await exec('chattrail.resume', sid); // already in the chat view
    await waitFor(() => meta.get(sid).resumeHistory.length === 3, 'third resume recorded');
    assert.ok(meta.get(sid).resumeHistory.every((h) => h.ok && h.strategy === 'native'), JSON.stringify(meta.get(sid).resumeHistory));
    await waitFor(() => !chatTab(), 'still in the chat view');
    // resume left by another window: only the window of that folder takes it
    const resume = api._test.resume;
    const opts = { targetId: 'copilot-chat', strategy: 'native' };
    const other = path.join(path.dirname(api._test.storageDir), 'another-window');
    resume.setPending({ sessionId: sid, opts, workspace: '/not/open/here', storageDir: other });
    await resume.runPending();
    assert.ok(resume.getPending(), 'left for the right window');
    assert.strictEqual(meta.get(sid).resumeHistory.length, 3);
    resume.setPending({ sessionId: sid, opts, workspace: process.env.CHATTRAIL_IT_WS, storageDir: api._test.storageDir });
    await resume.runPending();
    await waitFor(() => meta.get(sid).resumeHistory.length === 4, 'pending resume done');
    assert.ok(meta.get(sid).resumeHistory.at(-1).ok);
    assert.ok(!resume.getPending(), 'runs once');
  });
  await step('Copilot agent session: CLI can be switched off, unknown chats say why', async () => {
    const row = { id: 'copilot-agent:x', source: 'copilot-agent', sourceFile: '/x', flags: { isArchivedOnly: false } };
    const opts = () => api._test.resume.options(row);
    assert.ok(/no chat/.test(opts().find((o) => o.targetId === 'copilot-chat' && o.strategy === 'native').reason));
    assert.ok(opts().some((o) => o.targetId === 'copilot-cli'));
    await vscode.workspace.getConfiguration('chattrail').update('resume.disabledTargets', ['copilot-cli'], vscode.ConfigurationTarget.Global);
    assert.ok(!opts().some((o) => o.targetId === 'copilot-cli'));
    await vscode.workspace.getConfiguration('chattrail').update('resume.disabledTargets', undefined, vscode.ConfigurationTarget.Global);
  });

  // ---- dashboard and companions: the webview asks, the host answers ----
  await step('dashboard: overview figures match the library', async () => {
    const panel = await exec('chattrail.openDashboard');
    const m = await waitFor(() => panel.sent.get('overview'), 'webview asked for the overview');
    assert.strictEqual(m.pending, 0, 'facts computed for every session');
    assert.ok(m.data.totals.prompts > 0 && m.data.activity.buckets.length === 30, JSON.stringify(m.data.totals));
  });
  await step('dashboard: unfinished, recap, similar, file history', async () => {
    let p = await exec('chattrail.showUnfinished');
    assert.ok((await waitFor(() => p.sent.get('unfinished'), 'unfinished')).items);
    p = await exec('chattrail.recap', 'week');
    assert.ok((await waitFor(() => p.sent.get('recap'), 'recap')).data.sessions > 0);
    await exec('chattrail.recap', 'week', 'copy');
    assert.ok((await vscode.env.clipboard.readText()).startsWith('# This week'));
    p = await exec('chattrail.findSimilar', A);
    const sim = await waitFor(() => p.sent.get('similar'), 'similar');
    assert.ok(sim.items.every((i) => i.id !== A), 'the session itself is not listed');
    const edited = api._test.repo.allFiles()[0];
    assert.ok(edited, 'a fixture edits a file');
    p = await exec('chattrail.fileHistory', vscode.Uri.file(edited.path));
    const f = await waitFor(() => p.sent.get('file'), 'file history');
    assert.ok(f.items.some((i) => i.id === edited.sessionId), JSON.stringify(f));
  });
  await step('prompt library: save, use, count, in the metadata export', async () => {
    const id = await exec('chattrail.savePrompt', 'Review the diff for race conditions');
    await exec('chattrail.usePrompt', id, 'copy');
    assert.strictEqual(await vscode.env.clipboard.readText(), 'Review the diff for race conditions');
    assert.strictEqual(meta.getPrompts()[0].uses, 1);
    assert.strictEqual(meta.exportData().prompts.length, 1);
  });

  if (failures.length) throw new Error(`${failures.length} integration step(s) failed: ${failures.join(' | ')}`);
  console.log('[it] all integration checks passed');
};
