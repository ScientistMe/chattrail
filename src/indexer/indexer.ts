// Indexing pipeline — sez. 8.4. vscode-free (watchers are wired in extension.ts).
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AdapterOptions, DiscoveredFile, SourceAdapter } from '../adapters/adapter';
import { statFile } from '../adapters/adapter';
import type { AdapterRegistry } from '../adapters/registry';
import { Logger } from '../core/logger';
import { yieldNow } from '../core/util';
import type { Repository } from '../storage/repository';

const log = new Logger('indexer');

export interface IndexerConfig {
  enabled(sourceId: string): boolean;
  options(sourceId: string): AdapterOptions;
  archiveEnabled: boolean;
}

interface ArchiveEntry {
  adapterId: string;
  archivePath: string;
  originalPath: string;
}

export interface IndexProgress {
  done: number;
  total: number;
}

/** NFR-REL-002: circuit breaker per adapter. */
class Breaker {
  private failures = 0;
  private until = 0;
  ok(): boolean {
    return Date.now() >= this.until;
  }
  success(): void {
    this.failures = 0;
  }
  fail(): void {
    if (++this.failures >= 5) {
      this.until = Date.now() + 10 * 60_000;
      this.failures = 0;
    }
  }
}

export class Indexer extends EventEmitter {
  private running: Promise<void> | undefined;
  private abort: AbortController | undefined;
  private breakers = new Map<string, Breaker>();
  progress: IndexProgress = { done: 0, total: 0 };
  stats = new Map<string, { files: number; sessions: number; errors: number; lastError?: string; failedFiles?: string[]; unrecognized?: number; lastUnrecognized?: string }>();

  constructor(
    private readonly repo: Repository,
    private readonly registry: AdapterRegistry,
    private readonly cfg: () => IndexerConfig,
    private readonly archiveDir: string,
  ) {
    super();
  }

  private breaker(id: string): Breaker {
    let b = this.breakers.get(id);
    if (!b) this.breakers.set(id, (b = new Breaker()));
    return b;
  }

  /** Full incremental pass (TR-IDX-002: unchanged files are skipped, so a restart resumes cheaply). */
  runFull(): Promise<void> {
    if (this.running) return this.running;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.running = (async () => {
      const t0 = Date.now();
      const cfg = this.cfg();
      const seen = new Set<string>();
      const work: { a: SourceAdapter; f: DiscoveredFile }[] = [];
      for (const a of this.registry.all()) {
        if (!cfg.enabled(a.id)) continue;
        const st = { files: 0, sessions: 0, errors: 0 };
        this.stats.set(a.id, st);
        try {
          for await (const f of a.discover(cfg.options(a.id), signal)) {
            seen.add(f.sourceKey);
            st.files++;
            const prev = this.repo.getParseState(f.sourceKey);
            if (prev && prev.mtime === f.mtimeMs && prev.size === f.size && prev.adapterVersion === a.version) continue;
            work.push({ a, f });
          }
        } catch (e) {
          log.warn('discover failed', { adapter: a.id, error: (e as Error).message });
        }
        if (st.files === 0) log.debug('source not found or empty', { adapter: a.id }); // FR-SRC-003
      }
      // priority: most recently modified first (8.4 step 4)
      work.sort((x, y) => y.f.mtimeMs - x.f.mtimeMs);
      this.progress = { done: 0, total: work.length };
      this.emit('progress', this.progress);
      for (const { a, f } of work) {
        if (signal.aborted) break;
        // full pass: never let the breaker skip files. Files are sorted newest first, so a few unreadable
        // files used to hide every older session silently. The breaker only protects watcher storms.
        await this.indexFile(a, f, true);
        this.progress.done++;
        if (this.progress.done % 10 === 0) this.emit('progress', this.progress);
        await yieldNow();
      }
      if (!signal.aborted) {
        await this.handleDeleted(seen);
        await this.restoreArchivedOnly();
      }
      this.progress = { done: work.length, total: work.length };
      this.emit('progress', this.progress);
      const failed = [...this.stats.entries()].filter(([, s]) => s.errors > 0).map(([id, s]) => ({ adapter: id, errors: s.errors, lastError: s.lastError, files: (s.failedFiles ?? []).slice(0, 20) }));
      log.info('index pass complete', { files: work.length, ms: Date.now() - t0, failed: failed.reduce((n, x) => n + x.errors, 0) });
      if (failed.length) this.emit('failures', failed);
      this.emit('ready');
    })().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  registryAdapters(): SourceAdapter[] {
    return this.registry.all();
  }

  cancel(): void {
    this.abort?.abort();
  }

  /** Live update for one file (watcher). */
  async reindexPath(adapterId: string, p: string): Promise<void> {
    const a = this.registry.get(adapterId);
    if (!a || !this.cfg().enabled(adapterId)) return;
    const key = adapterId === 'cline' || adapterId === 'roo' || adapterId === 'kilo' ? path.dirname(p) : p;
    const f = statFile(p, key);
    if (!f) {
      await this.handleDeleted(undefined, key);
      return;
    }
    await this.indexFile(a, f);
  }

  private async indexFile(a: SourceAdapter, f: DiscoveredFile, fullPass = false): Promise<void> {
    const br = this.breaker(a.id);
    if (!fullPass && !br.ok()) return;
    const st = this.stats.get(a.id) ?? { files: 0, sessions: 0, errors: 0 };
    this.stats.set(a.id, st);
    try {
      const res = await a.parse(f, this.cfg().options(a.id));
      const prev = this.repo.getParseState(f.sourceKey);
      const ids = res.sessions.map((s) => s.id);
      for (const old of prev?.sessionIds ?? []) if (!ids.includes(old)) this.repo.deleteSession(old);
      for (const s of res.sessions) {
        this.repo.upsertSession(s);
        st.sessions++;
        this.emit('sessionIndexed', s.id);
        if (this.cfg().archiveEnabled) this.archive(a.id, s.id, f.path);
      }
      for (const w of res.warnings.slice(0, 20)) log.debug('parse warning', w);
      if (!res.sessions.length && f.size > 4096) {
        // a sizeable file that yields nothing is how a format change shows up: make it visible, never silent
        st.unrecognized = (st.unrecognized ?? 0) + 1;
        st.lastUnrecognized = res.warnings.at(-1)?.message;
        log.info('no session recognized', { adapter: a.id, file: f.path, size: f.size, reason: st.lastUnrecognized });
      }
      this.repo.setParseState({ sourceKey: f.sourceKey, mtime: f.mtimeMs, size: f.size, adapterVersion: a.version, sessionIds: ids });
      br.success();
    } catch (e) {
      st.errors++;
      st.lastError = (e as Error).message;
      (st.failedFiles ??= []).push(f.path);
      br.fail();
      log.warn('parse failed', { adapter: a.id, file: f.path, error: (e as Error).message });
    }
  }

  // ---------- archive (FR-SES-080..082) ----------
  private archiveIndex(): Record<string, ArchiveEntry> {
    try {
      return JSON.parse(this.repo.getKv('archive.index') ?? '{}');
    } catch {
      return {};
    }
  }
  private saveArchiveIndex(idx: Record<string, ArchiveEntry>): void {
    this.repo.setKv('archive.index', JSON.stringify(idx));
  }

  private archive(adapterId: string, sessionId: string, file: string): void {
    try {
      const idx = this.archiveIndex();
      // keep parent dir + basename: adapters derive ids from them (e.g. Claude <id>.jsonl, Cline <taskId>/…)
      const dest = path.join(this.archiveDir, adapterId, path.basename(path.dirname(file)), path.basename(file));
      const src = fs.statSync(file);
      let copy = true;
      try {
        const d = fs.statSync(dest);
        copy = d.size !== src.size || d.mtimeMs < src.mtimeMs;
      } catch {
        /* missing */
      }
      if (copy) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(file, dest);
      }
      if (!idx[sessionId]) {
        idx[sessionId] = { adapterId, archivePath: dest, originalPath: file };
        this.saveArchiveIndex(idx);
      }
    } catch (e) {
      log.debug('archive failed', { sessionId, error: (e as Error).message });
    }
  }

  private async handleDeleted(seen?: Set<string>, onlyKey?: string): Promise<void> {
    const idx = this.archiveIndex();
    const keys = onlyKey ? [this.repo.getParseState(onlyKey)].filter(Boolean) : this.repo.allParseKeys();
    for (const ps of keys) {
      if (!ps) continue;
      if (seen && seen.has(ps.sourceKey)) continue;
      if (!onlyKey && fs.existsSync(ps.sourceKey)) continue; // disabled adapter, not deleted
      for (const id of ps.sessionIds) {
        const ae = idx[id];
        if (ae && fs.existsSync(ae.archivePath)) this.repo.markArchivedOnly(id, ae.archivePath);
        else this.repo.deleteSession(id);
        this.emit('sessionRemoved', id);
      }
      this.repo.deleteParseState(ps.sourceKey);
    }
  }

  /** After Rebuild Index, sessions only present in the archive are re-parsed from there. */
  private async restoreArchivedOnly(): Promise<void> {
    const idx = this.archiveIndex();
    for (const [id, e] of Object.entries(idx)) {
      if (this.repo.getRow(id) || fs.existsSync(e.originalPath) || !fs.existsSync(e.archivePath)) continue;
      const a = this.registry.get(e.adapterId);
      const f = statFile(e.archivePath);
      if (!a || !f) continue;
      try {
        const res = await a.parse(f, this.cfg().options(a.id));
        for (const s of res.sessions) {
          s.flags.isArchivedOnly = true;
          this.repo.upsertSession(s);
        }
      } catch {
        /* ignore */
      }
    }
  }

  archiveStats(): { sessions: number; bytes: number } {
    let bytes = 0;
    const idx = this.archiveIndex();
    for (const e of Object.values(idx)) {
      try {
        bytes += fs.statSync(e.archivePath).size;
      } catch {
        /* */
      }
    }
    return { sessions: Object.keys(idx).length, bytes };
  }

  deleteArchived(sessionId: string): void {
    const idx = this.archiveIndex();
    const e = idx[sessionId];
    if (!e) return;
    try {
      fs.unlinkSync(e.archivePath);
    } catch {
      /* */
    }
    delete idx[sessionId];
    this.saveArchiveIndex(idx);
  }

  /** FR-SES-082 pruning */
  pruneArchive(maxAgeDays: number, maxSizeMB: number): void {
    if (!maxAgeDays && !maxSizeMB) return;
    const idx = this.archiveIndex();
    const entries = Object.entries(idx)
      .map(([id, e]) => {
        try {
          const st = fs.statSync(e.archivePath);
          return { id, e, mtime: st.mtimeMs, size: st.size };
        } catch {
          return { id, e, mtime: 0, size: 0 };
        }
      })
      .sort((a, b) => a.mtime - b.mtime);
    let total = entries.reduce((s, x) => s + x.size, 0);
    for (const x of entries) {
      const old = maxAgeDays && Date.now() - x.mtime > maxAgeDays * 86_400_000;
      const big = maxSizeMB && total > maxSizeMB * 1024 * 1024;
      if (!old && !big) continue;
      if (fs.existsSync(x.e.originalPath)) {
        this.deleteArchived(x.id);
        total -= x.size;
      }
    }
  }
}
