// Sidebar search & filter panel (B3): a small webview above the Sessions tree.
// Typing filters the tree live (sessions without matches disappear, matching lines nest under each session);
// sort / group / filters drive the same tree. State persists per workspace.
import * as vscode from 'vscode';
import { z } from 'zod';
import { config } from '../core/config';
import { sourceLabel } from '../core/model';
import { newId } from '../core/util';
import { panelQuery } from '../services/query';
import type { GroupBy, SessionsTree, SortKey } from './sessionsTree';

const t = vscode.l10n.t;

const SORT_KEYS = ['updated', 'created', 'title', 'length', 'resumed', 'workspace'] as const;
const GROUPS = ['date', 'none', 'source', 'workspace', 'folder', 'tag', 'status'] as const;
const PERIODS = ['any', 'today', '7d', '30d', '90d', '365d'] as const;

export const PanelState = z.object({
  text: z.string().max(500),
  sort: z.enum(SORT_KEYS),
  desc: z.boolean(),
  group: z.enum(GROUPS),
  source: z.string().max(40),
  status: z.enum(['', 'open', 'resolved', 'revisit']),
  period: z.enum(PERIODS),
  fav: z.boolean(),
  allWorkspaces: z.boolean(),
});
export type PanelState = z.infer<typeof PanelState>;

const Msg = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('state'), state: PanelState }),
]);

const KEY = 'chattrail.searchPanel';

export class SearchPanel implements vscode.WebviewViewProvider {
  static readonly viewType = 'chattrail.searchPanel';
  private view?: vscode.WebviewView;
  private state: PanelState;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly tree: SessionsTree,
    private readonly sources: () => string[],
  ) {
    const saved = PanelState.safeParse(ctx.workspaceState.get(KEY));
    const first = tree.sort[0];
    this.state = saved.success
      ? saved.data
      : {
          text: '',
          sort: (SORT_KEYS as readonly string[]).includes(first?.key ?? '') ? (first!.key as PanelState['sort']) : 'updated',
          desc: first?.desc ?? true,
          group: (GROUPS as readonly string[]).includes(tree.groupBy) ? (tree.groupBy as PanelState['group']) : 'date',
          source: '',
          status: '',
          period: 'any',
          fav: false,
          allWorkspaces: config.scope === 'all',
        };
    this.state.allWorkspaces = config.scope === 'all';
    ctx.subscriptions.push(
      tree.onDidChangeTreeData(() => this.postStatus()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('chattrail.scope')) {
          this.state.allWorkspaces = config.scope === 'all';
          this.postInit();
        }
      }),
    );
  }

  /** Apply the saved state to the tree at startup (before the panel is ever shown). */
  applyInitial(): void {
    this.apply(this.state, true);
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.ctx.extensionUri, 'dist', 'webview')] };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((raw) => {
      const m = Msg.safeParse(raw);
      if (!m.success) return;
      if (m.data.type === 'ready') this.postInit();
      else this.apply(m.data.state, false);
    });
    view.onDidChangeVisibility(() => view.visible && this.postStatus());
  }

  /** Focus the search box (title-bar search button, Ctrl/Cmd+Alt+F). */
  async focus(): Promise<void> {
    await vscode.commands.executeCommand(`${SearchPanel.viewType}.focus`);
    void this.view?.webview.postMessage({ type: 'focus' });
  }

  /** Programmatic search (tests / API). */
  setText(text: string): void {
    this.apply({ ...this.state, text }, false);
    this.postInit();
  }

  reset(): void {
    this.apply({ ...this.state, text: '', source: '', status: '', period: 'any', fav: false }, false);
    this.postInit(true);
  }

  get current(): PanelState {
    return { ...this.state };
  }

  private apply(next: PanelState, initial: boolean): void {
    const prev = this.state;
    this.state = next;
    void this.ctx.workspaceState.update(KEY, next);
    if (initial || prev.sort !== next.sort || prev.desc !== next.desc) this.tree.setSort([{ key: next.sort as SortKey, desc: next.desc }]);
    if (initial || prev.group !== next.group) this.tree.setGroupBy(next.group as GroupBy);
    if (!initial && prev.allWorkspaces !== next.allWorkspaces) {
      void vscode.workspace.getConfiguration('chattrail').update('scope', next.allWorkspaces ? 'all' : 'workspace', vscode.ConfigurationTarget.Global);
    }
    const q = panelQuery(next);
    if (initial || q !== this.tree.query) this.tree.setQuery(q);
    if (initial || prev.text !== next.text || q !== panelQuery(prev)) this.tree.setSearch(next.text);
  }

  private postInit(collapseFilters = false): void {
    if (!this.view) return;
    const sources = [...new Set(this.sources())].sort().map((id) => ({ id, label: sourceLabel(id) }));
    void this.view.webview.postMessage({ type: 'init', state: this.state, sources, collapseFilters });
    this.postStatus();
  }

  private postStatus(): void {
    if (!this.view?.visible) return;
    const s = this.tree.searchState;
    const shown = this.tree.filtered().length;
    let text: string;
    if (s) {
      const matches = [...s.hits.values()].reduce((n, l) => n + l.length, 0);
      text = !shown ? t('No sessions match "{0}"', s.text) : shown === 1 ? t('1 session · {0} matching lines', matches) : t('{0} sessions · {1} matching lines', shown, matches);
      if (s.truncated) text += ' · ' + t('first {0} results', 3000);
    } else text = this.tree.scopeMessage ?? (shown === 1 ? t('1 session') : t('{0} sessions', shown));
    void this.view.webview.postMessage({ type: 'status', text, searching: !!s });
  }

  private html(w: vscode.Webview): string {
    const nonce = newId() + newId();
    const js = w.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, 'dist', 'webview', 'search.js'));
    const css = w.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, 'dist', 'webview', 'search.css'));
    const csp = `default-src 'none'; img-src data:; style-src ${w.cspSource}; script-src 'nonce-${nonce}'`; // img-src data: = chevron mask
    const L = {
      placeholder: t('Search titles and messages…'),
      clear: t('Clear'),
      sortBy: t('Sort'),
      groupBy: t('Group'),
      newest: t('Newest first'),
      oldest: t('Oldest first'),
      az: t('A → Z'),
      za: t('Z → A'),
      most: t('Largest first'),
      least: t('Smallest first'),
      filters: t('Filters'),
      source: t('Source'),
      status: t('Status'),
      period: t('Period'),
      favOnly: t('Favorites only'),
      allWs: t('All workspaces'),
      reset: t('Reset filters'),
      any: t('Any'),
      sorts: { updated: t('Last modified'), created: t('Created'), title: t('Title'), length: t('Length'), resumed: t('Last resumed'), workspace: t('Workspace') },
      groups: { date: t('Date'), none: t('None'), source: t('Source'), workspace: t('Workspace'), folder: t('Folder'), tag: t('Tag'), status: t('Status') },
      statuses: { open: t('Open'), resolved: t('Resolved'), revisit: t('Revisit') },
      periods: { any: t('Any time'), today: t('Today'), '7d': t('Last 7 days'), '30d': t('Last 30 days'), '90d': t('Last 90 days'), '365d': t('Last year') },
    };
    const data = JSON.stringify(L).replace(/</g, '\\u003c');
    return `<!DOCTYPE html><html lang="${vscode.env.language}"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${css}"></head>
<body><div id="app"></div>
<script nonce="${nonce}">window.__L10N__=${data};</script>
<script nonce="${nonce}" src="${js}"></script></body></html>`;
  }
}
