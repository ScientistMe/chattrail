// Command handlers — sez. 12.1.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { config } from '../core/config';
import { Logger } from '../core/logger';
import { type SessionStatus, sourceLabel } from '../core/model';
import type { Indexer } from '../indexer/indexer';
import { type MetadataExport, type MetadataService, normalizeTag } from '../services/metadataService';
import type { SearchService } from '../services/searchService';
import type { SessionStore } from '../services/sessionStore';
import type { Repository } from '../storage/repository';
import type { ResumeService } from '../resume/resumeService';
import { exportMarkdown } from '../services/exportService';
import { COLORS, relative, shortDateTime } from './format';
import { registerCompactCommands } from './compactCommands';
import { registerInsightCommands } from './insightCommands';
import { ReaderPanel } from './readerPanel';
import type { SearchPanel } from './searchPanel';
import type { GroupBy, Node, SessionsTree, SortKey } from './sessionsTree';

const t = vscode.l10n.t;
const log = new Logger('commands');

export interface Deps {
  ctx: vscode.ExtensionContext;
  repo: Repository;
  store: SessionStore;
  meta: MetadataService;
  search: SearchService;
  resume: ResumeService;
  indexer: Indexer;
  tree: SessionsTree;
  view: vscode.TreeView<Node>;
  searchPanel: SearchPanel;
  dataDir: string;
  output: vscode.OutputChannel;
  reindex: () => Promise<void>;
}

type Arg = string | Node | undefined;

export function registerCommands(d: Deps): void {
  const reg = (id: string, fn: (...a: never[]) => unknown) => d.ctx.subscriptions.push(vscode.commands.registerCommand(id, fn as (...a: unknown[]) => unknown));

  /** Resolve the sessions a command applies to: explicit id, clicked node, multi-selection (FR-SES-007). */
  const ids = (arg?: Arg, many?: readonly Node[]): string[] => {
    if (many && many.length > 1) return many.filter((n): n is Extract<Node, { type: 'session' }> => n.type === 'session').map((n) => n.row.id);
    if (typeof arg === 'string') return [arg];
    if (arg && arg.type === 'session') return [arg.row.id];
    const sel = d.view.selection.filter((n): n is Extract<Node, { type: 'session' }> => n.type === 'session');
    return sel.map((n) => n.row.id);
  };
  const one = async (arg?: Arg): Promise<string | undefined> => ids(arg)[0] ?? (await pickSession(d));
  const folderOf = (arg?: Node) => (arg && arg.type === 'folder' ? arg.folder : undefined);

  // ---------- navigation ----------
  let lastClick = { id: '', at: 0 };
  reg('chattrail.sessionClick', (id: string) => {
    const dbl = lastClick.id === id && Date.now() - lastClick.at < 450;
    lastClick = { id, at: Date.now() };
    if (dbl && config.doubleClickAction === 'resume') return d.resume.resume(id); // FR-SES-005
    ReaderPanel.open(d, id);
  });
  reg('chattrail.openSession', async (arg?: Arg, turn?: number, find?: string) => {
    const id = await one(arg);
    if (id) ReaderPanel.open(d, id, typeof turn === 'number' ? turn : undefined, typeof find === 'string' && find ? find : undefined);
  });
  reg('chattrail.loadMore', (n: Extract<Node, { type: 'more' }>) => d.tree.loadMore(n));
  reg('chattrail.refresh', () => d.reindex());
  reg('chattrail.rebuildIndex', async () => {
    const ok = t('Rebuild');
    if ((await vscode.window.showWarningMessage(t('Rebuild the session index? Your tags, folders and notes are kept.'), { modal: true }, ok)) !== ok) return;
    d.indexer.cancel();
    d.repo.clearDerived(); // TR-IDX-003
    d.store.reload();
    await d.reindex();
  });
  reg('chattrail.toggleScope', async () => {
    const next = config.scope === 'workspace' ? 'all' : 'workspace';
    await vscode.workspace.getConfiguration('chattrail').update('scope', next, vscode.ConfigurationTarget.Global);
  });

  // ---------- resume (FR-RES-001..009) ----------
  reg('chattrail.resume', async (arg?: Arg) => {
    const id = await one(arg);
    if (id) await d.resume.resume(id);
  });
  reg('chattrail.resumeWith', async (arg?: Arg) => {
    const id = await one(arg);
    const row = id ? d.repo.getRow(id) : undefined;
    if (!id || !row) return;
    const opt = await d.resume.pickTarget(row);
    if (opt) await d.resume.resume(id, { targetId: opt.targetId, strategy: opt.strategy });
  });
  reg('chattrail.resumeFromTurn', async (arg?: Arg) => {
    const id = await one(arg);
    if (!id) return;
    const turns = d.repo.getTurns(id).filter((x) => x.role === 'user' || x.role === 'assistant');
    const pick = await vscode.window.showQuickPick(
      turns.map((x) => ({ label: x.label, description: x.parts.map((p) => ('text' in p ? p.text : '')).join(' ').replace(/\s+/g, ' ').slice(0, 120), idx: x.index })),
      { title: t('Resume from turn…'), matchOnDescription: true },
    );
    if (pick) await d.resume.resume(id, { fromTurn: pick.idx });
  });
  reg('chattrail.resumeTogether', async (arg?: Arg, many?: readonly Node[]) => {
    let list = ids(arg, many);
    const f = folderOf(arg as Node);
    if (f) list = d.tree.filtered(f.smart?.query ?? '').filter((r) => f.smart || d.meta.get(r.id).folderIds.some((x) => d.meta.descendants(f.id).includes(x))).map((r) => r.id);
    if (list.length === 0) list = d.tree.filtered().map((r) => r.id);
    if (list.length > 30) void vscode.window.showInformationMessage(t('Only the 30 most recent sessions are included (of {0}).', list.length)); // FR-RES-041
    await d.resume.resume(list[0]!, { includeSessions: list.slice(0, 30) });
  });
  reg('chattrail.copyResumeCommand', async (arg?: Arg) => {
    const id = await one(arg);
    const cmd = id ? d.resume.copyCommand(id) : undefined;
    if (!cmd) return void vscode.window.showWarningMessage(t('This session cannot be resumed from a CLI.'));
    await vscode.env.clipboard.writeText(cmd);
    vscode.window.setStatusBarMessage(t('Copied: {0}', cmd), 4000);
  });
  reg('chattrail.copyContextPack', async (arg?: Arg, many?: readonly Node[]) => {
    const list = ids(arg, many);
    const target = list.length ? list : [await pickSession(d)].filter((x): x is string => !!x);
    if (!target.length) return;
    const pack = d.resume.buildPack(target, {}, true);
    await vscode.env.clipboard.writeText(pack.markdown);
    vscode.window.setStatusBarMessage(t('Context Pack copied to clipboard (~{0} tokens)', pack.tokens), 4000);
  });

  // ---------- favorites / pin / status / color ----------
  reg('chattrail.toggleFavorite', (arg?: Arg, many?: readonly Node[], force?: boolean) => {
    const list = ids(arg, many);
    const on = force ?? !list.every((id) => d.meta.get(id).favorite);
    d.meta.updateMany(list, (m) => (m.favorite = on));
    vscode.window.setStatusBarMessage(on ? t('$(star-full) Added to favorites') : t('$(star-empty) Removed from favorites'), 2500);
  });
  reg('chattrail.unfavorite', (arg?: Arg, many?: readonly Node[]) => {
    const list = ids(arg, many);
    d.meta.updateMany(list, (m) => (m.favorite = false));
    vscode.window.setStatusBarMessage(t('$(star-empty) Removed from favorites'), 2500);
  });
  reg('chattrail.togglePin', (arg?: Arg, many?: readonly Node[], force?: boolean) => {
    const list = ids(arg, many);
    const on = force ?? !list.every((id) => d.meta.get(id).pinned);
    d.meta.updateMany(list, (m) => (m.pinned = on));
  });
  reg('chattrail.setStatus', async (arg?: Arg, many?: readonly Node[], status?: SessionStatus) => {
    const list = ids(arg, many);
    if (!list.length) return;
    if (status) return void d.meta.updateMany(list, (m) => (m.status = status));
    const pick = await vscode.window.showQuickPick(
      [
        { label: '$(circle-large-outline) ' + t('Open'), s: 'open' as SessionStatus },
        { label: '$(check) ' + t('Resolved'), s: 'resolved' as SessionStatus },
        { label: '$(history) ' + t('Revisit'), s: 'revisit' as SessionStatus },
      ],
      { title: t('Set status') },
    );
    if (pick) d.meta.updateMany(list, (m) => (m.status = pick.s));
  });
  reg('chattrail.setColor', async (arg?: Arg, many?: readonly Node[], color?: string) => {
    const list = ids(arg, many);
    const pick = color ?? await vscode.window.showQuickPick([t('(none)'), ...COLORS], { title: t('Color label') });
    if (pick) d.meta.updateMany(list, (m) => (m.color = (COLORS as readonly string[]).includes(pick) ? pick : undefined));
  });
  reg('chattrail.goToFavorite', async () => {
    const favs = d.store.all().filter((r) => d.meta.get(r.id).favorite);
    if (!favs.length) return void vscode.window.showInformationMessage(t('No favorites yet.'));
    const pick = await vscode.window.showQuickPick(favs.map((r) => ({ label: '★ ' + (d.meta.get(r.id).customTitle ?? r.title), description: `${sourceLabel(r.source)} · ${r.workspace?.name ?? ''} · ${relative(r.updatedAt)}`, id: r.id })), { title: t('Go to favorite'), matchOnDescription: true });
    if (pick) ReaderPanel.open(d, pick.id);
  });

  // ---------- tags (FR-SES-050..053) ----------
  reg('chattrail.addTag', async (arg?: Arg, many?: readonly Node[], tags?: string[]) => {
    const list = ids(arg, many);
    if (!list.length) return;
    if (tags) return void d.meta.updateMany(list, (m) => (m.tags = [...m.tags, ...tags.map(normalizeTag).filter(Boolean)]));
    const existing = [...d.meta.allTags().entries()].sort((a, b) => b[1] - a[1]);
    const qp = vscode.window.createQuickPick<vscode.QuickPickItem>();
    qp.title = t('Add tags (comma separated, key:value allowed)');
    qp.canSelectMany = true;
    qp.items = existing.map(([tag, n]) => ({ label: tag, description: String(n) }));
    qp.placeholder = t('Type new tags or pick existing ones');
    const res = await new Promise<string[] | undefined>((resolve) => {
      qp.onDidAccept(() => {
        const typed = qp.value.split(',').map(normalizeTag).filter(Boolean);
        resolve([...qp.selectedItems.map((i) => i.label), ...typed]);
        qp.hide();
      });
      qp.onDidHide(() => resolve(undefined));
      qp.show();
    });
    qp.dispose();
    if (res?.length) d.meta.updateMany(list, (m) => (m.tags = [...m.tags, ...res]));
  });
  reg('chattrail.removeTag', async (arg?: Arg, many?: readonly Node[], remove?: string[]) => {
    const list = ids(arg, many);
    if (remove) return void d.meta.updateMany(list, (m) => (m.tags = m.tags.filter((x) => !remove.includes(x))));
    const tags = [...new Set(list.flatMap((id) => d.meta.get(id).tags))];
    if (!tags.length) return;
    const pick = await vscode.window.showQuickPick([{ label: t('$(clear-all) Remove all tags'), all: true }, ...tags.map((x) => ({ label: x, all: false }))], { canPickMany: true, title: t('Remove tags') });
    if (!pick?.length) return;
    const all = pick.some((p) => p.all);
    const rm = new Set(pick.map((p) => p.label));
    d.meta.updateMany(list, (m) => (m.tags = all ? [] : m.tags.filter((x) => !rm.has(x))));
  });
  reg('chattrail.manageTags', async () => {
    const tags = [...d.meta.allTags().entries()].sort((a, b) => b[1] - a[1]);
    if (!tags.length) return void vscode.window.showInformationMessage(t('No tags yet.'));
    const pick = await vscode.window.showQuickPick(tags.map(([x, n]) => ({ label: `#${x}`, description: t('{0} sessions', n), tag: x })), { title: t('Manage tags') });
    if (!pick) return;
    const action = await vscode.window.showQuickPick([t('Rename'), t('Merge into…'), t('Delete'), t('Filter by this tag')], { title: `#${pick.tag}` });
    if (action === t('Rename')) {
      const to = await vscode.window.showInputBox({ value: pick.tag, prompt: t('New tag name') });
      if (to) d.meta.renameTag(pick.tag, to);
    } else if (action === t('Merge into…')) {
      const into = await vscode.window.showQuickPick(tags.filter(([x]) => x !== pick.tag).map(([x]) => x), { title: t('Merge into…') });
      if (into) d.meta.renameTag(pick.tag, into);
    } else if (action === t('Delete')) {
      const ok = t('Delete');
      if ((await vscode.window.showWarningMessage(t('Remove tag #{0} from all sessions?', pick.tag), { modal: true }, ok)) === ok) d.meta.deleteTag(pick.tag);
    } else if (action === t('Filter by this tag')) d.tree.setQuery(`tag:${pick.tag}`);
  });
  reg('chattrail.tagActiveSession', async () => {
    const id = activeSession(d);
    if (!id) return void vscode.window.showInformationMessage(t('No active session in the last {0} minutes.', config.activeSessionWindowMinutes));
    await vscode.commands.executeCommand('chattrail.addTag', id);
  });

  // ---------- folders (FR-SES-040..044) ----------
  reg('chattrail.createFolder', async (arg?: Node, name0?: string) => {
    const parent = folderOf(arg);
    const name = typeof name0 === 'string' ? name0 : await vscode.window.showInputBox({ prompt: parent ? t('Subfolder of {0}', d.meta.folderPath(parent.id)) : t('Folder name (use / for nesting)') });
    if (!name) return;
    if (parent) d.meta.createFolder(name, parent.id);
    else d.meta.ensureFolderPath(name);
  });
  reg('chattrail.renameFolder', async (arg?: Node, name0?: string) => {
    const f = folderOf(arg);
    if (!f) return;
    const name = typeof name0 === 'string' ? name0 : await vscode.window.showInputBox({ value: f.name, prompt: t('Rename folder') });
    if (name) d.meta.saveFolder({ ...f, name });
  });
  reg('chattrail.deleteFolder', async (arg?: Node, confirmed?: boolean) => {
    const f = folderOf(arg);
    if (!f) return;
    if (confirmed === true) return void d.meta.deleteFolder(f.id);
    const n = d.store.all().filter((r) => d.meta.get(r.id).folderIds.some((x) => d.meta.descendants(f.id).includes(x))).length;
    if (n > 0 || d.meta.descendants(f.id).length > 1) {
      const ok = t('Delete');
      if ((await vscode.window.showWarningMessage(t('Delete folder "{0}"? {1} sessions will be unlinked (never deleted).', f.name, n), { modal: true }, ok)) !== ok) return;
    }
    d.meta.deleteFolder(f.id);
  });
  reg('chattrail.setFolderStyle', async (arg?: Node) => {
    const f = folderOf(arg);
    if (!f) return;
    const color = await vscode.window.showQuickPick([t('(none)'), ...COLORS], { title: t('Folder color') });
    if (color === undefined) return;
    const icon = await vscode.window.showInputBox({ prompt: t('Codicon name (e.g. folder, briefcase, rocket)'), value: f.icon ?? 'folder' });
    d.meta.saveFolder({ ...f, color: (COLORS as readonly string[]).includes(color) ? color : undefined, icon: icon || undefined });
  });
  reg('chattrail.moveToFolder', async (arg?: Arg, many?: readonly Node[], folderPath?: string | null) => {
    const list = ids(arg, many);
    if (!list.length) return;
    if (folderPath !== undefined) return void d.meta.moveToFolder(list, folderPath ? d.meta.ensureFolderPath(folderPath).id : undefined, config.allowMultipleFolders);
    const folders = d.meta.getFolders().filter((f) => !f.smart);
    const items = [
      { label: '$(new-folder) ' + t('New folder…'), id: '__new' },
      { label: '$(close) ' + t('Remove from folders'), id: '__none' },
      ...folders.map((f) => ({ label: '$(folder) ' + d.meta.folderPath(f.id), id: f.id })).sort((a, b) => a.label.localeCompare(b.label)),
    ];
    const pick = await vscode.window.showQuickPick(items, { title: t('Move to folder…'), matchOnDescription: true });
    if (!pick) return;
    let fid: string | undefined = pick.id;
    if (pick.id === '__new') {
      const p = await vscode.window.showInputBox({ prompt: t('Folder path (e.g. Clients/ACME/Login)') });
      if (!p) return;
      fid = d.meta.ensureFolderPath(p).id;
    } else if (pick.id === '__none') fid = undefined;
    d.meta.moveToFolder(list, fid, config.allowMultipleFolders);
  });

  // ---------- description, title, links, hide ----------
  reg('chattrail.editDescription', async (arg?: Arg, value?: string) => {
    const id = await one(arg);
    if (!id) return;
    const text = typeof value === 'string' ? value : await vscode.window.showInputBox({ prompt: t('Description (Markdown)'), value: d.meta.get(id).description ?? '' });
    if (text !== undefined) d.meta.update(id, (m) => (m.description = text.trim() || undefined));
  });
  reg('chattrail.rename', async (arg?: Arg, value?: string) => {
    const id = await one(arg);
    if (!id) return;
    const cur = d.meta.get(id).customTitle ?? d.store.title(id);
    const v = typeof value === 'string' ? value : await vscode.window.showInputBox({ prompt: t('Session title'), value: cur });
    if (v !== undefined) d.meta.update(id, (m) => (m.customTitle = v.trim() && v.trim() !== d.store.title(id) ? v.trim() : undefined));
  });
  reg('chattrail.regenerateTitle', (arg?: Arg, many?: readonly Node[]) => {
    // heuristic (LLM titles: Fase 6) — reset to tool title
    d.meta.updateMany(ids(arg, many), (m) => (m.customTitle = undefined));
  });
  reg('chattrail.linkSession', async (arg?: Arg, otherId?: string, note0?: string) => {
    const id = await one(arg);
    if (!id) return;
    const other = typeof otherId === 'string' ? otherId : await pickSession(d, t('Link to session…'), id);
    if (!other) return;
    const note = typeof otherId === 'string' ? note0 ?? '' : await vscode.window.showInputBox({ prompt: t('Link note (optional)') });
    if (note === undefined) return;
    d.meta.link(id, other, note || undefined);
  });
  reg('chattrail.hideSession', (arg?: Arg, many?: readonly Node[]) => d.meta.updateMany(ids(arg, many), (m) => (m.hidden = true)));
  reg('chattrail.unhideSession', (arg?: Arg, many?: readonly Node[]) => d.meta.updateMany(ids(arg, many), (m) => (m.hidden = false)));
  reg('chattrail.revealSource', async (arg?: Arg) => {
    const id = await one(arg);
    const row = id ? d.repo.getRow(id) : undefined;
    if (row) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(row.sourceFile));
  });

  // ---------- filter / group / sort (FR-SES-010..023) ----------
  reg('chattrail.quickFilter', async (query?: string) => {
    const v = typeof query === 'string' ? query : await vscode.window.showInputBox({
      title: t('Filter sessions'),
      value: d.tree.query,
      prompt: 'tag:auth source:claude is:fav status:revisit after:2026-11-01 ws:api folder:clients "exact phrase" -exclude',
    });
    if (v !== undefined) d.tree.setQuery(v.trim());
  });
  reg('chattrail.filterContains', async (text?: string) => {
    const v = typeof text === 'string' ? text : await vscode.window.showInputBox({ title: t('Show sessions whose messages contain…') });
    if (v === undefined) return;
    d.tree.containsIds = v.trim() ? d.search.sessionsContaining(v) : undefined;
    void vscode.commands.executeCommand('setContext', 'chattrail.filtered', !!v.trim() || !!d.tree.query);
    vscode.window.setStatusBarMessage(t('{0} sessions match', d.tree.containsIds?.size ?? 0), 3000);
    d.tree.refresh(true);
  });
  reg('chattrail.clearFilters', () => {
    d.tree.containsIds = undefined;
    d.searchPanel.reset();
    d.tree.setQuery('');
  });
  reg('chattrail.groupBy', async (g?: GroupBy) => {
    if (typeof g === 'string') return void d.tree.setGroupBy(g);
    const opts: [GroupBy, string][] = [
      ['date', t('Date')], ['source', t('Source')], ['workspace', t('Workspace')], ['branch', t('Branch')], ['workItem', t('Work item')],
      ['tag', t('Tag')], ['folder', t('Folder')], ['status', t('Status')], ['none', t('None')],
    ];
    const pick = await vscode.window.showQuickPick(opts.map(([g, l]) => ({ label: l, g, picked: g === d.tree.groupBy, description: g === d.tree.groupBy ? '✓' : '' })), { title: t('Group sessions by') });
    if (pick) d.tree.setGroupBy(pick.g);
  });
  reg('chattrail.configureSort', async () => {
    const keys: [SortKey, string][] = [
      ['updated', t('Last updated')], ['created', t('Created')], ['title', t('Title')], ['workspace', t('Workspace')], ['length', t('Length')],
      ['model', t('Model')], ['size', t('Size')], ['resumed', t('Last resumed')],
    ];
    const picks = await vscode.window.showQuickPick(keys.map(([k, l]) => ({ label: l, k, picked: d.tree.sort.some((s) => s.key === k) })), { canPickMany: true, title: t('Sort keys (in order of priority)') });
    if (!picks?.length) return;
    const dir = await vscode.window.showQuickPick([{ label: t('Descending'), desc: true }, { label: t('Ascending'), desc: false }], { title: t('Direction') });
    if (dir) d.tree.setSort(picks.map((p) => ({ key: p.k, desc: dir.desc })));
  });
  reg('chattrail.saveSmartFolder', async (name0?: string) => {
    if (!d.tree.query) return void vscode.window.showInformationMessage(t('Set a filter first (Filter Sessions…).'));
    const name = typeof name0 === 'string' ? name0 : await vscode.window.showInputBox({ prompt: t('Smart folder name'), value: d.tree.query });
    if (name) d.meta.createFolder(name, undefined, { query: d.tree.query });
  });

  // ---------- search (FR-SRH-001..005) ----------
  // B3: search lives in the sidebar panel; the command-bar QuickPick stays available as "Quick Search"
  reg('chattrail.search', async (text?: string) => {
    if (typeof text === 'string') d.searchPanel.setText(text);
    await d.searchPanel.focus();
  });
  reg('chattrail.quickSearch', () => openSearch(d));
  reg('chattrail.searchAnnotations', async () => {
    const items = [...d.meta.all().values()].flatMap((m) => [
      ...m.annotations.map((a) => ({ label: `📝 ${a.text}`, description: d.meta.get(m.sessionId).customTitle ?? d.store.title(m.sessionId), id: m.sessionId, turn: a.turnIndex })),
      ...m.bookmarks.filter((b) => b.note).map((b) => ({ label: `★ ${b.note}`, description: d.store.title(m.sessionId), id: m.sessionId, turn: b.turnIndex })),
    ]);
    if (!items.length) return void vscode.window.showInformationMessage(t('No annotations yet.'));
    const pick = await vscode.window.showQuickPick(items, { title: t('Search annotations'), matchOnDescription: true });
    if (pick) ReaderPanel.open(d, pick.id, pick.turn);
  });

  // ---------- archive ----------
  reg('chattrail.archiveStats', () => {
    const s = d.indexer.archiveStats();
    void vscode.window.showInformationMessage(t('Archive: {0} sessions, {1} MB', s.sessions, (s.bytes / 1024 / 1024).toFixed(1)));
  });
  reg('chattrail.deleteArchivedCopy', async (arg?: Arg, many?: readonly Node[]) => {
    const list = ids(arg, many);
    const ok = t('Delete');
    if ((await vscode.window.showWarningMessage(t('Delete the archived copy of {0} sessions?', list.length), { modal: true }, ok)) !== ok) return;
    list.forEach((id) => d.indexer.deleteArchived(id));
  });

  // ---------- export / import ----------
  reg('chattrail.exportMarkdown', async (arg?: Arg, selected?: number[] | readonly Node[]) => {
    const turnSel = Array.isArray(selected) && typeof selected[0] === 'number' ? (selected as number[]) : undefined;
    const list = turnSel ? ids(arg) : ids(arg, selected as readonly Node[]);
    const target = list.length ? list : [await pickSession(d)].filter((x): x is string => !!x);
    if (!target.length) return;
    const mdText = target.map((id) => exportMarkdown(d.repo.getSession(id)!, d.meta.get(id), d.meta, { turns: turnSel })).join('\n\n---\n\n');
    const doc = await vscode.workspace.openTextDocument({ content: mdText, language: 'markdown' });
    await vscode.window.showTextDocument(doc);
  });
  reg('chattrail.exportFolder', async (arg?: Node) => {
    const f = folderOf(arg);
    if (!f) return;
    const fids = d.meta.descendants(f.id);
    const rows = f.smart ? d.tree.filtered(f.smart.query) : d.store.all().filter((r) => d.meta.get(r.id).folderIds.some((x) => fids.includes(x)));
    const mdText = `# ${d.meta.folderPath(f.id)}\n\n` + rows.map((r) => exportMarkdown(d.repo.getSession(r.id)!, d.meta.get(r.id), d.meta, {})).join('\n\n---\n\n');
    const doc = await vscode.workspace.openTextDocument({ content: mdText, language: 'markdown' });
    await vscode.window.showTextDocument(doc);
  });
  reg('chattrail.exportMetadata', async (file?: string) => {
    const uri = typeof file === 'string' ? vscode.Uri.file(file) : await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(d.dataDir, 'chattrail-metadata.json')), filters: { JSON: ['json'] } });
    if (!uri) return;
    fs.writeFileSync(uri.fsPath, JSON.stringify(d.meta.exportData(), null, 2));
    void vscode.window.showInformationMessage(t('Metadata exported to {0}', uri.fsPath));
  });
  reg('chattrail.importMetadata', async (file?: string, m?: 'merge' | 'replace') => {
    const [uri] = typeof file === 'string' ? [vscode.Uri.file(file)] : (await vscode.window.showOpenDialog({ filters: { JSON: ['json'] }, canSelectMany: false })) ?? [];
    if (!uri) return;
    const mode = m ? { m } : await vscode.window.showQuickPick([{ label: t('Merge (newest wins per session)'), m: 'merge' as const }, { label: t('Replace'), m: 'replace' as const }]);
    if (!mode) return;
    try {
      const n = d.meta.importData(JSON.parse(fs.readFileSync(uri.fsPath, 'utf8')) as MetadataExport, mode.m);
      void vscode.window.showInformationMessage(t('Imported metadata for {0} sessions.', n));
    } catch (e) {
      void vscode.window.showErrorMessage(t('Import failed: {0}', (e as Error).message));
    }
  });

  // ---------- maintenance ----------
  reg('chattrail.showOutput', () => d.output.show());
  reg('chattrail.openDataFolder', () => vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(d.dataDir)));
  reg('chattrail.detectSources', async () => {
    // Where each tool's sessions are looked for, what is found there and what the view shows — counts and dates only.
    const day = (ms: number) => (ms ? new Date(ms).toISOString().slice(0, 10) : '—');
    const rows = d.store.all();
    const out: string[] = [`# ${t('ChatTrail — detected sources')}`, ''];
    const v = d.tree.visibility();
    out.push(`## ${t('Sessions view')}`, '');
    out.push(`- ${t('Sessions in the index: {0}', v.total)}`);
    out.push(`- ${t('Shown in the view: {0}', v.visible)}`);
    if (v.outsideWorkspace > 0) out.push(`- ${t('Hidden because they belong to other workspaces: {0} (use "Toggle Scope")', v.outsideWorkspace)}`);
    if (v.search) out.push(`- ${t('Active search: {0}', v.search)}`);
    if (v.filter) out.push(`- ${t('Active filter: {0}', v.filter)}`);
    if (config.maxSessions > 0) out.push(`- chattrail.maxSessions = ${config.maxSessions}`);
    if (config.oldestSessionDate) out.push(`- chattrail.oldestSessionDate = ${config.oldestSessionDate}`);
    if (config.sessionRetentionDays) out.push(`- chattrail.sessionRetentionDays = ${config.sessionRetentionDays}`);
    out.push(`- ${t('Indexing: {0}/{1} files', d.indexer.progress.done, d.indexer.progress.total)}`, '');
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Scanning sources…') }, async () => {
      for (const a of d.indexer.registryAdapters()) {
        const opts = { pathOverride: config.sourcePath(a.id) || undefined, maxLineLengthChars: config.maxLineLengthChars };
        const enabled = config.sourceEnabled(a.id);
        const indexed = rows.filter((r) => r.source === a.id);
        const newestIdx = indexed.reduce((m, r) => (r.updatedAt > m ? r.updatedAt : m), '');
        out.push(`## ${sourceLabel(a.id)}${enabled ? '' : ` — ${t('disabled')}`}`, '');
        const roots = a.roots(opts);
        const perRoot = new Map(roots.map((r) => [r, { files: 0, newest: 0 }]));
        if (enabled) {
          for await (const f of a.discover(opts)) {
            const root = roots.find((r) => f.path.startsWith(r));
            const c = root ? perRoot.get(root)! : undefined;
            if (c) {
              c.files++;
              c.newest = Math.max(c.newest, f.mtimeMs);
            }
          }
        }
        for (const dir of a.candidates?.(opts) ?? roots) {
          const c = perRoot.get(dir) ?? [...perRoot.entries()].find(([r]) => path.resolve(r) === path.resolve(dir))?.[1];
          out.push(c ? `- ✓ \`${dir}\` — ${t('{0} files, newest modified {1}', c.files, day(c.newest))}` : fs.existsSync(dir) ? `- = \`${dir}\` — ${t('same folder as above (link)')}` : `- ✗ \`${dir}\` — ${t('not found')}`);
        }
        const st = d.indexer.stats.get(a.id);
        out.push(`- ${t('Indexed sessions: {0}, most recent activity {1}', indexed.length, newestIdx.slice(0, 10) || '—')}`);
        if (st?.unrecognized) out.push(`- ${t('Files with no recognizable messages: {0} ({1})', st.unrecognized, st.lastUnrecognized ?? '')}`);
        if (st?.errors) out.push(`- ${t('Unreadable files in the last pass: {0} ({1})', st.errors, st.lastError ?? '')}`);
        out.push('');
      }
    });
    out.push(`DB: ${d.repo.db.name} · FTS5: ${d.repo.db.hasFts5} · ${t('If a folder you use is missing, set it in the setting "chattrail.sources.<tool>.path".')}`);
    const doc = await vscode.workspace.openTextDocument({ content: out.join('\n') + '\n', language: 'markdown' });
    await vscode.window.showTextDocument(doc);
  });
  reg('chattrail.exportDiagnostics', async () => {
    // NFR-MNT-003: versions, capabilities, counts — never chat content
    const bySource: Record<string, number> = {};
    for (const r of d.store.all()) bySource[r.source] = (bySource[r.source] ?? 0) + 1;
    const diag = {
      extension: d.ctx.extension.packageJSON.version,
      vscode: vscode.version,
      platform: `${process.platform}-${process.arch}`,
      node: process.versions.node,
      db: { driver: d.repo.db.name, fts5: d.repo.db.hasFts5 },
      sessions: bySource,
      adapters: Object.fromEntries(d.indexer.stats),
      targets: d.resume.options({ source: 'claude', flags: { isArchivedOnly: false } }).map((o) => ({ id: o.targetId, s: o.strategy, ok: o.available })),
      archive: d.indexer.archiveStats(),
    };
    const doc = await vscode.workspace.openTextDocument({ content: JSON.stringify(diag, null, 2), language: 'json' });
    await vscode.window.showTextDocument(doc);
  });
  registerCompactCommands(d, reg, one as (arg?: never) => Promise<string | undefined>);
  registerInsightCommands(d, reg, one as (arg?: never) => Promise<string | undefined>);
  log.debug('commands registered');
}

export function activeSession(d: Pick<Deps, 'store'>): string | undefined {
  const cutoff = Date.now() - config.activeSessionWindowMinutes * 60_000;
  const ws = vscode.workspace.workspaceFolders?.map((f) => f.uri.fsPath) ?? [];
  const recent = d.store.all().filter((r) => Date.parse(r.updatedAt) >= cutoff);
  return (recent.find((r) => r.workspace && ws.includes(r.workspace.path)) ?? recent[0])?.id;
}

export async function pickSession(d: Pick<Deps, 'store' | 'meta'>, title = vscode.l10n.t('Open session…'), exclude?: string): Promise<string | undefined> {
  const items = d.store.all().filter((r) => r.id !== exclude).slice(0, 2000).map((r) => {
    const m = d.meta.get(r.id);
    return {
      label: `${m.favorite ? '★ ' : ''}${m.customTitle ?? r.title}`,
      description: `${sourceLabel(r.source)} · ${r.workspace?.name ?? ''} · ${shortDateTime(r.updatedAt)}`,
      detail: m.tags.length ? m.tags.map((x) => '#' + x).join(' ') : undefined,
      id: r.id,
    };
  });
  const pick = await vscode.window.showQuickPick(items, { title, matchOnDescription: true, matchOnDetail: true });
  return pick?.id;
}

function openSearch(d: Deps): void {
  type Item = vscode.QuickPickItem & { sid?: string; turn?: number };
  const qp = vscode.window.createQuickPick<Item>();
  qp.title = t('Search all AI sessions');
  qp.placeholder = t('words "exact phrase" -exclude term* /regex/ tag:x source:claude role:prompt');
  qp.matchOnDescription = true;
  qp.matchOnDetail = true;
  let scopeAll = config.scope === 'all';
  let role: 'user' | 'assistant' | undefined;
  const scopeBtn = (): vscode.QuickInputButton => ({ iconPath: new vscode.ThemeIcon(scopeAll ? 'globe' : 'root-folder'), tooltip: scopeAll ? t('Scope: all') : t('Scope: current workspace') });
  const roleBtn = (): vscode.QuickInputButton => ({ iconPath: new vscode.ThemeIcon(role === 'user' ? 'account' : role === 'assistant' ? 'hubot' : 'comment-discussion'), tooltip: role === 'user' ? t('Prompts only') : role === 'assistant' ? t('Responses only') : t('All messages') });
  const resumeBtn: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('play'), tooltip: t('Resume') };
  const update = () => {
    qp.buttons = [scopeBtn(), roleBtn()];
    const q = qp.value.trim();
    if (!q) {
      qp.items = [];
      return;
    }
    qp.busy = true;
    const ws = scopeAll ? undefined : vscode.workspace.workspaceFolders?.map((f) => f.uri.fsPath);
    const res = d.search.search(q, { limit: 200, scopeWorkspaces: ws?.length ? ws : undefined, role });
    const items: Item[] = [];
    if (res.truncated) items.push({ label: t('Showing the first {0} of {1} — refine the search', res.results.length, res.total), kind: vscode.QuickPickItemKind.Separator }); // FR-SRH-005
    if (res.degraded) items.push({ label: t('Basic search (FTS5 not available in this host)'), kind: vscode.QuickPickItemKind.Separator });
    for (const r of res.results) {
      const row = d.store.get(r.sessionId);
      if (!row) continue;
      const who = r.role === 'user' ? t('You') : r.role ? sourceLabel(row.source).split(' ')[0] : '';
      items.push({
        label: (r.label ? `${r.label} ` : '') + (d.meta.get(r.sessionId).customTitle ?? row.title),
        description: `${sourceLabel(row.source)} · ${row.workspace?.name ?? ''} · ${shortDateTime(row.updatedAt)}`,
        detail: (who ? `${who}: ` : '') + r.snippet.replace(/\s+/g, ' ').replace(/«/g, '‹').replace(/»/g, '›'),
        sid: r.sessionId,
        turn: r.turnIndex,
        buttons: [resumeBtn],
        alwaysShow: true,
      });
    }
    qp.items = items;
    qp.busy = false;
  };
  let h: NodeJS.Timeout | undefined;
  qp.onDidChangeValue(() => {
    if (h) clearTimeout(h);
    h = setTimeout(update, 200);
  });
  qp.onDidTriggerButton((b) => {
    if (b === qp.buttons[0]) scopeAll = !scopeAll;
    else role = role === undefined ? 'user' : role === 'user' ? 'assistant' : undefined;
    update();
  });
  qp.onDidTriggerItemButton((e) => {
    if (e.item.sid) void d.resume.resume(e.item.sid);
    qp.hide();
  });
  qp.onDidAccept(() => {
    const it = qp.selectedItems[0];
    if (it?.sid) ReaderPanel.open(d, it.sid, it.turn);
    qp.hide();
  });
  qp.onDidHide(() => qp.dispose());
  qp.buttons = [scopeBtn(), roleBtn()];
  qp.show();
}
