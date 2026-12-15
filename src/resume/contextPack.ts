// Context Pack builder — FR-RES-050..055 (heuristic, no LLM). vscode-free for unit tests.
import * as path from 'node:path';
import type { NormalizedSession, SessionMetadata, Turn, TurnPart } from '../core/model';
import { sourceLabel } from '../core/model';
import { estimateTokens, pathFlavor, truncate } from '../core/util';
import { redactSecrets } from './redaction';

export type PackProfile = 'minimal' | 'balanced' | 'full';

export interface PackStrings {
  instruction: (tool: string, date: string, ws: string) => string;
  instructionMulti: (n: number) => string;
  sections: {
    summary: string; decisions: string; files: string; commands: string; openErrors: string;
    next: string; notes: string; lastTurns: string; appendix: string; sessions: string;
    goal?: string; facts?: string;
  };
  you: string;
  promptsOnlyBanner: string;
}

export const EN_STRINGS: PackStrings = {
  instruction: (tool, date, ws) =>
    `You are resuming a previous conversation held with ${tool} on ${date}${ws ? ` in project \`${ws}\`` : ''}. ` +
    'Read the context, do not repeat work already done, briefly confirm the current state and continue from "Next steps".',
  instructionMulti: (n) =>
    `You are resuming work spread across ${n} previous conversations. Read the context, do not repeat work already done, ` +
    'briefly confirm the current state and continue from "Next steps".',
  sections: {
    summary: 'Summary', decisions: 'Decisions', files: 'Files touched', commands: 'Relevant commands',
    openErrors: 'Open problems', next: 'Next steps', notes: 'User notes', lastTurns: 'Last turns (verbatim)',
    appendix: 'Appendix: full transcript', sessions: 'Sessions', goal: 'Goal', facts: 'Key facts',
  },
  you: 'You',
  promptsOnlyBanner: 'Note: only the user prompts of this session are readable.',
};

export interface PackInput {
  session: NormalizedSession;
  meta: SessionMetadata;
  /** use this compact summary instead of the heuristic sections ("continue from summary") */
  compact?: { markdown: string; mode: 'llm' | 'heuristic' };
  fromTurn?: number;
  selectedTurns?: number[];
}

export interface PackOptions {
  profile: PackProfile;
  maxInputTokens?: number; // of the target model
  redact: boolean;
  extraPatterns?: { name: string; re: string }[];
  extraInstruction?: string;
  strings?: PackStrings;
  now?: Date;
  locale?: string;
}

export interface ContextPack {
  markdown: string;
  tokens: number;
  redactions: number;
  redactionKinds: Record<string, number>;
  mode: 'heuristic' | 'llm';
  includedTurns: number;
  marker: string;
}

const PCT: Record<PackProfile, number> = { minimal: 0.1, balanced: 0.25, full: 0.6 };
const DECISION_RE =
  /\b(decid\w*|decision|we(?:'ll| will) use|i(?:'ll| will) use|opted|chose|instead of|going with|deciso|scelt[oa]|useremo|utilizzer\w+|invece di|optato)\b/i;
const NEXT_RE = /(next steps?|todo|to do|remaining|prossim[ie] pass[io]|da fare|resta da|rimane)/i;

function visibleTurns(i: PackInput): Turn[] {
  const removed = new Set(i.meta.removedTurns);
  let turns = i.session.turns.filter((t) => !removed.has(t.index));
  if (i.fromTurn !== undefined) turns = turns.filter((t) => t.index <= i.fromTurn!);
  if (i.selectedTurns?.length) {
    const sel = new Set(i.selectedTurns);
    turns = turns.filter((t) => sel.has(t.index));
  }
  return turns;
}

export function text(parts: TurnPart[], withTools = true): string {
  return parts
    .map((p) => {
      switch (p.kind) {
        case 'text': return p.text.trim();
        case 'code': return '```' + (p.language ?? '') + '\n' + p.code.trimEnd() + '\n```';
        case 'command': return withTools ? '`$ ' + truncate(p.command, 300) + '`' + (p.exitCode ? ` → exit ${p.exitCode}` : '') : '';
        case 'fileEdit': return withTools ? `_(${p.op} \`${p.path}\`)_` : '';
        case 'toolCall': return withTools ? `_(${p.tool}${p.target ? ' ' + truncate(p.target, 80) : ''})_` : '';
        case 'error': return `**Error:** ${p.message}`;
        case 'attachment': return `_(attachment: ${p.name})_`;
        default: return '';
      }
    })
    .filter(Boolean)
    .join('\n\n');
}

function rel(p: string, ws?: string): string {
  if (ws && p.startsWith(ws)) return pathFlavor(ws).relative(ws, p).replace(/\\/g, '/') || p;
  return p;
}

interface Sections {
  summary: string[];
  decisions: string[];
  files: string[];
  commands: string[];
  errors: string[];
  next: string[];
  notes: string[];
  turns: Turn[];
}

function extract(i: PackInput, turns: Turn[]): Sections {
  const ws = i.session.workspace?.path;
  const s: Sections = { summary: [], decisions: [], files: [], commands: [], errors: [], next: [], notes: [], turns };
  // summary
  const firstPrompt = turns.find((t) => t.role === 'user');
  const lastAnswer = [...turns].reverse().find((t) => t.role === 'assistant');
  if (i.meta.description) s.summary.push(i.meta.description.trim());
  if (i.session.summary) s.summary.push(truncate(i.session.summary.trim(), 1500));
  if (firstPrompt) s.summary.push(`**Goal (P1):** ${truncate(text(firstPrompt.parts, false).replace(/\s+/g, ' '), 600)}`);
  if (lastAnswer) s.summary.push(`**Last state (${lastAnswer.label}):** ${truncate(text(lastAnswer.parts, false).replace(/\s+/g, ' '), 800)}`);
  // decisions
  for (const t of turns) {
    if (t.role !== 'assistant') continue;
    for (const p of t.parts) {
      if (p.kind !== 'text') continue;
      for (const sentence of p.text.split(/(?<=[.!?])\s+|\n+/)) {
        if (DECISION_RE.test(sentence) && sentence.length > 20 && sentence.length < 400) s.decisions.push(`- ${sentence.trim()} (${t.label})`);
      }
    }
  }
  s.decisions = [...new Set(s.decisions)].slice(-10);
  // files
  const files = new Map<string, { op: string; diff?: string }>();
  for (const t of turns) for (const p of t.parts) if (p.kind === 'fileEdit' && p.path) files.set(rel(p.path, ws), { op: p.op, diff: p.diff });
  s.files = [...files.entries()].map(([f, v]) => `- \`${f}\` (${v.op})`);
  // commands & errors
  const cmds: { c: string; exit?: number; label: string; out?: string }[] = [];
  for (const t of turns)
    for (const p of t.parts) {
      if (p.kind === 'command') cmds.push({ c: p.command, exit: p.exitCode, label: t.label, out: p.outputSummary });
      if (p.kind === 'error') s.errors.push(`- ${truncate(p.message, 400)} (${t.label})`);
    }
  s.commands = cmds.slice(-12).map((c) => `- \`${truncate(c.c.replace(/\n/g, ' '), 200)}\`${c.exit !== undefined ? ` → exit ${c.exit}` : ''} (${c.label})`);
  const lastFail = [...cmds].reverse().find((c) => c.exit !== undefined && c.exit !== 0);
  if (lastFail) {
    const laterOk = cmds.slice(cmds.indexOf(lastFail) + 1).some((c) => c.c === lastFail.c && c.exit === 0);
    if (!laterOk) s.errors.unshift(`- \`${truncate(lastFail.c, 200)}\` → exit ${lastFail.exit}${lastFail.out ? ': `' + truncate(lastFail.out.split('\n').filter(Boolean).slice(-1)[0] ?? '', 200) + '`' : ''} (${lastFail.label})`);
  }
  // next steps: list items following a "next steps" heading in the last assistant turns
  for (const t of [...turns].reverse().filter((x) => x.role === 'assistant').slice(0, 2)) {
    const body = text(t.parts, false);
    const idx = body.search(NEXT_RE);
    if (idx >= 0) {
      const items = body.slice(idx).split('\n').slice(1).filter((l) => /^\s*(?:[-*]|\d+[.)])\s+/.test(l)).slice(0, 8);
      if (items.length) {
        s.next = items.map((l) => l.trim());
        break;
      }
    }
  }
  // user notes
  const labelOf = (idx: number) => i.session.turns.find((t) => t.index === idx)?.label ?? `#${idx}`;
  for (const a of i.meta.annotations) s.notes.push(`- 📝 ${labelOf(a.turnIndex)}: "${a.text}"`);
  for (const b of i.meta.bookmarks) s.notes.push(`- ★ ${labelOf(b.turnIndex)}${b.note ? `: ${b.note}` : ''}`);
  return s;
}

function render(parts: { h: string; body: string[] }[]): string {
  return parts
    .filter((p) => p.body.length)
    .map((p) => (p.h ? `## ${p.h}\n${p.body.join('\n')}` : p.body.join('\n')))
    .join('\n\n');
}

function verbatim(turns: Turn[], n: number, perTurnChars: number, toolName: string, you: string): string[] {
  return turns.slice(-n).map((t) => `**${t.label} · ${t.role === 'user' ? you : toolName}**: ${truncate(text(t.parts), perTurnChars)}`);
}

export function buildContextPack(inputs: PackInput[], o: PackOptions): ContextPack {
  const S = o.strings ?? EN_STRINGS;
  const now = o.now ?? new Date();
  const budget = Math.max(1500, Math.floor((o.maxInputTokens ?? 128_000) * PCT[o.profile]));
  const multi = inputs.length > 1;
  const first = inputs[0]!;
  const fromLabel = first.fromTurn !== undefined ? first.session.turns.find((t) => t.index === first.fromTurn)?.label ?? 'all' : 'all';
  const marker = `<!-- chattrail:resume:${multi ? 'multi' : first.session.id}:${multi ? 'all' : fromLabel}:${now.toISOString()} -->`;
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(o.locale ?? 'en', { day: 'numeric', month: 'short', year: 'numeric' });

  const extracted = inputs.map((i) => ({ i, turns: visibleTurns(i), s: extract(i, visibleTurns(i)) }));
  const instruction = multi
    ? S.instructionMulti(inputs.length)
    : S.instruction(
        `${sourceLabel(first.session.source)}${first.session.models[0] ? ` (${first.session.models[0]})` : ''}`,
        dateFmt(first.session.updatedAt),
        first.session.workspace?.name ?? '',
      );

  const attempt = (nVerbatim: number, perTurn: number, appendix: boolean, perSectionCap: number): string => {
    const blocks: string[] = [marker, '> ' + instruction + (o.extraInstruction ? `\n>\n> ${o.extraInstruction}` : '')];
    for (const { i, turns, s } of extracted) {
      const cap = (a: string[]) => a.slice(-perSectionCap);
      const toolName = sourceLabel(i.session.source).split(' ')[0]!;
      if (multi) blocks.push(`# ${i.meta.customTitle ?? i.session.title}\n_${sourceLabel(i.session.source)} · ${dateFmt(i.session.updatedAt)} · ${i.session.id}_`);
      if (i.session.flags.promptsOnly) blocks.push(`> ⚠ ${S.promptsOnlyBanner}`);
      if (i.compact) {
        // the summary already has goal, decisions, files, problems and next steps: add only notes and the last turns
        blocks.push(
          render([
            { h: S.sections.summary, body: [i.compact.markdown.trim()] },
            { h: S.sections.notes, body: s.notes },
            { h: S.sections.lastTurns, body: verbatim(turns, Math.min(2, nVerbatim), perTurn, toolName, S.you) },
          ]),
        );
        continue;
      }
      blocks.push(
        render([
          { h: S.sections.summary, body: s.summary },
          { h: S.sections.decisions, body: cap(s.decisions) },
          { h: S.sections.files, body: cap(s.files) },
          { h: S.sections.commands, body: cap(s.commands) },
          { h: S.sections.openErrors, body: cap(s.errors) },
          { h: S.sections.next, body: s.next },
          { h: S.sections.notes, body: s.notes },
          { h: S.sections.lastTurns, body: verbatim(turns, multi ? Math.min(2, nVerbatim) : nVerbatim, perTurn, toolName, S.you) },
          ...(appendix ? [{ h: S.sections.appendix, body: verbatim(turns, turns.length, 100_000, toolName, S.you) }] : []),
        ]),
      );
    }
    return blocks.filter(Boolean).join('\n\n') + '\n';
  };

  // FR-RES-051 reduction ladder
  const ladder: [number, number, boolean, number][] = [
    [6, 6000, o.profile === 'full', 12],
    [6, 3000, false, 12],
    [4, 2000, false, 8],
    [3, 1200, false, 6],
    [2, 800, false, 4],
    [1, 500, false, 3],
    [1, 200, false, 2],
  ];
  let md = '';
  for (const [n, per, app, cap] of ladder) {
    md = attempt(n, per, app, cap);
    if (estimateTokens(md) <= budget) break;
  }
  let redactions = 0;
  let kinds: Record<string, number> = {};
  if (o.redact) {
    const r = redactSecrets(md, o.extraPatterns);
    md = r.text;
    redactions = r.count;
    kinds = r.kinds;
  }
  return {
    markdown: md,
    tokens: estimateTokens(md),
    redactions,
    redactionKinds: kinds,
    mode: inputs.some((i) => i.compact?.mode === 'llm') ? 'llm' : 'heuristic',
    includedTurns: extracted.reduce((a, e) => a + e.turns.length, 0),
    marker,
  };
}

/** Heuristic (no-AI) summary of one session: the pack's sections without instruction and verbatim turns. */
export function heuristicSummary(i: PackInput, strings: PackStrings = EN_STRINGS): string {
  const S = strings;
  const s = extract(i, visibleTurns(i));
  return render([
    { h: S.sections.summary, body: s.summary },
    { h: S.sections.decisions, body: s.decisions.slice(-12) },
    { h: S.sections.files, body: s.files.slice(-30) },
    { h: S.sections.commands, body: s.commands.slice(-12) },
    { h: S.sections.openErrors, body: s.errors.slice(-8) },
    { h: S.sections.next, body: s.next },
  ]).replace(/^## /gm, '### ') + '\n';
}

export function packTurns(i: PackInput): Turn[] {
  return visibleTurns(i);
}
