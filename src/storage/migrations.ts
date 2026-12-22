// TR-DB-004: numbered migrations tracked in schema_version.
import type { SqlDriver } from './sqlDriver';

export interface Migration {
  version: number;
  up(db: SqlDriver): void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    up(db) {
      db.exec(`
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, source_session_id TEXT NOT NULL,
  source_file TEXT NOT NULL, title TEXT, created_at TEXT, updated_at TEXT,
  workspace_path TEXT, workspace_name TEXT, git_branch TEXT, git_commit TEXT,
  models TEXT, prompt_count INT, response_count INT, tokens_in INT, tokens_out INT,
  tokens_estimated INT, file_size INT, flags INT, summary TEXT,
  parent_session_id TEXT, parent_turn TEXT, content_hash TEXT, indexed_at TEXT
);
CREATE INDEX ix_sessions_updated ON sessions(updated_at DESC);
CREATE INDEX ix_sessions_ws ON sessions(workspace_path);
CREATE INDEX ix_sessions_source ON sessions(source);
CREATE INDEX ix_sessions_file ON sessions(source_file);

CREATE TABLE turns (
  id INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  idx INT NOT NULL, label TEXT NOT NULL, role TEXT NOT NULL, ts TEXT, model TEXT,
  text TEXT, parts TEXT NOT NULL, source_turn_id TEXT,
  UNIQUE (session_id, idx)
);

CREATE TABLE parse_state (source_key TEXT PRIMARY KEY, mtime INT, size INT, adapter_version TEXT, session_ids TEXT);
CREATE TABLE metadata (session_id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE folders (id TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE warnings (session_id TEXT, source_key TEXT, line INT, message TEXT);
`);
      if (db.hasFts5) {
        db.exec(`
CREATE VIRTUAL TABLE turns_fts USING fts5(text, content='turns', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER turns_ai AFTER INSERT ON turns BEGIN INSERT INTO turns_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER turns_ad AFTER DELETE ON turns BEGIN INSERT INTO turns_fts(turns_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
CREATE VIRTUAL TABLE meta_fts USING fts5(session_id UNINDEXED, title, notes, tokenize='unicode61 remove_diacritics 2');
`);
      }
    },
  },
  {
    // the opening of the first prompt, shown next to the title
    version: 2,
    up(db) {
      db.exec(`
ALTER TABLE sessions ADD COLUMN first_prompt TEXT;
UPDATE sessions SET first_prompt = (
  SELECT substr(trim(replace(replace(text, char(10), ' '), char(13), ' ')), 1, 300)
  FROM turns WHERE turns.session_id = sessions.id AND role = 'user' AND trim(text) <> '' ORDER BY idx LIMIT 1);
`);
    },
  },
  {
    // ids the host app (VS Code) uses for an agent chat, to find its title
    version: 3,
    up(db) {
      db.exec('ALTER TABLE sessions ADD COLUMN host_refs TEXT;');
    },
  },
  {
    // dashboard facts, edited files (file history) and the prompt library
    version: 4,
    up(db) {
      db.exec(`
CREATE TABLE session_facts (session_id TEXT PRIMARY KEY, v INT NOT NULL, json TEXT NOT NULL);
CREATE TABLE session_files (session_id TEXT NOT NULL, key TEXT NOT NULL, path TEXT NOT NULL, edits INT NOT NULL, last_turn INT NOT NULL, PRIMARY KEY (session_id, path));
CREATE INDEX ix_session_files_key ON session_files(key);
CREATE TABLE prompts (id TEXT PRIMARY KEY, json TEXT NOT NULL);
`);
    },
  },
];

export const LATEST_SCHEMA = MIGRATIONS[MIGRATIONS.length - 1]!.version;

/** Returns 'ok' or 'newer' when the DB was created by a newer build (open read-only, TR-DB-004). */
export function migrate(db: SqlDriver): 'ok' | 'newer' {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INT NOT NULL)');
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_version').get();
  const current = Number(row?.v ?? 0);
  if (current > LATEST_SCHEMA) return 'newer';
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    db.transaction(() => {
      m.up(db);
      db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(m.version);
    });
  }
  return 'ok';
}
