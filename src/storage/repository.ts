import type { Folder, NormalizedSession, SessionMetadata, SessionRow, SourceId, Turn } from '../core/model';
import { emptyMetadata } from '../core/model';
import type { Row, SqlDriver } from './sqlDriver';

const FLAG_BITS = ['isCompacted', 'isInterrupted', 'isArchivedOnly', 'hasWarnings', 'promptsOnly'] as const;

function flagsToInt(f: NormalizedSession['flags']): number {
  return FLAG_BITS.reduce((acc, k, i) => (f[k] ? acc | (1 << i) : acc), 0);
}
function intToFlags(n: number): NormalizedSession['flags'] {
  const out = {} as NormalizedSession['flags'];
  FLAG_BITS.forEach((k, i) => (out[k] = (n & (1 << i)) !== 0));
  return out;
}

const s = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : String(v));
const n = (v: unknown): number | undefined => (v === null || v === undefined ? undefined : Number(v));

function rowToSession(r: Row): SessionRow {
  return {
    id: String(r.id),
    source: String(r.source) as SourceId,
    sourceSessionId: String(r.source_session_id),
    sourceFile: String(r.source_file),
    title: s(r.title) ?? '',
    createdAt: s(r.created_at) ?? '',
    updatedAt: s(r.updated_at) ?? '',
    workspace: r.workspace_path ? { path: String(r.workspace_path), name: s(r.workspace_name) ?? '' } : undefined,
    git: r.git_branch || r.git_commit ? { branch: s(r.git_branch), commit: s(r.git_commit) } : undefined,
    models: r.models ? (JSON.parse(String(r.models)) as string[]) : [],
    stats: {
      promptCount: n(r.prompt_count) ?? 0,
      responseCount: n(r.response_count) ?? 0,
      tokensIn: n(r.tokens_in),
      tokensOut: n(r.tokens_out),
      tokensEstimated: Boolean(Number(r.tokens_estimated ?? 1)),
      fileSizeBytes: n(r.file_size) ?? 0,
    },
    flags: intToFlags(Number(r.flags ?? 0)),
    summary: s(r.summary),
    firstPrompt: s(r.first_prompt),
    hostRefs: r.host_refs ? (JSON.parse(String(r.host_refs)) as Record<string, number>) : undefined,
    parent: r.parent_session_id ? { sessionId: String(r.parent_session_id), fromTurn: s(r.parent_turn) } : undefined,
  };
}

export interface SearchHit {
  sessionId: string;
  idx: number;
  label: string;
  role: string;
  snippet: string;
  rank: number;
}

export interface ParseStateRow {
  sourceKey: string;
  mtime: number;
  size: number;
  adapterVersion: string;
  sessionIds: string[];
}

export class Repository {
  constructor(readonly db: SqlDriver) {}

  // ---------- sessions ----------
  upsertSession(sess: NormalizedSession): void {
    const db = this.db;
    db.transaction(() => {
      db.prepare('DELETE FROM turns WHERE session_id = ?').run(sess.id);
      db.prepare(
        `INSERT OR REPLACE INTO sessions (id, source, source_session_id, source_file, title, created_at, updated_at,
          workspace_path, workspace_name, git_branch, git_commit, models, prompt_count, response_count,
          tokens_in, tokens_out, tokens_estimated, file_size, flags, summary, parent_session_id, parent_turn, indexed_at, first_prompt, host_refs)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        sess.id, sess.source, sess.sourceSessionId, sess.sourceFile, sess.title, sess.createdAt, sess.updatedAt,
        sess.workspace?.path ?? null, sess.workspace?.name ?? null, sess.git?.branch ?? null, sess.git?.commit ?? null,
        JSON.stringify(sess.models), sess.stats.promptCount, sess.stats.responseCount,
        sess.stats.tokensIn ?? null, sess.stats.tokensOut ?? null, sess.stats.tokensEstimated ? 1 : 0,
        sess.stats.fileSizeBytes, flagsToInt(sess.flags), sess.summary ?? null,
        sess.parent?.sessionId ?? null, sess.parent?.fromTurn ?? null, new Date().toISOString(), firstPromptOf(sess), sess.hostRefs ? JSON.stringify(sess.hostRefs) : null,
      );
      const ins = db.prepare(
        'INSERT INTO turns (session_id, idx, label, role, ts, model, text, parts, source_turn_id) VALUES (?,?,?,?,?,?,?,?,?)',
      );
      for (const t of sess.turns) {
        ins.run(sess.id, t.index, t.label, t.role, t.timestamp ?? null, t.model ?? null,
          searchTextOf(t), JSON.stringify(t.parts), t.sourceTurnId ?? null);
      }
    });
  }

  /** Sets a session's title (e.g. the one VS Code shows); true when it changed. */
  setTitle(id: string, title: string): boolean {
    const r = this.db.prepare('SELECT title FROM sessions WHERE id = ?').get(id);
    if (!r || String(r.title ?? '') === title) return false;
    this.db.prepare('UPDATE sessions SET title = ? WHERE id = ?').run(title, id);
    return true;
  }

  deleteSession(id: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM turns WHERE session_id = ?').run(id);
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    });
  }

  markArchivedOnly(id: string, archivePath: string): void {
    const r = this.db.prepare('SELECT flags FROM sessions WHERE id = ?').get(id);
    if (!r) return;
    this.db.prepare('UPDATE sessions SET flags = ?, source_file = ? WHERE id = ?')
      .run(Number(r.flags) | (1 << 2), archivePath, id);
  }

  listRows(): SessionRow[] {
    return this.db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC').all().map(rowToSession);
  }

  getRow(id: string): SessionRow | undefined {
    const r = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id);
    return r ? rowToSession(r) : undefined;
  }

  turnCount(id: string): number {
    return Number(this.db.prepare('SELECT COUNT(*) AS c FROM turns WHERE session_id = ?').get(id)?.c ?? 0);
  }

  getTurns(id: string, from = 0, count = 1_000_000): Turn[] {
    return this.db
      .prepare('SELECT * FROM turns WHERE session_id = ? AND idx >= ? ORDER BY idx LIMIT ?')
      .all(id, from, count)
      .map((r) => ({
        index: Number(r.idx),
        label: String(r.label),
        role: String(r.role) as Turn['role'],
        timestamp: s(r.ts),
        model: s(r.model),
        parts: JSON.parse(String(r.parts)),
        sourceTurnId: s(r.source_turn_id),
      }));
  }

  getSession(id: string): NormalizedSession | undefined {
    const row = this.getRow(id);
    return row ? { ...row, turns: this.getTurns(id) } : undefined;
  }

  sessionIdsForFile(file: string): string[] {
    return this.db.prepare('SELECT id FROM sessions WHERE source_file = ?').all(file).map((r) => String(r.id));
  }

  // ---------- parse state ----------
  getParseState(key: string): ParseStateRow | undefined {
    const r = this.db.prepare('SELECT * FROM parse_state WHERE source_key = ?').get(key);
    if (!r) return undefined;
    return {
      sourceKey: key,
      mtime: Number(r.mtime),
      size: Number(r.size),
      adapterVersion: String(r.adapter_version),
      sessionIds: JSON.parse(String(r.session_ids ?? '[]')),
    };
  }
  setParseState(p: ParseStateRow): void {
    this.db.prepare('INSERT OR REPLACE INTO parse_state (source_key, mtime, size, adapter_version, session_ids) VALUES (?,?,?,?,?)')
      .run(p.sourceKey, p.mtime, p.size, p.adapterVersion, JSON.stringify(p.sessionIds));
  }
  allParseKeys(): ParseStateRow[] {
    return this.db.prepare('SELECT source_key FROM parse_state').all().map((r) => this.getParseState(String(r.source_key))!);
  }
  deleteParseState(key: string): void {
    this.db.prepare('DELETE FROM parse_state WHERE source_key = ?').run(key);
  }
  clearDerived(): void {
    this.db.transaction(() => {
      this.db.exec('DELETE FROM turns; DELETE FROM sessions; DELETE FROM parse_state; DELETE FROM warnings;');
      if (this.db.hasFts5) this.db.exec("INSERT INTO turns_fts(turns_fts) VALUES ('rebuild');");
    });
  }

  // ---------- metadata ----------
  getAllMetadata(): Map<string, SessionMetadata> {
    const m = new Map<string, SessionMetadata>();
    for (const r of this.db.prepare('SELECT json FROM metadata').all()) {
      const md = { ...emptyMetadata(''), ...JSON.parse(String(r.json)) } as SessionMetadata;
      m.set(md.sessionId, md);
    }
    return m;
  }
  putMetadata(md: SessionMetadata, searchTitle: string): void {
    this.db.transaction(() => {
      this.db.prepare('INSERT OR REPLACE INTO metadata (session_id, json, updated_at) VALUES (?,?,?)')
        .run(md.sessionId, JSON.stringify(md), md.updatedAt);
      if (this.db.hasFts5) {
        this.db.prepare('DELETE FROM meta_fts WHERE session_id = ?').run(md.sessionId);
        const notes = [md.description ?? '', ...md.annotations.map((a) => a.text), ...md.bookmarks.map((b) => b.note ?? ''), md.tags.join(' '), md.compact?.markdown ?? '']
          .join('\n');
        if (md.customTitle || notes.trim()) {
          this.db.prepare('INSERT INTO meta_fts (session_id, title, notes) VALUES (?,?,?)').run(md.sessionId, md.customTitle ?? searchTitle, notes);
        }
      }
    });
  }
  deleteMetadata(id: string): void {
    this.db.prepare('DELETE FROM metadata WHERE session_id = ?').run(id);
  }
  getFolders(): Folder[] {
    return this.db.prepare('SELECT json FROM folders').all().map((r) => JSON.parse(String(r.json)) as Folder);
  }
  putFolder(f: Folder): void {
    this.db.prepare('INSERT OR REPLACE INTO folders (id, json) VALUES (?,?)').run(f.id, JSON.stringify(f));
  }
  deleteFolder(id: string): void {
    this.db.prepare('DELETE FROM folders WHERE id = ?').run(id);
  }
  getKv(k: string): string | undefined {
    return s(this.db.prepare('SELECT v FROM kv WHERE k = ?').get(k)?.v);
  }
  setKv(k: string, v: string): void {
    this.db.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?,?)').run(k, v);
  }

  // ---------- search ----------
  /** FTS5 MATCH over turns (BM25). Falls back to LIKE when FTS5 is unavailable. */
  searchTurns(match: string, likeTerms: string[], limit: number, sessionFilter?: Set<string>): SearchHit[] {
    let rows: Row[];
    if (this.db.hasFts5 && match) {
      rows = this.db.prepare(
        `SELECT t.session_id, t.idx, t.label, t.role,
                snippet(turns_fts, 0, '«', '»', '…', 16) AS snip, bm25(turns_fts) AS rank
         FROM turns_fts JOIN turns t ON t.id = turns_fts.rowid
         WHERE turns_fts MATCH ? ORDER BY rank LIMIT ?`,
      ).all(match, limit * 4);
    } else {
      if (likeTerms.length === 0) return [];
      const where = likeTerms.map(() => 'text LIKE ?').join(' AND ');
      rows = this.db
        .prepare(`SELECT session_id, idx, label, role, substr(text, 1, 200) AS snip, 0 AS rank FROM turns WHERE ${where} LIMIT ?`)
        .all(...likeTerms.map((t) => `%${t}%`), limit * 4);
    }
    const out: SearchHit[] = [];
    for (const r of rows) {
      const id = String(r.session_id);
      if (sessionFilter && !sessionFilter.has(id)) continue;
      out.push({ sessionId: id, idx: Number(r.idx), label: String(r.label), role: String(r.role), snippet: String(r.snip ?? ''), rank: Number(r.rank) });
    }
    return out;
  }

  searchMeta(match: string): { sessionId: string; rank: number }[] {
    if (!this.db.hasFts5 || !match) return [];
    return this.db
      .prepare('SELECT session_id, bm25(meta_fts, 0, 3, 2) AS rank FROM meta_fts WHERE meta_fts MATCH ? ORDER BY rank LIMIT 200')
      .all(match)
      .map((r) => ({ sessionId: String(r.session_id), rank: Number(r.rank) }));
  }

  /** Candidate turns for regex search (FR-SRH-002). */
  turnsText(sessionIds: string[], role?: string): { sessionId: string; idx: number; label: string; role: string; text: string }[] {
    const out: { sessionId: string; idx: number; label: string; role: string; text: string }[] = [];
    const st = this.db.prepare('SELECT idx, label, role, text FROM turns WHERE session_id = ? ORDER BY idx');
    for (const id of sessionIds) {
      for (const r of st.all(id)) {
        if (role && r.role !== role) continue;
        out.push({ sessionId: id, idx: Number(r.idx), label: String(r.label), role: String(r.role), text: String(r.text ?? '') });
      }
    }
    return out;
  }
}

/** The opening of the first prompt, shown next to the title ("Title — how the chat began"). */
function firstPromptOf(sess: NormalizedSession): string | null {
  for (const t of sess.turns) {
    if (t.role !== 'user') continue;
    const text = t.parts.map((p) => (p.kind === 'text' ? p.text : '')).join(' ').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 300);
  }
  return null;
}

function searchTextOf(t: Turn): string {
  return t.parts
    .map((p) => {
      switch (p.kind) {
        case 'text': return p.text;
        case 'code': return p.code;
        case 'command': return p.command;
        case 'error': return p.message;
        case 'fileEdit': return p.path;
        default: return '';
      }
    })
    .filter(Boolean)
    .join('\n');
}
