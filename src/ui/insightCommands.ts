// Commands of the dashboard and its companions: unfinished chats, recap, similar chats, file history, prompt library.
import * as vscode from 'vscode';
import { config } from '../core/config';
import { firstLine } from '../core/util';
import { fillPrompt, placeholders, sessionTopic, similarChats } from '../services/similar';
import type { RecapRange } from '../services/analytics';
import type { Deps } from './commands';
import { DashboardPanel, rangeLabel, recapText } from './dashboardPanel';
import { ReaderPanel } from './readerPanel';
import { t } from './l10n';


export function registerInsightCommands(d: Deps, reg: (id: string, fn: (...a: never[]) => unknown) => void, one: (arg?: never) => Promise<string | undefined>): void {
  reg('chattrail.openDashboard', () => DashboardPanel.open(d));
  reg('chattrail.showUnfinished', () => DashboardPanel.open(d, 'unfinished'));
  reg('chattrail.openPrompts', () => DashboardPanel.open(d, 'prompts'));

  reg('chattrail.recap', async (range?: RecapRange, action?: 'copy') => {
    if (action === 'copy' && range) {
      await vscode.env.clipboard.writeText(recapText(d, range));
      return void vscode.window.setStatusBarMessage(t('Recap copied: {0}', rangeLabel(range)), 4000);
    }
    return DashboardPanel.open(d, 'recap', { range: typeof range === 'string' ? range : 'week' });
  });

  /** From a session (menu), the selected text of an editor, or an empty box to type in. */
  reg('chattrail.findSimilar', async (arg?: never) => {
    if (arg && (typeof arg === 'string' || (arg as { type?: string }).type === 'session')) {
      const id = await one(arg);
      return id ? DashboardPanel.open(d, 'similar', { sessionId: id }) : undefined;
    }
    const ed = vscode.window.activeTextEditor;
    const text = ed ? ed.document.getText(ed.selection).trim().slice(0, 4000) : '';
    return DashboardPanel.open(d, 'similar', { text });
  });

  reg('chattrail.fileHistory', (uri?: vscode.Uri) => {
    const file = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
    return DashboardPanel.open(d, 'files', { file: file?.scheme === 'file' ? file.fsPath : undefined });
  });

  reg('chattrail.savePrompt', (text?: string, sessionId?: string) => {
    const sel = vscode.window.activeTextEditor;
    const body = (typeof text === 'string' ? text : sel ? sel.document.getText(sel.selection) : '').trim();
    if (!body) return DashboardPanel.open(d, 'prompts');
    if (d.meta.getPrompts().some((p) => p.text === body)) return void vscode.window.setStatusBarMessage(t('Already in your prompt library'), 4000);
    const p = d.meta.savePrompt({ text: body, sessionId });
    const show = t('Show library');
    void vscode.window.showInformationMessage(t('Prompt saved: {0}', p.title), show).then((a) => a && DashboardPanel.open(d, 'prompts'));
    return p.id;
  });

  reg('chattrail.usePrompt', async (id?: string, target?: string) => {
    let p = d.meta.getPrompts().find((x) => x.id === id);
    if (!p) {
      const all = d.meta.getPrompts();
      if (!all.length) return DashboardPanel.open(d, 'prompts');
      const pick = await vscode.window.showQuickPick(all.map((x) => ({ label: (x.favorite ? '★ ' : '') + x.title, description: x.tags.map((g) => '#' + g).join(' '), detail: firstLine(x.text, 120), x })), { title: t('Use a prompt'), matchOnDescription: true, matchOnDetail: true });
      if (!pick) return;
      p = pick.x;
    }
    const values: Record<string, string> = {};
    for (const k of placeholders(p.text)) {
      const v = await vscode.window.showInputBox({ title: p.title, prompt: k, ignoreFocusOut: true });
      if (v === undefined) return;
      values[k] = v;
    }
    const text = fillPrompt(p.text, values);
    const has = (x: string) => !!vscode.extensions.getExtension(x);
    const targets = [
      { label: '$(copy) ' + t('Copy to clipboard'), run: () => vscode.env.clipboard.writeText(text), id: 'copy', on: true },
      { label: '$(copilot) ' + t('New message in Copilot Chat'), run: () => vscode.commands.executeCommand('workbench.action.chat.open', { query: text, isPartialQuery: true }), id: 'copilot', on: has('github.copilot-chat') },
      { label: '$(sparkle) ' + t('New chat in Claude Code'), run: () => vscode.commands.executeCommand('claude-vscode.editor.open', undefined, text), id: 'claude', on: has('anthropic.claude-code') },
    ].filter((x) => x.on);
    const to = targets.find((x) => x.id === target) ?? (targets.length === 1 ? targets[0] : await vscode.window.showQuickPick(targets, { title: t('Use "{0}"', p.title), placeHolder: t('Nothing is sent until you press Enter in the chat') }));
    if (!to) return;
    await to.run();
    if (to.id === 'copy') vscode.window.setStatusBarMessage(t('Copied'), 2500);
    d.meta.savePrompt({ ...p, uses: p.uses + 1, lastUsedAt: new Date().toISOString() });
  });

  // opt-in: when a chat has just started, point to an older one about the same thing
  const told = new Set<string>();
  d.indexer.on('sessionIndexed', (id: string) => {
    if (!config.similarNotify || told.has(id)) return;
    const row = d.repo.getRow(id);
    if (!row || row.stats.promptCount !== 1 || Date.now() - Date.parse(row.createdAt) > 5 * 60_000) return;
    told.add(id);
    const hit = similarChats(d.repo, d.store.all(), sessionTopic(d.repo, row), { exclude: id, limit: 1, minScore: 60 })[0];
    if (!hit) return;
    const open = t('Open');
    const all = t('Show all');
    const title = d.meta.get(hit.sessionId).customTitle ?? d.store.title(hit.sessionId);
    void vscode.window.showInformationMessage(t('You already discussed this: "{0}"', title), open, all).then((a) => {
      if (a === open) ReaderPanel.open(d, hit.sessionId, hit.turnIndex);
      else if (a === all) DashboardPanel.open(d, 'similar', { sessionId: id });
    });
  });
}
