// Language models through the VS Code API (vscode.lm): Copilot, Claude and any other provider the user has.
// FR-LLM-011 model choice, FR-LLM-013 explicit consent before content is sent. Only used on user actions.
import * as vscode from 'vscode';
import { config } from '../core/config';
import type { LlmModel } from '../services/compactor';
import { locale, t } from '../ui/l10n';

const CONSENT_KEY = 'chattrail.llm.consent';

export const modelKey = (m: vscode.LanguageModelChat): string => `${m.vendor}/${m.id}`;

function wrap(m: vscode.LanguageModelChat): LlmModel {
  return {
    id: modelKey(m),
    name: m.name,
    maxInputTokens: m.maxInputTokens,
    async send(prompt, signal) {
      const cts = new vscode.CancellationTokenSource();
      const onAbort = () => cts.cancel();
      signal?.addEventListener('abort', onAbort);
      try {
        const res = await m.sendRequest(
          [vscode.LanguageModelChatMessage.User(prompt)],
          { justification: t('ChatTrail summarizes the session you asked to compact.') },
          cts.token,
        );
        let out = '';
        for await (const chunk of res.text) out += chunk;
        return out;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        cts.dispose();
      }
    },
  };
}

async function available(): Promise<vscode.LanguageModelChat[]> {
  try {
    return await vscode.lm.selectChatModels();
  } catch {
    return [];
  }
}

/** QuickPick of every model, grouped by provider; "No AI" keeps everything on this machine. Saves the choice. */
export async function chooseModel(): Promise<vscode.LanguageModelChat | 'none' | undefined> {
  const models = await available();
  type Item = vscode.QuickPickItem & { model?: vscode.LanguageModelChat; none?: boolean };
  const items: Item[] = [{ label: '$(lock) ' + t('No AI: local summary only'), description: t('nothing leaves this machine'), none: true }];
  const vendors = [...new Set(models.map((m) => m.vendor))].sort();
  for (const v of vendors) {
    items.push({ label: v, kind: vscode.QuickPickItemKind.Separator });
    for (const m of models.filter((x) => x.vendor === v).sort((a, b) => a.name.localeCompare(b.name))) {
      items.push({ label: m.name, description: `${m.family} · ${Math.round(m.maxInputTokens / 1000)}k ${t('tokens of context')}`, model: m, picked: config.llmModel === modelKey(m) });
    }
  }
  const pick = await vscode.window.showQuickPick(items, {
    title: t('Choose the AI model for summaries'),
    placeHolder: models.length ? t('The session content is sent to the provider of the chosen model (secrets are masked).') : t('No language models available: install or sign in to Copilot or another provider.'),
  });
  if (!pick) return undefined;
  await vscode.workspace.getConfiguration('chattrail').update('llm.model', pick.none ? 'none' : modelKey(pick.model!), vscode.ConfigurationTarget.Global);
  return pick.none ? 'none' : pick.model;
}

/** The model to use: the configured one, or ask the first time. `'none'` = heuristic; `undefined` = cancelled. */
export async function resolveModel(): Promise<vscode.LanguageModelChat | 'none' | undefined> {
  const wanted = config.llmModel;
  if (wanted === 'none') return 'none';
  if (wanted) {
    const m = (await available()).find((x) => modelKey(x) === wanted);
    if (m) return m;
  }
  return chooseModel();
}

/** FR-LLM-013: ask before sending a session to a provider, unless the user said "always" for this model. */
export async function confirmSend(ctx: vscode.ExtensionContext, m: vscode.LanguageModelChat, tokens: number, parts: number): Promise<boolean> {
  const allowed = ctx.globalState.get<string[]>(CONSENT_KEY, []);
  if (allowed.includes(modelKey(m))) return true;
  const send = t('Send');
  const always = t('Always for this model');
  const a = await vscode.window.showInformationMessage(
    t('Send this session to {0} ({1}) to summarize it? About {2} tokens in {3} part(s); secrets are masked before sending.', m.name, m.vendor, tokens.toLocaleString(locale()), parts),
    { modal: true },
    send,
    always,
  );
  if (a === always) await ctx.globalState.update(CONSENT_KEY, [...allowed, modelKey(m)]);
  return a === send || a === always;
}

export function asLlm(m: vscode.LanguageModelChat): LlmModel {
  return wrap(m);
}
