// Titles VS Code gives to agent-host chats (Copilot CLI) — verified 2026-12-15 on a user machine (Linux, VS Code 1.147)
// with the locations-only probe `scripts/probe-copilot-titles.mjs`:
//   <User>/workspaceStorage/<hash>/state.vscdb  ItemTable key `chat.ChatSessionStore.index`
//   JSON {entries: {"agent-host-copilotcli:/<sessionId>": {title, lastMessageDate?, …}}}
// The Copilot CLI's own workspace.yaml `name` is just the first prompt unless the chat was renamed, so this is the
// title the user actually sees in VS Code. NFR-SEC-001: the databases are copied to a temp folder and the copy is
// opened read-only; VS Code's files (including -wal/-shm) are never opened for writing.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Logger } from '../core/logger';
import { firstLine } from '../core/util';
import { openDatabase } from '../storage/sqlDriver';

const log = new Logger('chat-titles');
export const CHAT_INDEX_KEY = 'chat.ChatSessionStore.index';
/** entry key scheme → ChatTrail source id */
const SCHEMES: Record<string, string> = { 'agent-host-copilotcli': 'copilot-agent' };

/** Every <User>/workspaceStorage/<hash>/state.vscdb. The chat index is per workspace (verified); the global state DB
 *  is large and written constantly, so it is not copied. */
export function stateDbs(userDirs: string[]): string[] {
  const out: string[] = [];
  for (const u of userDirs) {
    let ws: string[] = [];
    try {
      ws = fs.readdirSync(path.join(u, 'workspaceStorage'));
    } catch {
      continue;
    }
    for (const w of ws) {
      const f = path.join(u, 'workspaceStorage', w, 'state.vscdb');
      if (fs.existsSync(f)) out.push(f);
    }
  }
  return out;
}

/** Session id ("copilot-agent:<id>") → title, from one `chat.ChatSessionStore.index` JSON value. */
export function titlesFromIndex(json: string): Map<string, { title: string; at: number }> {
  const out = new Map<string, { title: string; at: number }>();
  let v: { entries?: Record<string, { title?: unknown; lastMessageDate?: unknown }> };
  try {
    v = JSON.parse(json);
  } catch {
    return out;
  }
  for (const [key, e] of Object.entries(v?.entries ?? {})) {
    const m = /^([\w-]+):\/+(.+)$/.exec(key);
    const source = m && SCHEMES[m[1]!];
    const title = typeof e?.title === 'string' ? firstLine(e.title).trim() : '';
    if (!source || !title) continue;
    const at = typeof e.lastMessageDate === 'number' ? e.lastMessageDate : Date.parse(String(e.lastMessageDate ?? '')) || 0;
    out.set(`${source}:${m[2]}`, { title, at });
  }
  return out;
}

const sig = (f: string): string => ['', '-wal'].map((x) => { try { const s = fs.statSync(f + x); return `${s.mtimeMs}:${s.size}`; } catch { return '-'; } }).join('|');

/** Reads VS Code's chat titles, re-reading only the databases that changed since the last call. */
export class VsCodeChatTitles {
  private perDb = new Map<string, { sig: string; titles: Map<string, { title: string; at: number }> }>();

  constructor(private readonly userDirs: () => string[]) {}

  async read(): Promise<Map<string, string>> {
    const dbs = stateDbs(this.userDirs());
    for (const k of [...this.perDb.keys()]) if (!dbs.includes(k)) this.perDb.delete(k);
    for (const f of dbs) {
      const s = sig(f);
      if (this.perDb.get(f)?.sig === s) continue;
      this.perDb.set(f, { sig: s, titles: await readOne(f) });
    }
    // the same chat can be listed by several windows: keep the most recent entry
    const best = new Map<string, { title: string; at: number }>();
    for (const { titles } of this.perDb.values()) {
      for (const [id, t] of titles) if (!best.has(id) || t.at > best.get(id)!.at) best.set(id, t);
    }
    return new Map([...best].map(([id, t]) => [id, t.title]));
  }
}

async function readOne(file: string): Promise<Map<string, { title: string; at: number }>> {
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'chattrail-vscdb-'));
  try {
    const copy = path.join(tmp, 'state.vscdb');
    await fs.promises.copyFile(file, copy);
    if (fs.existsSync(file + '-wal')) await fs.promises.copyFile(file + '-wal', copy + '-wal');
    const db = await openDatabase(copy, { readonly: true });
    try {
      const r = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(CHAT_INDEX_KEY);
      if (!r?.value) return new Map();
      const v = r.value instanceof Uint8Array ? Buffer.from(r.value).toString('utf8') : String(r.value);
      return titlesFromIndex(v);
    } finally {
      db.close();
    }
  } catch (e) {
    log.debug('state db not readable', { file, error: (e as Error).message });
    return new Map();
  } finally {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}
