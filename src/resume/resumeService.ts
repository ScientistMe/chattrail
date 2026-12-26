// Resume — sez. 9.3. Strategy selection, target detection, execution, verification, fallback and child linking.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { config, type Strategy } from '../core/config';
import { Logger } from '../core/logger';
import { type NormalizedSession, type SessionRow, sourceLabel } from '../core/model';
import { newId, samePath } from '../core/util';
import type { Indexer } from '../indexer/indexer';
import type { MetadataService } from '../services/metadataService';
import type { Repository } from '../storage/repository';
import { buildContextPack, type PackInput, type PackStrings } from './contextPack';
import { chatAddress, type ChatAddress } from './vscodeChat';
import { commandLine, mergeRecipes, type Recipe, type ShellKind, substitute, type Vars } from './recipes';
import { restoreTarget, restoreTranscript } from './restore';
import { locale, t } from '../ui/l10n';

const log = new Logger('resume');

export interface ResumeOptions {
  fromTurn?: number;
  selectedTurns?: number[];
  includeSessions?: string[];
  extraInstruction?: string;
  targetId?: string;
  strategy?: Strategy;
  fork?: boolean;
  /** build the pack from the session's compact summary (+ last turns) instead of the heuristic sections */
  useSummary?: boolean;
}

export interface TargetOption {
  targetId: string;
  strategy: Strategy;
  label: string;
  group: 'same' | 'other' | 'clipboard';
  available: boolean;
  reason?: string;
  fix?: string;
}

interface PendingResume {
  sessionId: string;
  opts: ResumeOptions;
  workspace: string;
  expires: number;
  /** VS Code workspace storage folder the target window must have ('' = window without a folder) */
  storageDir?: string;
  /** editor that asked: the DB may be shared between VS Code, Cursor… */
  app: string;
}
const PENDING = 'resume.pending';

const BUILTIN_BINARIES = new Set(['claude', 'codex', 'gemini', 'aider', 'cursor-agent', 'cline', 'q', 'copilot']);

const KNOWN_INPUTS = [
  vscode.TabInputText, vscode.TabInputTextDiff, vscode.TabInputCustom, vscode.TabInputWebview, vscode.TabInputNotebook, vscode.TabInputNotebookDiff, vscode.TabInputTerminal,
];

export function packStrings(): PackStrings {
  return {
    instruction: (tool, date, ws) =>
      t('You are resuming a previous conversation held with {0} on {1}{2}. Read the context, do not repeat work already done, briefly confirm the current state and continue from "Next steps".',
        tool, date, ws ? t(' in project `{0}`', ws) : ''),
    instructionMulti: (n) =>
      t('You are resuming work spread across {0} previous conversations. Read the context, do not repeat work already done, briefly confirm the current state and continue from "Next steps".', n),
    sections: {
      summary: t('Summary'), decisions: t('Decisions'), files: t('Files touched'), commands: t('Relevant commands'),
      openErrors: t('Open problems'), next: t('Next steps'), notes: t('User notes'), lastTurns: t('Last turns (verbatim)'),
      appendix: t('Appendix: full transcript'), sessions: t('Sessions'), goal: t('Goal'), facts: t('Key facts'),
    },
    you: t('You'),
    promptsOnlyBanner: t('Note: only the user prompts of this session are readable.'),
  };
}

export class ResumeService {
  private binCache = new Map<string, { path?: string; at: number }>();
  private watchers: vscode.Disposable[] = [];

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly repo: Repository,
    private readonly meta: MetadataService,
    private readonly indexer: Indexer,
  ) {
    ctx.subscriptions.push(vscode.extensions.onDidChange(() => this.binCache.clear()));
  }

  recipes(): Record<string, Recipe> {
    return mergeRecipes(config.recipes);
  }

  // ---------- chats stored by VS Code (Copilot Chat) ----------
  private get userDir(): string {
    return path.dirname(path.dirname(this.ctx.globalStorageUri.fsPath));
  }
  /** Workspace storage folder of this window; undefined without an open folder. */
  private get storageDir(): string | undefined {
    return this.ctx.storageUri && vscode.workspace.workspaceFolders?.length ? path.dirname(this.ctx.storageUri.fsPath) : undefined;
  }
  private lookupChat(s: { id?: string }): { address?: ChatAddress; reason?: string } {
    // tree rows are complete already: no query per row
    const row = 'sourceFile' in s ? (s as SessionRow) : s.id ? this.repo.getRow(s.id) : undefined;
    if (!row) return { reason: t('Session not found') };
    const r = chatAddress(row, this.userDir, this.indexer.hostChatId(row.id));
    if ('address' in r) return { address: r.address };
    return { reason: r.problem === 'otherEditor' ? t('This chat was made in another editor or profile folder') : t('VS Code has no chat for this session (it was started from a terminal)') };
  }
  /** true when the chat can be loaded by this window as it is */
  private chatIsHere(a: ChatAddress): boolean {
    if (a.emptyWindow) return !vscode.workspace.workspaceFolders?.length;
    return !a.storageDir || (!!this.storageDir && samePath(a.storageDir, this.storageDir));
  }

  // ---------- detection (FR-RES-003) ----------
  findBinary(names: string[]): string | undefined {
    for (const name of names) {
      const override = config.cliPaths[name];
      if (override && fs.existsSync(override)) return override;
      const hit = this.binCache.get(name);
      if (hit && Date.now() - hit.at < 60_000) {
        if (hit.path) return hit.path;
        continue;
      }
      const dirs = (process.env.PATH ?? '').split(path.delimiter).concat(
        [path.join(os.homedir(), '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin', path.join(os.homedir(), '.npm-global', 'bin'), path.join(os.homedir(), '.claude', 'local')],
      );
      const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').concat(['']) : [''];
      let found: string | undefined;
      outer: for (const d of dirs) {
        if (!d) continue;
        for (const e of exts) {
          const p = path.join(d, name + e.toLowerCase());
          try {
            fs.accessSync(p, fs.constants.X_OK);
            if (fs.statSync(p).isFile()) {
              found = p;
              break outer;
            }
          } catch {
            /* next */
          }
        }
      }
      this.binCache.set(name, { path: found, at: Date.now() });
      if (found) return found;
    }
    return undefined;
  }

  private extInstalled(id?: string): boolean {
    return !id || !!vscode.extensions.getExtension(id);
  }

  /** All target/strategy combinations for a session, available or not (FR-RES-002). */
  options(s: NormalizedSession | { id?: string; source: string; flags: { isArchivedOnly: boolean }; workspace?: { path: string } }): TargetOption[] {
    const out: TargetOption[] = [];
    const trusted = vscode.workspace.isTrusted;
    // a chat deleted by Claude can be put back from the archive (its row then points to the archived copy)
    const gone = s.flags.isArchivedOnly && !(s.source === 'claude' && 'sourceFile' in s && fs.existsSync(s.sourceFile));
    const off = new Set(config.disabledTargets);
    for (const [id, r] of Object.entries(this.recipes())) {
      if (off.has(id)) continue;
      const same = r.sources.includes(s.source);
      const extOk = this.extInstalled(r.requiresExtension);
      const bin = r.binary ? this.findBinary(r.binary) : undefined;
      const extReason = r.requiresExtension ? t('Install the extension {0}', r.requiresExtension) : undefined;
      const binReason = r.binary ? t('CLI `{0}` not found in PATH (set chattrail.resume.cliPaths)', r.binary[0]!) : undefined;
      if (same && r.native) {
        const reason = gone ? t('The original session was deleted by the tool (archived copy only)') : !extOk ? extReason : undefined;
        out.push({ targetId: id, strategy: 'native', label: t('{0} — reopen this session', r.label), group: 'same', available: !reason, reason });
      }
      if (same && r.nativeChat) {
        const reason = gone ? t('The original session was deleted by the tool (archived copy only)') : this.lookupChat(s).reason; // VS Code itself opens it: no extension needed
        out.push({ targetId: id, strategy: 'native', label: t('{0} — reopen this session', r.label), group: 'same', available: !reason, reason });
      }
      if (same && r.cli) {
        const reason = gone ? t('The original session was deleted by the tool (archived copy only)') : !trusted ? t('Disabled in untrusted workspaces') : !bin ? binReason : undefined;
        out.push({ targetId: id, strategy: 'cli', label: t('{0} — resume in terminal', r.label), group: 'same', available: !reason, reason });
      }
      if (r.newChatWithContext) {
        out.push({ targetId: id, strategy: 'newChatWithContext', label: t('{0} — new chat with context', r.label), group: same ? 'same' : 'other', available: extOk, reason: extOk ? undefined : extReason });
      } else if (r.newChatCli) {
        const reason = !trusted ? t('Disabled in untrusted workspaces') : !bin ? binReason : undefined;
        out.push({ targetId: id, strategy: 'newChatWithContext', label: t('{0} — new session with context', r.label), group: same ? 'same' : 'other', available: !reason, reason });
      }
    }
    out.push({ targetId: 'clipboard', strategy: 'clipboard', label: t('Copy Context Pack to clipboard'), group: 'clipboard', available: true });
    return out;
  }

  /** FR-RES-002: first available strategy following strategyOrder, preferring the session's own tool. */
  bestOption(s: NormalizedSession): TargetOption | undefined {
    const opts = this.options(s).filter((o) => o.available);
    for (const st of config.strategyOrder) {
      const same = opts.find((o) => o.strategy === st && (o.group === 'same' || o.group === 'clipboard'));
      if (same) return same;
    }
    return opts.find((o) => o.strategy === 'clipboard');
  }

  // ---------- packs ----------
  packDir(): string {
    const loc = config.packLocation;
    const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (loc === 'workspace' && ws) return path.join(ws, '.chattrail', 'packs');
    if (loc === 'temp') return path.join(os.tmpdir(), 'chattrail-packs');
    return path.join(this.ctx.globalStorageUri.fsPath, 'packs');
  }

  /** FR-RES-054 cleanup of packs older than 14 days. */
  cleanupPacks(): void {
    const dir = this.packDir();
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      const p = path.join(dir, f);
      try {
        if (Date.now() - fs.statSync(p).mtimeMs > 14 * 86_400_000) fs.unlinkSync(p);
      } catch {
        /* */
      }
    }
  }

  buildPack(sessionIds: string[], o: ResumeOptions, crossTool: boolean, maxInputTokens?: number) {
    const inputs: PackInput[] = [];
    for (const id of sessionIds.slice(0, 30)) {
      // FR-RES-041
      const s = this.repo.getSession(id);
      if (!s) continue;
      const meta = this.meta.get(id);
      const compact = o.useSummary && meta.compact ? { markdown: meta.compact.markdown, mode: meta.compact.mode } : undefined;
      inputs.push({ session: s, meta, compact, fromTurn: sessionIds.length === 1 ? o.fromTurn : undefined, selectedTurns: sessionIds.length === 1 ? o.selectedTurns : undefined });
    }
    if (!inputs.length) throw new Error(t('Session not found'));
    return buildContextPack(inputs, {
      profile: config.packProfile,
      maxInputTokens,
      redact: crossTool,
      extraPatterns: config.redactionPatterns,
      extraInstruction: o.extraInstruction,
      strings: packStrings(),
      locale: locale(),
    });
  }

  writePack(markdown: string, sessionId: string): string {
    const dir = this.packDir();
    fs.mkdirSync(dir, { recursive: true });
    if (config.packLocation === 'workspace') this.suggestGitignore();
    const file = path.join(dir, `${sessionId.replace(/[^\w-]+/g, '_').slice(0, 60)}-${newId().slice(0, 6)}.pack.md`);
    fs.writeFileSync(file, markdown);
    return file;
  }

  private suggestGitignore(): void {
    const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!ws || this.ctx.workspaceState.get('chattrail.gitignoreAsked')) return;
    void this.ctx.workspaceState.update('chattrail.gitignoreAsked', true);
    void vscode.window.showInformationMessage(t('Add .chattrail/ to .gitignore?'), t('Add')).then((a) => {
      if (a) fs.appendFileSync(path.join(ws, '.gitignore'), '\n.chattrail/\n');
    });
  }

  // ---------- main entry ----------
  async resume(sessionId: string, o: ResumeOptions = {}): Promise<void> {
    const row = this.repo.getRow(sessionId);
    if (!row) {
      void vscode.window.showErrorMessage(t('Session not found'));
      return;
    }
    const session = { ...row, turns: [] } as NormalizedSession;
    const all = this.options(session);
    let chosen: TargetOption | undefined;
    if (o.targetId) chosen = all.find((x) => x.targetId === o.targetId && (!o.strategy || x.strategy === o.strategy) && x.available);
    else if (o.useSummary || o.fromTurn !== undefined || o.selectedTurns?.length || o.includeSessions?.length) {
      chosen = await this.pickTarget(session, true);
    } else chosen = this.bestOption(session);
    if (!chosen) return;

    if (row.flags.isArchivedOnly && row.source === 'claude' && (chosen.strategy === 'native' || chosen.strategy === 'cli')) {
      const done = await this.restoreDeleted(row);
      if (done === 'cancelled') return;
      if (done === 'context') {
        const ctx = all.find((x) => x.strategy === 'newChatWithContext' && x.group === 'same' && x.available) ?? all.find((x) => x.strategy === 'clipboard')!;
        await this.execute(sessionId, ctx, o, all);
        return;
      }
      if (done === 'restoredHere') {
        await this.execute(sessionId, chosen, o, all);
        return;
      }
    }

    // Copilot Chat loads a chat only in the window of the workspace it belongs to
    const addr = chosen.strategy === 'native' && this.recipes()[chosen.targetId]?.nativeChat ? this.lookupChat(row).address : undefined;
    if (addr && !this.chatIsHere(addr)) {
      if (await this.openChatWindow(sessionId, chosen, o, addr, row.workspace)) return;
      await this.execute(sessionId, chosen, o, all); // folder gone: the next strategy takes over
      return;
    }

    // FR-RES-004: correct working folder for native/cli
    if (!addr?.storageDir && !addr?.emptyWindow && (chosen.strategy === 'native' || chosen.strategy === 'cli') && row.workspace?.path) {
      const open = vscode.workspace.workspaceFolders?.map((f) => f.uri.fsPath) ?? [];
      if (!open.some((p) => samePath(p, row.workspace!.path)) && fs.existsSync(row.workspace.path)) {
        const here = t('Open here');
        const win = t('Open the folder in a new window and resume');
        const pick = await vscode.window.showInformationMessage(
          t('This session belongs to "{0}", which is not open in this window.', row.workspace.name),
          { modal: true },
          ...(chosen.strategy === 'native' && this.recipes()[chosen.targetId]?.onlyInItsFolder ? [win] : [here, win]),
        );
        if (!pick) return;
        if (pick === win) {
          this.setPending({ sessionId, opts: { ...o, targetId: chosen.targetId, strategy: chosen.strategy }, workspace: row.workspace.path });
          await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(row.workspace.path), { forceNewWindow: true });
          return;
        }
      }
    }
    await this.execute(sessionId, chosen, o, all);
  }

  /** separate method: the integration tests answer in its place */
  private askRestore(detail: string, ...actions: string[]): Thenable<string | undefined> {
    return vscode.window.showWarningMessage(t('Claude Code deleted this chat. Restore it?'), { modal: true, detail }, ...actions);
  }

  /** Claude Code deletes old chats: offer to put the archived copy back, so that Claude can reopen it. Asks every time. */
  private async restoreDeleted(row: SessionRow): Promise<'restored' | 'restoredHere' | 'context' | 'cancelled'> {
    const copy = this.indexer.archived(row.id);
    const folderExists = !!row.workspace?.path && fs.existsSync(row.workspace.path);
    const here = vscode.workspace.workspaceFolders?.[0];
    const target = copy && (folderExists ? copy.originalPath : here && restoreTarget(copy.originalPath, here.uri.fsPath));
    if (!copy || !target) return 'context';
    const restore = t('Restore and reopen');
    const context = t('New chat with context');
    const detail = [t('ChatTrail kept a complete copy. Only the missing file is put back in the folder of Claude Code: nothing is overwritten.')];
    if (!folderExists) detail.push(t('The folder of this chat no longer exists: it will be reopened in "{0}".', here!.name));
    const pick = await this.askRestore(detail.join('\n\n'), restore, context);
    if (!pick) return 'cancelled';
    if (pick === context) return 'context';
    try {
      const added = await restoreTranscript(copy.archivePath, target);
      await this.indexer.reindexPath('claude', target);
      log.info('deleted chat restored', { sessionId: row.id, added, folderExists });
      return folderExists ? 'restored' : 'restoredHere';
    } catch (e) {
      log.warn('restore failed', { sessionId: row.id, error: (e as Error).message });
      void vscode.window.showErrorMessage(t('The chat could not be restored: {0}', (e as Error).message));
      return 'cancelled';
    }
  }

  /** Called on activation: run a resume scheduled by a previous window (FR-RES-004). */
  async runPending(): Promise<void> {
    // in the shared DB, not in globalState: the folder may already be open in a window that is only brought to front
    const p = this.getPending();
    if (!p || p.app !== vscode.env.appName) return;
    const open = vscode.workspace.workspaceFolders?.map((f) => f.uri.fsPath) ?? [];
    if (p.expires < Date.now()) {
      this.repo.setKv(PENDING, '');
      return;
    }
    const wsFile = vscode.workspace.workspaceFile?.fsPath;
    const mine =
      p.storageDir === ''
        ? !open.length
        : open.some((x) => samePath(x, p.workspace)) || (!!wsFile && samePath(wsFile, p.workspace)) || (!!p.storageDir && !!this.storageDir && samePath(p.storageDir, this.storageDir));
    if (!mine) return;
    this.repo.setKv(PENDING, '');
    const all = this.options(this.repo.getRow(p.sessionId) ?? { source: '', flags: { isArchivedOnly: false } });
    const chosen = all.find((x) => x.targetId === p.opts.targetId && x.strategy === p.opts.strategy);
    if (chosen) await this.execute(p.sessionId, chosen, p.opts, all);
  }

  private setPending(p: Omit<PendingResume, 'expires' | 'app'>): void {
    this.repo.setKv(PENDING, JSON.stringify({ ...p, app: vscode.env.appName, expires: Date.now() + 120_000 } satisfies PendingResume));
  }
  private getPending(): PendingResume | undefined {
    try {
      return JSON.parse(this.repo.getKv(PENDING) || 'null') ?? undefined;
    } catch {
      return undefined;
    }
  }

  /** Opens the window a stored chat belongs to and leaves the resume to it. False when that is not possible. */
  private async openChatWindow(sessionId: string, chosen: TargetOption, o: ResumeOptions, a: ChatAddress, ws?: { path: string; name: string }): Promise<boolean> {
    const opts = { ...o, targetId: chosen.targetId, strategy: chosen.strategy };
    if (!a.emptyWindow && (!ws || !fs.existsSync(ws.path))) return false;
    // the same folder is open but with another storage (e.g. it was moved): VS Code cannot see the chat from here
    if (!a.emptyWindow && vscode.workspace.workspaceFolders?.some((f) => samePath(f.uri.fsPath, ws!.path))) return false;
    const win = t('Open the folder in a new window and resume');
    const here = t('Open it in this window and resume');
    const pick = a.emptyWindow
      ? await vscode.window.showInformationMessage(t('This chat was made in a window without a folder.'), { modal: true }, t('Open an empty window and resume'))
      : await vscode.window.showInformationMessage(t('This chat belongs to "{0}". VS Code can only reopen it there.', ws!.name), { modal: true }, win, here);
    if (!pick) return true; // cancelled
    this.setPending({ sessionId, opts, workspace: ws?.path ?? '', storageDir: a.emptyWindow ? '' : a.storageDir });
    if (a.emptyWindow) await vscode.commands.executeCommand('vscode.newWindow');
    else await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(ws!.path), { forceNewWindow: pick === win, forceReuseWindow: pick === here });
    return true;
  }

  /** Reopens a chat stored by VS Code by its address. The chat's file is only read by VS Code, never touched here. */
  private async openStoredChat(sessionId: string): Promise<boolean> {
    const row = this.repo.getRow(sessionId);
    const a = row && this.lookupChat(row).address;
    if (!a || !row || !this.chatIsHere(a) || !fs.existsSync(row.sourceFile)) return false;
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.from({ scheme: a.scheme, authority: a.authority, path: a.path }));
    // a chat editor has an input type extensions do not know; an address VS Code cannot open gives a text editor or nothing
    const isChat = () => {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      return !!tab && !KNOWN_INPUTS.some((k) => tab.input instanceof k);
    };
    for (let i = 0; i < 40 && !isChat(); i++) await new Promise((r) => setTimeout(r, 100));
    if (!isChat()) {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (tab?.input instanceof vscode.TabInputText && tab.input.uri.scheme === a.scheme) await vscode.window.tabGroups.close(tab);
      log.warn('VS Code did not open the chat', { scheme: a.scheme });
      return false;
    }
    if (config.copilotOpenIn === 'sidebar') {
      try {
        const label = vscode.window.tabGroups.activeTabGroup.activeTab?.label;
        await vscode.commands.executeCommand('workbench.action.chat.openInSidebar');
        // already in the chat view: newer versions (seen on 1.151) leave the editor tab open as a duplicate
        await new Promise((r) => setTimeout(r, 300));
        const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
        if (tab && isChat() && tab.label === label) await vscode.window.tabGroups.close(tab, true);
      } catch (e) {
        log.info('chat left in the editor', { error: (e as Error).message });
      }
    }
    log.info('stored chat opened', { scheme: a.scheme });
    return true;
  }

  async pickTarget(session: { id?: string; source: string; flags: { isArchivedOnly: boolean } }, contextOnly = false): Promise<TargetOption | undefined> {
    const all = this.options(session).filter((o) => !contextOnly || o.strategy === 'newChatWithContext' || o.strategy === 'clipboard');
    const groups: [TargetOption['group'], string][] = [
      ['same', t('Same tool')],
      ['other', t('Other installed tools')],
      ['clipboard', t('Clipboard')],
    ];
    type Item = vscode.QuickPickItem & { opt?: TargetOption };
    const items: Item[] = [];
    for (const [g, label] of groups) {
      const xs = all.filter((o) => o.group === g);
      if (!xs.length) continue;
      items.push({ label, kind: vscode.QuickPickItemKind.Separator });
      for (const o of xs.sort((a, b) => Number(b.available) - Number(a.available))) {
        items.push({
          label: (o.available ? '$(play) ' : '$(circle-slash) ') + o.label,
          detail: o.available ? undefined : o.reason,
          opt: o.available ? o : undefined,
        });
      }
    }
    const pick = await vscode.window.showQuickPick(items, { title: t('Resume with…'), matchOnDetail: true });
    if (pick && !pick.opt) {
      void vscode.window.showWarningMessage(pick.detail ?? t('Not available'));
      return undefined;
    }
    return pick?.opt;
  }

  private async execute(sessionId: string, chosen: TargetOption, o: ResumeOptions, all: TargetOption[]): Promise<void> {
    const order = config.strategyOrder;
    const startIdx = order.indexOf(chosen.strategy);
    const chain = [chosen, ...all.filter((x) => x.available && x !== chosen && (x.group === 'same' || x.group === 'clipboard') && order.indexOf(x.strategy) > startIdx)];
    let previousFailure: string | undefined;
    for (const opt of chain) {
      try {
        const ok = await this.run(sessionId, opt, o);
        if (ok === 'cancelled') return;
        if (ok) {
          this.record(sessionId, opt, true);
          if (previousFailure) {
            vscode.window.setStatusBarMessage(t('{0} failed, used: {1}', previousFailure, opt.label), 6000); // FR-RES-005 non-invasive
          }
          return;
        }
        previousFailure = opt.label;
        this.record(sessionId, opt, false, 'verification failed');
      } catch (e) {
        previousFailure = opt.label;
        log.warn('resume strategy failed', { target: opt.targetId, strategy: opt.strategy, error: (e as Error).message });
        this.record(sessionId, opt, false, (e as Error).message);
      }
    }
    void vscode.window.showErrorMessage(t('Resume failed: {0}', previousFailure ?? ''));
  }

  private record(sessionId: string, opt: TargetOption, ok: boolean, message?: string): void {
    const at = new Date().toISOString();
    this.meta.update(sessionId, (m) => {
      m.resumeHistory.push({ at, targetId: opt.targetId, strategy: opt.strategy, ok, message });
      m.resumeHistory = m.resumeHistory.slice(-50);
      if (ok) m.lastResumedAt = at;
    });
  }

  private vars(row: NonNullable<ReturnType<Repository['getRow']>>, extra: Vars = {}): Vars {
    return {
      sessionId: row.id,
      sourceSessionId: row.sourceSessionId,
      workspacePath: row.workspace?.path ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir(),
      model: row.models[0],
      ...extra,
    };
  }

  /** Returns true on success, false to try the next strategy, 'cancelled' if the user aborted. */
  private async run(sessionId: string, opt: TargetOption, o: ResumeOptions): Promise<boolean | 'cancelled'> {
    const row = this.repo.getRow(sessionId)!;
    const recipe = this.recipes()[opt.targetId];
    if (opt.strategy === 'native' && recipe?.nativeChat) return this.openStoredChat(sessionId);
    if (opt.strategy === 'native' && recipe?.native) {
      const spec = substitute(recipe.native, this.vars(row));
      const args = spec.args.map((a) => (a === '' || a === null ? undefined : a));
      return this.runVerified(() => vscode.commands.executeCommand(spec.command, ...args), recipe.verify?.timeoutMs ?? 5000, recipe.verify?.tab !== false);
    }
    if (opt.strategy === 'cli' && recipe?.cli) {
      const spec = substitute(o.fork && recipe.forkCli ? recipe.forkCli : recipe.cli, this.vars(row));
      return this.runCli(recipe, spec.args, spec.cwd, `${t('Resume')}: ${row.title}`);
    }
    // context-based strategies
    const ids = o.includeSessions?.length ? o.includeSessions : [sessionId];
    const crossTool = opt.strategy === 'clipboard' || !recipe?.sources.includes(row.source);
    let pack = this.buildPack(ids, o, crossTool);
    const file = this.writePack(pack.markdown, sessionId);
    const preview = config.previewPack;
    if (preview === 'always' || (preview === 'cross-tool' && crossTool)) {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      await vscode.window.showTextDocument(doc, { preview: false });
      const send = opt.strategy === 'clipboard' ? t('Copy') : t('Send to {0}', recipe?.label ?? opt.targetId);
      const msg = pack.redactions
        ? t('Context Pack ready (~{0} tokens, {1} secrets redacted). Edit it if needed, then continue.', pack.tokens, pack.redactions)
        : t('Context Pack ready (~{0} tokens). Edit it if needed, then continue.', pack.tokens);
      const a = await vscode.window.showInformationMessage(msg, send, t('Cancel'));
      if (a !== send) return 'cancelled';
      if (doc.isDirty) await doc.save();
      pack = { ...pack, markdown: fs.readFileSync(file, 'utf8') };
    }
    if (opt.strategy === 'clipboard') {
      await vscode.env.clipboard.writeText(pack.markdown);
      vscode.window.setStatusBarMessage(t('Context Pack copied to clipboard (~{0} tokens)', pack.tokens), 5000);
      return true;
    }
    const instruction = o.extraInstruction ?? t('Read the attached context and continue the work.');
    const vars = this.vars(row, { packPath: file, packUri: vscode.Uri.file(file).toString(), instruction, promptFileRef: `${recipe?.fileRefPrefix ?? '@'}${file}` });
    this.watchChild(sessionId, file, pack.marker, o);
    if (recipe?.newChatWithContext) {
      const spec = substitute(recipe.newChatWithContext, vars);
      const args = spec.args.map((a) => (a === '' || a === null ? undefined : a));
      if (!recipe.newChatWithContext.args.length) {
        // target has no prefill API: clipboard + focus (documented fallback)
        await vscode.env.clipboard.writeText(pack.markdown);
        await vscode.commands.executeCommand(spec.command);
        void vscode.window.showInformationMessage(t('{0} opened. The Context Pack is in the clipboard: paste it into the chat.', recipe.label));
        return true;
      }
      await vscode.commands.executeCommand(spec.command, ...args);
      return true;
    }
    if (recipe?.newChatCli) {
      const spec = substitute(recipe.newChatCli, vars);
      return this.runCli(recipe, spec.args, spec.cwd, `${t('Resume')}: ${row.title}`);
    }
    return false;
  }

  /** FR-RES-005: success if a new tab/webview appears (or active tab changes) within the timeout. */
  private async runVerified(fn: () => Thenable<unknown>, timeoutMs: number, expectTab = true): Promise<boolean> {
    const before = new Set(vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((x) => x.label + String(g.viewColumn))));
    const activeBefore = vscode.window.tabGroups.activeTabGroup.activeTab?.label;
    let changed = false;
    const sub = vscode.window.tabGroups.onDidChangeTabs(() => (changed = true));
    try {
      await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))]);
      if (!expectTab) return true;
      const deadline = Date.now() + Math.min(timeoutMs, 3000);
      while (!changed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
      const after = vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((x) => x.label + String(g.viewColumn)));
      return changed || after.some((x) => !before.has(x)) || vscode.window.tabGroups.activeTabGroup.activeTab?.label !== activeBefore;
    } finally {
      sub.dispose();
    }
  }

  private async confirmBinary(bin: string, args: string[], cwd?: string): Promise<boolean> {
    // FR-RES-023: non-builtin binaries need explicit confirmation the first time
    const name = path.basename(bin).replace(/\.(exe|cmd|bat)$/i, '');
    if (BUILTIN_BINARIES.has(name)) return true;
    const allowed = this.ctx.globalState.get<string[]>('chattrail.allowedBinaries', []);
    const line = commandLine(bin, args, cwd, 'posix');
    if (allowed.includes(line)) return true;
    const ok = t('Run');
    const a = await vscode.window.showWarningMessage(t('A custom resume recipe wants to run:\n\n{0}', line), { modal: true }, ok);
    if (a !== ok) return false;
    await this.ctx.globalState.update('chattrail.allowedBinaries', [...allowed, line]);
    return true;
  }

  private shellKind(): ShellKind {
    const sh = (vscode.env.shell || '').toLowerCase();
    if (sh.includes('pwsh') || sh.includes('powershell')) return 'powershell';
    if (sh.endsWith('cmd.exe')) return 'cmd';
    if (sh.includes('fish')) return 'fish';
    return 'posix';
  }

  copyCommand(sessionId: string): string | undefined {
    const row = this.repo.getRow(sessionId);
    if (!row) return undefined;
    for (const [id, r] of Object.entries(this.recipes())) {
      if (config.disabledTargets.includes(id)) continue;
      if (!r.sources.includes(row.source) || !r.cli || !r.binary) continue;
      const spec = substitute(r.cli, this.vars(row));
      return commandLine(r.binary[0]!, spec.args, spec.cwd, this.shellKind());
    }
    return undefined;
  }

  /** FR-RES-022: named integrated terminal; with shell integration, exit code != 0 within 3 s ⇒ fallback. */
  private async runCli(recipe: Recipe, args: string[], cwd: string | undefined, name: string): Promise<boolean | 'cancelled'> {
    if (!vscode.workspace.isTrusted) return false; // NFR-SEC-007
    const bin = recipe.binary ? this.findBinary(recipe.binary) : undefined;
    if (!bin) return false;
    if (!(await this.confirmBinary(bin, args, cwd))) return 'cancelled';
    const term = vscode.window.createTerminal({ name, cwd: cwd && fs.existsSync(cwd) ? cwd : undefined });
    term.show();
    const si = await new Promise<vscode.TerminalShellIntegration | undefined>((resolve) => {
      if (term.shellIntegration) return resolve(term.shellIntegration);
      const sub = vscode.window.onDidChangeTerminalShellIntegration((e) => {
        if (e.terminal === term) {
          sub.dispose();
          resolve(e.shellIntegration);
        }
      });
      setTimeout(() => {
        sub.dispose();
        resolve(undefined);
      }, 2500);
    });
    if (!si) {
      term.sendText(commandLine(bin, args, undefined, this.shellKind()));
      return true;
    }
    const exec = si.executeCommand(bin, args);
    const code = await new Promise<number | undefined | 'running'>((resolve) => {
      const sub = vscode.window.onDidEndTerminalShellExecution((e) => {
        if (e.execution === exec) {
          sub.dispose();
          resolve(e.exitCode);
        }
      });
      setTimeout(() => {
        sub.dispose();
        resolve('running');
      }, 3000);
    });
    if (code !== 'running' && code !== undefined && code !== 0) {
      log.warn('cli exited early', { bin, code });
      return false;
    }
    return true;
  }

  // ---------- FR-RES-007: link the child session created from a context pack ----------
  private watchChild(parentId: string, packPath: string, marker: string, o: ResumeOptions): void {
    const packName = path.basename(packPath);
    const started = Date.now();
    const fromLabel = o.fromTurn !== undefined ? this.repo.getTurns(parentId, o.fromTurn, 1)[0]?.label : undefined;
    const handler = (id: string) => {
      if (id === parentId || Date.now() - started > 10 * 60_000) return;
      const row = this.repo.getRow(id);
      if (!row || Date.parse(row.createdAt) < started - 60_000) return;
      const first = this.repo.getTurns(id, 0, 2).map((x) => JSON.stringify(x.parts)).join(' ');
      if (!first.includes(packName) && !first.includes(marker.slice(0, 40))) return;
      this.meta.update(id, (m) => {
        m.parent = { sessionId: parentId, fromTurn: fromLabel };
        if (config.inheritMetadata) {
          const p = this.meta.get(parentId);
          m.tags = [...new Set([...m.tags, ...p.tags])];
          if (!m.folderIds.length) m.folderIds = [...p.folderIds];
        }
      });
      this.meta.link(parentId, id, t('derived via resume'));
      this.indexer.off('sessionIndexed', handler);
      log.info('child session linked', { parentId, child: id });
    };
    this.indexer.on('sessionIndexed', handler);
    const timer = setTimeout(() => this.indexer.off('sessionIndexed', handler), 10 * 60_000);
    this.watchers.push({ dispose: () => clearTimeout(timer) });
  }

  dispose(): void {
    this.watchers.forEach((w) => w.dispose());
  }

  labelFor(source: string): string {
    return sourceLabel(source);
  }
}
