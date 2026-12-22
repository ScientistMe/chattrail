// Sessions TreeView — sez. 9.1.
import * as vscode from 'vscode';
import { config } from '../core/config';
import type { Folder, SessionMetadata, SessionRow } from '../core/model';
import { sourceLabel } from '../core/model';
import { promptOpening, samePath, snippetLabel } from '../core/util';
import type { MetadataService } from '../services/metadataService';
import { isEmptyQuery, matchesRow, matchesText, parseQuery } from '../services/query';
import type { SearchResult, SearchService } from '../services/searchService';
import type { SessionStore } from '../services/sessionStore';
import type { ResumeService } from '../resume/resumeService';
import { bytes, COLOR_THEME, relative, shortDateTime, SOURCE_ICONS } from './format';
import { t } from './l10n';


export type GroupBy = 'date' | 'source' | 'workspace' | 'branch' | 'workItem' | 'tag' | 'folder' | 'status' | 'none';
export type SortKey = 'updated' | 'created' | 'title' | 'workspace' | 'length' | 'model' | 'size' | 'resumed';

export type Node =
  | { type: 'group'; id: string; label: string; icon?: string; sessions: SessionRow[]; limit: number }
  | { type: 'folder'; folder: Folder; limit: number }
  | { type: 'noFolder'; sessions: SessionRow[]; limit: number }
  | { type: 'foldersRoot' }
  | { type: 'session'; row: SessionRow; parentKey: string }
  | { type: 'more'; parentKey: string; remaining: number }
  | { type: 'hit'; sessionId: string; hit: SearchResult; parentKey: string };

/** Live search from the sidebar panel: sessions with matches, and their matching lines (B3). */
export interface TreeSearch {
  text: string;
  /** first positive term, pre-filled in the reader's find bar */
  highlight: string;
  hits: Map<string, SearchResult[]>;
  total: number;
  truncated: boolean;
}

const MIME = 'application/vnd.code.tree.chattrail.sessions';

export class SessionsTree implements vscode.TreeDataProvider<Node>, vscode.TreeDragAndDropController<Node> {
  private readonly _onDidChange = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this._onDidChange.event;
  readonly dropMimeTypes = [MIME];
  readonly dragMimeTypes = [MIME];

  query = '';
  containsIds: Set<string> | undefined; // FR-SES-020 "contains…" (full-text)
  searchState: TreeSearch | undefined;
  private readonly _onDidSearch = new vscode.EventEmitter<void>();
  readonly onDidSearch = this._onDidSearch.event;
  groupBy: GroupBy;
  sort: { key: SortKey; desc: boolean }[];
  private limits = new Map<string, number>();
  view?: vscode.TreeView<Node>;
  private visibleCount = 0;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly store: SessionStore,
    private readonly meta: MetadataService,
    private readonly search: SearchService,
    private readonly resume: ResumeService,
  ) {
    this.groupBy = ctx.workspaceState.get('chattrail.groupBy', 'date');
    this.sort = ctx.workspaceState.get('chattrail.sort', [{ key: 'updated', desc: true }]);
    this.query = ctx.workspaceState.get('chattrail.query', '');
  }

  refresh(resetPages = false): void {
    if (resetPages) this.limits.clear(); // FR-SES-004
    this._onDidChange.fire(undefined);
    this.updateDescription();
  }

  setQuery(q: string): void {
    this.query = q;
    void this.ctx.workspaceState.update('chattrail.query', q);
    void vscode.commands.executeCommand('setContext', 'chattrail.filtered', !!q || !!this.containsIds);
    this.refresh(true);
  }
  setGroupBy(g: GroupBy): void {
    this.groupBy = g;
    void this.ctx.workspaceState.update('chattrail.groupBy', g);
    this.refresh(true);
  }
  setSort(s: { key: SortKey; desc: boolean }[]): void {
    this.sort = s;
    void this.ctx.workspaceState.update('chattrail.sort', s);
    this.refresh(true);
  }

  /** Data changed (indexing, another window): re-run an active search so new matches show up. */
  refreshData(): void {
    if (this.searchState) this.setSearch(this.searchState.text);
    else this.refresh();
  }

  /** Run (or clear) the sidebar live search. Text terms are prefix-matched so results appear while typing. */
  setSearch(text: string): void {
    const q = text.trim();
    if (!q) this.searchState = undefined;
    else {
      const res = this.search.search(`${q} ${this.query}`.trim(), { limit: 3000, prefix: true });
      const hits = new Map<string, SearchResult[]>();
      for (const r of res.results) {
        let list = hits.get(r.sessionId);
        if (!list) hits.set(r.sessionId, (list = []));
        if (r.where === 'turn') list.push(r);
      }
      for (const list of hits.values()) list.sort((a, b) => (a.turnIndex ?? 0) - (b.turnIndex ?? 0));
      const first = parseQuery(q).terms.find((x) => !x.neg);
      this.searchState = { text: q, highlight: first?.text ?? '', hits, total: res.total, truncated: res.truncated };
    }
    void vscode.commands.executeCommand('setContext', 'chattrail.filtered', !!this.query || !!this.containsIds || !!this.searchState);
    this.refresh(true);
    this._onDidSearch.fire();
  }

  updateDescription(): void {
    if (!this.view) return;
    const parts: string[] = [];
    if (this.searchState) parts.push(`🔍 ${this.searchState.text}`);
    if (this.query) parts.push(`⊘ ${this.query}`);
    if (this.containsIds) parts.push(t('contains…'));
    if (config.scope === 'workspace' && vscode.workspace.workspaceFolders?.length) parts.push(t('workspace'));
    this.view.description = parts.join(' · ') || undefined;
  }

  // ---------- data ----------
  private scopeOk(r: SessionRow): boolean {
    if (config.scope !== 'workspace') return true;
    const folders = vscode.workspace.workspaceFolders;
    if (!folders?.length) return true;
    const ws = r.workspace?.path;
    return !!ws && folders.some((f) => samePath(f.uri.fsPath, ws) || ws.toLowerCase().startsWith(f.uri.fsPath.toLowerCase() + '/'));
  }

  private retentionOk(r: SessionRow): boolean {
    const days = config.sessionRetentionDays;
    if (days && Date.now() - Date.parse(r.updatedAt) > days * 86_400_000) return false; // TR-IDX-004 hides, never deletes
    const oldest = config.oldestSessionDate;
    if (oldest && r.updatedAt < oldest) return false;
    return true;
  }

  filtered(query = this.query, ignoreScope = false): SessionRow[] {
    const q = parseQuery(query);
    const ctx = { folderNames: this.search.folderNames };
    let rows = this.store.all().filter((r) => {
      const m = this.meta.get(r.id);
      if (m.hidden && !q.is.includes('hidden')) return false;
      // searching looks everywhere: a hit in another workspace must not be hidden by the scope (B2)
      if ((!ignoreScope && !this.searchState && !this.scopeOk(r)) || !this.retentionOk(r)) return false;
      if (this.containsIds && !this.containsIds.has(r.id)) return false;
      if (this.searchState && !this.searchState.hits.has(r.id)) return false;
      if (isEmptyQuery(q)) return true;
      return matchesRow(r, m, q, ctx) && matchesText(r, m, q);
    });
    rows = this.sorted(rows);
    if (config.maxSessions > 0) rows = rows.slice(0, config.maxSessions);
    if (!ignoreScope && query === this.query) this.visibleCount = rows.length;
    return rows;
  }

  /** What the view currently hides, for diagnostics ("where are my chats?"). */
  visibility(): { total: number; visible: number; outsideWorkspace: number; filter?: string; search?: string } {
    const visible = this.filtered().length;
    return {
      total: this.store.all().length,
      visible,
      outsideWorkspace: this.searchState ? 0 : this.filtered(this.query, true).length - visible,
      filter: this.query || undefined,
      search: this.searchState?.text,
    };
  }

  private sorted(rows: SessionRow[]): SessionRow[] {
    const md = (id: string) => this.meta.get(id);
    const val = (r: SessionRow, k: SortKey): string | number => {
      switch (k) {
        case 'updated': return r.updatedAt;
        case 'created': return r.createdAt;
        case 'title': return (md(r.id).customTitle ?? r.title).toLowerCase();
        case 'workspace': return r.workspace?.name.toLowerCase() ?? '';
        case 'length': return r.stats.promptCount + r.stats.responseCount;
        case 'model': return r.models[0] ?? '';
        case 'size': return r.stats.fileSizeBytes;
        case 'resumed': return md(r.id).lastResumedAt ?? '';
      }
    };
    return [...rows].sort((a, b) => {
      for (const s of this.sort) {
        const x = val(a, s.key);
        const y = val(b, s.key);
        if (x === y) continue;
        return (x < y ? -1 : 1) * (s.desc ? -1 : 1);
      }
      return 0;
    });
  }

  private group(rows: SessionRow[]): Node[] {
    const buckets = new Map<string, { label: string; icon?: string; rows: SessionRow[] }>();
    const add = (key: string, label: string, r: SessionRow, icon?: string) => {
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { label, icon, rows: [] }));
      b.rows.push(r);
    };
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const wiRe = config.workItemPattern ? safeRe(config.workItemPattern) : undefined;
    for (const r of rows) {
      const m = this.meta.get(r.id);
      switch (this.groupBy) {
        case 'date': {
          const ts = Date.parse(this.sort[0]?.key === 'created' ? r.createdAt : r.updatedAt); // groups follow the chosen date (B4)
          if (ts >= startOfDay) add('1', t('Today'), r, 'calendar');
          else if (ts >= startOfDay - 86_400_000) add('2', t('Yesterday'), r, 'calendar');
          else if (ts >= startOfDay - 6 * 86_400_000) add('3', t('This week'), r, 'calendar');
          else if (ts >= new Date(now.getFullYear(), now.getMonth(), 1).getTime()) add('4', t('This month'), r, 'calendar');
          else add('5', t('Older'), r, 'calendar');
          break;
        }
        case 'source': add(r.source, sourceLabel(r.source), r, SOURCE_ICONS[r.source]); break;
        case 'workspace': add(r.workspace?.path ?? '~', r.workspace?.name ?? t('(no workspace)'), r, 'folder'); break;
        case 'branch': add(r.git?.branch ?? '~', r.git?.branch ?? t('(no branch)'), r, 'git-branch'); break;
        case 'workItem': {
          const hay = `${r.git?.branch ?? ''} ${m.customTitle ?? r.title}`;
          const id = wiRe ? wiRe.exec(hay)?.[0] : undefined;
          add(id ?? '~', id ?? t('(no work item)'), r, 'issues');
          break;
        }
        case 'tag':
          if (!m.tags.length) add('~', t('(untagged)'), r, 'tag');
          for (const tag of m.tags) add(tag, `#${tag}`, r, 'tag');
          break;
        case 'status': add(m.status, m.status === 'resolved' ? t('Resolved') : m.status === 'revisit' ? t('Revisit') : t('Open'), r, 'circle-large-outline'); break;
        default: add('all', '', r);
      }
    }
    const keys = [...buckets.keys()].sort((a, b) => (a === '~' ? 1 : b === '~' ? -1 : this.groupBy === 'date' ? a.localeCompare(b) * (this.sort[0]?.desc === false && ['updated', 'created'].includes(this.sort[0].key) ? -1 : 1) : (buckets.get(a)!.label).localeCompare(buckets.get(b)!.label)));
    return keys.map((k) => {
      const b = buckets.get(k)!;
      return { type: 'group', id: `g:${k}`, label: b.label, icon: b.icon, sessions: b.rows, limit: this.limits.get(`g:${k}`) ?? config.pageSize };
    });
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      const rows = this.filtered();
      this.updateScopeMessage();
      const out: Node[] = [];
      // user-curated sections ignore the workspace scope: you pinned/starred/filed them on purpose
      const curated = this.filtered(this.query, true);
      const pinned = curated.filter((r) => this.meta.get(r.id).pinned).sort((a, b) => (this.meta.get(a.id).pinOrder ?? 0) - (this.meta.get(b.id).pinOrder ?? 0));
      if (pinned.length) out.push({ type: 'group', id: 'pinned', label: t('Pinned'), icon: 'pinned', sessions: pinned, limit: 1000 }); // FR-SES-012
      const favs = curated.filter((r) => this.meta.get(r.id).favorite && !this.meta.get(r.id).pinned);
      if (favs.length) out.push({ type: 'group', id: 'favorites', label: t('Favorites'), icon: 'star-full', sessions: favs, limit: this.limits.get('favorites') ?? config.pageSize }); // FR-SES-030
      if (this.groupBy === 'folder') {
        for (const f of this.meta.getFolders().filter((f) => !f.parentId)) out.push({ type: 'folder', folder: f, limit: this.limits.get(f.id) ?? config.pageSize });
        const loose = rows.filter((r) => !this.meta.get(r.id).folderIds.length);
        if (loose.length) out.push({ type: 'noFolder', sessions: loose, limit: this.limits.get('noFolder') ?? config.pageSize });
        return out;
      }
      if (this.meta.getFolders().length) out.push({ type: 'foldersRoot' }); // folders always visible (FR-SES-040)
      const groups = this.group(rows);
      const g0 = groups[0];
      if (this.groupBy === 'none' && g0 && g0.type === 'group') return [...out, ...this.page(g0.sessions, 'g:all', g0.limit)];
      return [...out, ...groups];
    }
    switch (node.type) {
      case 'group': return this.page(node.sessions, node.id, node.limit);
      case 'foldersRoot':
        return this.meta.getFolders().filter((f) => !f.parentId).map((f) => ({ type: 'folder', folder: f, limit: this.limits.get(f.id) ?? config.pageSize }));
      case 'folder': {
        if (node.folder.smart) return this.page(this.filtered(node.folder.smart.query, true), node.folder.id, node.limit); // FR-SES-022
        const subs: Node[] = this.meta.getFolders().filter((f) => f.parentId === node.folder.id).map((f) => ({ type: 'folder', folder: f, limit: this.limits.get(f.id) ?? config.pageSize }));
        return [...subs, ...this.page(this.folderSessions(node.folder.id), node.folder.id, node.limit)];
      }
      case 'noFolder': return this.page(node.sessions, 'noFolder', node.limit);
      case 'session': {
        const hits = this.searchState?.hits.get(node.row.id) ?? [];
        const key = `hits:${node.parentKey}:${node.row.id}`;
        const limit = this.limits.get(key) ?? 30;
        const out: Node[] = hits.slice(0, limit).map((hit) => ({ type: 'hit', sessionId: node.row.id, hit, parentKey: key }));
        if (hits.length > limit) out.push({ type: 'more', parentKey: key, remaining: hits.length - limit });
        return out;
      }
      default: return [];
    }
  }

  /** Sessions in a folder or any of its subfolders (for counts). */
  folderTreeSessions(folderId: string): SessionRow[] {
    const ids = new Set(this.meta.descendants(folderId));
    return this.filtered(this.query, true).filter((r) => this.meta.get(r.id).folderIds.some((f) => ids.has(f)));
  }

  /** Sessions directly in a folder; ignores workspace scope (curated), honors the active filter. */
  folderSessions(folderId: string): SessionRow[] {
    return this.filtered(this.query, true).filter((r) => this.meta.get(r.id).folderIds.includes(folderId));
  }

  /** Tell the user when the workspace scope hides sessions (otherwise "where are my chats?"). */
  private updateScopeMessage(): void {
    if (!this.view) return;
    const total = this.store.all().filter((r) => !this.meta.get(r.id).hidden).length;
    const hiddenByScope = config.scope === 'workspace' && vscode.workspace.workspaceFolders?.length && this.visibleCount < total && !this.query && !this.containsIds;
    const filteredOut = total > 0 && this.visibleCount === 0 && (!!this.query || !!this.containsIds || !!this.searchState);
    this.scopeMessage = filteredOut
      ? t('No sessions match the current search or filters.')
      : hiddenByScope ? t('Showing {0} of {1} sessions (this workspace). Use the globe button to show all.', this.visibleCount, total) : undefined;
    if (!this.indexingMessage) this.view.message = this.scopeMessage;
  }
  scopeMessage: string | undefined;
  indexingMessage: string | undefined;

  private page(rows: SessionRow[], key: string, limit: number): Node[] {
    const out: Node[] = rows.slice(0, limit).map((row) => ({ type: 'session', row, parentKey: key }));
    if (rows.length > limit) out.push({ type: 'more', parentKey: key, remaining: rows.length - limit });
    return out;
  }

  loadMore(n: Extract<Node, { type: 'more' }>): void {
    const step = n.parentKey.startsWith('hits:') ? 30 : config.pageSize;
    this.limits.set(n.parentKey, (this.limits.get(n.parentKey) ?? step) + step);
    this._onDidChange.fire(undefined);
  }

  getParent(): Node | undefined {
    return undefined;
  }

  getTreeItem(n: Node): vscode.TreeItem {
    switch (n.type) {
      case 'group': {
        const it = new vscode.TreeItem(n.label, n.id === 'pinned' || n.id === 'favorites' || n.id.startsWith('g:') ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
        it.id = `grp:${this.groupBy}:${n.id}`;
        // make paging obvious: "200 of 640" instead of a bare total
        it.description = n.sessions.length > n.limit ? t('{0} of {1}', n.limit, n.sessions.length) : String(n.sessions.length);
        it.iconPath = n.icon ? new vscode.ThemeIcon(n.icon) : undefined;
        it.contextValue = 'group';
        return it;
      }
      case 'foldersRoot': {
        const it = new vscode.TreeItem(t('Folders'), vscode.TreeItemCollapsibleState.Expanded);
        it.id = 'foldersRoot';
        it.iconPath = new vscode.ThemeIcon('folder-library');
        const filed = this.filtered(this.query, true).filter((r) => this.meta.get(r.id).folderIds.length).length;
        it.description = filed ? String(filed) : undefined; // sessions filed in any folder
        it.contextValue = 'foldersRoot';
        return it;
      }
      case 'folder': {
        const f = n.folder;
        // count includes subfolders: "Clients" shows the sessions filed under Clients/ACME too
        const count = f.smart ? this.filtered(f.smart.query, true).length : this.folderTreeSessions(f.id).length;
        const it = new vscode.TreeItem(f.name, count ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
        it.id = `folder:${f.id}`;
        it.description = String(count);
        it.tooltip = f.smart ? `${t('Smart folder')}: ${f.smart.query}` : this.meta.folderPath(f.id);
        it.iconPath = new vscode.ThemeIcon(f.smart ? 'filter' : f.icon ?? 'folder', f.color ? new vscode.ThemeColor(COLOR_THEME[f.color] ?? f.color) : undefined);
        it.contextValue = f.smart ? 'smartFolder' : 'folder';
        return it;
      }
      case 'noFolder': {
        const it = new vscode.TreeItem(t('(no folder)'), vscode.TreeItemCollapsibleState.Collapsed);
        it.id = 'noFolder';
        it.description = String(n.sessions.length);
        it.iconPath = new vscode.ThemeIcon('folder-opened');
        return it;
      }
      case 'more': {
        const it = new vscode.TreeItem(t('Show more sessions'));
        it.id = `more:${n.parentKey}`;
        it.description = t('{0} more not shown', n.remaining);
        it.tooltip = t('{0} older sessions in this group are not shown yet. Click to load more (rows per page: chattrail.sessions.pageSize).', n.remaining);
        it.iconPath = new vscode.ThemeIcon('fold-down');
        it.command = { command: 'chattrail.loadMore', title: t('Load more'), arguments: [n] };
        return it;
      }
      case 'session': return this.sessionItem(n.row, n.parentKey);
      case 'hit': return this.hitItem(n);
    }
  }

  private hitItem(n: Extract<Node, { type: 'hit' }>): vscode.TreeItem {
    const { text, highlights } = snippetLabel(n.hit.snippet);
    const it = new vscode.TreeItem({ label: text, highlights });
    it.id = `hit:${n.parentKey}:${n.hit.turnIndex}`;
    it.description = n.hit.label;
    it.iconPath = new vscode.ThemeIcon(n.hit.role === 'user' ? 'account' : 'hubot');
    it.tooltip = n.hit.snippet.replace(/[«»]/g, '');
    it.contextValue = 'hit';
    it.command = { command: 'chattrail.openSession', title: t('Open'), arguments: [n.sessionId, n.hit.turnIndex, this.searchState?.highlight] };
    return it;
  }

  private sessionItem(r: SessionRow, parentKey: string): vscode.TreeItem {
    const m = this.meta.get(r.id);
    const status = m.status === 'resolved' ? '✓ ' : m.status === 'revisit' ? '⟲ ' : '';
    const title = m.customTitle ?? r.title;
    // "Title  how the chat began": the title in full brightness, the opening of the first prompt right after it in the
    // dimmed description. Tree labels have no bold: label highlights look like search matches.
    const opening = promptOpening(title, r.firstPrompt);
    const it = new vscode.TreeItem(`${status}${m.favorite ? '★ ' : ''}${title}`);
    const nHits = this.searchState?.hits.get(r.id)?.length ?? 0;
    // VS Code remembers expansion per id: a search-specific id makes sessions with matches open expanded
    it.id = nHits ? `s:${parentKey}:${r.id}:q:${this.searchState!.text}` : `s:${parentKey}:${r.id}`;
    if (nHits) it.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
    const msgs = r.stats.promptCount + r.stats.responseCount;
    const desc = [r.workspace?.name, shortDateTime(r.updatedAt), t('{0} msg', msgs), bytes(r.stats.fileSizeBytes)].filter(Boolean).join(' · ');
    it.description = (opening ? `— ${opening} · ` : '') + (nHits ? t('{0} matches', nHits) + ' · ' : '') + desc + (r.flags.isArchivedOnly ? ` · ${t('archived')}` : '') + (m.tags.length ? '  ' + m.tags.map((x) => `#${x}`).join(' ') : '');
    it.iconPath = new vscode.ThemeIcon(SOURCE_ICONS[r.source] ?? 'comment-discussion', m.color ? new vscode.ThemeColor(COLOR_THEME[m.color] ?? m.color) : undefined);
    // VS Code places hover cards itself (no side placement, no opacity): keep the default one small (setting)
    if (config.sessionTooltip !== 'off') it.tooltip = this.tooltip(r, m, config.sessionTooltip === 'full');
    const opts = this.resume.options(r as never);
    const ctx = ['session', `src=${r.source}`];
    if (opts.some((o) => o.strategy === 'native' && o.available)) ctx.push('native');
    if (opts.some((o) => o.strategy === 'cli' && o.available)) ctx.push('cli');
    if (m.favorite) ctx.push('fav');
    if (m.pinned) ctx.push('pinned');
    if (r.flags.isArchivedOnly) ctx.push('archived');
    it.contextValue = ctx.join(';');
    it.command = { command: 'chattrail.sessionClick', title: t('Open'), arguments: [r.id] };
    it.accessibilityInformation = { label: `${sourceLabel(r.source)}: ${title}${opening ? ` — ${opening}` : ''}, ${desc}` }; // NFR-UX-003
    return it;
  }

  private tooltip(r: SessionRow, m: SessionMetadata, full: boolean): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    md.appendMarkdown(`**${esc(m.customTitle ?? r.title)}**\n\n`);
    if (!full) {
      const opening = promptOpening(m.customTitle ?? r.title, r.firstPrompt, 140);
      if (opening) md.appendMarkdown(`${esc(opening)}\n\n`);
      md.appendMarkdown(esc([sourceLabel(r.source), r.workspace?.name, relative(r.updatedAt), m.tags.map((x) => '#' + x).join(' ')].filter(Boolean).join(' · ')));
      return md;
    }
    if (m.description) md.appendMarkdown(`${esc(m.description)}\n\n`);
    if (r.summary) md.appendMarkdown(`_${esc(r.summary.slice(0, 300))}_\n\n`);
    const opening = promptOpening(m.customTitle ?? r.title, r.firstPrompt, 300);
    if (opening) md.appendMarkdown(`> ${esc(opening)}\n\n`);
    const lines: [string, string | undefined][] = [
      [t('Source'), sourceLabel(r.source)],
      [t('Model'), r.models.join(', ') || undefined],
      [t('Workspace'), r.workspace?.path],
      [t('Branch'), r.git?.branch],
      [t('Last turn'), relative(r.updatedAt)],
      [t('Tags'), m.tags.map((x) => '#' + x).join(' ') || undefined],
      [t('Folders'), m.folderIds.map((f) => this.meta.folderPath(f)).join(', ') || undefined],
    ];
    for (const [k, v] of lines) if (v) md.appendMarkdown(`${k}: ${esc(v)}  \n`);
    const avail = this.resume.options(r as never).filter((o) => o.available && o.strategy !== 'clipboard').map((o) => o.strategy);
    md.appendMarkdown(`${t('Resume')}: ${[...new Set(avail)].join(', ') || t('context only')}\n`);
    if (r.flags.isArchivedOnly) md.appendMarkdown(`\n$(archive) ${t('The original was deleted by the tool; showing the archived copy.')}`);
    return md;
  }

  // ---------- drag & drop (FR-SES-041, FR-SES-012) ----------
  handleDrag(source: readonly Node[], data: vscode.DataTransfer): void {
    data.set(MIME, new vscode.DataTransferItem(source.map((n) => (n.type === 'session' ? { s: n.row.id, from: n.parentKey } : n.type === 'folder' ? { f: n.folder.id } : null)).filter(Boolean)));
  }

  async handleDrop(target: Node | undefined, data: vscode.DataTransfer): Promise<void> {
    const item = data.get(MIME);
    if (!item) return;
    const payload = item.value as ({ s: string; from: string } | { f: string })[];
    const sessions = payload.filter((p): p is { s: string; from: string } => 's' in p).map((p) => p.s);
    const folders = payload.filter((p): p is { f: string } => 'f' in p).map((p) => p.f);
    if (target?.type === 'group' && target.id === 'pinned') {
      sessions.forEach((id) => this.meta.update(id, (m) => (m.pinned = true)));
    } else if (target?.type === 'session' && target.parentKey === 'pinned') {
      // reorder pinned: dropped items go right before target
      const pinned = this.filtered().filter((r) => this.meta.get(r.id).pinned).sort((a, b) => (this.meta.get(a.id).pinOrder ?? 0) - (this.meta.get(b.id).pinOrder ?? 0)).map((r) => r.id).filter((id) => !sessions.includes(id));
      const at = pinned.indexOf(target.row.id);
      pinned.splice(at < 0 ? pinned.length : at, 0, ...sessions);
      pinned.forEach((id, i) => this.meta.update(id, (m) => { m.pinned = true; m.pinOrder = i; m.manualOrder = i; }));
    } else {
      const folderId = target?.type === 'folder' && !target.folder.smart ? target.folder.id : target?.type === 'session' ? this.meta.get(target.row.id).folderIds[0] : undefined;
      if (sessions.length) this.meta.moveToFolder(sessions, folderId, config.allowMultipleFolders);
      for (const f of folders) {
        const fo = this.meta.folder(f);
        if (!fo || f === folderId) continue;
        try {
          this.meta.saveFolder({ ...fo, parentId: folderId });
        } catch {
          void vscode.window.showWarningMessage(t('A folder cannot be moved inside itself.'));
        }
      }
    }
    this.refresh();
  }

  get count(): number {
    return this.visibleCount;
  }
}

function esc(s: string): string {
  return s.replace(/[\\`*_{}[\]()#+!|<>]/g, '\\$&');
}

function safeRe(s: string): RegExp | undefined {
  try {
    return new RegExp(s);
  } catch {
    return undefined;
  }
}

