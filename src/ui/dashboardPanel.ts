// ChatTrail dashboard (FR-AN-001…005): one panel with overview, unfinished chats, recap, "already discussed", file history
// and prompt library. All figures are computed locally. Messages are validated with zod (NFR-SEC-004).
import * as vscode from 'vscode';
import { z } from 'zod';
import { config } from '../core/config';
import { Logger } from '../core/logger';
import { type SessionRow, sourceLabel } from '../core/model';
import { debounce, newId, promptOpening } from '../core/util';
import {
  dashboard, type DashboardInput, recap, recapMarkdown, type RecapRange, sessionsIn, isUnfinished, unfinished,
} from '../services/analytics';
import type { Category } from '../services/facts';
import { sessionTopic, similarChats } from '../services/similar';
import { redactSecrets } from '../resume/redaction';
import type { Deps } from './commands';
import { num, relative } from './format';
import { ReaderPanel } from './readerPanel';

const t = vscode.l10n.t;
const log = new Logger('dashboard');

export type DashboardView = 'overview' | 'unfinished' | 'recap' | 'similar' | 'files' | 'prompts';
export interface DashboardParams {
  text?: string;
  sessionId?: string;
  file?: string;
  range?: RecapRange;
}

const id = z.string().max(300);
const days = z.number().int().min(0).max(3650);
const source = z.string().max(40);
const Msg = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('overview'), days, source }),
  z.object({ type: z.literal('slice'), days, source, kind: z.enum(['day', 'week', 'category', 'source', 'project', 'model']), value: z.string().max(2000) }),
  z.object({ type: z.literal('unfinished') }),
  z.object({ type: z.literal('recap'), range: z.enum(['today', 'yesterday', 'week', 'lastWeek', 'last30']) }),
  z.object({ type: z.literal('similar'), text: z.string().max(20_000), sessionId: id.optional() }),
  z.object({ type: z.literal('files'), file: z.string().max(4000).optional() }),
  z.object({ type: z.literal('prompts') }),
  z.object({ type: z.literal('open'), id, turn: z.number().int().min(0).optional() }),
  z.object({ type: z.literal('resume'), id }),
  z.object({ type: z.literal('resolve'), id }),
  z.object({ type: z.literal('openFile'), path: z.string().max(4000) }),
  z.object({ type: z.literal('recapAction'), action: z.enum(['copy', 'open']), range: z.enum(['today', 'yesterday', 'week', 'lastWeek', 'last30']) }),
  z.object({ type: z.literal('promptSave'), id: id.optional(), title: z.string().max(200), text: z.string().min(1).max(50_000), tags: z.array(z.string().max(60)).max(20) }),
  z.object({ type: z.literal('promptFavorite'), id }),
  z.object({ type: z.literal('promptDelete'), id }),
  z.object({ type: z.literal('promptUse'), id }),
  z.object({ type: z.literal('settings'), query: z.enum(['chattrail.costs', 'chattrail.unfinished']) }),
]);
type Msg = z.infer<typeof Msg>;

export const categoryLabel = (c: Category): string => ({
  bugfix: t('Bug fixing'), feature: t('New features'), refactor: t('Refactoring'), tests: t('Tests'), docs: t('Documentation'),
  devops: t('Build & deploy'), review: t('Review & analysis'), question: t('Questions'), other: t('Other'),
})[c];

export const rangeLabel = (r: RecapRange): string => ({
  today: t('Today'), yesterday: t('Yesterday'), week: t('This week'), lastWeek: t('Last week'), last30: t('Last 30 days'),
})[r];

export function dashboardInput(d: Pick<Deps, 'repo' | 'store' | 'meta'>): DashboardInput {
  return { rows: d.store.all(), facts: d.repo.allFacts(), files: d.repo.allFiles(), meta: (x) => d.meta.get(x) };
}

export function recapText(d: Pick<Deps, 'repo' | 'store' | 'meta'>, range: RecapRange): string {
  const r = recap(dashboardInput(d), range);
  const day = (k: string) => new Date(`${k}T12:00:00`).toLocaleDateString(vscode.env.language, { day: 'numeric', month: 'long' });
  const md = recapMarkdown(r, {
    title: `${rangeLabel(range)} · ${r.from === r.to ? day(r.from) : `${day(r.from)} – ${day(r.to)}`}`,
    totals: t('{0} AI chats, {1} prompts, {2} files edited', num(r.sessions), num(r.prompts), num(r.files)),
    noProject: t('No project'),
    open: t('still open'),
    files: (n) => (n === 1 ? t('1 file') : t('{0} files', n)),
    category: (c) => categoryLabel(c),
  });
  return redactSecrets(md, config.redactionPatterns).text; // made to be shared
}

export class DashboardPanel {
  private static current?: DashboardPanel;
  private disposables: vscode.Disposable[] = [];
  /** last message sent per type, for the integration suite */
  readonly sent = new Map<string, unknown>();

  static open(d: Deps, view: DashboardView = 'overview', params: DashboardParams = {}): DashboardPanel {
    const cur = DashboardPanel.current;
    if (cur) {
      cur.panel.reveal();
      cur.show(view, params);
      return cur;
    }
    const panel = vscode.window.createWebviewPanel('chattrail.dashboard', t('ChatTrail Dashboard'), vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(d.ctx.extensionUri, 'dist', 'webview')],
    });
    panel.iconPath = vscode.Uri.joinPath(d.ctx.extensionUri, 'media', 'icon.png');
    return (DashboardPanel.current = new DashboardPanel(d, panel, view, params));
  }

  private constructor(private readonly d: Deps, private readonly panel: vscode.WebviewPanel, private view: DashboardView, private params: DashboardParams) {
    panel.webview.html = this.html();
    panel.webview.onDidReceiveMessage((raw) => this.onMessage(raw), null, this.disposables);
    const refresh = debounce(() => panel.visible && this.post({ type: 'refresh' }), 1500);
    d.store.on('changed', refresh);
    d.meta.on('changed', refresh);
    const prompts = () => this.sendPrompts();
    d.meta.on('prompts', prompts);
    panel.onDidChangeViewState(() => panel.visible && this.post({ type: 'refresh' }), null, this.disposables);
    panel.onDidDispose(() => {
      d.store.off('changed', refresh);
      d.meta.off('changed', refresh);
      d.meta.off('prompts', prompts);
      this.disposables.forEach((x) => x.dispose());
      DashboardPanel.current = undefined;
    }, null, this.disposables);
  }

  private post(m: { type: string } & Record<string, unknown>): void {
    this.sent.set(m.type, m);
    void this.panel.webview.postMessage(m);
  }

  private show(view: DashboardView, params: DashboardParams): void {
    this.view = view;
    this.params = params;
    const row = params.sessionId ? this.d.store.get(params.sessionId) : undefined;
    this.post({ type: 'show', view, params: { ...params, title: row ? this.title(row) : undefined } });
  }

  private title(r: SessionRow): string {
    return this.d.meta.get(r.id).customTitle ?? r.title;
  }

  private item(r: SessionRow, input: DashboardInput) {
    const f = input.facts.get(r.id);
    const title = this.title(r);
    return {
      id: r.id, title, opening: promptOpening(title, r.firstPrompt, 140), source: r.source, sourceLabel: sourceLabel(r.source), workspace: r.workspace?.name ?? '',
      when: relative(r.updatedAt), prompts: r.stats.promptCount, category: f?.category ?? 'other', unfinished: isUnfinished(f, this.d.meta.get(r.id)),
    };
  }

  private async onMessage(raw: unknown): Promise<void> {
    const parsed = Msg.safeParse(raw);
    if (!parsed.success) return void log.warn('message rejected', { issues: parsed.error.issues.length });
    try {
      await this.handle(parsed.data);
    } catch (e) {
      log.error('dashboard action failed', e);
      void vscode.window.showErrorMessage(t('ChatTrail: {0}', (e as Error).message));
    }
  }

  private async handle(m: Msg): Promise<void> {
    const { d } = this;
    switch (m.type) {
      case 'ready': {
        const sources = [...new Set(d.store.all().map((r) => r.source))].sort().map((s) => ({ id: s, label: sourceLabel(s) }));
        this.post({ type: 'init', sources });
        this.show(this.view, this.params);
        break;
      }
      case 'overview': {
        const t0 = Date.now();
        const input = dashboardInput(d);
        const prices = config.pricing;
        const data = dashboard(input, { days: m.days, source: m.source || undefined, prices });
        const open = unfinished(input, { maxAgeDays: config.unfinishedMaxAgeDays }).length;
        this.post({ type: 'overview', data, open, currency: config.currency, hasPrices: Object.keys(prices).length > 0, pending: d.repo.sessionsWithoutFacts().length });
        log.debug('overview computed', { ms: Date.now() - t0, sessions: input.rows.length });
        break;
      }
      case 'slice': {
        const input = dashboardInput(d);
        const rows = sessionsIn(input, { days: m.days, source: m.source || undefined }, { kind: m.kind, value: m.value });
        this.post({ type: 'slice', kind: m.kind, value: m.value, total: rows.length, items: rows.slice(0, 100).map((r) => this.item(r, input)) });
        break;
      }
      case 'unfinished': {
        const input = dashboardInput(d);
        const list = unfinished(input, { maxAgeDays: config.unfinishedMaxAgeDays });
        this.post({ type: 'unfinished', days: config.unfinishedMaxAgeDays, total: list.length, items: list.slice(0, 200).map((u) => ({ ...this.item(u.row, input), reasons: u.reasons, snippet: u.snippet, turn: u.turn })) });
        break;
      }
      case 'recap':
        this.post({ type: 'recap', range: m.range, data: recap(dashboardInput(d), m.range) });
        break;
      case 'recapAction': {
        const md = recapText(d, m.range);
        if (m.action === 'copy') {
          await vscode.env.clipboard.writeText(md);
          vscode.window.setStatusBarMessage(t('Copied'), 2500);
        } else await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: md, language: 'markdown' }), { preview: false });
        break;
      }
      case 'similar': {
        const input = dashboardInput(d);
        const row = m.sessionId ? d.store.get(m.sessionId) : undefined;
        const rows = input.rows.filter((r) => !d.meta.get(r.id).hidden);
        const hits = similarChats(d.repo, rows, row ? sessionTopic(d.repo, row) : m.text, { exclude: row?.id });
        this.post({ type: 'similar', items: hits.map((h) => ({ ...this.item(d.store.get(h.sessionId)!, input), score: h.score, snippet: h.snippet, terms: h.terms, turn: h.turnIndex })) });
        break;
      }
      case 'files': {
        const input = dashboardInput(d);
        if (m.file) {
          const items = d.repo.sessionsForFile(m.file)
            .map((x) => ({ x, r: d.store.get(x.sessionId) }))
            .filter((y): y is { x: typeof y.x; r: SessionRow } => !!y.r && !d.meta.get(y.r.id).hidden)
            .sort((a, b) => b.r.updatedAt.localeCompare(a.r.updatedAt))
            .map(({ x, r }) => ({ ...this.item(r, input), edits: x.edits, turn: x.lastTurn }));
          this.post({ type: 'file', file: m.file, items });
          break;
        }
        const files = new Map<string, { path: string; edits: number; sessions: number }>();
        for (const e of input.files) {
          if (d.meta.get(e.sessionId).hidden) continue;
          const f = files.get(e.path) ?? { path: e.path, edits: 0, sessions: 0 };
          f.edits += e.edits;
          f.sessions++;
          files.set(e.path, f);
        }
        this.post({ type: 'files', total: files.size, items: [...files.values()].sort((a, b) => b.sessions - a.sessions || b.edits - a.edits).slice(0, 1000) });
        break;
      }
      case 'prompts': this.sendPrompts(); break;
      case 'open': ReaderPanel.open(d, m.id, m.turn); break;
      case 'resume': await d.resume.resume(m.id); break;
      case 'resolve': d.meta.update(m.id, (x) => (x.status = 'resolved')); break;
      case 'openFile': await vscode.window.showTextDocument(vscode.Uri.file(m.path), { preview: true }); break;
      case 'promptSave': d.meta.savePrompt({ id: m.id, title: m.title, text: m.text, tags: m.tags }); break;
      case 'promptFavorite': {
        const p = d.meta.getPrompts().find((x) => x.id === m.id);
        if (p) d.meta.savePrompt({ ...p, favorite: !p.favorite });
        break;
      }
      case 'promptDelete': {
        const p = d.meta.getPrompts().find((x) => x.id === m.id);
        const ok = t('Delete');
        if (p && (await vscode.window.showWarningMessage(t('Delete the prompt "{0}"?', p.title), { modal: true }, ok)) === ok) d.meta.deletePrompt(m.id);
        break;
      }
      case 'promptUse': await vscode.commands.executeCommand('chattrail.usePrompt', m.id); break;
      case 'settings': await vscode.commands.executeCommand('workbench.action.openSettings', m.query); break;
    }
  }

  private sendPrompts(): void {
    const saved = this.d.meta.getPrompts();
    const texts = new Set(saved.map((p) => p.text));
    this.post({ type: 'prompts', items: saved, suggestions: this.d.repo.repeatedPrompts(30).filter((x) => !texts.has(x.text.trim())).slice(0, 8) });
  }

  private html(): string {
    const w = this.panel.webview;
    const nonce = newId() + newId();
    const uri = (f: string) => w.asWebviewUri(vscode.Uri.joinPath(this.d.ctx.extensionUri, 'dist', 'webview', f));
    const csp = `default-src 'none'; img-src ${w.cspSource} data:; style-src ${w.cspSource}; script-src 'nonce-${nonce}'`;
    const data = JSON.stringify(strings()).replace(/</g, '\\u003c');
    return `<!DOCTYPE html><html lang="${vscode.env.language}"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri('dashboard.css')}"></head>
<body><div id="app"></div>
<script nonce="${nonce}">window.__L10N__=${data};</script>
<script nonce="${nonce}" src="${uri('dashboard.js')}"></script></body></html>`;
  }
}

function strings() {
  return {
    lang: vscode.env.language,
    views: { overview: t('Overview'), unfinished: t('Unfinished'), recap: t('Recap'), similar: t('Already discussed?'), files: t('File history'), prompts: t('Prompts') },
    subtitles: {
      overview: t('How you work with AI, computed on this machine'),
      unfinished: t('Chats that stopped halfway: pick one up again or close it'),
      recap: t('What you did with AI, ready for the stand-up'),
      similar: t('Before asking again, look at what you already have'),
      files: t('Every chat that edited a file'),
      prompts: t('Keep the prompts that work and reuse them'),
    },
    categories: Object.fromEntries((['bugfix', 'feature', 'refactor', 'tests', 'docs', 'devops', 'review', 'question', 'other'] as Category[]).map((c) => [c, categoryLabel(c)])),
    periods: { 7: t('7 days'), 30: t('30 days'), 90: t('90 days'), 365: t('1 year'), 0: t('All time') },
    ranges: { today: rangeLabel('today'), yesterday: rangeLabel('yesterday'), week: rangeLabel('week'), lastWeek: rangeLabel('lastWeek'), last30: rangeLabel('last30') },
    reasons: {
      noAnswer: t('No answer to your last message'), interrupted: t('Interrupted'), question: t('The AI is waiting for your reply'),
      error: t('The last step failed'), todo: t('Has steps left to do'), revisit: t('Marked to revisit'),
    },
    allTools: t('All tools'), period: t('Period'), tool: t('Tool'), prompts: t('Prompts'), sessions: t('Sessions'), tokens: t('Tokens'), projects: t('Projects'), filesEdited: t('Files edited'),
    promptsSent: t('prompts sent'), vsPrevious: t('vs previous period'), noPrevious: t('nothing in the previous period'),
    activeDays: t('Active days'), ofDays: t('{0} of {1} days'), commandsOk: t('Commands succeeded'), ofCommands: t('{0} of {1}'), closed: t('Chats completed'), ofChats: t('{0} of {1}'), noData: t('No data'),
    streak: t('Day streak'), best: t('best: {0}'), estimated: t('partly estimated'), inOut: t('{0} in · {1} out'),
    activity: t('Activity'), perDay: t('prompts per day, by tool'), perWeek: t('prompts per week, by tool'),
    calendar: t('Your year with AI'), calendarSub: t('prompts per day, click a day to see its chats'), less: t('Less'), more: t('More'),
    punch: t('When you work with AI'), punchSub: t('prompts by weekday and hour'), peak: t('Busiest time: {0} at {1}'),
    typeOfWork: t('What you use AI for'), typeSub: t('prompts by type of work, recognized from their words'), byTool: t('Tools'), byToolSub: t('share of prompts'), models: t('Models'), modelsSub: t('answers per model'),
    topProjects: t('Top projects'), topProjectsSub: t('prompts per project'), topFiles: t('Files AI edits most'), topFilesSub: t('edits per file'), longest: t('Longest chats'), longestSub: t('prompts in the period'),
    costs: t('Estimated cost'), costsSub: t('from your prices per million tokens'), setPrices: t('Set your model prices to see the estimated cost'), unpriced: t('No price for: {0}'),
    table: t('Show as table'), chart: t('Show as chart'), name: t('Name'), value: t('Value'), day: t('Day'), week: t('Week of {0}'), total: t('Total'),
    openCount: t('{0} chats left unfinished'), openCount1: t('1 chat left unfinished'), see: t('See them'), computing: t('Still analyzing {0} chats; figures will complete by themselves.'),
    close: t('Close'), openChat: t('Open'), resume: t('Resume'), done: t('Mark as done'), more100: t('Showing the first {0} of {1}'), emptyPeriod: t('No AI chats in this period'), emptyPeriodSub: t('Try a longer period or another tool.'),
    noUnfinished: t('Nothing left hanging'), noUnfinishedSub: t('No unfinished chats in the last {0} days.'), changeDays: t('Change'), unfinishedCount: t('{0} chats in the last {1} days'), all: t('All'),
    copy: t('Copy'), openMd: t('Open as document'), recapEmpty: t('No AI chats in this period'), recapEmptySub: t('Pick another period.'), stillOpen: t('still open'), noProject: t('No project'),
    chats: t('chats'), similarPlaceholder: t('What are you about to ask? For example: rate limiting with Redis'), search: t('Search'), similarTo: t('Chats like "{0}"'), noSimilar: t('This looks new'), noSimilarSub: t('No past chat covers the same topic.'),
    match: t('match'), similarIntro: t('Describe a problem in your own words'), similarIntroSub: t('ChatTrail compares it with every chat you had, in any tool and project.'),
    filterFiles: t('Filter files…'), filesCount: t('{0} files edited by AI'), noFiles: t('No file edits found'), noFilesSub: t('Files appear here when an AI tool edits them.'), fileNoChats: t('No AI chat edited this file'), fileNoChatsSub: t('Only edits recorded by the AI tools are known.'),
    edits: t('{0} edits'), edits1: t('1 edit'), editsWord: t('edits'), mostly: t('mostly {0}'), allFiles: t('All files'), openFile: t('Open file'), chatsN: t('{0} chats'), chats1: t('1 chat'),
    newPrompt: t('New prompt'), promptTitle: t('Title'), promptText: t('Prompt. Use {{name}} for the parts that change.'), promptTags: t('Tags, separated by commas'), save: t('Save'), cancel: t('Cancel'), edit: t('Edit'), del: t('Delete'), use: t('Use'), favorite: t('Favorite'),
    used: t('used {0} times'), used1: t('used once'), usedSessions: t('typed in {0} chats'), suggestions: t('You keep typing these'), suggestionsSub: t('Prompts you wrote identically in more than one chat'), saveIt: t('Save to library'), noPrompts: t('Your library is empty'),
    noPromptsSub: t('Save a prompt here, or from any message in the reader.'), filterPrompts: t('Filter prompts…'),
    promptsN: t('{0} prompts'), prompts1: t('1 prompt'),
  };
}
