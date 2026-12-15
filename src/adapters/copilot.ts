// GitHub Copilot Chat (workspaceStorage/chatSessions) — verified 2026-12-11 on VS Code 1.130:
// - legacy `<id>.json` (version 3, full state)
// - `<id>.jsonl` operation log: {kind:0,v:state} | {kind:1,k:path,v} set | {kind:2,k:path,v:[...],i?} append/splice | {kind:3,k} delete
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { NormalizedSession, Turn, TurnPart } from '../core/model';
import { userDataRoots } from '../core/paths';
import { estimateTokens, firstLine, labelTurns, modelDisplayName, normalizeWorkspace, splitCode, toIso } from '../core/util';
import {
  type AdapterOptions, type DiscoveredFile, existingDirs, type ParseResult, type ParseWarning, readJsonl,
  type SourceAdapter, statFile, type WatchSpec,
} from './adapter';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Draft = Omit<Turn, 'index' | 'label'>;

export function replayOperationLog(ops: any[]): any {
  let state: any = {};
  for (const op of ops) {
    if (!op || typeof op !== 'object') continue;
    if (op.kind === 0) {
      state = op.v;
      continue;
    }
    const k: (string | number)[] = Array.isArray(op.k) ? op.k : [];
    if (k.length === 0) continue;
    let parent = state;
    for (let i = 0; i < k.length - 1 && parent != null; i++) {
      const key = k[i]!;
      if (parent[key] === undefined) parent[key] = typeof k[i + 1] === 'number' ? [] : {};
      parent = parent[key];
    }
    if (parent == null) continue;
    const leaf = k[k.length - 1]!;
    if (op.kind === 1) parent[leaf] = op.v;
    else if (op.kind === 2) {
      if (!Array.isArray(parent[leaf])) parent[leaf] = [];
      const items = Array.isArray(op.v) ? op.v : [op.v];
      if (typeof op.i === 'number') parent[leaf].splice(op.i, parent[leaf].length - op.i, ...items);
      else parent[leaf].push(...items);
    } else if (op.kind === 3) {
      if (Array.isArray(parent)) parent.splice(Number(leaf), 1);
      else delete parent[leaf];
    }
  }
  return state;
}

export class CopilotAdapter implements SourceAdapter {
  readonly id = 'copilot' as const;
  readonly displayName = 'Copilot Chat';
  readonly version = '3'; // 2: no line cap on the operation log · 3: one-line titles

  private storages(o: AdapterOptions): string[] {
    if (o.pathOverride) return existingDirs([o.pathOverride]);
    return existingDirs(userDataRoots().flatMap((r) => [path.join(r.dir, 'workspaceStorage'), path.join(r.dir, 'globalStorage', 'emptyWindowChatSessions')]));
  }
  roots(o: AdapterOptions): string[] {
    return this.storages(o);
  }
  watchSpecs(o: AdapterOptions): WatchSpec[] {
    return this.storages(o).map((base) => ({ base, pattern: base.endsWith('emptyWindowChatSessions') ? '*.{json,jsonl}' : '*/chatSessions/*.{json,jsonl}' }));
  }
  async *discover(o: AdapterOptions): AsyncIterable<DiscoveredFile> {
    for (const root of this.storages(o)) {
      const dirs = root.endsWith('emptyWindowChatSessions')
        ? [root]
        : (await fs.promises.readdir(root).catch(() => [] as string[])).map((h) => path.join(root, h, 'chatSessions'));
      for (const dir of dirs) {
        const files = await fs.promises.readdir(dir).catch(() => [] as string[]);
        for (const f of files) {
          if (!f.endsWith('.json') && !f.endsWith('.jsonl')) continue;
          const d = statFile(path.join(dir, f));
          if (d) yield d;
        }
      }
    }
  }

  async parse(file: DiscoveredFile, o: AdapterOptions): Promise<ParseResult> {
    const warnings: ParseWarning[] = [];
    let state: any;
    if (file.path.endsWith('.jsonl')) {
      // No line cap here: VS Code compacts the log into one `kind:0` line holding the whole session, which for a long
      // agent chat is easily over 1M chars. Replacing it with a placeholder dropped the session silently.
      state = replayOperationLog(await readJsonl(file.path, Number.MAX_SAFE_INTEGER, (w) => warnings.push(w)));
    } else {
      try {
        state = JSON.parse(await fs.promises.readFile(file.path, 'utf8'));
      } catch (e) {
        warnings.push({ file: file.path, message: `malformed JSON: ${(e as Error).message}` });
        return { sessions: [], logEvents: [], warnings };
      }
    }
    const requests: any[] = Array.isArray(state?.requests) ? state.requests : [];
    const drafts: Draft[] = [];
    const models = new Set<string>();
    let interrupted = false;
    let last: string | undefined;
    for (const req of requests) {
      const ts = toIso(req.timestamp);
      if (ts) last = ts;
      const text = String(req.message?.text ?? (req.message?.parts ?? []).map((p: any) => p.text ?? '').join(''));
      if (!text.trim()) continue;
      const model = req.modelId ? modelDisplayName(String(req.modelId).replace(/^copilot\//, '')) : undefined;
      if (model) models.add(model);
      drafts.push({ role: 'user', timestamp: ts, parts: splitCode(text), sourceTurnId: req.requestId });
      const parts: TurnPart[] = [];
      let md = '';
      const flush = () => {
        if (md.trim()) parts.push(...splitCode(md));
        md = '';
      };
      for (const r of Array.isArray(req.response) ? req.response : []) {
        if (!r) continue;
        if (r.kind === undefined || r.kind === 'markdownContent') md += typeof r.value === 'string' ? r.value : r.content?.value ?? '';
        else if (r.kind === 'inlineReference') md += '`' + (r.name ?? r.inlineReference?.path ?? r.inlineReference?.uri?.path ?? '') + '`';
        else if (r.kind === 'toolInvocationSerialized') {
          flush();
          const msg = r.pastTenseMessage ?? r.invocationMessage;
          const label = typeof msg === 'string' ? msg : msg?.value;
          const tsd = r.toolSpecificData;
          if (tsd?.kind === 'terminal' || tsd?.commandLine) {
            parts.push({ kind: 'command', command: String(tsd.commandLine?.original ?? tsd.command ?? label ?? ''), exitCode: tsd.terminalCommandState?.exitCode });
          } else parts.push({ kind: 'toolCall', tool: String(r.toolId ?? 'tool'), target: label ? String(label).slice(0, 200) : undefined, success: r.isComplete !== false });
        } else if (r.kind === 'textEditGroup') {
          flush();
          const p = r.uri?.fsPath ?? r.uri?.path ?? '';
          parts.push({ kind: 'fileEdit', path: String(p), op: 'edit' });
        }
      }
      flush();
      if (req.result?.errorDetails?.message) parts.push({ kind: 'error', message: String(req.result.errorDetails.message) });
      if (req.isCanceled) interrupted = true;
      if (parts.length) drafts.push({ role: 'assistant', timestamp: ts, model, parts });
    }
    const turns = labelTurns(drafts);
    const prompts = turns.filter((t) => t.role === 'user');
    const created = toIso(state?.creationDate) ?? turns[0]?.timestamp;
    if (prompts.length === 0 || !created) {
      // empty chat panes are normal (tiny files); a sizeable file with nothing recognized means a format change
      if (file.size > 4096) warnings.push({ file: file.path, message: `no messages recognized (requests: ${requests.length}, keys: ${Object.keys(state ?? {}).slice(0, 12).join(',')})` });
      return { sessions: [], logEvents: [], warnings };
    }
    const sid = String(state.sessionId ?? path.basename(file.path).replace(/\.jsonl?$/, ''));
    const fp = prompts[0]!.parts.find((x) => x.kind === 'text');
    const text = turns.map((t) => t.parts.map((x) => ('text' in x ? x.text : '')).join(' ')).join(' ');
    const s: NormalizedSession = {
      id: `copilot:${sid}`,
      source: 'copilot',
      sourceSessionId: sid,
      sourceFile: file.path,
      title: (typeof state.customTitle === 'string' && firstLine(state.customTitle)) || (fp && fp.kind === 'text' ? firstLine(fp.text) : sid),
      createdAt: created,
      updatedAt: toIso(state.lastMessageDate) ?? last ?? created,
      workspace: readWorkspace(file.path),
      models: [...models],
      turns,
      stats: {
        promptCount: prompts.length,
        responseCount: turns.length - prompts.length,
        tokensOut: estimateTokens(text),
        tokensEstimated: true,
        fileSizeBytes: file.size,
      },
      flags: { isCompacted: false, isInterrupted: interrupted, isArchivedOnly: false, hasWarnings: warnings.length > 0, promptsOnly: false },
    };
    return { sessions: [s], logEvents: [], warnings };
  }
}

function readWorkspace(sessionFile: string): NormalizedSession['workspace'] {
  try {
    const wj = JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(sessionFile)), 'workspace.json'), 'utf8'));
    return normalizeWorkspace(wj.folder ?? wj.workspace);
  } catch {
    return undefined;
  }
}
