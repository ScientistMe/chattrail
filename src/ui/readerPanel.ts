// Session Reader webview — sez. 9.2. Messages are validated with zod (NFR-SEC-004).
import * as path from 'node:path';
import * as vscode from 'vscode';
import { z } from 'zod';
import { sourceLabel } from '../core/model';
import { newId } from '../core/util';
import type { MetadataService } from '../services/metadataService';
import type { SessionStore } from '../services/sessionStore';
import type { Repository } from '../storage/repository';
import type { ResumeService } from '../resume/resumeService';
import { bytes, num, shortDateTime } from './format';
import { locale, t } from './l10n';


const Msg = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('loadMore'), from: z.number().int().min(0), count: z.number().int().min(1).max(100000) }),
  z.object({ type: z.literal('setTitle'), title: z.string().max(500) }),
  z.object({ type: z.literal('setStatus'), status: z.enum(['open', 'resolved', 'revisit']) }),
  z.object({ type: z.literal('addTag') }),
  z.object({ type: z.literal('removeTag'), tag: z.string().max(200) }),
  z.object({ type: z.literal('setDescription'), text: z.string().max(100000) }),
  z.object({ type: z.literal('bookmark'), turnIndex: z.number().int() }),
  z.object({ type: z.literal('annotate'), turnIndex: z.number().int(), id: z.string().optional() }),
  z.object({ type: z.literal('deleteAnnotation'), id: z.string() }),
  z.object({ type: z.literal('hideTurns'), indices: z.array(z.number().int()).max(100000) }),
  z.object({ type: z.literal('unhideAll') }),
  z.object({ type: z.literal('savePrompt'), text: z.string().max(50000) }),
  z.object({ type: z.literal('copy'), text: z.string() }),
  z.object({ type: z.literal('insertCode'), code: z.string() }),
  z.object({ type: z.literal('newFile'), code: z.string(), language: z.string().max(50).optional() }),
  z.object({ type: z.literal('openDiff'), path: z.string(), diff: z.string() }),
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('resumeWith') }),
  z.object({ type: z.literal('compact') }),
  z.object({ type: z.literal('continueFromSummary') }),
  z.object({ type: z.literal('shareSummary') }),
  z.object({ type: z.literal('resumeFrom'), turnIndex: z.number().int() }),
  z.object({ type: z.literal('resumeSelected'), indices: z.array(z.number().int()) }),
  z.object({ type: z.literal('packSelected'), indices: z.array(z.number().int()) }),
  z.object({ type: z.literal('exportSelected'), indices: z.array(z.number().int()) }),
  z.object({ type: z.literal('revealFile') }),
  z.object({ type: z.literal('openSession'), id: z.string() }),
  z.object({ type: z.literal('moveToFolder') }),
  z.object({ type: z.literal('link') }),
]);
type Msg = z.infer<typeof Msg>;

export class ReaderPanel {
  private static panels = new Map<string, ReaderPanel>();
  private disposables: vscode.Disposable[] = [];

  static open(deps: ReaderDeps, sessionId: string, focusTurn?: number, find?: string): void {
    const existing = ReaderPanel.panels.get(sessionId);
    if (existing) {
      existing.panel.reveal();
      if (focusTurn !== undefined) void existing.panel.webview.postMessage({ type: 'focus', turnIndex: focusTurn, find });
      return;
    }
    const row = deps.store.get(sessionId) ?? deps.repo.getRow(sessionId);
    if (!row) {
      void vscode.window.showErrorMessage(t('Session not found'));
      return;
    }
    const panel = vscode.window.createWebviewPanel('chattrail.reader', deps.meta.get(sessionId).customTitle ?? row.title, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: false,
      localResourceRoots: [vscode.Uri.joinPath(deps.ctx.extensionUri, 'dist', 'webview')], // FR-RDR-013
    });
    ReaderPanel.panels.set(sessionId, new ReaderPanel(deps, panel, sessionId, focusTurn, find));
  }

  static refreshAll(ids?: string[]): void {
    for (const [id, p] of ReaderPanel.panels) if (!ids || ids.includes(id)) p.postInit(false);
  }

  private constructor(private readonly d: ReaderDeps, readonly panel: vscode.WebviewPanel, private readonly sessionId: string, private focusTurn?: number, private find?: string) {
    panel.webview.html = this.html();
    panel.onDidDispose(() => this.dispose(), null, this.disposables);
    panel.webview.onDidReceiveMessage((raw) => this.onMessage(raw), null, this.disposables);
  }

  private dispose(): void {
    ReaderPanel.panels.delete(this.sessionId);
    this.disposables.forEach((x) => x.dispose());
  }

  private html(): string {
    const w = this.panel.webview;
    const nonce = newId() + newId();
    const js = w.asWebviewUri(vscode.Uri.joinPath(this.d.ctx.extensionUri, 'dist', 'webview', 'reader.js'));
    const css = w.asWebviewUri(vscode.Uri.joinPath(this.d.ctx.extensionUri, 'dist', 'webview', 'reader.css'));
    const csp = `default-src 'none'; img-src ${w.cspSource} data:; style-src ${w.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${w.cspSource}`;
    const strings = JSON.stringify(readerStrings()).replace(/</g, '\\u003c');
    return `<!DOCTYPE html><html lang="${locale()}"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${css}"></head>
<body><div id="app" role="main"></div>
<script nonce="${nonce}">window.__L10N__=${strings};</script>
<script nonce="${nonce}" src="${js}"></script></body></html>`;
  }

  private postInit(first: boolean): void {
    const row = this.d.repo.getRow(this.sessionId);
    if (!row) return;
    const m = this.d.meta.get(this.sessionId);
    const total = this.d.repo.turnCount(this.sessionId);
    const links = m.links.map((l) => ({ id: l.sessionId, title: this.d.meta.get(l.sessionId).customTitle ?? this.d.store.get(l.sessionId)?.title ?? l.sessionId, note: l.note }));
    // derived sessions: forks made by ChatTrail (metadata) or sessions the tool itself started from this one (row.parent)
    const parentOf = (r: { id: string; parent?: { sessionId: string; fromTurn?: string } }) => this.d.meta.get(r.id).parent ?? r.parent;
    const children = this.d.store.all().filter((r) => parentOf(r)?.sessionId === this.sessionId).map((r) => ({ id: r.id, title: r.title, fromTurn: parentOf(r)?.fromTurn }));
    const pr = m.parent ?? row.parent;
    const parent = pr ? { id: pr.sessionId, title: this.d.store.get(pr.sessionId)?.title ?? pr.sessionId, fromTurn: pr.fromTurn } : undefined;
    const best = this.d.resume.bestOption({ ...row, turns: [] });
    const tokens = (row.stats.tokensIn ?? 0) + (row.stats.tokensOut ?? 0);
    void this.panel.webview.postMessage({
      type: 'init',
      first,
      header: {
        id: row.id,
        source: sourceLabel(row.source),
        sourceId: row.source,
        title: m.customTitle ?? row.title,
        workspace: row.workspace?.path,
        branch: row.git?.branch,
        created: shortDateTime(row.createdAt),
        updated: shortDateTime(row.updatedAt),
        updatedAt: row.updatedAt,
        models: row.models,
        messages: row.stats.promptCount + row.stats.responseCount,
        tokens: tokens ? `${row.stats.tokensEstimated ? '~' : ''}${num(tokens)}` : undefined,
        size: bytes(row.stats.fileSizeBytes),
        summary: row.summary,
        flags: row.flags,
        resumeLabel: best ? best.label : undefined,
        assistantName: sourceLabel(row.source).split(' ')[0],
      },
      meta: m,
      folders: m.folderIds.map((f) => this.d.meta.folderPath(f)),
      links,
      children,
      parent,
      total,
      focusTurn: this.focusTurn,
      find: first ? this.find : undefined,
    });
    if (first) {
      const from = this.focusTurn !== undefined ? 0 : 0;
      const count = this.focusTurn !== undefined ? Math.max(50, this.focusTurn + 10) : 50; // FR-RDR-004
      void this.panel.webview.postMessage({ type: 'turns', from, turns: this.d.repo.getTurns(this.sessionId, from, count), total });
      this.focusTurn = undefined;
    }
  }

  private async onMessage(raw: unknown): Promise<void> {
    const parsed = Msg.safeParse(raw);
    if (!parsed.success) return;
    const msg: Msg = parsed.data;
    const id = this.sessionId;
    const meta = this.d.meta;
    switch (msg.type) {
      case 'ready': this.postInit(true); break;
      case 'loadMore':
        void this.panel.webview.postMessage({ type: 'turns', from: msg.from, turns: this.d.repo.getTurns(id, msg.from, msg.count), total: this.d.repo.turnCount(id) });
        break;
      case 'setTitle': meta.update(id, (m) => (m.customTitle = msg.title.trim() || undefined)); this.panel.title = msg.title; break;
      case 'setStatus': meta.update(id, (m) => (m.status = msg.status)); break;
      case 'addTag': await vscode.commands.executeCommand('chattrail.addTag', id); break;
      case 'removeTag': meta.update(id, (m) => (m.tags = m.tags.filter((x) => x !== msg.tag))); break;
      case 'setDescription': meta.update(id, (m) => (m.description = msg.text.trim() || undefined)); break;
      case 'bookmark': {
        const has = meta.get(id).bookmarks.some((b) => b.turnIndex === msg.turnIndex);
        if (has) meta.update(id, (m) => (m.bookmarks = m.bookmarks.filter((b) => b.turnIndex !== msg.turnIndex)));
        else {
          const note = await vscode.window.showInputBox({ prompt: t('Bookmark note (optional)') });
          if (note === undefined) return;
          meta.update(id, (m) => m.bookmarks.push({ turnIndex: msg.turnIndex, note: note || undefined, createdAt: new Date().toISOString() }));
        }
        break;
      }
      case 'annotate': {
        const cur = msg.id ? meta.get(id).annotations.find((a) => a.id === msg.id) : undefined;
        const text = await vscode.window.showInputBox({ prompt: t('Annotation'), value: cur?.text });
        if (!text) return;
        const now = new Date().toISOString();
        meta.update(id, (m) => {
          const a = m.annotations.find((x) => x.id === msg.id);
          if (a) {
            a.text = text;
            a.updatedAt = now;
          } else m.annotations.push({ id: newId(), turnIndex: msg.turnIndex, text, createdAt: now, updatedAt: now });
        });
        break;
      }
      case 'deleteAnnotation': meta.update(id, (m) => (m.annotations = m.annotations.filter((a) => a.id !== msg.id))); break;
      case 'hideTurns': meta.update(id, (m) => (m.removedTurns = [...new Set([...m.removedTurns, ...msg.indices])])); break;
      case 'unhideAll': meta.update(id, (m) => (m.removedTurns = [])); break;
      case 'savePrompt': await vscode.commands.executeCommand('chattrail.savePrompt', msg.text, id); break;
      case 'copy': await vscode.env.clipboard.writeText(msg.text); vscode.window.setStatusBarMessage(t('Copied'), 2000); break;
      case 'insertCode': {
        const ed = vscode.window.activeTextEditor ?? vscode.window.visibleTextEditors[0];
        if (!ed) return void vscode.window.showWarningMessage(t('No editor to insert into'));
        await ed.edit((e) => e.replace(ed.selection, msg.code));
        break;
      }
      case 'newFile': {
        const doc = await vscode.workspace.openTextDocument({ content: msg.code, language: msg.language || undefined });
        await vscode.window.showTextDocument(doc);
        break;
      }
      case 'openDiff': await openDiff(msg.path, msg.diff); break;
      case 'resume': await this.d.resume.resume(id); break;
      case 'resumeWith': await vscode.commands.executeCommand('chattrail.resumeWith', id); break;
      case 'compact': await vscode.commands.executeCommand('chattrail.compactSession', id); break;
      case 'continueFromSummary': await vscode.commands.executeCommand('chattrail.continueFromSummary', id); break;
      case 'shareSummary': await vscode.commands.executeCommand('chattrail.shareSummary', id); break;
      case 'resumeFrom': await this.d.resume.resume(id, { fromTurn: msg.turnIndex }); break;
      case 'resumeSelected': await this.d.resume.resume(id, { selectedTurns: msg.indices }); break;
      case 'packSelected': {
        const pack = this.d.resume.buildPack([id], { selectedTurns: msg.indices }, false);
        const doc = await vscode.workspace.openTextDocument({ content: pack.markdown, language: 'markdown' });
        await vscode.window.showTextDocument(doc);
        break;
      }
      case 'exportSelected': await vscode.commands.executeCommand('chattrail.exportMarkdown', id, msg.indices); break;
      case 'revealFile': {
        const row = this.d.repo.getRow(id);
        if (row) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(row.sourceFile));
        break;
      }
      case 'openSession': ReaderPanel.open(this.d, msg.id); break;
      case 'moveToFolder': await vscode.commands.executeCommand('chattrail.moveToFolder', id); break;
      case 'link': await vscode.commands.executeCommand('chattrail.linkSession', id); break;
    }
  }
}

export interface ReaderDeps {
  ctx: vscode.ExtensionContext;
  repo: Repository;
  meta: MetadataService;
  store: SessionStore;
  resume: ResumeService;
}

/** Open a unified diff in the native diff editor using in-memory documents (FR-RDR-003). */
async function openDiff(filePath: string, diff: string): Promise<void> {
  const before: string[] = [];
  const after: string[] = [];
  for (const line of diff.split('\n')) {
    if (line.startsWith('---') || line.startsWith('+++') || line.startsWith('@@') || line.startsWith('***')) continue;
    if (line.startsWith('-')) before.push(line.slice(1));
    else if (line.startsWith('+')) after.push(line.slice(1));
    else {
      before.push(line.replace(/^ /, ''));
      after.push(line.replace(/^ /, ''));
    }
  }
  const lang = path.extname(filePath).slice(1);
  const a = await vscode.workspace.openTextDocument({ content: before.join('\n'), language: lang || undefined });
  const b = await vscode.workspace.openTextDocument({ content: after.join('\n'), language: lang || undefined });
  await vscode.commands.executeCommand('vscode.diff', a.uri, b.uri, `${path.basename(filePath)} (${t('session change')})`);
}

function readerStrings(): Record<string, string> {
  return {
    you: t('You'), resume: t('Resume'), resumeWith: t('Resume with…'), resumeFromHere: t('Resume from here'),
    loadMore: t('Load more'), loadAll: t('Load all'), copy: t('Copy'), insert: t('Insert'), newFile: t('Open as file'),
    bookmark: t('Bookmark'), annotate: t('Annotate'), copyRef: t('Copy reference'), copyTurn: t('Copy turn'), savePrompt: t('Save to prompt library'), hide: t('Hide turn'),
    select: t('Select turns'), copySelected: t('Copy selected'), hideSelected: t('Hide selected'), exportSelected: t('Export excerpt'),
    packSelected: t('Create Context Pack'), resumeSelected: t('Resume with selected'), cancel: t('Cancel'),
    find: t('Find in session'), wholeWord: t('Whole word'), regex: t('Regex'), results: t('{0} of {1}'),
    hidden: t('Hidden: {0} turns'), showOriginal: t('show the full original conversation'), bookmarks: t('Bookmarks'),
    compact: t('Compact'), compactTip: t('Summarize this session into a compact context (AI or local)'),
    compactSummary: t('Compact summary'), compactAgain: t('Compact again'), continueFromSummary: t('Continue from summary'),
    share: t('Share…'), byModel: t('by {0}'), localSummary: t('local summary, no AI'), outdated: t('outdated: the session continued'),
    description: t('Description'), editDescription: t('Edit description'), save: t('Save'), addTag: t('Add tag'),
    linked: t('Linked sessions'), derived: t('Forks / derived'), parent: t('Derived from'), link: t('Link to session…'),
    revealFile: t('Show source file'), folder: t('Move to folder…'), status: t('Status'), open: t('Open'), resolved: t('Resolved'),
    revisit: t('Revisit'), openDiff: t('Open visual diff'), exit: t('exit'), thinking: t('Thinking'), output: t('Output'),
    entities: t('Entities'), files: t('Files'), commands: t('Commands'), errors: t('Errors'), urls: t('URLs'),
    archivedBanner: t('The original session was deleted by the tool: you are viewing the archived copy.'),
    promptsOnlyBanner: t('Only the prompts of this session are readable.'),
    compacted: t('This session was compacted by the tool; the summary is shown above.'),
    interrupted: t('interrupted'), messages: t('messages'), tokens: t('tokens'), noTurns: t('No messages'),
  };
}
