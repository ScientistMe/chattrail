// Full-text search — sez. 9.4 (FR-SRH-001..006).
import type { SessionRow } from '../core/model';
import type { Repository } from '../storage/repository';
import type { MetadataService } from './metadataService';
import { ftsMatch, likeTerms, matchesRow, parseQuery, type ParsedQuery } from './query';

export interface SearchResult {
  sessionId: string;
  turnIndex?: number;
  label?: string;
  role?: string;
  snippet: string;
  score: number;
  where: 'turn' | 'meta';
}

export interface SearchResponse {
  results: SearchResult[];
  total: number;
  truncated: boolean;
  degraded: boolean; // no FTS5 (sql.js fallback)
  regexTimedOut: boolean;
}

export class SearchService {
  constructor(
    private readonly repo: Repository,
    private readonly meta: MetadataService,
    private readonly rows: () => SessionRow[],
  ) {}

  /** folder paths ("clienti/acme/login"); matching on any segment includes subfolders (FR-SES-020). */
  folderNames = (ids: string[]): string[] => ids.map((id) => this.meta.folderPath(id).toLowerCase()).filter(Boolean);

  candidateRows(q: ParsedQuery, scopeWorkspaces?: string[]): SessionRow[] {
    return this.rows().filter((r) => {
      const m = this.meta.get(r.id);
      if (m.hidden && !q.is.includes('hidden')) return false;
      if (scopeWorkspaces && !scopeWorkspaces.some((w) => r.workspace?.path === w)) return false;
      return matchesRow(r, m, q, { folderNames: this.folderNames });
    });
  }

  search(query: string, opts: { limit?: number; scopeWorkspaces?: string[]; role?: 'user' | 'assistant'; prefix?: boolean } = {}): SearchResponse {
    const limit = opts.limit ?? 200;
    const q = parseQuery(query);
    // search-as-you-type: "market" must already find "marketplace"
    if (opts.prefix) for (const term of q.terms) if (!term.phrase) term.prefix = true;
    const role = opts.role ?? q.role;
    const rows = this.candidateRows(q, opts.scopeWorkspaces);
    const allowed = new Set(rows.map((r) => r.id));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const match = ftsMatch(q.terms);
    const degraded = !this.repo.db.hasFts5;
    const results: SearchResult[] = [];
    let regexTimedOut = false;

    const boost = (id: string, base: number, where: 'turn' | 'meta'): number => {
      const r = byId.get(id);
      const m = this.meta.get(id);
      const ageDays = r ? (Date.now() - Date.parse(r.updatedAt)) / 86_400_000 : 365;
      let s = base * (where === 'meta' ? 2 : 1) * (0.5 + 0.5 * Math.exp(-ageDays / 90)); // FR-SRH-004
      if (m.favorite) s *= 1.1;
      return s;
    };

    if (q.terms.length) {
      const removed = new Map<string, Set<number>>();
      for (const h of this.repo.searchTurns(match, likeTerms(q.terms), limit * 5, allowed)) {
        if (role && h.role !== role) continue;
        let rem = removed.get(h.sessionId);
        if (!rem) removed.set(h.sessionId, (rem = new Set(this.meta.get(h.sessionId).removedTurns)));
        if (rem.has(h.idx)) continue; // FR-RDR-009
        results.push({ sessionId: h.sessionId, turnIndex: h.idx, label: h.label, role: h.role, snippet: h.snippet, score: boost(h.sessionId, -h.rank || 1, 'turn'), where: 'turn' });
      }
      for (const h of this.repo.searchMeta(match)) {
        if (!allowed.has(h.sessionId)) continue;
        const m = this.meta.get(h.sessionId);
        results.push({ sessionId: h.sessionId, snippet: m.description ?? m.customTitle ?? '', score: boost(h.sessionId, -h.rank || 1, 'meta') * 1.5, where: 'meta' });
      }
      // title matches (×3)
      for (const r of rows) {
        const title = (this.meta.get(r.id).customTitle ?? r.title).toLowerCase();
        if (q.terms.filter((t) => !t.neg).every((t) => title.includes(t.text.toLowerCase()))) {
          results.push({ sessionId: r.id, snippet: r.title, score: boost(r.id, 3, 'meta') * 3, where: 'meta' });
        }
      }
    }

    if (q.regex) {
      // FR-SRH-002: regex on prefiltered candidates, 50 ms budget per session
      const candidates = q.terms.length ? [...new Set(results.map((r) => r.sessionId))] : rows.slice(0, 2000).map((r) => r.id);
      const rx = new RegExp(q.regex.source, q.regex.flags.replace('g', ''));
      const regexHits: SearchResult[] = [];
      for (const id of candidates) {
        const t0 = Date.now();
        for (const t of this.repo.turnsText([id], role)) {
          if (Date.now() - t0 > 50) {
            regexTimedOut = true;
            break;
          }
          const m = rx.exec(t.text);
          if (m) {
            const start = Math.max(0, m.index - 60);
            const snip = t.text.slice(start, m.index) + '«' + m[0] + '»' + t.text.slice(m.index + m[0].length, m.index + m[0].length + 60);
            regexHits.push({ sessionId: id, turnIndex: t.idx, label: t.label, role: t.role, snippet: snip, score: boost(id, 1, 'turn'), where: 'turn' });
          }
        }
      }
      results.splice(0, results.length, ...regexHits);
    }

    if (!q.terms.length && !q.regex) {
      // structured-only query: list sessions
      for (const r of rows) results.push({ sessionId: r.id, snippet: r.summary ?? '', score: Date.parse(r.updatedAt), where: 'meta' });
    }

    // dedupe (session, turn)
    const seen = new Set<string>();
    const deduped = results
      .sort((a, b) => b.score - a.score)
      .filter((r) => {
        const k = `${r.sessionId}#${r.turnIndex ?? 'm'}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    return { results: deduped.slice(0, limit), total: deduped.length, truncated: deduped.length > limit, degraded, regexTimedOut };
  }

  /** Session ids whose turns match the full-text part (used by tree filter "contains…"). */
  sessionsContaining(query: string): Set<string> {
    const q = parseQuery(query);
    if (!q.terms.length) return new Set();
    return new Set(this.repo.searchTurns(ftsMatch(q.terms), likeTerms(q.terms), 5000).map((h) => h.sessionId));
  }
}
