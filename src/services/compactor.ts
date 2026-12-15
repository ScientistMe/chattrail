// Session compaction (FR-RES-052 LLM mode, FR-LLM-013/014). vscode-free: the model is injected.
// A session can be far larger than any context window (Copilot CLI sessions reach tens of MB), so it is read in
// token-bounded chunks and summarized with a "rolling" state: each call gets the summary so far plus the next chunk
// and returns the updated summary as JSON (validated with zod, one corrective retry). Without a model, or when the
// model fails, the heuristic summary is used. Secrets are always redacted before anything is sent.
import { z } from 'zod';
import type { CompactSummary, NormalizedSession, SessionMetadata, Turn } from '../core/model';
import { sourceLabel } from '../core/model';
import { estimateTokens, truncate } from '../core/util';
import { EN_STRINGS, heuristicSummary, type PackStrings, packTurns, text } from '../resume/contextPack';
import { redactSecrets } from '../resume/redaction';

export interface LlmModel {
  /** `<vendor>/<id>` */
  id: string;
  name: string;
  maxInputTokens: number;
  send(prompt: string, signal?: AbortSignal): Promise<string>;
}

export type { CompactSummary } from '../core/model';

export interface CompactOptions {
  model?: LlmModel;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  extraPatterns?: { name: string; re: string }[];
  strings?: PackStrings;
  /** cap per chunk, whatever the model accepts (smaller chunks = finer summaries, more calls) */
  maxChunkTokens?: number;
  now?: Date;
  /** called when the model path fails and the heuristic summary is used instead */
  onFallback?: (reason: string) => void;
}

const State = z.object({
  goal: z.string().default(''),
  summary: z.string().default(''),
  decisions: z.array(z.string()).default([]),
  files: z.array(z.string()).default([]),
  open_problems: z.array(z.string()).default([]),
  next_steps: z.array(z.string()).default([]),
  facts: z.array(z.string()).default([]),
});
export type CompactState = z.infer<typeof State>;

const PROMPT_HEADER = `You compact the transcript of a conversation between a developer and an AI coding assistant, so the work can continue in a new chat with a fraction of the context.
Return ONLY a JSON object, no prose and no code fence, with exactly these keys:
{"goal": string, "summary": string, "decisions": string[], "files": string[], "open_problems": string[], "next_steps": string[], "facts": string[]}
- goal: what the developer is trying to achieve, one or two sentences.
- summary: what has been done so far and the current state, at most 12 sentences.
- decisions: choices made and why (one item each, keep the reason).
- files: important files with what changed or why they matter ("path — note").
- open_problems: errors, failing tests or questions still unresolved. Remove items that were solved later.
- next_steps: concrete next actions, in order.
- facts: details a newcomer must not lose (commands, versions, names, constraints, user preferences).
Merge the CURRENT SUMMARY with the NEW PART: keep what is still true, update what changed, drop what is obsolete. Be specific, keep identifiers exact, never invent anything. Write in the language the developer uses in the conversation.`;

function serialize(turns: Turn[], you: string, tool: string): string[] {
  return turns.map((t) => `### ${t.label} · ${t.role === 'user' ? you : tool}\n${text(t.parts)}`);
}

/** Split serialized turns into chunks of at most `budget` tokens (an oversized turn is truncated). */
export function chunkTurns(blocks: string[], budget: number): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let size = 0;
  for (let b of blocks) {
    let n = estimateTokens(b);
    if (n > budget) {
      b = truncate(b, budget * 3); // ~3 chars/token keeps us under the budget
      n = estimateTokens(b);
    }
    if (size + n > budget && cur.length) {
      out.push(cur.join('\n\n'));
      cur = [];
      size = 0;
    }
    cur.push(b);
    size += n;
  }
  if (cur.length) out.push(cur.join('\n\n'));
  return out;
}

/** Lenient JSON extraction: models sometimes wrap the object in a fence or add a sentence. */
export function parseState(raw: string): CompactState | undefined {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    const r = State.safeParse(JSON.parse(raw.slice(start, end + 1)));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
}

export function renderState(st: CompactState, S: PackStrings = EN_STRINGS): string {
  const goalLabel = S.sections.goal ?? 'Goal';
  const factsLabel = S.sections.facts ?? 'Key facts';
  const list = (a: string[]) => a.filter((x) => x.trim()).map((x) => `- ${x.trim().replace(/^[-*]\s+/, '')}`);
  const sec = (h: string, body: string[]) => (body.length ? `### ${h}\n${body.join('\n')}` : '');
  return [
    st.goal.trim() ? `**${goalLabel}:** ${st.goal.trim()}` : '',
    st.summary.trim(),
    sec(S.sections.decisions, list(st.decisions)),
    sec(S.sections.files, list(st.files)),
    sec(S.sections.openErrors, list(st.open_problems)),
    sec(S.sections.next, list(st.next_steps)),
    sec(factsLabel, list(st.facts)),
  ]
    .filter(Boolean)
    .join('\n\n') + '\n';
}

export async function compactSession(session: NormalizedSession, meta: SessionMetadata, o: CompactOptions = {}): Promise<CompactSummary> {
  const S = o.strings ?? EN_STRINGS;
  const input = { session, meta };
  const turns = packTurns(input);
  const base = { createdAt: (o.now ?? new Date()).toISOString(), sourceUpdatedAt: session.updatedAt, turns: turns.length };
  const heuristic = (): CompactSummary => {
    const md = heuristicSummary(input, S);
    return { ...base, markdown: md, mode: 'heuristic', tokens: estimateTokens(md) };
  };
  if (!o.model || !turns.length) return heuristic();

  const tool = sourceLabel(session.source).split(' ')[0]!;
  // redact once, on the whole serialized transcript, before chunking: nothing secret leaves the machine
  const blocks = serialize(turns, S.you, tool);
  let redactions = 0;
  const safe = blocks.map((b) => {
    const r = redactSecrets(b, o.extraPatterns);
    redactions += r.count;
    return r.text;
  });
  const window = Math.max(4000, o.model.maxInputTokens || 0);
  // 55% of the window leaves room for the prompt, the running summary and the answer
  const budget = Math.min(o.maxChunkTokens ?? 48_000, Math.max(1500, Math.floor(window * 0.55)));
  const chunks = chunkTurns(safe, budget);
  let state: CompactState = State.parse({});
  let calls = 0;
  try {
    for (let i = 0; i < chunks.length; i++) {
      if (o.signal?.aborted) throw new Error('cancelled');
      o.onProgress?.(i, chunks.length);
      const prompt = `${PROMPT_HEADER}\n\nCURRENT SUMMARY (JSON):\n${JSON.stringify(state)}\n\nNEW PART ${i + 1} of ${chunks.length} of the conversation "${meta.customTitle ?? session.title}":\n${chunks[i]}`;
      let raw = await o.model.send(prompt, o.signal);
      calls++;
      let next = parseState(raw);
      if (!next) {
        // FR-LLM-014: a single corrective retry
        raw = await o.model.send(`${prompt}\n\nYour previous answer was not valid JSON with the required keys. Answer again with ONLY the JSON object.`, o.signal);
        calls++;
        next = parseState(raw);
      }
      if (!next) throw new Error('the model did not return a valid summary');
      state = next;
    }
    o.onProgress?.(chunks.length, chunks.length);
  } catch (e) {
    if ((e as Error).message === 'cancelled' || o.signal?.aborted) throw e;
    o.onFallback?.((e as Error).message);
    return heuristic();
  }
  const md = renderState(state, S);
  return { ...base, markdown: md, mode: 'llm', model: o.model.name, tokens: estimateTokens(md), calls, redactions };
}
