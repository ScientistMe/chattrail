// Claude Code adapter — format verified 2026-12-11 on CLI/extension 2.1.345 (see docs/adapters/claude.md).
import * as path from 'node:path';
import type { NormalizedSession, Turn, TurnPart } from '../core/model';
import { claudeConfigDirs } from '../core/paths';
import { estimateTokens, firstLine, labelTurns, modelDisplayName, normalizeWorkspace, splitCode, toIso } from '../core/util';
import {
  type AdapterOptions, type DiscoveredFile, existingDirs, type ParseResult, type ParseWarning, readJsonl,
  type SourceAdapter, statFile, walk, type WatchSpec,
} from './adapter';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Draft = Omit<Turn, 'index' | 'label'>;

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const INTERRUPT_RE = /^\[Request interrupted by user/;

export class ClaudeAdapter implements SourceAdapter {
  readonly id = 'claude' as const;
  readonly displayName = 'Claude Code';
  readonly version = '1';

  /** Candidate `projects` folders, existing or not (diagnostics show the missing ones too). */
  candidates(o: AdapterOptions): string[] {
    return (o.pathOverride ? [o.pathOverride] : claudeConfigDirs()).map((d) => path.join(d, 'projects'));
  }
  roots(o: AdapterOptions): string[] {
    return existingDirs(this.candidates(o));
  }
  watchSpecs(o: AdapterOptions): WatchSpec[] {
    return this.roots(o).map((base) => ({ base, pattern: '*/*.jsonl' }));
  }
  async *discover(o: AdapterOptions, signal?: AbortSignal): AsyncIterable<DiscoveredFile> {
    for (const root of this.roots(o)) {
      // depth 1: <root>/<project-slug>/<sessionId>.jsonl (subagent transcripts live deeper and are skipped)
      for await (const f of walk(root, (n) => n.endsWith('.jsonl'), 1, signal)) {
        if (path.dirname(path.dirname(f)) !== root) continue;
        const d = statFile(f);
        if (d) yield d;
      }
    }
  }

  async parse(file: DiscoveredFile, o: AdapterOptions): Promise<ParseResult> {
    const warnings: ParseWarning[] = [];
    const records = (await readJsonl(file.path, o.maxLineLengthChars, (w) => warnings.push(w))) as any[];
    const sessionId = path.basename(file.path, '.jsonl');
    let title: string | undefined;
    let summary: string | undefined;
    let cwd: string | undefined;
    let branch: string | undefined;
    let isCompacted = false;
    let isInterrupted = false;
    let tokensIn = 0;
    let tokensOut = 0;
    let hasUsage = false;
    const models = new Set<string>();
    const drafts: Draft[] = [];
    const toolParts = new Map<string, TurnPart>();
    let first: string | undefined;
    let last: string | undefined;

    const current = (): Draft | undefined => drafts[drafts.length - 1];
    const assistantTurn = (ts: string | undefined, model?: string, uuid?: string): Draft => {
      const c = current();
      if (c && c.role === 'assistant') {
        if (model && !c.model) c.model = model;
        return c;
      }
      const t: Draft = { role: 'assistant', timestamp: ts, model, parts: [], sourceTurnId: uuid };
      drafts.push(t);
      return t;
    };

    for (const r of records) {
      if (!r || typeof r !== 'object') continue;
      if (r.type === 'ai-title' && r.aiTitle) title = String(r.aiTitle);
      else if (r.type === 'summary' && r.summary) {
        summary = String(r.summary);
        isCompacted = true;
      }
      if (r.type !== 'user' && r.type !== 'assistant') continue;
      if (r.isSidechain) continue; // TODO(backlog): subagent sub-threads
      const ts = toIso(r.timestamp);
      if (ts) {
        first ??= ts;
        last = ts;
      }
      cwd ??= r.cwd;
      if (r.gitBranch) branch = r.gitBranch;
      const msg = r.message ?? {};
      const content = msg.content;

      if (r.type === 'assistant') {
        if (msg.model && msg.model !== '<synthetic>') models.add(modelDisplayName(msg.model));
        const u = msg.usage;
        if (u) {
          hasUsage = true;
          tokensIn += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
          tokensOut += u.output_tokens ?? 0;
        }
        const t = assistantTurn(ts, msg.model ? modelDisplayName(msg.model) : undefined, r.uuid);
        for (const b of Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }]) {
          if (b.type === 'text' && b.text) t.parts.push(...splitCode(b.text));
          else if (b.type === 'thinking' && b.thinking) t.parts.push({ kind: 'thinking', text: b.thinking });
          else if (b.type === 'tool_use') {
            const p = toolUseToPart(b);
            t.parts.push(p);
            if (b.id) toolParts.set(b.id, p);
          }
        }
        continue;
      }

      // user record
      if (r.isCompactSummary) {
        isCompacted = true;
        summary = typeof content === 'string' ? content : summary;
        continue;
      }
      if (Array.isArray(content) && content.some((b: any) => b?.type === 'tool_result')) {
        for (const b of content) {
          if (b?.type !== 'tool_result') continue;
          const p = toolParts.get(b.tool_use_id);
          const out = toolResultText(b.content);
          if (p?.kind === 'command') {
            p.outputSummary = firstLines(out, 40);
            if (b.is_error) p.exitCode = parseExit(out) ?? 1;
            else p.exitCode ??= 0;
          } else if (p?.kind === 'toolCall') {
            p.output = firstLines(out, 40);
            p.success = !b.is_error;
          }
        }
        continue;
      }
      const parts: TurnPart[] = [];
      for (const b of Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }]) {
        if (b?.type === 'text' && b.text) {
          if (INTERRUPT_RE.test(b.text)) {
            isInterrupted = true;
            continue;
          }
          if (r.isMeta || /^<(local-command|command-name|system-reminder)/.test(b.text.trim())) continue;
          parts.push(...splitCode(b.text));
        } else if (b?.type === 'image') parts.push({ kind: 'attachment', name: 'image', mime: b.source?.media_type });
        else if (b?.type === 'document') parts.push({ kind: 'attachment', name: b.title ?? 'document', mime: b.source?.media_type });
      }
      if (parts.length === 0) continue;
      isInterrupted = false;
      drafts.push({ role: 'user', timestamp: ts, parts, sourceTurnId: r.uuid });
    }

    const turns = labelTurns(drafts.filter((d) => d.parts.length > 0));
    const prompts = turns.filter((t) => t.role === 'user');
    if (prompts.length === 0 || !first) return { sessions: [], logEvents: [], warnings }; // TR-ADP-006
    const firstPrompt = prompts[0]!.parts.find((p) => p.kind === 'text');
    const allText = turns.map((t) => t.parts.map((p) => ('text' in p ? p.text : '')).join(' ')).join(' ');
    const session: NormalizedSession = {
      id: `claude:${sessionId}`,
      source: 'claude',
      sourceSessionId: sessionId,
      sourceFile: file.path,
      title: title ?? (firstPrompt && firstPrompt.kind === 'text' ? firstLine(firstPrompt.text) : sessionId),
      createdAt: first,
      updatedAt: last ?? first,
      workspace: normalizeWorkspace(cwd),
      git: branch && branch !== 'HEAD' ? { branch } : undefined,
      models: [...models],
      turns,
      stats: {
        promptCount: prompts.length,
        responseCount: turns.filter((t) => t.role === 'assistant').length,
        tokensIn: hasUsage ? tokensIn : undefined,
        tokensOut: hasUsage ? tokensOut : estimateTokens(allText),
        tokensEstimated: !hasUsage,
        fileSizeBytes: file.size,
        durationMs: last ? Date.parse(last) - Date.parse(first) : undefined,
      },
      flags: { isCompacted, isInterrupted, isArchivedOnly: false, hasWarnings: warnings.length > 0, promptsOnly: false },
      summary,
    };
    return { sessions: [session], logEvents: [], warnings };
  }
}

function toolUseToPart(b: any): TurnPart {
  const input = b.input ?? {};
  if (b.name === 'Bash') return { kind: 'command', command: String(input.command ?? ''), shell: 'bash' };
  if (EDIT_TOOLS.has(b.name)) {
    const p = String(input.file_path ?? input.notebook_path ?? '');
    let diff: string | undefined;
    if (input.old_string !== undefined) diff = `--- a\n+++ b\n${prefix(input.old_string, '-')}\n${prefix(input.new_string ?? '', '+')}`;
    return { kind: 'fileEdit', path: p, op: b.name === 'Write' ? 'create' : 'edit', diff };
  }
  const target = input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.query ?? input.description;
  return { kind: 'toolCall', tool: String(b.name), target: target ? String(target).slice(0, 200) : undefined, input };
}

function prefix(s: string, c: string): string {
  return String(s).split('\n').map((l) => c + l).join('\n');
}

function toolResultText(c: unknown): string {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x: any) => (x?.type === 'text' ? x.text : '')).join('\n');
  return '';
}

function firstLines(s: string, n: number): string {
  const lines = s.split('\n');
  return lines.length > n ? lines.slice(0, n).join('\n') + `\n… (${lines.length - n} more lines)` : s;
}

function parseExit(s: string): number | undefined {
  const m = /Exit code (\d+)/.exec(s);
  return m ? Number(m[1]) : undefined;
}
