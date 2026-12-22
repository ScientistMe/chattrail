// User metadata (sez. 7, TR-DM-001, TR-DB-020): SQLite + mirrored metadata.json/folders.json
// with atomic writes and 10 rotating backups.
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Logger } from '../core/logger';
import { emptyMetadata, type Folder, type SavedPrompt, type SessionMetadata } from '../core/model';
import { debounce, firstLine, newId } from '../core/util';
import type { Repository } from '../storage/repository';

const log = new Logger('metadata');

export function normalizeTag(t: string): string {
  return t.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-');
}

export function atomicWrite(file: string, data: string, backups = 10): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (backups > 0 && fs.existsSync(file)) {
    for (let i = backups - 1; i >= 1; i--) {
      const from = `${file}.bak${i}`;
      if (fs.existsSync(from)) fs.renameSync(from, `${file}.bak${i + 1}`);
    }
    fs.copyFileSync(file, `${file}.bak1`);
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export interface MetadataExport {
  schema: 1;
  exportedAt: string;
  metadata: SessionMetadata[];
  folders: Folder[];
  prompts?: SavedPrompt[];
}

export class MetadataService extends EventEmitter {
  private md = new Map<string, SessionMetadata>();
  private folders = new Map<string, Folder>();
  private prompts = new Map<string, SavedPrompt>();
  private readonly mirror: () => void;

  constructor(private readonly repo: Repository, private readonly dataDir: string, private readonly titleOf: (id: string) => string) {
    super();
    this.mirror = debounce(() => this.writeMirror(), 1500);
  }

  load(): void {
    this.md = this.repo.getAllMetadata();
    this.folders = new Map(this.repo.getFolders().map((f) => [f.id, f]));
    this.prompts = new Map(this.repo.getPrompts().map((p) => [p.id, p]));
    if (this.md.size === 0 && this.folders.size === 0 && this.prompts.size === 0) {
      // DB lost/recreated: rebuild from JSON mirror (TR-DB-020)
      const file = path.join(this.dataDir, 'metadata.json');
      if (fs.existsSync(file)) {
        try {
          this.importData(JSON.parse(fs.readFileSync(file, 'utf8')) as MetadataExport, 'replace');
          log.info('metadata restored from JSON mirror');
        } catch (e) {
          log.error('metadata mirror unreadable', e);
        }
      }
    }
  }

  /** Reload from the shared DB without touching the JSON mirror (multi-window sync, TR-DB-011). */
  reloadFromDb(): void {
    this.md = this.repo.getAllMetadata();
    this.folders = new Map(this.repo.getFolders().map((f) => [f.id, f]));
    this.prompts = new Map(this.repo.getPrompts().map((p) => [p.id, p]));
    this.emit('reloaded');
  }

  private writeMirror(): void {
    try {
      // export what is in the shared DB (not this window's memory) so another window's edits are never overwritten
      const fromDb: MetadataExport = {
        schema: 1,
        exportedAt: new Date().toISOString(),
        metadata: [...this.repo.getAllMetadata().values()].sort((x, y) => x.sessionId.localeCompare(y.sessionId)),
        folders: this.repo.getFolders(),
        prompts: this.repo.getPrompts(),
      };
      atomicWrite(path.join(this.dataDir, 'metadata.json'), JSON.stringify(fromDb, null, 1));
      atomicWrite(path.join(this.dataDir, 'folders.json'), JSON.stringify(fromDb.folders, null, 1), 3);
    } catch (e) {
      log.error('mirror write failed', e);
    }
  }

  flush(): void {
    this.writeMirror();
  }

  get(id: string): SessionMetadata {
    return this.md.get(id) ?? emptyMetadata(id);
  }
  has(id: string): boolean {
    return this.md.has(id);
  }
  all(): Map<string, SessionMetadata> {
    return this.md;
  }

  update(id: string, fn: (m: SessionMetadata) => void): SessionMetadata {
    const m = structuredClone(this.get(id));
    fn(m);
    m.tags = [...new Set(m.tags.map(normalizeTag).filter(Boolean))];
    m.updatedAt = new Date().toISOString();
    this.md.set(id, m);
    this.repo.putMetadata(m, this.titleOf(id));
    this.mirror();
    this.emit('changed', [id]);
    return m;
  }

  updateMany(ids: string[], fn: (m: SessionMetadata) => void): void {
    this.repo.db.transaction(() => ids.forEach((id) => this.update(id, fn)));
  }

  // ---------- tags ----------
  allTags(): Map<string, number> {
    const c = new Map<string, number>();
    for (const m of this.md.values()) for (const t of m.tags) c.set(t, (c.get(t) ?? 0) + 1);
    return c;
  }
  renameTag(from: string, to: string): void {
    const f = normalizeTag(from);
    const t = normalizeTag(to);
    const ids = [...this.md.values()].filter((m) => m.tags.includes(f)).map((m) => m.sessionId);
    this.updateMany(ids, (m) => (m.tags = m.tags.map((x) => (x === f ? t : x))));
  }
  deleteTag(tag: string): void {
    const t = normalizeTag(tag);
    const ids = [...this.md.values()].filter((m) => m.tags.includes(t)).map((m) => m.sessionId);
    this.updateMany(ids, (m) => (m.tags = m.tags.filter((x) => x !== t)));
  }

  // ---------- links (bidirectional, FR-SES-070) ----------
  link(a: string, b: string, note?: string): void {
    if (a === b) return;
    this.update(a, (m) => {
      if (!m.links.some((l) => l.sessionId === b)) m.links.push({ sessionId: b, note });
    });
    this.update(b, (m) => {
      if (!m.links.some((l) => l.sessionId === a)) m.links.push({ sessionId: a, note });
    });
  }
  unlink(a: string, b: string): void {
    this.update(a, (m) => (m.links = m.links.filter((l) => l.sessionId !== b)));
    this.update(b, (m) => (m.links = m.links.filter((l) => l.sessionId !== a)));
  }

  // ---------- folders ----------
  getFolders(): Folder[] {
    return [...this.folders.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }
  folder(id: string): Folder | undefined {
    return this.folders.get(id);
  }
  folderPath(id: string): string {
    const parts: string[] = [];
    let f = this.folders.get(id);
    const guard = new Set<string>();
    while (f && !guard.has(f.id)) {
      guard.add(f.id);
      parts.unshift(f.name);
      f = f.parentId ? this.folders.get(f.parentId) : undefined;
    }
    return parts.join('/');
  }
  descendants(id: string): string[] {
    const out = [id];
    for (let i = 0; i < out.length; i++) for (const f of this.folders.values()) if (f.parentId === out[i]) out.push(f.id);
    return out;
  }
  createFolder(name: string, parentId?: string, smart?: Folder['smart']): Folder {
    const f: Folder = { id: newId(), name: name.trim(), parentId, order: this.folders.size, createdAt: new Date().toISOString(), kind: 'user', smart };
    this.saveFolder(f);
    return f;
  }
  /** Create (or reuse) a nested folder path "A/B/C". */
  ensureFolderPath(p: string): Folder {
    let parent: string | undefined;
    let f: Folder | undefined;
    for (const name of p.split('/').map((s) => s.trim()).filter(Boolean)) {
      f = [...this.folders.values()].find((x) => x.name === name && x.parentId === parent && !x.smart) ?? this.createFolder(name, parent);
      parent = f.id;
    }
    if (!f) throw new Error('empty folder path');
    return f;
  }
  saveFolder(f: Folder): void {
    // never allow a cycle
    let p = f.parentId;
    while (p) {
      if (p === f.id) throw new Error('folder cycle');
      p = this.folders.get(p)?.parentId;
    }
    this.folders.set(f.id, f);
    this.repo.putFolder(f);
    this.mirror();
    this.emit('changed', []);
  }
  /** Deleting a folder never deletes sessions (FR-SES-040). */
  deleteFolder(id: string): void {
    const ids = this.descendants(id);
    for (const fid of ids) {
      this.folders.delete(fid);
      this.repo.deleteFolder(fid);
    }
    const affected = [...this.md.values()].filter((m) => m.folderIds.some((x) => ids.includes(x))).map((m) => m.sessionId);
    this.updateMany(affected, (m) => (m.folderIds = m.folderIds.filter((x) => !ids.includes(x))));
    this.mirror();
    this.emit('changed', []);
  }
  moveToFolder(sessionIds: string[], folderId: string | undefined, allowMultiple: boolean): void {
    this.updateMany(sessionIds, (m) => {
      if (!folderId) m.folderIds = [];
      else if (allowMultiple) m.folderIds = [...new Set([...m.folderIds, folderId])];
      else m.folderIds = [folderId];
    });
  }

  // ---------- prompt library ----------
  getPrompts(): SavedPrompt[] {
    return [...this.prompts.values()].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.uses - a.uses || b.updatedAt.localeCompare(a.updatedAt));
  }
  savePrompt(p: Partial<SavedPrompt> & { text: string }): SavedPrompt {
    const now = new Date().toISOString();
    const cur = p.id ? this.prompts.get(p.id) : undefined;
    const text = p.text.trim();
    const next: SavedPrompt = {
      id: newId(), tags: [], favorite: false, uses: 0, createdAt: now, title: '', ...cur, ...p, text, updatedAt: now,
    };
    next.title = next.title.trim() || firstLine(text, 60);
    next.tags = [...new Set(next.tags.map(normalizeTag).filter(Boolean))];
    this.prompts.set(next.id, next);
    this.repo.putPrompt(next);
    this.mirror();
    this.emit('prompts');
    return next;
  }
  deletePrompt(id: string): void {
    this.prompts.delete(id);
    this.repo.deletePrompt(id);
    this.mirror();
    this.emit('prompts');
  }

  // ---------- export / import (round-trip, Fase 3 DoD) ----------
  exportData(): MetadataExport {
    return {
      schema: 1,
      exportedAt: new Date().toISOString(),
      metadata: [...this.md.values()].sort((a, b) => a.sessionId.localeCompare(b.sessionId)),
      folders: this.getFolders(),
      prompts: this.getPrompts(),
    };
  }
  /** merge = per-record last-write-wins on updatedAt (TR-DB-011 / FR-SYNC-003). */
  importData(data: MetadataExport, mode: 'merge' | 'replace'): number {
    if (data?.schema !== 1 || !Array.isArray(data.metadata)) throw new Error('unsupported metadata export');
    let n = 0;
    this.repo.db.transaction(() => {
      for (const f of data.folders ?? []) {
        this.folders.set(f.id, f);
        this.repo.putFolder(f);
      }
      for (const p of data.prompts ?? []) {
        const cur = this.prompts.get(p.id);
        if (mode === 'merge' && cur && cur.updatedAt >= p.updatedAt) continue;
        this.prompts.set(p.id, p);
        this.repo.putPrompt(p);
      }
      for (const m of data.metadata) {
        const cur = this.md.get(m.sessionId);
        if (mode === 'merge' && cur && cur.updatedAt >= m.updatedAt) continue;
        const merged = { ...emptyMetadata(m.sessionId), ...m };
        this.md.set(m.sessionId, merged);
        this.repo.putMetadata(merged, this.titleOf(m.sessionId));
        n++;
      }
    });
    this.mirror();
    this.emit('changed', []);
    return n;
  }
}
