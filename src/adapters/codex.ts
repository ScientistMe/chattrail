// OpenAI Codex adapter — rollout JSONL verified 2026-12-11 (cli 0.91 → 0.131). See docs/adapters/codex.md.
import * as path from 'node:path';
import type { NormalizedSession, Turn, TurnPart } from '../core/model';
import { codexHomes } from '../core/paths';
import { estimateTokens, firstLine, labelTurns, modelDisplayName, normalizeWorkspace, splitCode, toIso } from '../core/util';
import {
  type AdapterOptions, type DiscoveredFile, existingDirs, type ParseResult, type ParseWarning, readJsonl,
  type SourceAdapter, statFile, walk, type WatchSpec,
} from './adapter';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Draft = Omit<Turn, 'index' | 'label'>;

export class CodexAdapter implements SourceAdapter {
  readonly id = 'codex' as const;
  readonly displayName = 'Codex';
  readonly version = '1';

  candidates(o: AdapterOptions): string[] {
    return (o.pathOverride ? [o.pathOverride] : codexHomes()).map((d) => path.join(d, 'sessions'));
  }
  roots(o: AdapterOptions): string[] {
    return existingDirs(this.candidates(o));
  }
  watchSpecs(o: AdapterOptions): WatchSpec[] {
    return this.roots(o).map((base) => ({ base, pattern: '**/rollout-*.jsonl' }));
  }
  async *discover(o: AdapterOptions, signal?: AbortSignal): AsyncIterable<DiscoveredFile> {
    for (const root of this.roots(o)) {
      for await (const f of walk(root, (n) => n.startsWith('rollout-') && n.endsWith('.jsonl'), 4, signal)) {
        const d = statFile(f);
        if (d) yield d;
      }
    }
  }

  async parse(file: DiscoveredFile, o: AdapterOptions): Promise<ParseResult> {
    const warnings: ParseWarning[] = [];
    const recs = (await readJsonl(file.path, o.maxLineLengthChars, (w) => warnings.push(w))) as any[];
    let id: string | undefined;
    let cwd: string | undefined;
    let branch: string | undefined;
    let commit: string | undefined;
    let model: string | undefined;
    let first: string | undefined;
    let last: string | undefined;
    let interrupted = false;
    let tokensIn: number | undefined;
    let tokensOut: number | undefined;
    const models = new Set<string>();
    const drafts: Draft[] = [];
    const calls = new Map<string, TurnPart>();

    const assistant = (ts?: string): Draft => {
      const c = drafts[drafts.length - 1];
      if (c?.role === 'assistant') return c;
      const t: Draft = { role: 'assistant', timestamp: ts, model, parts: [] };
      drafts.push(t);
      return t;
    };

    for (const r of recs) {
      const p = r?.payload ?? {};
      const ts = toIso(r?.timestamp);
      if (ts) {
        first ??= ts;
        last = ts;
      }
      switch (r?.type) {
        case 'session_meta':
          id = p.id;
          cwd = p.cwd;
          branch = p.git?.branch;
          commit = p.git?.commit_hash;
          break;
        case 'turn_context':
          cwd ??= p.cwd;
          if (p.model) {
            model = modelDisplayName(p.model);
            models.add(model);
          }
          break;
        case 'event_msg':
          if (p.type === 'user_message' && p.message) {
            interrupted = false;
            drafts.push({ role: 'user', timestamp: ts, parts: splitCode(String(p.message)) });
          } else if (p.type === 'agent_message' && p.message) {
            assistant(ts).parts.push(...splitCode(String(p.message)));
          } else if (p.type === 'agent_reasoning' && p.text) {
            assistant(ts).parts.push({ kind: 'thinking', text: String(p.text) });
          } else if (p.type === 'turn_aborted') interrupted = true;
          else if (p.type === 'token_count' && p.info?.total_token_usage) {
            tokensIn = p.info.total_token_usage.input_tokens;
            tokensOut = p.info.total_token_usage.output_tokens;
          }
          break;
        case 'response_item':
          if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call') {
            const part = callToPart(p);
            assistant(ts).parts.push(part);
            if (p.call_id) calls.set(p.call_id, part);
          } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
            const part = calls.get(p.call_id);
            const out = outputText(p.output);
            if (part?.kind === 'command') {
              part.outputSummary = out.text.slice(0, 4000);
              part.exitCode = out.exitCode;
            } else if (part?.kind === 'toolCall') {
              part.output = out.text.slice(0, 4000);
              part.success = out.exitCode === undefined ? undefined : out.exitCode === 0;
            }
          }
          break;
      }
    }
    const turns = labelTurns(drafts.filter((d) => d.parts.length));
    const prompts = turns.filter((t) => t.role === 'user');
    if (!id || !first || prompts.length === 0) return { sessions: [], logEvents: [], warnings };
    const fp = prompts[0]!.parts.find((x) => x.kind === 'text');
    const text = turns.map((t) => t.parts.map((x) => ('text' in x ? x.text : '')).join(' ')).join(' ');
    const s: NormalizedSession = {
      id: `codex:${id}`,
      source: 'codex',
      sourceSessionId: id,
      sourceFile: file.path,
      title: fp && fp.kind === 'text' ? firstLine(fp.text) : id,
      createdAt: first,
      updatedAt: last ?? first,
      workspace: normalizeWorkspace(cwd),
      git: branch || commit ? { branch, commit } : undefined,
      models: [...models],
      turns,
      stats: {
        promptCount: prompts.length,
        responseCount: turns.length - prompts.length,
        tokensIn,
        tokensOut: tokensOut ?? estimateTokens(text),
        tokensEstimated: tokensOut === undefined,
        fileSizeBytes: file.size,
        durationMs: last ? Date.parse(last) - Date.parse(first) : undefined,
      },
      flags: { isCompacted: false, isInterrupted: interrupted, isArchivedOnly: false, hasWarnings: warnings.length > 0, promptsOnly: false },
    };
    return { sessions: [s], logEvents: [], warnings };
  }
}

function callToPart(p: any): TurnPart {
  let args: any = p.arguments ?? p.input ?? p.action;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      /* raw string, e.g. apply_patch */
    }
  }
  if (p.name === 'shell' || p.name === 'exec_command' || p.name === 'shell_command' || p.type === 'local_shell_call') {
    const cmd = Array.isArray(args?.command) ? args.command.join(' ') : String(args?.command ?? args?.cmd ?? '');
    return { kind: 'command', command: cmd, cwd: args?.workdir };
  }
  if (p.name === 'apply_patch' && typeof args === 'string') {
    const m = /\*\*\* (?:Add|Update|Delete) File: (.+)/.exec(args);
    return { kind: 'fileEdit', path: m?.[1]?.trim() ?? '', op: /\*\*\* Add File/.test(args) ? 'create' : 'edit', diff: args.slice(0, 20000) };
  }
  return { kind: 'toolCall', tool: String(p.name ?? p.type), input: args };
}

function outputText(o: unknown): { text: string; exitCode?: number } {
  let v: any = o;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      const m = /Process exited with code (\d+)/.exec(v);
      return { text: v, exitCode: m ? Number(m[1]) : undefined };
    }
  }
  if (v && typeof v === 'object') {
    const code = v.metadata?.exit_code ?? v.exit_code;
    return { text: String(v.output ?? JSON.stringify(v)), exitCode: typeof code === 'number' ? code : undefined };
  }
  return { text: String(v ?? '') };
}
