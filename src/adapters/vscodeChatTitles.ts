// Titles VS Code gives to agent-host chats (Copilot CLI) — verified 2026-12-15 on a user machine (Linux, VS Code 1.147)
// with the locations-only probes `scripts/probe-copilot-titles*.mjs`:
//   <User>/workspaceStorage/<hash>/state.vscdb, table ItemTable
//     `chat.ChatSessionStore.index`  {entries: {"agent-host-copilotcli:/<vscodeId>": {title, timing: {created}, …}}}
//     `agentSessions.model.cache`    [{providerType: "agent-host-copilotcli", resource: "agent-host-copilotcli:/<vscodeId>",
//                                      label, timing: {created}, …}]
// <vscodeId> is VS Code's own id, NOT the Copilot CLI session id (~/.copilot/session-state/<id>). Links, in order:
//   1. <VS Code data dir>/agentSessionData/<vscodeId>/session.db: `session_metadata.value` JSON `sdkSessionId`, else
//      `turn_usage.usage` JSON `_meta.vscode.modelCall.sdkSessionId` = the CLI session id (84 of 90 on the user machine)
//   2. VS Code's id in what it sends to the agent (user.message transformedContent / attachments → adapter `hostRefs`)
//   3. creation times within TIME_MATCH_MS, when unambiguous.
// `untitled-<uuid>` entries are drafts and are skipped.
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
 * Session id → VS Code title. 0) the direct link from VS Code's per-chat database (`links`: CLI id → VS Code id)
 * 1) the VS Code id the session's prompts mention most (ties are skipped; one VS Code chat
 * goes to the session that mentions it most) 2) otherwise a VS Code chat created within TIME_MATCH_MS, when exactly one
 * chat and one session are that close.
 */
export function matchHostTitles(rows: AgentRow[], chats: Map<string, HostChat>, links = new Map<string, string>()): Map<string, string> {
  return new Map([...matchHostChats(rows, chats, links)].map(([id, vid]) => [id, chats.get(vid)!.title]));
}

/** Session id → VS Code's id of the same chat (its title and, to reopen it, its address). */
export function matchHostChats(rows: AgentRow[], chats: Map<string, HostChat>, links = new Map<string, string>()): Map<string, string> {
  const out = new Map<string, string>();
  const usedChats = new Set<string>();
  // 1. direct: VS Code's per-chat database names the CLI session
  for (const r of rows) {
    const chat = links.get(r.id.replace(/^copilot-agent:/, '').toLowerCase());
    if (!chat || !chats.has(chat) || usedChats.has(chat)) continue;
    out.set(r.id, chat);
    usedChats.add(chat);
  }
  const byChat = new Map<string, { row: string; n: number; tie: boolean }>();
  for (const r of rows) {
    if (out.has(r.id)) continue;
    const cands = Object.entries(r.hostRefs ?? {}).filter(([id]) => chats.has(id)).sort((a, b) => b[1] - a[1]);
    if (!cands.length || (cands[1] && cands[1][1] === cands[0]![1])) continue;
    const [chat, n] = cands[0]!;
    const prev = byChat.get(chat);
    if (!prev || n > prev.n) byChat.set(chat, { row: r.id, n, tie: false });
    else if (n === prev.n) prev.tie = true;
  }
  for (const [chat, m] of byChat) {
    if (m.tie || usedChats.has(chat)) continue;
    out.set(m.row, chat);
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
    const [vid, c] = cs[0]!;
    if (freeRows.filter((o) => near(Date.parse(o.createdAt), c)).length !== 1) continue;
    out.set(r.id, vid);
  }
  return out;
}

const sig = (f: string): string => ['', '-wal'].map((x) => { try { const s = fs.statSync(f + x); return `${s.mtimeMs}:${s.size}`; } catch { return '-'; } }).join('|');

/** Reads VS Code's agent-host chats and their links to CLI sessions, re-reading only the databases that changed. */
export class VsCodeChatTitles {
  private perDb = new Map<string, { sig: string; chats: Map<string, HostChat> }>();
  private perChat = new Map<string, { sig: string; cli?: string }>();

  /** @param known persisted VS Code id → CLI id links: they never change, so each per-chat database is read once */
  constructor(
    private readonly userDirs: () => string[],
    private readonly known: { get(): Record<string, string>; set(v: Record<string, string>): void } = memoryStore(),
  ) {}

  async read(): Promise<{ chats: Map<string, HostChat>; links: Map<string, string> }> {
    const dirs = this.userDirs();
    const dbs = stateDbs(dirs);
    for (const k of [...this.perDb.keys()]) if (!dbs.includes(k)) this.perDb.delete(k);
    for (const f of dbs) {
      const s = sig(f);
      if (this.perDb.get(f)?.sig === s) continue;
      this.perDb.set(f, { sig: s, chats: await readOne(f) });
    }
    const chats = new Map<string, HostChat>();
    for (const { chats: c } of this.perDb.values()) for (const [id, x] of c) put(chats, id, x);
    // only the chats that have a title are worth opening (there can be hundreds of folders)
    const known = { ...this.known.get() };
    let learned = false;
    for (const u of dirs) {
      const root = path.join(path.dirname(u), 'agentSessionData');
      for (const vid of chats.keys()) {
        if (known[vid]) continue;
        const f = path.join(root, vid, 'session.db');
        if (!fs.existsSync(f)) continue;
        const s = sig(f);
        let e = this.perChat.get(f);
        if (e?.sig !== s) this.perChat.set(f, (e = { sig: s, cli: await readLink(f) }));
        if (e.cli) {
          known[vid] = e.cli;
          learned = true;
        }
      }
    }
    if (learned) this.known.set(known);
    const links = new Map<string, string>();
    for (const [vid, cli] of Object.entries(known)) if (chats.has(vid) && !links.has(cli)) links.set(cli, vid);
    return { chats, links };
  }
}

function memoryStore(): { get(): Record<string, string>; set(v: Record<string, string>): void } {
  let v: Record<string, string> = {};
  return { get: () => v, set: (x) => (v = x) };
}

/** The Copilot CLI session id a VS Code chat runs on (`sdkSessionId`), from its agentSessionData/<id>/session.db. */
async function readLink(file: string): Promise<string | undefined> {
  return withCopy(file, (db) => {
    const votes = new Map<string, number>();
    const vote = (v: unknown, w: number) => {
      if (typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) votes.set(v.toLowerCase(), (votes.get(v.toLowerCase()) ?? 0) + w);
    };
    const json = (v: unknown): any => { try { return JSON.parse(String(v)); } catch { return undefined; } }; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      for (const r of db.prepare('SELECT value FROM session_metadata').all()) vote(json(r.value)?.sdkSessionId, 10);
    } catch { /* table missing in older chats */ }
    if (!votes.size) {
      try {
        for (const r of db.prepare('SELECT usage FROM turn_usage LIMIT 200').all()) vote(json(r.usage)?._meta?.vscode?.modelCall?.sdkSessionId, 1);
      } catch { /* no usage */ }
    }
    return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
  }, undefined);
}

/** Copies a SQLite file (+ -wal) to a temp folder and runs fn on the copy: the original is never opened. */
async function withCopy<T>(file: string, fn: (db: Awaited<ReturnType<typeof openDatabase>>) => T, fallback: T): Promise<T> {
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'chattrail-vscdb-'));
  try {
    const copy = path.join(tmp, 'copy.db');
    await fs.promises.copyFile(file, copy);
    if (fs.existsSync(file + '-wal')) await fs.promises.copyFile(file + '-wal', copy + '-wal');
    // the copy is ours: open it normally (a read-only open of a WAL database can fail without its -shm)
    const db = await openDatabase(copy, { quiet: true });
    try {
      return fn(db);
    } finally {
      db.close();
    }
  } catch (e) {
    log.debug('database not readable', { file, error: (e as Error).message });
    return fallback;
  } finally {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function readOne(file: string): Promise<Map<string, HostChat>> {
  return withCopy(file, (db) => {
    const get = (k: string): string | undefined => {
      const r = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(k);
      if (!r?.value) return undefined;
      return r.value instanceof Uint8Array ? Buffer.from(r.value).toString('utf8') : String(r.value);
    };
    return hostChatsFrom(get(CHAT_INDEX_KEY), get(AGENT_CACHE_KEY));
  }, new Map<string, HostChat>());
}
