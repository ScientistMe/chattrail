// Indexing pipeline — sez. 8.4. vscode-free (watchers are wired in extension.ts).
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as zlib from 'node:zlib';
import type { AdapterOptions, DiscoveredFile, SourceAdapter } from '../adapters/adapter';
import { statFile } from '../adapters/adapter';
import type { AdapterRegistry } from '../adapters/registry';
import { matchHostChats, VsCodeChatTitles } from '../adapters/vscodeChatTitles';
import { Logger } from '../core/logger';
import { yieldNow } from '../core/util';
import type { Repository } from '../storage/repository';

const log = new Logger('indexer');

/** A live session changes every few seconds: its archive copy is refreshed at most this often. */
const ARCHIVE_REFRESH_MS = 10 * 60_000;

export interface IndexerConfig {
  enabled(sourceId: string): boolean;
  options(sourceId: string): AdapterOptions;
  archiveEnabled: boolean;
  /** VS Code <User> folders whose state databases hold chat titles (agent-host / Copilot CLI chats). */
  chatTitleDirs?: string[];
}

/** Titles VS Code shows for a chat may change after the chat file did: re-read at most this often. */
const TITLES_REFRESH_MS = 30_000;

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
  private readonly chatTitles = new VsCodeChatTitles(() => this.cfg().chatTitleDirs ?? [], {
    get: () => {
      try {
        return JSON.parse(this.repo.getKv('vscode.chatLinks') ?? '{}');
      } catch {
        return {};
      }
    },
    set: (v) => this.repo.setKv('vscode.chatLinks', JSON.stringify(v)),
  });
  private toolTitles = new Map<string, string>();
  private hostChats = new Map<string, string>();
  /** VS Code's id of a Copilot agent session, needed to reopen the chat in VS Code. */
  hostChatId(sessionId: string): string | undefined {
    return this.hostChats.get(sessionId) ?? this.savedHostChats()[sessionId];
  }
  /** kept in the shared DB: only the window that indexes reads VS Code's databases */
  private savedHostChats(): Record<string, string> {
    if (Date.now() - this.savedHosts.at < 5000) return this.savedHosts.v; // asked once per tree row
    let v: Record<string, string> = {};
    try {
      v = JSON.parse(this.repo.getKv('vscode.hostChats') ?? '{}');
    } catch {
      /* unreadable: no links */
    }
    this.savedHosts = { at: Date.now(), v };
    return v;
  }
  private savedHosts: { at: number; v: Record<string, string> } = { at: 0, v: {} };
  private titlesReadAt = 0;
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
      await this.refreshToolTitles(true);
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
        if (cfg.archiveEnabled) await this.compressArchive(); // 0.1.x copies were uncompressed
        if (work.some((w) => w.a.id === 'copilot-agent')) await this.refreshToolTitles(true);
        // sessions indexed by an older version: derive the dashboard facts from the cache, newest first
        for (const id of this.repo.sessionsWithoutFacts()) {
          if (signal.aborted) break;
          this.repo.computeFacts(id);
          await yieldNow();
        }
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
    await this.refreshToolTitles();
  }

  /** Applies the titles VS Code gives to agent-host chats (the title the user sees there) to indexed Copilot CLI rows. */
  async refreshToolTitles(force = false): Promise<void> {
    if (!force && Date.now() - this.titlesReadAt < TITLES_REFRESH_MS) return;
    this.titlesReadAt = Date.now();
    try {
      const { chats, links } = await this.chatTitles.read();
      const rows = this.repo.listRows().filter((r) => r.source === 'copilot-agent');
      this.hostChats = matchHostChats(rows, chats, links);
      this.toolTitles = new Map([...this.hostChats].map(([id, vid]) => [id, chats.get(vid)!.title]));
      const saved = JSON.stringify(Object.fromEntries(this.hostChats));
      if (this.hostChats.size && saved !== this.repo.getKv('vscode.hostChats')) this.repo.setKv('vscode.hostChats', saved);
      log.info('vscode chat titles', { chats: chats.size, links: links.size, sessions: rows.length, matched: this.toolTitles.size });
    } catch (e) {
      log.warn('chat titles not readable', { error: (e as Error).message });
      return;
    }
    for (const [id, title] of this.toolTitles) {
      if (this.repo.setTitle(id, title)) this.emit('sessionIndexed', id);
    }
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
        const toolTitle = this.toolTitles.get(s.id);
        if (toolTitle) s.title = toolTitle;
        this.repo.upsertSession(s);
        st.sessions++;
        this.emit('sessionIndexed', s.id);
        if (this.cfg().archiveEnabled) await this.archive(a.id, s.id, f.path);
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
  /** Where the archived copy of a session is and where its original was. */
  archived(sessionId: string): { archivePath: string; originalPath: string } | undefined {
    const e = this.archiveIndex()[sessionId];
    return e && fs.existsSync(e.archivePath) ? e : undefined;
  }
  private saveArchiveIndex(idx: Record<string, ArchiveEntry>): void {
    this.repo.setKv('archive.index', JSON.stringify(idx));
  }

  /** Archive copy (FR-SES-080): gzip, without the lines the adapter marks as noise, refreshed at most every 10 minutes. */
  private async archive(adapterId: string, sessionId: string, file: string): Promise<void> {
    try {
      const idx = this.archiveIndex();
      // keep parent dir + basename: adapters derive ids from them (e.g. Claude <id>.jsonl, Cline <taskId>/…)
      const dest = path.join(this.archiveDir, adapterId, path.basename(path.dirname(file)), path.basename(file) + '.gz');
      const src = fs.statSync(file);
      let current: fs.Stats | undefined;
      try {
        current = fs.statSync(dest);
      } catch {
        /* missing */
      }
      const stale = !current || (current.mtimeMs < src.mtimeMs && Date.now() - current.mtimeMs >= ARCHIVE_REFRESH_MS);
      if (stale) await this.writeArchive(adapterId, file, dest);
      const prev = idx[sessionId];
      if (!prev || prev.archivePath !== dest) {
        if (prev && prev.archivePath !== dest) fs.rmSync(prev.archivePath, { force: true }); // uncompressed copy from 0.1.x
        idx[sessionId] = { adapterId, archivePath: dest, originalPath: file };
        this.saveArchiveIndex(idx);
      }
    } catch (e) {
      log.debug('archive failed', { sessionId, error: (e as Error).message });
    }
  }

  private async writeArchive(adapterId: string, src: string, dest: string): Promise<void> {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.tmp`;
    const keep = this.registry.get(adapterId)?.archiveKeep;
    try {
      if (keep && src.endsWith('.jsonl')) {
        const rl = readline.createInterface({ input: fs.createReadStream(src), crlfDelay: Infinity });
        const lines = async function* () {
          for await (const l of rl) if (keep(l)) yield l + '\n';
        };
        await pipeline(Readable.from(lines()), zlib.createGzip(), fs.createWriteStream(tmp));
      } else await pipeline(fs.createReadStream(src), zlib.createGzip(), fs.createWriteStream(tmp));
      fs.renameSync(tmp, dest);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  /** Compress archive copies left uncompressed by 0.1.x (and drop their noise). Safe to run repeatedly. */
  async compressArchive(): Promise<{ files: number; before: number; after: number }> {
    const idx = this.archiveIndex();
    const r = { files: 0, before: 0, after: 0 };
    for (const [id, e] of Object.entries(idx)) {
      try {
        if (e.archivePath.endsWith('.gz')) {
          const n = fs.statSync(e.archivePath).size;
          r.before += n;
          r.after += n;
          continue;
        }
        if (!fs.existsSync(e.archivePath)) continue;
        const dest = e.archivePath + '.gz';
        r.before += fs.statSync(e.archivePath).size;
        await this.writeArchive(e.adapterId, e.archivePath, dest);
        fs.rmSync(e.archivePath, { force: true });
        r.after += fs.statSync(dest).size;
        r.files++;
        idx[id] = { ...e, archivePath: dest };
        if (this.repo.getRow(id)?.flags.isArchivedOnly) this.repo.markArchivedOnly(id, dest);
        this.saveArchiveIndex(idx);
        await yieldNow();
      } catch (err) {
        log.debug('archive compression failed', { id, error: (err as Error).message });
      }
    }
    if (r.files) log.info('archive compressed', r);
    return r;
  }

  /** Parse an archived copy (gzip copies are inflated next to the archive, keeping dir + basename for the adapter). */
  private async parseArchived(a: SourceAdapter, archivePath: string) {
    if (!archivePath.endsWith('.gz')) {
      const f = statFile(archivePath);
      return f ? a.parse(f, this.cfg().options(a.id)) : undefined;
    }
    const tmp = path.join(this.archiveDir, '.restore', path.basename(path.dirname(archivePath)), path.basename(archivePath, '.gz'));
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    try {
      await pipeline(fs.createReadStream(archivePath), zlib.createGunzip(), fs.createWriteStream(tmp));
      const f = statFile(tmp);
      if (!f) return undefined;
      const res = await a.parse(f, this.cfg().options(a.id));
      for (const s of res.sessions) s.sourceFile = archivePath;
      return res;
    } finally {
      fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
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
      if (!a) continue;
      try {
        const res = await this.parseArchived(a, e.archivePath);
        for (const s of res?.sessions ?? []) {
          s.flags.isArchivedOnly = true;
          s.title = this.toolTitles.get(s.id) ?? s.title;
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
