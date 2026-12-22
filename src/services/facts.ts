// Per-session facts derived once at indexing time (FR-AN-001, FR-AG-005): type of work, activity hours, models, commands,
// edited files, and how the chat ended. Everything the dashboard needs without re-reading the turns. vscode-free.
import type { NormalizedSession, Turn } from '../core/model';
import { firstLine, pathFlavor } from '../core/util';

/** bump to recompute the facts of every session in the background */
export const FACTS_VERSION = 1;

export const CATEGORIES = ['bugfix', 'feature', 'refactor', 'tests', 'docs', 'devops', 'review', 'question', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

export type EndReason = 'noAnswer' | 'interrupted' | 'question' | 'error' | 'todo';

export interface FileEdit {
  path: string;
  edits: number;
  /** last turn that edited the file */
  lastTurn: number;
}

export interface SessionFacts {
  v: number;
  category: Category;
  /** [hours since epoch, prompts] — local days are computed when shown */
  hours: [number, number][];
  /** responses per model */
  models: Record<string, number>;
  commands: number;
  /** commands whose exit code is known: success rates count only these */
  commandsDone: number;
  commandsFailed: number;
  tools: number;
  edits: number;
  /** why the chat looks unfinished, if it does */
  end?: { reasons: EndReason[]; turn: number; snippet: string };
}

// English + Italian. Matches are counted once per distinct word, so a long prompt does not win by repetition.
const RULES: [Category, RegExp][] = [
  ['bugfix', /\b(fix(es|ed|ing)?|bugs?|errors?|exceptions?|crash\w*|fail(s|ed|ing|ure|ures)?|broken|wrong|regression|flaky|debug\w*|not working|doesn'?t work|accessdenied|errore|errori|non funziona\w*|risolv\w+|corregg\w+|rotto|sbagliat\w+)\b/g],
  ['tests', /\b(tests?|testing|unit tests?|e2e|coverage|vitest|jest|pytest|playwright|mock\w*|testare)\b/g],
  ['refactor', /\b(refactor\w*|clean ?up|renam\w+|simplif\w+|extract|restructur\w+|migrat\w+|upgrad\w+|moderniz\w+|semplific\w+|riorganizz\w+|rinomin\w+|migra\w*)\b/g],
  ['docs', /\b(docs?|document(s|ed|ation)?|readme|changelog|jsdoc|docstrings?|documenta\w*|spiegazion\w+)\b/g],
  ['devops', /\b(ci|cd|pipelines?|docker\w*|deploy\w*|kubernetes|k8s|terraform|github actions|workflows?|releases?|publish\w*|infra\w*|pubblic\w+|rilasci\w+)\b/g],
  ['review', /\b(review\w*|audits?|vulnerab\w+|analy[sz]e|assess\w*|threat|revision\w+|controlla\w*|verifica\w*|analizza\w*)\b/g],
  ['feature', /\b(add(s|ed|ing)?|implement\w*|creat\w+|build|new|support|develop\w*|aggiung\w+|crea\w*|svilupp\w+|nuov\w+|realizz\w+)\b/g],
];
const QUESTION = /^(how|what|why|which|when|where|who|should|could|can|is|are|does|do|explain|tell me|come|cosa|che cosa|perch[eé]|quale|quali|quando|dove|spiega\w*|puoi spiegar\w*)\b/i;

/** Rule-based type of work: title ×2, first prompt ×3, following prompts ×1. */
export function classify(title: string, prompts: string[]): Category {
  const score = new Map<Category, number>();
  const add = (text: string, w: number) => {
    const s = text.slice(0, 800).toLowerCase();
    for (const [c, re] of RULES) {
      const n = Math.min(3, new Set(s.match(re) ?? []).size);
      if (n) score.set(c, (score.get(c) ?? 0) + n * w);
    }
    if (QUESTION.test(s.trim()) || /\?\s*$/.test(s)) score.set('question', (score.get('question') ?? 0) + 1.5 * w);
  };
  add(title, 2);
  prompts.slice(0, 12).forEach((p, i) => add(p, i === 0 ? 3 : 1));
  let best: Category = 'other';
  let max = 0;
  for (const c of CATEGORIES) {
    const v = score.get(c) ?? 0;
    if (v > max) [best, max] = [c, v];
  }
  return best;
}

const prose = (t: Turn): string => t.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('\n').trim();

function endOf(s: NormalizedSession): SessionFacts['end'] {
  const turns = s.turns.filter((t) => !t.isSidechain && (t.role === 'user' || t.role === 'assistant'));
  const last = turns[turns.length - 1];
  if (!last || s.flags.promptsOnly) return undefined;
  const reasons: EndReason[] = [];
  if (s.flags.isInterrupted) reasons.push('interrupted');
  const text = prose(last);
  if (last.role === 'user') {
    if (!reasons.length) reasons.push('noAnswer');
  } else {
    const steps = last.parts.filter((p) => p.kind === 'command' || p.kind === 'error');
    const z = steps[steps.length - 1];
    if (z && (z.kind === 'error' || (z.kind === 'command' && z.exitCode !== undefined && z.exitCode !== 0))) reasons.push('error');
    if (/^\s*[-*] \[ \] /m.test(text) || /\b(next steps?|still to do|remaining (work|steps|tasks)|to ?do|prossimi passi|resta(no)? da|da fare)\b[^\n]{0,40}:/i.test(text)) reasons.push('todo');
    if (/\?["”'*_)\s]*$/.test(text)) reasons.push('question');
  }
  if (!reasons.length) return undefined;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return { reasons, turn: last.index, snippet: firstLine(((last.role === 'user' ? lines[0] : lines[lines.length - 1]) ?? '').replace(/^[-*]\s+(\[[ x]\]\s+)?/, '').replace(/\*\*|`/g, ''), 180) };
}

/** Absolute path of an edited file; tools that log relative paths are resolved against the session's folder. */
export function resolveEdited(p: string, workspace?: string): string {
  const P = pathFlavor(workspace && !/^([a-zA-Z]:[\\/]|[\\/])/.test(p) ? workspace : p);
  return P.normalize(P.isAbsolute(p) || !workspace ? p : P.join(workspace, p));
}

export function factsOf(s: NormalizedSession): { facts: SessionFacts; files: FileEdit[] } {
  const hours = new Map<number, number>();
  const models: Record<string, number> = {};
  const files = new Map<string, FileEdit>();
  const prompts: string[] = [];
  const f: SessionFacts = { v: FACTS_VERSION, category: 'other', hours: [], models, commands: 0, commandsDone: 0, commandsFailed: 0, tools: 0, edits: 0 };
  for (const t of s.turns) {
    if (t.role === 'user') {
      const ms = Date.parse(t.timestamp ?? s.createdAt);
      if (ms > 0) {
        const h = Math.floor(ms / 3_600_000);
        hours.set(h, (hours.get(h) ?? 0) + 1);
      }
      if (prompts.length < 12) prompts.push(prose(t));
    } else if (t.role === 'assistant') {
      const m = t.model ?? (s.models.length === 1 ? s.models[0] : undefined);
      if (m) models[m] = (models[m] ?? 0) + 1;
    }
    for (const p of t.parts) {
      if (p.kind === 'command') {
        f.commands++;
        if (p.exitCode !== undefined) f.commandsDone++;
        if (p.exitCode) f.commandsFailed++;
      } else if (p.kind === 'toolCall') f.tools++;
      else if (p.kind === 'fileEdit' && p.path) {
        f.edits++;
        const abs = resolveEdited(p.newPath ?? p.path, s.workspace?.path);
        const e = files.get(abs) ?? { path: abs, edits: 0, lastTurn: t.index };
        e.edits++;
        e.lastTurn = t.index;
        files.set(abs, e);
      }
    }
  }
  f.hours = [...hours].sort((a, b) => a[0] - b[0]);
  f.category = classify(s.title, prompts);
  f.end = endOf(s);
  return { facts: f, files: [...files.values()] };
}
