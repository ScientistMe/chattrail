// TR-DB-001: SqlDriver abstraction. Primary: node:sqlite (FTS5 available in VS Code >= 1.101).
// Fallback: sql.js (WASM, no FTS5 => degraded LIKE search, TR-DB-002).
import * as fs from 'node:fs';
import { Logger } from '../core/logger';

const log = new Logger('sql');

export type SqlValue = string | number | bigint | null | Uint8Array;
export type Row = Record<string, SqlValue>;

export interface Stmt {
  run(...params: SqlValue[]): void;
  all(...params: SqlValue[]): Row[];
  get(...params: SqlValue[]): Row | undefined;
}

export interface SqlDriver {
  readonly name: 'node:sqlite' | 'sql.js';
  readonly hasFts5: boolean;
  exec(sql: string): void;
  prepare(sql: string): Stmt;
  transaction<T>(fn: () => T): T;
  /** Persist to disk if the driver is in-memory (sql.js). */
  flush(): void;
  close(): void;
}

class NodeSqliteDriver implements SqlDriver {
  readonly name = 'node:sqlite' as const;
  hasFts5 = false;
  private cache = new Map<string, Stmt>();
  private depth = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(private db: any) {
    try {
      db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS temp.__fts_probe USING fts5(x); DROP TABLE temp.__fts_probe;');
      this.hasFts5 = true;
    } catch {
      this.hasFts5 = false;
    }
  }
  exec(sql: string): void {
    this.db.exec(sql);
  }
  prepare(sql: string): Stmt {
    let s = this.cache.get(sql);
    if (!s) {
      const st = this.db.prepare(sql);
      s = {
        run: (...p) => void st.run(...p),
        all: (...p) => st.all(...p) as Row[],
        get: (...p) => st.get(...p) as Row | undefined,
      };
      this.cache.set(sql, s);
    }
    return s;
  }
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.depth++;
    this.db.exec('BEGIN');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }
  flush(): void {
    /* WAL handles it */
  }
  close(): void {
    this.db.close();
  }
}

class SqlJsDriver implements SqlDriver {
  readonly name = 'sql.js' as const;
  readonly hasFts5 = false;
  private dirty = false;
  private depth = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(private db: any, private file: string | undefined) {}
  exec(sql: string): void {
    this.db.exec(sql);
    this.dirty = true;
  }
  prepare(sql: string): Stmt {
    const db = this.db;
    const self = this;
    const bind = (p: SqlValue[]) => p.map((v) => (typeof v === 'bigint' ? Number(v) : v));
    return {
      run(...p) {
        db.run(sql, bind(p));
        self.dirty = true;
      },
      all(...p) {
        const st = db.prepare(sql);
        st.bind(bind(p));
        const out: Row[] = [];
        while (st.step()) out.push(st.getAsObject());
        st.free();
        return out;
      },
      get(...p) {
        return this.all(...p)[0];
      },
    };
  }
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.depth++;
    this.db.exec('BEGIN');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }
  flush(): void {
    if (!this.file || !this.dirty) return;
    const data: Uint8Array = this.db.export();
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }
  close(): void {
    this.flush();
    this.db.close();
  }
}

export interface OpenOptions {
  readonly?: boolean;
  /** no "driver active" log line (temporary copies of other apps' databases) */
  quiet?: boolean;
  /** force a driver (tests) */
  prefer?: 'node:sqlite' | 'sql.js';
  /** directory holding sql-wasm.wasm for the fallback */
  wasmDir?: string;
}

function loadNodeSqlite(): { DatabaseSync: new (p: string, o?: object) => unknown } | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('node:sqlite');
  } catch {
    return undefined;
  }
}

export function nodeSqliteAvailable(): boolean {
  return loadNodeSqlite() !== undefined;
}

export async function openDatabase(file: string, opts: OpenOptions = {}): Promise<SqlDriver> {
  const mod = opts.prefer === 'sql.js' ? undefined : loadNodeSqlite();
  if (mod) {
    const db = new mod.DatabaseSync(file, opts.readonly ? { readOnly: true } : {});
    const d = new NodeSqliteDriver(db);
    if (!opts.readonly && file !== ':memory:') {
      d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;'); // TR-DB-003
    } else if (!opts.readonly) d.exec('PRAGMA foreign_keys=ON;');
    if (!opts.quiet) log.info('driver active', { driver: d.name, fts5: d.hasFts5 });
    return d;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs(opts.wasmDir ? { locateFile: (f: string) => `${opts.wasmDir}/${f}` } : undefined);
  const existing = file !== ':memory:' && fs.existsSync(file) ? fs.readFileSync(file) : undefined;
  const db = new SQL.Database(existing);
  const d = new SqlJsDriver(db, file === ':memory:' || opts.readonly ? undefined : file);
  d.exec('PRAGMA foreign_keys=ON;');
  log.warn('node:sqlite unavailable, using sql.js fallback (no FTS5, degraded search)');
  return d;
}
