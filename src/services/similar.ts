// "You already discussed this": past chats about the same thing (FR-SRH-020, lexical version: no embeddings, no network).
// Rare words weigh more than common ones (idf), words typed by the user more than words in an answer.
import type { SessionRow } from '../core/model';
import type { Repository } from '../storage/repository';
import { STOP } from './query';

const MORE_STOP = new Set(('please can could would should want need make just like use using used file files code add new get also into there here when then than ' +
  'does have has had not but your you our their them they will all any some more very only about after before which where who why ' +
  'vorrei puoi devi fare fai fatto questo questa questi queste quello quella sono essere anche solo tutto tutti ogni quando dove perché poi ora ancora molto più senza sul sulla nel nella nei nelle dal dalla alla agli').split(' '));

export interface SimilarChat {
  sessionId: string;
  /** 0–100: how much of what was asked appears in the chat */
  score: number;
  turnIndex: number;
  snippet: string;
  terms: string[];
}

export function keyTerms(text: string, max = 14): string[] {
  const n = new Map<string, number>();
  for (const w of text.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) ?? []) {
    if (STOP.has(w) || MORE_STOP.has(w) || /^\d+$/.test(w)) continue;
    n.set(w, (n.get(w) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, max).map(([w]) => w);
}

/** "limits", "limiting" and "limit" must meet: a prefix without the most common endings */
const stem = (w: string): string => {
  const s = w.replace(/(ing|ed|es|s|zione|zioni|are|ere|ire)$/u, '');
  return s.length >= 4 ? s : w;
};

function snippetAround(text: string, terms: string[], width = 160): string {
  const flat = text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  const low = flat.toLowerCase();
  const at = Math.min(...terms.map((t) => low.indexOf(stem(t))).filter((i) => i >= 0), flat.length);
  const from = at === flat.length ? 0 : Math.max(0, at - 50);
  return (from ? '…' : '') + flat.slice(from, from + width) + (from + width < flat.length ? '…' : '');
}

export function similarChats(repo: Repository, rows: SessionRow[], text: string, o: { exclude?: string; limit?: number; minScore?: number } = {}): SimilarChat[] {
  const terms = keyTerms(text);
  if (!terms.length) return [];
  const known = new Map(rows.filter((r) => r.id !== o.exclude).map((r) => [r.id, r]));
  const N = Math.max(1, known.size);
  const acc = new Map<string, { got: number; terms: string[]; turns: Map<number, number> }>();
  let total = 0;
  for (const term of terms) {
    const best = new Map<string, number>();
    const hits = repo.turnsWithTerm(stem(term)).filter((h) => known.has(h.sessionId));
    for (const h of hits) best.set(h.sessionId, Math.max(best.get(h.sessionId) ?? 0, h.role === 'user' ? 1 : 0.65));
    for (const [id, r] of known) if (r.title.toLowerCase().includes(stem(term))) best.set(id, 1);
    // a word never seen before still counts against a match, but less
    const idf = best.size ? Math.log(1 + N / best.size) : Math.log(1 + N) * 0.5;
    total += idf;
    for (const [id, w] of best) {
      const a = acc.get(id) ?? { got: 0, terms: [] as string[], turns: new Map<number, number>() };
      a.got += idf * w;
      a.terms.push(term);
      acc.set(id, a);
    }
    for (const h of hits) {
      const turns = acc.get(h.sessionId)!.turns;
      turns.set(h.idx, (turns.get(h.idx) ?? 0) + idf * (h.role === 'user' ? 1 : 0.9));
    }
  }
  const need = Math.min(2, terms.length); // one shared word is a coincidence
  return [...acc]
    .map(([sessionId, a]) => ({ sessionId, a, score: Math.round((a.got / total) * 100) }))
    .filter((x) => x.score >= (o.minScore ?? 25) && x.a.terms.length >= need)
    .sort((x, y) => y.score - x.score || known.get(y.sessionId)!.updatedAt.localeCompare(known.get(x.sessionId)!.updatedAt))
    .slice(0, o.limit ?? 12)
    .map(({ sessionId, a, score }) => {
      const turnIndex = [...a.turns].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0]?.[0] ?? 0;
      return { sessionId, score, turnIndex, snippet: snippetAround(repo.turnText(sessionId, turnIndex), a.terms), terms: a.terms };
    });
}

/** Text that describes what a session is about, to look for others like it. */
export function sessionTopic(repo: Repository, row: SessionRow): string {
  const prompts = repo.getTurns(row.id, 0, 12).filter((t) => t.role === 'user').map((t) => t.parts.map((p) => (p.kind === 'text' ? p.text : '')).join(' ').slice(0, 600));
  return `${row.title} ${row.title} ${prompts.join(' ')}`;
}

/** Placeholders of a saved prompt: "Review {{file}}" → ["file"]. */
export const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{\{\s*([\p{L}\p{N}_ -]{1,40}?)\s*\}\}/gu)].map((m) => m[1]!))];
export const fillPrompt = (text: string, values: Record<string, string>): string =>
  text.replace(/\{\{\s*([\p{L}\p{N}_ -]{1,40}?)\s*\}\}/gu, (all, k: string) => values[k] ?? all);
