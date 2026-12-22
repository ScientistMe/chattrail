// Query syntax shared by quick filter, smart folders and search (FR-SES-023, FR-SRH-002):
//   tag:auth source:claude is:fav|pinned|archived|interrupted|compacted|hidden has:notes|bookmarks|description
//   status:revisit after:2026-11-01 before:2026-12-01 ws:api folder:Clients model:opus branch:main
//   min:10 max:200 (messages) "exact phrase" -exclude term* OR /regex/i
import type { SessionMetadata, SessionRow } from '../core/model';

export interface Term {
  text: string;
  phrase: boolean;
  neg: boolean;
  prefix: boolean;
  or: boolean; // joined with previous by OR
}

export interface ParsedQuery {
  tags: string[];
  sources: string[];
  statuses: string[];
  is: string[];
  notIs: string[];
  has: string[];
  after?: string;
  before?: string;
  ws: string[];
  folders: string[];
  models: string[];
  branches: string[];
  min?: number;
  max?: number;
  terms: Term[];
  regex?: RegExp;
  role?: 'user' | 'assistant';
}

export const STOP = new Set(
  ('a an and are as at be by for from how i in is it of on or that the this to was what with ' +
    'il lo la i gli le un uno una di da in con su per tra fra e o che come non mi ti si ci del della dei delle al alla è sono')
    .split(' '),
);

export function tokenize(q: string): string[] {
  const out: string[] = [];
  const re = /(-?\w+:"[^"]*")|(-?"[^"]*")|(\/(?:\\.|[^/])+\/[gimsuy]*)|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) out.push(m[0]);
  return out;
}

const unq = (s: string): string => s.replace(/^"|"$/g, '');

export function parseQuery(q: string): ParsedQuery {
  const p: ParsedQuery = { tags: [], sources: [], statuses: [], is: [], notIs: [], has: [], ws: [], folders: [], models: [], branches: [], terms: [] };
  let pendingOr = false;
  for (const tok of tokenize(q.trim())) {
    if (tok === 'OR') {
      pendingOr = true;
      continue;
    }
    const field = /^(-?)(\w+):(.+)$/.exec(tok);
    if (field && !tok.startsWith('"')) {
      const neg = field[1] === '-';
      const k = field[2]!.toLowerCase();
      const v = unq(field[3]!);
      const vl = v.toLowerCase();
      switch (k) {
        case 'tag': p.tags.push(vl.replace(/^#/, '')); continue;
        case 'source': case 'src': p.sources.push(vl); continue;
        case 'status': p.statuses.push(vl); continue;
        case 'is': (neg ? p.notIs : p.is).push(vl); continue;
        case 'has': p.has.push(vl); continue;
        case 'after': p.after = v; continue;
        case 'before': p.before = v; continue;
        case 'ws': case 'workspace': p.ws.push(vl); continue;
        case 'folder': p.folders.push(vl); continue;
        case 'model': p.models.push(vl); continue;
        case 'branch': p.branches.push(vl); continue;
        case 'role': p.role = vl === 'prompt' || vl === 'user' ? 'user' : 'assistant'; continue;
        case 'min': p.min = Number(v) || undefined; continue;
        case 'max': p.max = Number(v) || undefined; continue;
      }
    }
    const rx = /^\/(.+)\/([gimsuy]*)$/.exec(tok);
    if (rx) {
      try {
        p.regex = new RegExp(rx[1]!, rx[2]!.includes('i') ? rx[2] : rx[2]);
      } catch {
        /* invalid regex: treat as text */
        p.terms.push({ text: tok, phrase: false, neg: false, prefix: false, or: pendingOr });
      }
      pendingOr = false;
      continue;
    }
    const neg = tok.startsWith('-') && tok.length > 1;
    let t = neg ? tok.slice(1) : tok;
    const phrase = t.startsWith('"');
    t = unq(t);
    const prefix = !phrase && t.endsWith('*');
    if (prefix) t = t.slice(0, -1);
    if (!t) continue;
    if (!phrase && !neg && STOP.has(t.toLowerCase())) continue; // FR-SRH-006
    p.terms.push({ text: t, phrase, neg, prefix, or: pendingOr });
    pendingOr = false;
  }
  return p;
}

/** light de-pluralization (FR-SRH-006) */
function stem(w: string): string {
  if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (w.length > 3 && /[^s]s$/.test(w)) return w.slice(0, -1);
  return w;
}

/** Build a safe FTS5 MATCH expression. */
export function ftsMatch(terms: Term[]): string {
  const pos: string[] = [];
  const neg: string[] = [];
  for (const t of terms) {
    const clean = t.text.replace(/"/g, '""');
    let expr: string;
    if (t.phrase) expr = `"${clean}"`;
    else if (t.prefix) expr = `"${clean}"*`;
    else {
      const s = stem(clean.toLowerCase());
      expr = s !== clean.toLowerCase() ? `("${clean}" OR "${s}"*)` : `"${clean}"`;
    }
    if (t.neg) neg.push(expr);
    else if (t.or && pos.length) pos[pos.length - 1] = `(${pos[pos.length - 1]} OR ${expr})`;
    else pos.push(expr);
  }
  if (!pos.length) return '';
  return pos.join(' AND ') + neg.map((n) => ` NOT ${n}`).join('');
}

export function likeTerms(terms: Term[]): string[] {
  return terms.filter((t) => !t.neg).map((t) => t.text);
}

export interface FilterContext {
  folderNames: (ids: string[]) => string[]; // folder paths (lowercase) including ancestors
}

/** Structured (non full-text) part of a query. AND between criteria, OR within one (FR-SES-020). */
export function matchesRow(r: SessionRow, m: SessionMetadata, q: ParsedQuery, ctx: FilterContext): boolean {
  if (q.sources.length && !q.sources.some((s) => r.source === s || r.source.startsWith(s))) return false;
  if (q.tags.length && !q.tags.some((t) => m.tags.includes(t))) return false;
  if (q.statuses.length && !q.statuses.includes(m.status)) return false;
  const checks: Record<string, boolean> = {
    fav: m.favorite, favorite: m.favorite, pinned: m.pinned, archived: r.flags.isArchivedOnly,
    interrupted: r.flags.isInterrupted, compacted: r.flags.isCompacted, hidden: m.hidden, warnings: r.flags.hasWarnings,
    untagged: m.tags.length === 0, linked: m.links.length > 0,
  };
  for (const i of q.is) if (!checks[i]) return false;
  for (const i of q.notIs) if (checks[i]) return false;
  for (const h of q.has) {
    if (h === 'notes' || h === 'annotations') { if (!m.annotations.length) return false; }
    else if (h === 'bookmarks') { if (!m.bookmarks.length) return false; }
    else if (h === 'description') { if (!m.description) return false; }
  }
  if (q.after && r.updatedAt < q.after) return false;
  if (q.before && r.updatedAt > q.before) return false;
  if (q.ws.length && !q.ws.some((w) => (r.workspace?.path ?? '').toLowerCase().includes(w))) return false;
  if (q.models.length && !q.models.some((x) => r.models.some((mm) => mm.toLowerCase().includes(x)))) return false;
  if (q.branches.length && !q.branches.some((b) => (r.git?.branch ?? '').toLowerCase().includes(b))) return false;
  const count = r.stats.promptCount + r.stats.responseCount;
  if (q.min !== undefined && count < q.min) return false;
  if (q.max !== undefined && count > q.max) return false;
  if (q.folders.length) {
    const names = ctx.folderNames(m.folderIds);
    if (!q.folders.some((f) => names.some((n) => n.startsWith(f) || n.split('/').some((seg) => seg.startsWith(f))))) return false; // segment or path prefix
  }
  return true;
}

/** Title/description substring match for tree quick filter without hitting FTS. */
export function matchesText(r: SessionRow, m: SessionMetadata, q: ParsedQuery): boolean {
  if (!q.terms.length && !q.regex) return true;
  const hay = `${m.customTitle ?? ''} ${r.title} ${m.description ?? ''} ${r.summary ?? ''} ${r.workspace?.name ?? ''}`.toLowerCase();
  if (q.regex && !q.regex.test(hay)) return false;
  return q.terms.every((t) => (t.neg ? !hay.includes(t.text.toLowerCase()) : hay.includes(t.text.toLowerCase())));
}

export function isEmptyQuery(q: ParsedQuery): boolean {
  return (
    !q.terms.length && !q.regex && !q.tags.length && !q.sources.length && !q.statuses.length && !q.is.length && !q.notIs.length &&
    !q.has.length && !q.after && !q.before && !q.ws.length && !q.folders.length && !q.models.length && !q.branches.length &&
    q.min === undefined && q.max === undefined
  );
}

/** Structured part of the panel state as query operators (shared syntax, FR-SES-023). */
export interface PanelFilters {
  source: string;
  status: string;
  period: string; // any | today | 7d | 30d | 90d | 365d
  fav: boolean;
}
export function panelQuery(s: PanelFilters, now = new Date()): string {
  const parts: string[] = [];
  if (s.source) parts.push(`source:${s.source}`);
  if (s.status) parts.push(`status:${s.status}`);
  if (s.fav) parts.push('is:fav');
  if (s.period !== 'any') {
    const days = s.period === 'today' ? 0 : Number(s.period.slice(0, -1));
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
    const pad = (n: number) => String(n).padStart(2, '0');
    parts.push(`after:${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }
  return parts.join(' ');
}
