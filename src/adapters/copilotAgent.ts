// GitHub Copilot agent host / Copilot CLI (`copilot-agent`) — format verified 2026-12-15 on a user machine (Linux,
// VS Code agent host, producer `copilot-agent`) via the structure-only probe `scripts/probe-copilot-schema.mjs`.
// See docs/adapters/copilot-agent.md.
//   ~/.copilot/session-state/<sessionId>/events.jsonl   one event per line: {type, data, id, timestamp, parentId, agentId?}
//   ~/.copilot/session-state/<sessionId>/workspace.yaml id, cwd, git_root, repository, branch, name, created_at, updated_at…
// VS Code's Copilot chat runs on this agent host too, so these sessions no longer appear in workspaceStorage/chatSessions.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { NormalizedSession, Turn, TurnPart } from '../core/model';
import { home } from '../core/paths';
import { estimateTokens, firstLine, labelTurns, modelDisplayName, normalizeWorkspace, splitCode, toIso } from '../core/util';
import {
  type AdapterOptions, type DiscoveredFile, existingDirs, type ParseResult, type ParseWarning, readJsonl,
  type SourceAdapter, statFile, type WatchSpec,
} from './adapter';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Draft = Omit<Turn, 'index' | 'label'>;

const SHELL_TOOLS = new Set(['bash', 'powershell', 'shell', 'run_in_terminal']);
const OUTPUT_CAP = 4000;

/**
 * Top-level `key: value` YAML, as written in workspace.yaml: plain, "double" or 'single' quoted scalars (also spanning
 * several lines) and block scalars (`|`, `|-`, `>`, `>-` … followed by indented lines). Nested maps are ignored.
 * Verified on real data: long or multi-line session names are written as `name: |-` + indented lines.
 */
export function parseFlatYaml(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(lines[i]!);
    if (!m) continue;
    const key = m[1]!;
    let v = (m[2] ?? '').trim();
    if (/^[|>][-+]?\d?$/.test(v)) {
      // block scalar: the indented lines that follow
      const block: string[] = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]!) || (lines[i + 1]!.trim() === '' && /^\s/.test(lines[i + 2] ?? '')))) block.push(lines[++i]!);
      const indent = Math.min(...block.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
      const body = block.map((l) => l.slice(Number.isFinite(indent) ? indent : 0));
      v = (v.startsWith('>') ? body.join(' ').replace(/ {2,}/g, ' ') : body.join('\n')).trim();
    } else if (v.startsWith('"')) {
      // double-quoted, possibly continued on the next lines (YAML folds the line breaks into spaces)
      while (!/[^\\]"\s*$|^"\s*"$/.test(v) && i + 1 < lines.length && /^\s/.test(lines[i + 1]!)) v += ' ' + lines[++i]!.trim();
      try {
        v = JSON.parse(v.replace(/\\\n/g, ''));
      } catch {
        v = v.replace(/^"|"$/g, '');
      }
    } else if (v.startsWith("'")) {
      while (!/'\s*$/.test(v.slice(1)) && i + 1 < lines.length && /^\s/.test(lines[i + 1]!)) v += ' ' + lines[++i]!.trim();
      v = v.replace(/^'|'$/g, '').replace(/''/g, "'");
    } else if (v === '~' || v === 'null') v = '';
    if (v !== '') out[key] = v;
  }
  return out;
}

/** The most frequent ids (at most 8), without the session's own id. */
function topRefs(refs: Record<string, number>, own: string): Record<string, number> | undefined {
  const top = Object.entries(refs).filter(([id]) => id !== own.toLowerCase()).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return top.length ? Object.fromEntries(top) : undefined;
}

export class CopilotAgentAdapter implements SourceAdapter {
  readonly id = 'copilot-agent' as const;
  readonly displayName = 'Copilot CLI';
  readonly version = '4'; // 4: VS Code chat ids referenced by prompts (title lookup) · 2: VS Code prompts carry parentAgentTaskId · 3: block-scalar names (`name: |-`)

  candidates(o: AdapterOptions): string[] {
    return [o.pathOverride ? o.pathOverride : path.join(home(), '.copilot', 'session-state')];
  }
  roots(o: AdapterOptions): string[] {
    return existingDirs(this.candidates(o));
  }
  watchSpecs(o: AdapterOptions): WatchSpec[] {
    return this.roots(o).map((base) => ({ base, pattern: '*/events.jsonl' }));
  }
  async *discover(o: AdapterOptions): AsyncIterable<DiscoveredFile> {
    for (const root of this.roots(o)) {
      for (const name of await fs.promises.readdir(root).catch(() => [] as string[])) {
        if (name.startsWith('.')) continue; // .session-operation-locks etc.
        const d = statFile(path.join(root, name, 'events.jsonl'));
        if (d) yield d;
      }
    }
  }

  /** Hooks and raw `model.*` payloads are most of the size and the parser ignores them. */
  archiveKeep(line: string): boolean {
    return !/^\s*\{\s*"type"\s*:\s*"(?:hook\.|model\.|session\.usage_checkpoint")/.test(line);
  }

  async parse(file: DiscoveredFile, o: AdapterOptions): Promise<ParseResult> {
    const warnings: ParseWarning[] = [];
    const dir = path.dirname(file.path);
    let ws: Record<string, string> = {};
    try {
      ws = parseFlatYaml(await fs.promises.readFile(path.join(dir, 'workspace.yaml'), 'utf8'));
    } catch {
      /* optional */
    }
    const events = (await readJsonl(file.path, o.maxLineLengthChars, (w) => warnings.push(w))) as any[];

    let sid: string | undefined;
    let created: string | undefined;
    let last: string | undefined;
    let ctx: any = {};
    let tokensIn = 0;
    let tokensOut = 0;
    let haveUsage = false;
    let compacted = false;
    let interrupted = false;
    const models = new Set<string>();
    const drafts: Draft[] = [];
    let cur: Draft | undefined; // assistant turn being built (one per user prompt)
    const pending = new Map<string, { name: string; args: any }>();
    const seen = { user: 0, subUser: 0, emptyUser: 0, assistant: 0, subAssistant: 0, srcs: new Set<string>() };
    const addModel = (m: unknown) => {
      if (typeof m === 'string' && m) models.add(modelDisplayName(m));
    };
    const assistant = (ts?: string): Draft => {
      if (!cur) {
        cur = { role: 'assistant', timestamp: ts, parts: [] };
        drafts.push(cur);
      }
      return cur;
    };

    // Main thread vs in-session sub-agents. Verified on real data (VS Code 1.147): EVERY prompt typed in VS Code carries
    // data.parentAgentTaskId, so that field says nothing. Sub-agent events carry a top-level agentId; prompts from
    // another session's agent have source "agent-<sessionId>" (a delegated session, linked as parent below).
    const users = events.filter((e) => e?.type === 'user.message');
    const answers = events.filter((e) => e?.type === 'assistant.message');
    const userMainOnly = users.some((e) => !e.agentId);
    const answerMainOnly = answers.some((e) => !e.agentId && !e.data?.parentToolCallId);
    let parentSession: string | undefined;
    // ids VS Code gives the chat show up in what it sends to the agent (injected context, attachment paths): count them
    // per prompt, to find this session's title in VS Code's chat index (verified on real data, VS Code 1.147)
    const hostRefs: Record<string, number> = {};
    const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

    for (const e of events) {
      if (!e || typeof e !== 'object' || typeof e.type !== 'string') continue;
      const d = e.data ?? {};
      const ts = toIso(e.timestamp);
      if (ts) last = ts;
      switch (e.type) {
        case 'session.start':
          sid = d.sessionId ?? sid;
          created = toIso(d.startTime) ?? ts ?? created;
          if (d.context) ctx = d.context;
          addModel(d.selectedModel);
          break;
        case 'session.resume':
          if (d.context) ctx = { ...ctx, ...d.context };
          break;
        case 'session.model_change':
          addModel(d.newModel);
          break;
        case 'session.usage_record': {
          const u = d.usage ?? {};
          if (typeof u.inputTokens === 'number') tokensIn += u.inputTokens;
          if (typeof u.outputTokens === 'number') tokensOut += u.outputTokens;
          haveUsage = true;
          break;
        }
        case 'user.message': {
          seen.user++;
          if (typeof d.source === 'string') seen.srcs.add(d.source.startsWith('agent-') ? 'agent-*' : d.source);
          if (userMainOnly && e.agentId) {
            seen.subUser++; // an in-session sub-agent's prompt
            break;
          }
          if (!parentSession && typeof d.source === 'string' && d.source.startsWith('agent-')) parentSession = d.source.slice('agent-'.length);
          {
            const blob = [typeof d.transformedContent === 'string' ? d.transformedContent : '', ...(Array.isArray(d.attachments) ? d.attachments.map((a: any) => (typeof a?.path === 'string' ? a.path : '')) : [])].join('\n');
            for (const id of new Set((blob.match(UUID) ?? []).map((x) => x.toLowerCase()))) hostRefs[id] = (hostRefs[id] ?? 0) + 1;
          }
          const text = typeof d.content === 'string' ? d.content : '';
          if (!text.trim()) {
            seen.emptyUser++;
            break;
          }
          cur = undefined;
          drafts.push({ role: 'user', timestamp: ts, parts: splitCode(text), sourceTurnId: d.messageId ?? e.id });
          break;
        }
        case 'assistant.message': {
          seen.assistant++;
          if (answerMainOnly && (e.agentId || d.parentToolCallId)) {
            seen.subAssistant++; // sub-agent output
            break;
          }
          const a = assistant(ts);
          if (d.model) {
            addModel(d.model);
            a.model = modelDisplayName(String(d.model));
          }
          if (typeof d.reasoningText === 'string' && d.reasoningText.trim()) a.parts.push({ kind: 'thinking', text: d.reasoningText });
          if (typeof d.content === 'string' && d.content.trim()) a.parts.push(...splitCode(d.content));
          break;
        }
        case 'tool.execution_start':
          if (d.toolCallId) pending.set(String(d.toolCallId), { name: String(d.toolName ?? 'tool'), args: d.arguments ?? {} });
          break;
        case 'tool.execution_complete': {
          const start = pending.get(String(d.toolCallId));
          if (!start) break; // a sub-agent's tool, or the start line was lost
          pending.delete(String(d.toolCallId));
          const a = assistant(ts);
          const ok = d.success !== false && !d.error;
          const out = typeof d.result?.content === 'string' ? d.result.content.slice(0, OUTPUT_CAP) : undefined;
          const edits: any[] = Array.isArray(d.fileEdits) ? d.fileEdits : [];
          if (edits.length) {
            for (const fe of edits) {
              const op = fe?.kind === 'create' || fe?.kind === 'add' ? 'create' : fe?.kind === 'delete' ? 'delete' : 'edit';
              a.parts.push({ kind: 'fileEdit', path: String(fe?.path ?? ''), op });
            }
          } else if (SHELL_TOOLS.has(start.name) && typeof start.args.command === 'string') {
            a.parts.push({ kind: 'command', command: start.args.command, exitCode: d.shellExecution?.exitCode, outputSummary: out });
          } else {
            const t = start.args.path ?? start.args.pattern ?? start.args.title ?? start.args.description ?? start.args.command ?? start.args.url;
            a.parts.push({ kind: 'toolCall', tool: start.name, target: t !== undefined ? String(t).slice(0, 200) : undefined, success: ok, output: out });
          }
          if (d.error?.message) a.parts.push({ kind: 'error', message: String(d.error.message) });
          break;
        }
        case 'abort':
          interrupted = true;
          break;
        default:
          if (/compaction|truncation/.test(e.type)) compacted = true;
      }
    }

    const turns = labelTurns(drafts.filter((t) => t.parts.length));
    const prompts = turns.filter((t) => t.role === 'user');
    sid = sid ?? ws.id ?? path.basename(dir);
    created = created ?? toIso(ws.created_at) ?? turns[0]?.timestamp;
    if (prompts.length === 0 || !created) {
      if (file.size > 4096)
        warnings.push({
          file: file.path,
          message: `no messages recognized (events: ${events.length}, user.message: ${seen.user} of which sub-agent ${seen.subUser} and empty ${seen.emptyUser}, sources: ${[...seen.srcs].join('/') || '-'}, assistant.message: ${seen.assistant} of which sub-agent ${seen.subAssistant}, start: ${created ?? 'none'})`,
        });
      return { sessions: [], logEvents: [], warnings };
    }
    const fp = prompts[0]!.parts.find((x) => x.kind === 'text');
    const text = turns.map((t) => t.parts.map((x) => ('text' in x ? x.text : '')).join(' ')).join(' ');
    const cwd = ctx.cwd ?? ws.cwd ?? ctx.gitRoot ?? ws.git_root;
    const branch = ctx.branch ?? ws.branch;
    const remote = ctx.repository ?? ws.repository;
    const s: NormalizedSession = {
      id: `copilot-agent:${sid}`,
      source: 'copilot-agent',
      sourceSessionId: sid,
      sourceFile: file.path,
      // the name is often a copy of the whole first prompt (newlines included): keep one short line, like other sources
      title: (ws.name && firstLine(ws.name)) || (fp && fp.kind === 'text' ? firstLine(fp.text) : sid),
      createdAt: created,
      updatedAt: last ?? toIso(ws.updated_at) ?? created,
      workspace: normalizeWorkspace(cwd),
      git: branch || ctx.headCommit || remote ? { branch, commit: ctx.headCommit, remote } : undefined,
      models: [...models],
      turns,
      stats: {
        promptCount: prompts.length,
        responseCount: turns.length - prompts.length,
        tokensIn: haveUsage ? tokensIn : undefined,
        tokensOut: haveUsage ? tokensOut : estimateTokens(text),
        tokensEstimated: !haveUsage,
        fileSizeBytes: file.size,
      },
      flags: { isCompacted: compacted, isInterrupted: interrupted, isArchivedOnly: false, hasWarnings: warnings.length > 0, promptsOnly: false },
      parent: parentSession && parentSession !== sid ? { sessionId: `copilot-agent:${parentSession}` } : undefined,
      hostRefs: topRefs(hostRefs, sid),
    };
    return { sessions: [s], logEvents: [], warnings };
  }
}
