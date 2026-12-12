// Continue.dev — ~/.continue/sessions/<id>.json + sessions.json index. Verified 2026-12-11 (ext 2.0.0).
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { NormalizedSession, Turn, TurnPart } from '../core/model';
import { home } from '../core/paths';
import { estimateTokens, firstLine, labelTurns, modelDisplayName, normalizeWorkspace, splitCode, toIso } from '../core/util';
import { type AdapterOptions, type DiscoveredFile, existingDirs, type ParseResult, type SourceAdapter, statFile, type WatchSpec } from './adapter';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Draft = Omit<Turn, 'index' | 'label'>;

function contentText(c: any): string {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x) => (x?.type === 'text' ? x.text : '')).join('');
  return '';
}

export class ContinueAdapter implements SourceAdapter {
  readonly id = 'continue' as const;
  readonly displayName = 'Continue';
  readonly version = '1';
  private index = new Map<string, number>();

  roots(o: AdapterOptions): string[] {
    return existingDirs([o.pathOverride || path.join(home(), '.continue', 'sessions')]);
  }
  watchSpecs(o: AdapterOptions): WatchSpec[] {
    return this.roots(o).map((base) => ({ base, pattern: '*.json' }));
  }
  async *discover(o: AdapterOptions): AsyncIterable<DiscoveredFile> {
    for (const root of this.roots(o)) {
      try {
        const idx = JSON.parse(await fs.promises.readFile(path.join(root, 'sessions.json'), 'utf8')) as any[];
        for (const e of idx) this.index.set(String(e.sessionId), Number(e.dateCreated));
      } catch {
        /* optional */
      }
      for (const f of await fs.promises.readdir(root).catch(() => [] as string[])) {
        if (!f.endsWith('.json') || f === 'sessions.json') continue;
        const d = statFile(path.join(root, f));
        if (d) yield d;
      }
    }
  }
  async parse(file: DiscoveredFile): Promise<ParseResult> {
    let d: any;
    try {
      d = JSON.parse(await fs.promises.readFile(file.path, 'utf8'));
    } catch (e) {
      return { sessions: [], logEvents: [], warnings: [{ file: file.path, message: (e as Error).message }] };
    }
    const model = d.chatModelTitle ? modelDisplayName(String(d.chatModelTitle)) : undefined;
    const drafts: Draft[] = [];
    for (const h of Array.isArray(d.history) ? d.history : []) {
      const m = h?.message;
      if (!m) continue;
      const text = contentText(m.content);
      const parts: TurnPart[] = text.trim() ? splitCode(text) : [];
      for (const tc of m.toolCalls ?? []) parts.push({ kind: 'toolCall', tool: String(tc.function?.name ?? 'tool'), input: tc.function?.arguments });
      if (!parts.length) continue;
      if (m.role === 'user') drafts.push({ role: 'user', parts, sourceTurnId: m.id });
      else if (m.role === 'assistant' || m.role === 'thinking') drafts.push({ role: 'assistant', model, parts: m.role === 'thinking' ? [{ kind: 'thinking', text }] : parts, sourceTurnId: m.id });
    }
    const turns = labelTurns(drafts);
    const prompts = turns.filter((t) => t.role === 'user');
    const sid = String(d.sessionId ?? path.basename(file.path, '.json'));
    const created = toIso(this.index.get(sid)) ?? new Date(file.mtimeMs).toISOString();
    if (!prompts.length) return { sessions: [], logEvents: [], warnings: [] };
    const all = turns.map((t) => t.parts.map((x) => ('text' in x ? x.text : '')).join(' ')).join(' ');
    const fp = prompts[0]!.parts.find((x) => x.kind === 'text');
    const s: NormalizedSession = {
      id: `continue:${sid}`,
      source: 'continue',
      sourceSessionId: sid,
      sourceFile: file.path,
      title: d.title && d.title !== 'New Session' ? String(d.title) : fp && fp.kind === 'text' ? firstLine(fp.text) : sid,
      createdAt: created,
      updatedAt: new Date(file.mtimeMs).toISOString(),
      workspace: normalizeWorkspace(d.workspaceDirectory || undefined),
      models: model ? [model] : [],
      turns,
      stats: { promptCount: prompts.length, responseCount: turns.length - prompts.length, tokensOut: estimateTokens(all), tokensEstimated: true, fileSizeBytes: file.size },
      flags: { isCompacted: false, isInterrupted: false, isArchivedOnly: false, hasWarnings: false, promptsOnly: false },
    };
    return { sessions: [s], logEvents: [], warnings: [] };
  }
}
