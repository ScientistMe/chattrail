import { createHash, randomBytes } from 'node:crypto';
import * as path from 'node:path';
import type { Turn, TurnPart } from './model';

export const sha1 = (s: string): string => createHash('sha1').update(s).digest('hex');
export const newId = (): string => randomBytes(8).toString('hex');

/** Yield to the event loop (TR-ARC-002: no synchronous task > 50 ms). */
export const yieldNow = (): Promise<void> => new Promise((r) => setImmediate(r));

export function toIso(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const d = typeof v === 'number' ? new Date(v < 1e12 ? v * 1000 : v) : new Date(String(v));
  if (isNaN(d.getTime()) || d.getTime() < 86_400_000) return undefined; // TR-ADP-006: drop epoch
  return d.toISOString();
}

/** TR-ADP-005: normalized display name for a raw model id. */
export function modelDisplayName(raw: string): string {
  const m = raw.trim();
  const claude = /^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i.exec(m);
  if (claude) {
    const fam = claude[1]!.charAt(0).toUpperCase() + claude[1]!.slice(1).toLowerCase();
    const ver = claude[3] && claude[3].length <= 2 ? `${claude[2]}.${claude[3]}` : claude[2];
    return `Claude ${fam} ${ver}`;
  }
  const gpt = /^gpt-([\w.]+)(.*)$/i.exec(m);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ?? ''}`;
  return m;
}

export function normalizeWorkspace(p: string | undefined): { path: string; name: string } | undefined {
  if (!p) return undefined;
  let fsPath = p.startsWith('file://') ? decodeURIComponent(p.replace(/^file:\/\//, '')) : p;
  if (/^\/[a-zA-Z]:/.test(fsPath)) fsPath = fsPath.slice(1); // file:///C:/x on any host
  const P = pathFlavor(fsPath);
  fsPath = P.normalize(fsPath).replace(/[\\/]+$/, '');
  return { path: fsPath, name: P.basename(fsPath) || fsPath };
}

/**
 * Path semantics follow the string, not the host: sessions recorded on (or synced from) another OS
 * keep their own separators ("/work/api" stays POSIX on Windows, "C:\\x" stays win32 on macOS).
 */
export function pathFlavor(p: string): path.PlatformPath {
  if (/^[a-zA-Z]:([\\/]|$)/.test(p) || p.startsWith('\\\\')) return path.win32;
  if (p.startsWith('/')) return path.posix;
  return path;
}

export function samePath(a: string, b: string): boolean {
  const ci = process.platform === 'win32' || process.platform === 'darwin';
  return ci ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** chars/4 heuristic (FR-AN-002). */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export function partText(p: TurnPart): string {
  switch (p.kind) {
    case 'text':
    case 'thinking':
      return p.text;
    case 'code':
      return p.code;
    case 'command':
      return p.command + (p.outputSummary ? '\n' + p.outputSummary : '');
    case 'toolCall':
      return `${p.tool} ${p.target ?? ''}`;
    case 'fileEdit':
      return p.path;
    case 'error':
      return p.message;
    case 'attachment':
      return p.name;
  }
}

/** Text used for FTS: prose + code + commands, no thinking. */
export function turnSearchText(t: Turn): string {
  return t.parts
    .filter((p) => p.kind !== 'thinking' && p.kind !== 'toolCall')
    .map(partText)
    .join('\n');
}

/** Split markdown-ish text into text and fenced code parts. */
export function splitCode(text: string): TurnPart[] {
  const parts: TurnPart[] = [];
  const re = /```([\w+#.-]*)[^\n]*\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push({ kind: 'text', text: text.slice(last, m.index) });
    parts.push({ kind: 'code', language: m[1] || undefined, code: m[2] ?? '' });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts.filter((p) => p.kind !== 'text' || p.text.trim() !== '');
}

export function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

export function firstLine(s: string, n = 80): string {
  return truncate(s.replace(/\s+/g, ' ').trim(), n);
}

/** Opening of the first prompt to show after a title ("Title — opening"), or undefined when the title already is that
 *  opening (tools without real titles use the first prompt as title). */
export function promptOpening(title: string, firstPrompt: string | undefined, n = 90): string | undefined {
  if (!firstPrompt) return undefined;
  const norm = (x: string): string => x.toLowerCase().replace(/…$/, '').replace(/[^\p{L}\p{N}]+/gu, '');
  const a = norm(title);
  const b = norm(firstPrompt);
  if (!b || a.startsWith(b) || b.startsWith(a)) return undefined;
  return firstLine(firstPrompt, n);
}

/** Assign stable P#/R# labels (TR-DM-002). Turns must be ordered. */
export function labelTurns(turns: Omit<Turn, 'index' | 'label'>[]): Turn[] {
  // Adapters merge consecutive assistant records into one turn, so Rn answers Pn.
  let p = 0;
  return turns.map((t, i) => {
    let label: string;
    if (t.role === 'user') label = `P${++p}`;
    else if (t.role === 'assistant') label = `R${Math.max(p, 1)}`;
    else label = `S${i + 1}`;
    return { ...t, index: i, label };
  });
}

export function debounce<T extends unknown[]>(fn: (...a: T) => void, ms: number): (...a: T) => void {
  let h: NodeJS.Timeout | undefined;
  return (...a: T) => {
    if (h) clearTimeout(h);
    h = setTimeout(() => fn(...a), ms);
  };
}

/** Turn an FTS snippet with «…» markers into a single-line label + highlight ranges. */
export function snippetLabel(snippet: string): { text: string; highlights: [number, number][] } {
  // one line, without Markdown emphasis/code markers (`**bold**`, `__x__`, backticks) that read as noise in a tree row
  const flat = snippet.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
  const highlights: [number, number][] = [];
  let text = '';
  let open = -1;
  for (const ch of flat) {
    if (ch === '«') open = text.length;
    else if (ch === '»') {
      if (open >= 0 && text.length > open) highlights.push([open, text.length]);
      open = -1;
    } else text += ch;
  }
  return { text, highlights };
}
