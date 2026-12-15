// Titles VS Code gives to agent-host chats (Copilot CLI) — verified 2026-12-15 on a user machine (Linux, VS Code 1.147)
// with the locations-only probes `scripts/probe-copilot-titles*.mjs`:
//   <User>/workspaceStorage/<hash>/state.vscdb, table ItemTable
//     `chat.ChatSessionStore.index`  {entries: {"agent-host-copilotcli:/<vscodeId>": {title, timing: {created}, …}}}
//     `agentSessions.model.cache`    [{providerType: "agent-host-copilotcli", resource: "agent-host-copilotcli:/<vscodeId>",
//                                      label, timing: {created}, …}]
// <vscodeId> is VS Code's own id, NOT the Copilot CLI session id (~/.copilot/session-state/<id>). The link: VS Code's id
// appears in what it sends to the agent (user.message transformedContent / attachment paths → adapter `hostRefs`), and
// otherwise the creation times match. `untitled-<uuid>` entries are drafts and are skipped.
// The Copilot CLI's own workspace.yaml `name` is just the first prompt unless the chat was renamed.
// NFR-SEC-001: the databases are copied to a temp folder and only the copy is opened.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Logger } from '../core/logger';
import { firstLine } from '../core/util';
import { openDatabase } from '../storage/sqlDriver';

const log = new Logger('chat-titles');
export const CHAT_INDEX_KEY = 'chat.ChatSessionStore.index';
export const AGENT_CACHE_KEY = 'agentSessions.model.cache';
const SCHEME = 'agent-host-copilotcli';
/** creation times closer than this (and unambiguous) link a VS Code chat to a Copilot CLI session */
export const TIME_MATCH_MS = 5000;

export interface HostChat {
  title: string;
  created?: number;
  /** from chat.ChatSessionStore.index (preferred over the cache label) */
  fromIndex: boolean;
}

/** Every <User>/workspaceStorage/<hash>/state.vscdb. The chat data is per workspace (verified); the global state DB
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

const idOf = (uri: string): string | undefined => {
  const m = new RegExp(`^${SCHEME}:/+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i').exec(uri);
  return m ? m[1]!.toLowerCase() : undefined; // untitled-<uuid> drafts and other schemes don't match
};
const num = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 ? v : undefined);

function put(out: Map<string, HostChat>, id: string, c: HostChat): void {
  const prev = out.get(id);
  if (!prev || (c.fromIndex && !prev.fromIndex)) out.set(id, { ...c, created: c.created ?? prev?.created });
  else if (prev.created === undefined && c.created !== undefined) prev.created = c.created;
}

/** VS Code id → chat, from the JSON values of `chat.ChatSessionStore.index` and `agentSessions.model.cache`. */
export function hostChatsFrom(index: string | undefined, cache: string | undefined, out = new Map<string, HostChat>()): Map<string, HostChat> {
  try {
    const v = index ? JSON.parse(index) : undefined;
    for (const [key, e] of Object.entries<{ title?: unknown; timing?: { created?: unknown } }>(v?.entries ?? {})) {
      const id = idOf(key);
      const title = typeof e?.title === 'string' ? firstLine(e.title).trim() : '';
      if (id && title) put(out, id, { title, created: num(e.timing?.created), fromIndex: true });
    }
  } catch {
    /* not JSON */
  }
  try {
    const v = cache ? JSON.parse(cache) : undefined;
    for (const e of Array.isArray(v) ? v : []) {
      const id = typeof e?.resource === 'string' ? idOf(e.resource) : undefined;
      const title = typeof e?.label === 'string' ? firstLine(e.label).trim() : '';
      if (id && title) put(out, id, { title, created: num(e.timing?.created), fromIndex: false });
    }
  } catch {
    /* not JSON */
  }
  return out;
}

export interface AgentRow {
  id: string;
  createdAt: string;
  hostRefs?: Record<string, number>;
}

/**
 * Session id → VS Code title. 1) the VS Code id the session's prompts mention most (ties are skipped; one VS Code chat
 * goes to the session that mentions it most) 2) otherwise a VS Code chat created within TIME_MATCH_MS, when exactly one
 * chat and one session are that close.
 */
export function matchHostTitles(rows: AgentRow[], chats: Map<string, HostChat>): Map<string, string> {
  const byChat = new Map<string, { row: string; n: number; tie: boolean }>();
  for (const r of rows) {
    const cands = Object.entries(r.hostRefs ?? {}).filter(([id]) => chats.has(id)).sort((a, b) => b[1] - a[1]);
    if (!cands.length || (cands[1] && cands[1][1] === cands[0]![1])) continue;
    const [chat, n] = cands[0]!;
    const prev = byChat.get(chat);
    if (!prev || n > prev.n) byChat.set(chat, { row: r.id, n, tie: false });
    else if (n === prev.n) prev.tie = true;
  }
  const out = new Map<string, string>();
  const usedChats = new Set<string>();
  for (const [chat, m] of byChat) {
    if (m.tie) continue;
    out.set(m.row, chats.get(chat)!.title);
    usedChats.add(chat);
  }
  // creation time, for sessions whose prompts mention no known chat
  const freeChats = [...chats].filter(([id, c]) => !usedChats.has(id) && c.created !== undefined);
  const freeRows = rows.filter((r) => !out.has(r.id) && Date.parse(r.createdAt) > 0);
  const near = (t: number, c: HostChat) => Math.abs(t - c.created!) <= TIME_MATCH_MS;
  for (const r of freeRows) {
    const t = Date.parse(r.createdAt);
    const cs = freeChats.filter(([, c]) => near(t, c));
    if (cs.length !== 1) continue;
    const [, c] = cs[0]!;
    if (freeRows.filter((o) => near(Date.parse(o.createdAt), c)).length !== 1) continue;
    out.set(r.id, c.title);
  }
  return out;
}

const sig = (f: string): string => ['', '-wal'].map((x) => { try { const s = fs.statSync(f + x); return `${s.mtimeMs}:${s.size}`; } catch { return '-'; } }).join('|');

/** Reads VS Code's agent-host chats, re-reading only the databases that changed since the last call. */
export class VsCodeChatTitles {
  private perDb = new Map<string, { sig: string; chats: Map<string, HostChat> }>();

  constructor(private readonly userDirs: () => string[]) {}

  async read(): Promise<Map<string, HostChat>> {
    const dbs = stateDbs(this.userDirs());
    for (const k of [...this.perDb.keys()]) if (!dbs.includes(k)) this.perDb.delete(k);
    for (const f of dbs) {
      const s = sig(f);
      if (this.perDb.get(f)?.sig === s) continue;
      this.perDb.set(f, { sig: s, chats: await readOne(f) });
    }
    const all = new Map<string, HostChat>();
    for (const { chats } of this.perDb.values()) for (const [id, c] of chats) put(all, id, c);
    return all;
  }
}

async function readOne(file: string): Promise<Map<string, HostChat>> {
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'chattrail-vscdb-'));
  try {
    const copy = path.join(tmp, 'state.vscdb');
    await fs.promises.copyFile(file, copy);
    if (fs.existsSync(file + '-wal')) await fs.promises.copyFile(file + '-wal', copy + '-wal');
    // the copy is ours: open it normally (a read-only open of a WAL database can fail without its -shm)
    const db = await openDatabase(copy);
    try {
      const get = (k: string): string | undefined => {
        const r = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(k);
        if (!r?.value) return undefined;
        return r.value instanceof Uint8Array ? Buffer.from(r.value).toString('utf8') : String(r.value);
      };
      return hostChatsFrom(get(CHAT_INDEX_KEY), get(AGENT_CACHE_KEY));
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
