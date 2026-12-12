// Cline / Roo Code / Kilo Code — globalStorage/<extId>/tasks/<taskId>/{api_conversation_history.json, ui_messages.json}
// and Cline 4.x ~/.cline/data/sessions/<id>/. Not installed on the dev machine: implemented from the
// documented format, marked [VERIFICARE] in docs/adapters/cline.md.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { NormalizedSession, SourceId, Turn, TurnPart } from '../core/model';
import { home, userDataRoots } from '../core/paths';
import { estimateTokens, firstLine, labelTurns, normalizeWorkspace, splitCode, toIso } from '../core/util';
import { type AdapterOptions, type DiscoveredFile, existingDirs, type ParseResult, type SourceAdapter, statFile, type WatchSpec } from './adapter';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Draft = Omit<Turn, 'index' | 'label'>;

export class ClineFamilyAdapter implements SourceAdapter {
  readonly version = '1';
  constructor(
    readonly id: SourceId,
    readonly displayName: string,
    private readonly extIds: string[],
    private readonly extraRoots: () => string[] = () => [],
  ) {}

  roots(o: AdapterOptions): string[] {
    if (o.pathOverride) return existingDirs([o.pathOverride]);
    const ext = userDataRoots().flatMap((r) => this.extIds.map((e) => path.join(r.dir, 'globalStorage', e, 'tasks')));
    return existingDirs([...ext, ...this.extraRoots()]);
  }
  watchSpecs(o: AdapterOptions): WatchSpec[] {
    return this.roots(o).map((base) => ({ base, pattern: '*/*.json' }));
  }
  async *discover(o: AdapterOptions): AsyncIterable<DiscoveredFile> {
    const seen = new Set<string>();
    for (const root of this.roots(o)) {
      for (const task of await fs.promises.readdir(root).catch(() => [] as string[])) {
        if (seen.has(task)) continue; // de-duplicate legacy tasks vs 4.x sessions by id
        const dir = path.join(root, task);
        const candidates = ['api_conversation_history.json', `${task}.messages.json`];
        for (const c of candidates) {
          const d = statFile(path.join(dir, c), dir);
          if (d) {
            seen.add(task);
            yield d;
            break;
          }
        }
      }
    }
  }
  async parse(file: DiscoveredFile): Promise<ParseResult> {
    const dir = path.dirname(file.path);
    const taskId = path.basename(dir);
    let api: any[] = [];
    let ui: any[] = [];
    try {
      api = JSON.parse(await fs.promises.readFile(file.path, 'utf8'));
    } catch (e) {
      return { sessions: [], logEvents: [], warnings: [{ file: file.path, message: (e as Error).message }] };
    }
    try {
      ui = JSON.parse(await fs.promises.readFile(path.join(dir, 'ui_messages.json'), 'utf8'));
    } catch {
      /* optional */
    }
    const drafts: Draft[] = [];
    for (const m of Array.isArray(api) ? api : []) {
      const parts: TurnPart[] = [];
      const content = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? [];
      for (const b of content) {
        if (b.type === 'text' && b.text) {
          // Cline wraps the task in <task>…</task> and appends <environment_details>
          const t = String(b.text).replace(/<environment_details>[\s\S]*?<\/environment_details>/g, '').replace(/<\/?task>/g, '').trim();
          if (t) parts.push(...splitCode(t));
        } else if (b.type === 'tool_use') parts.push({ kind: 'toolCall', tool: String(b.name), input: b.input });
        else if (b.type === 'image') parts.push({ kind: 'attachment', name: 'image' });
      }
      if (!parts.length) continue;
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      const prev = drafts[drafts.length - 1];
      if (prev && prev.role === role && role === 'assistant') prev.parts.push(...parts);
      else drafts.push({ role, parts });
    }
    // timestamps and commands from ui_messages
    const tsList = ui.map((u) => toIso(u.ts)).filter(Boolean) as string[];
    let uIdx = 0;
    for (const d of drafts) {
      while (uIdx < ui.length && !(d.role === 'user' ? ui[uIdx].say === 'user_feedback' || ui[uIdx].say === 'task' : ui[uIdx].say === 'text')) uIdx++;
      if (uIdx < ui.length) d.timestamp = toIso(ui[uIdx++].ts);
    }
    const commands: TurnPart[] = ui
      .filter((u) => u.ask === 'command' || u.say === 'command')
      .map((u) => ({ kind: 'command', command: String(u.text ?? '') }) as TurnPart);
    const lastAssistant = [...drafts].reverse().find((d) => d.role === 'assistant');
    if (lastAssistant && commands.length && !drafts.some((d) => d.parts.some((p) => p.kind === 'command'))) lastAssistant.parts.push(...commands);
    const turns = labelTurns(drafts);
    const prompts = turns.filter((t) => t.role === 'user');
    if (!prompts.length) return { sessions: [], logEvents: [], warnings: [] };
    const created = tsList[0] ?? new Date(file.mtimeMs).toISOString();
    const fp = prompts[0]!.parts.find((x) => x.kind === 'text');
    const cwdMsg = ui.find((u) => typeof u.text === 'string' && u.text.includes('"cwd"'));
    let cwd: string | undefined;
    try {
      cwd = cwdMsg ? JSON.parse(cwdMsg.text).cwd : undefined;
    } catch {
      /* ignore */
    }
    const all = turns.map((t) => t.parts.map((x) => ('text' in x ? x.text : '')).join(' ')).join(' ');
    const s: NormalizedSession = {
      id: `${this.id}:${taskId}`,
      source: this.id,
      sourceSessionId: taskId,
      sourceFile: file.path,
      title: fp && fp.kind === 'text' ? firstLine(fp.text) : taskId,
      createdAt: created,
      updatedAt: tsList[tsList.length - 1] ?? created,
      workspace: normalizeWorkspace(cwd),
      models: [],
      turns,
      stats: { promptCount: prompts.length, responseCount: turns.length - prompts.length, tokensOut: estimateTokens(all), tokensEstimated: true, fileSizeBytes: file.size },
      flags: { isCompacted: false, isInterrupted: ui[ui.length - 1]?.ask === 'resume_task', isArchivedOnly: false, hasWarnings: false, promptsOnly: false },
    };
    return { sessions: [s], logEvents: [], warnings: [] };
  }
}

export const clineAdapters = (): ClineFamilyAdapter[] => [
  new ClineFamilyAdapter('cline', 'Cline', ['saoudrizwan.claude-dev'], () => [path.join(process.env.CLINE_DIR ?? path.join(home(), '.cline'), 'data', 'sessions')]),
  new ClineFamilyAdapter('roo', 'Roo Code', ['rooveterinaryinc.roo-cline']),
  new ClineFamilyAdapter('kilo', 'Kilo Code', ['kilocode.kilo-code']),
];
