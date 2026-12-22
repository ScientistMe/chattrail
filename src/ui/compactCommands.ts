// Session compaction commands: compact, continue from summary, share context, choose model, compress archive.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { config } from '../core/config';
import { Logger } from '../core/logger';
import { type CompactSummary, sourceLabel } from '../core/model';
import { estimateTokens } from '../core/util';
import { asLlm, chooseModel, confirmSend, resolveModel } from '../llm/vscodeLm';
import { text } from '../resume/contextPack';
import { redactSecrets } from '../resume/redaction';
import { packStrings } from '../resume/resumeService';
import type { Strategy } from '../core/config';
import { compactSession, type LlmModel } from '../services/compactor';
import type { Deps } from './commands';
import { bytes, shortDateTime } from './format';
import { ReaderPanel } from './readerPanel';
import { locale, t } from './l10n';

const log = new Logger('compact');

export type ShareAction = 'copySummary' | 'copyPack' | 'save' | 'open';

export function isOutdated(c: CompactSummary, updatedAt: string): boolean {
  return c.sourceUpdatedAt < updatedAt;
}

export function registerCompactCommands(d: Deps, reg: (id: string, fn: (...a: never[]) => unknown) => void, one: (arg?: never) => Promise<string | undefined>): void {
  /** Compact one session; returns the stored summary, or undefined when cancelled. */
  const compact = async (id: string): Promise<CompactSummary | undefined> => {
    const session = d.repo.getSession(id);
    if (!session) {
      void vscode.window.showErrorMessage(t('Session not found'));
      return undefined;
    }
    const meta = d.meta.get(id);
    const choice = await resolveModel();
    if (choice === undefined) return undefined;
    const fullTokens = session.turns.reduce((n, x) => n + estimateTokens(text(x.parts)), 0);
    let model: LlmModel | undefined;
    if (choice !== 'none') {
      const budget = Math.min(48_000, Math.max(1500, Math.floor(choice.maxInputTokens * 0.55)));
      if (!(await confirmSend(d.ctx, choice, fullTokens, Math.max(1, Math.ceil(fullTokens / budget))))) return undefined;
      model = asLlm(choice);
    }
    let fallback: string | undefined;
    const title = meta.customTitle ?? session.title;
    let result: CompactSummary | undefined;
    try {
      result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: t('Compacting "{0}"…', title), cancellable: true },
        async (progress, token) => {
          const ac = new AbortController();
          token.onCancellationRequested(() => ac.abort());
          let last = 0;
          return compactSession(session, meta, {
            model,
            signal: ac.signal,
            extraPatterns: config.redactionPatterns,
            strings: packStrings(),
            onProgress: (done, total) => {
              if (total > 1) progress.report({ message: t('part {0} of {1}', Math.min(done + 1, total), total), increment: ((done - last) / total) * 100 });
              last = done;
            },
            onFallback: (r) => (fallback = r),
          });
        },
      );
    } catch (e) {
      if ((e as Error).message === 'cancelled') return undefined;
      throw e;
    }
    d.meta.update(id, (m) => (m.compact = result));
    log.info('session compacted', { id, mode: result.mode, model: result.model, calls: result.calls, tokens: result.tokens, from: fullTokens });
    if (fallback) void vscode.window.showWarningMessage(t('The model could not summarize this session ({0}). The local summary was used instead.', fallback));
    else vscode.window.setStatusBarMessage(t('Session compacted: ~{0} tokens instead of ~{1}', result.tokens.toLocaleString(locale()), fullTokens.toLocaleString(locale())), 6000);
    ReaderPanel.refreshAll([id]);
    return result;
  };

  /** The summary to use: existing (asking to refresh it if the session moved on) or a new one. */
  const ensure = async (id: string): Promise<CompactSummary | undefined> => {
    const c = d.meta.get(id).compact;
    const row = d.repo.getRow(id);
    if (!c || !row) return compact(id);
    if (!isOutdated(c, row.updatedAt)) return c;
    const upd = t('Update summary');
    const asIs = t('Use as is');
    const a = await vscode.window.showInformationMessage(t('The session continued after its summary was made. Update the summary first?'), upd, asIs);
    if (a === upd) return compact(id);
    return a === asIs ? c : undefined;
  };

  reg('chattrail.compactSession', async (arg?: never) => {
    const id = await one(arg);
    if (!id) return;
    const c = await compact(id);
    if (c) ReaderPanel.open(d, id);
  });

  reg('chattrail.continueFromSummary', async (arg?: never, targetId?: string, strategy?: Strategy) => {
    const id = await one(arg);
    if (!id || !(await ensure(id))) return;
    await d.resume.resume(id, { useSummary: true, targetId: typeof targetId === 'string' ? targetId : undefined, strategy });
  });

  reg('chattrail.shareSummary', async (arg?: never, action?: ShareAction, file?: string) => {
    const id = await one(arg);
    if (!id) return;
    const c = await ensure(id);
    const row = d.repo.getRow(id);
    if (!c || !row) return;
    let act = action;
    if (!act) {
      const items: (vscode.QuickPickItem & { a: ShareAction })[] = [
        { label: '$(copy) ' + t('Copy summary'), detail: t('Markdown, ready to paste to a colleague or into another AI chat'), a: 'copySummary' },
        { label: '$(copy) ' + t('Copy Context Pack'), detail: t('Summary + last turns + instructions to continue the work'), a: 'copyPack' },
        { label: '$(save) ' + t('Save as Markdown file…'), a: 'save' },
        { label: '$(go-to-file) ' + t('Open as document'), detail: t('Review or edit it before sharing'), a: 'open' },
      ];
      const pick = await vscode.window.showQuickPick(items, { title: t('Share context'), placeHolder: t('Secrets are masked in everything you share.') });
      if (!pick) return;
      act = pick.a;
    }
    const m = d.meta.get(id);
    const by = c.mode === 'llm' ? t('summary by {0}', c.model ?? 'AI') : t('local summary');
    const head = `# ${m.customTitle ?? row.title}\n\n_${sourceLabel(row.source)}${row.workspace ? ` · ${row.workspace.name}` : ''} · ${shortDateTime(row.updatedAt)} · ${by}_\n\n`;
    const content =
      act === 'copySummary' || act === 'save'
        ? redactSecrets(head + c.markdown, config.redactionPatterns).text
        : d.resume.buildPack([id], { useSummary: true }, true).markdown; // crossTool = redacted
    if (act === 'copySummary' || act === 'copyPack') {
      await vscode.env.clipboard.writeText(content);
      vscode.window.setStatusBarMessage(t('Copied (~{0} tokens)', estimateTokens(content).toLocaleString(locale())), 5000);
    } else if (act === 'open') {
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content, language: 'markdown' }), { preview: false });
    } else {
      const slug = (m.customTitle ?? row.title).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'session';
      const target = typeof file === 'string' ? vscode.Uri.file(file) : await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(os.homedir(), `${slug}.md`)), filters: { Markdown: ['md'] } });
      if (!target) return;
      fs.writeFileSync(target.fsPath, content);
      vscode.window.setStatusBarMessage(t('Saved {0}', path.basename(target.fsPath)), 5000);
    }
  });

  reg('chattrail.chooseModel', () => chooseModel());

  reg('chattrail.compactArchive', async () => {
    const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Compressing the archive…') }, () => d.indexer.compressArchive());
    void vscode.window.showInformationMessage(t('Archive compressed: {0} copies, {1} → {2}.', r.files, bytes(r.before), bytes(r.after)));
  });
}
