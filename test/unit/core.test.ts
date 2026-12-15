import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { AdapterRegistry } from '../../src/adapters/registry';
import { readJsonl } from '../../src/adapters/adapter';
import { modelDisplayName } from '../../src/core/util';
import { Indexer } from '../../src/indexer/indexer';
import { buildContextPack } from '../../src/resume/contextPack';
import { redactSecrets } from '../../src/resume/redaction';
import { commandLine, mergeRecipes, quoteArg, substitute } from '../../src/resume/recipes';
import { MetadataService } from '../../src/services/metadataService';
import { ftsMatch, parseQuery } from '../../src/services/query';
import { SearchService } from '../../src/services/searchService';
import { migrate } from '../../src/storage/migrations';
import { Repository } from '../../src/storage/repository';
import { openDatabase } from '../../src/storage/sqlDriver';

const FX = path.join(__dirname, '..', 'fixtures');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chattrail-test-'));

async function setup() {
  const db = await openDatabase(':memory:');
  migrate(db);
  const repo = new Repository(db);
  const dir = tmp();
  const reg = new AdapterRegistry();
  const roots: Record<string, string> = { claude: 'claude', codex: 'codex', copilot: 'copilot', continue: 'continue/sessions', cline: 'cline/tasks', 'copilot-agent': 'copilot-agent/session-state' };
  const indexer = new Indexer(repo, reg, () => ({
    enabled: (id) => id in roots,
    options: (id) => ({ pathOverride: path.join(FX, roots[id] ?? 'none'), maxLineLengthChars: 1_000_000 }),
    archiveEnabled: true,
  }), path.join(dir, 'archive'));
  const meta = new MetadataService(repo, dir, (id) => repo.getRow(id)?.title ?? id);
  meta.load();
  const search = new SearchService(repo, meta, () => repo.listRows());
  return { db, repo, indexer, meta, search, dir };
}

function hashTree(dir: string): string {
  const h = crypto.createHash('sha256');
  const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else h.update(p).update(fs.readFileSync(p));
  });
  walk(dir);
  return h.digest('hex');
}

describe('indexing pipeline', () => {
  it('indexes all fixtures read-only (NFR-SEC-001) and incrementally', async () => {
    const before = hashTree(FX);
    const { repo, indexer } = await setup();
    await indexer.runFull();
    expect(hashTree(FX)).toBe(before);
    const rows = repo.listRows();
    expect(rows.map((r) => r.source).sort()).toEqual(['claude', 'cline', 'codex', 'continue', 'copilot', 'copilot', 'copilot-agent', 'copilot-agent']);
    expect(rows[0]!.updatedAt >= rows[rows.length - 1]!.updatedAt).toBe(true);
    // second pass parses nothing
    let parsed = 0;
    indexer.on('sessionIndexed', () => parsed++);
    await indexer.runFull();
    expect(parsed).toBe(0);
    expect(indexer.archiveStats().sessions).toBe(8);
  });

  it('keeps sessions deleted at the source as archived-only (FR-SES-081)', async () => {
    const work = tmp();
    fs.cpSync(path.join(FX, 'claude'), work, { recursive: true });
    const db = await openDatabase(':memory:');
    migrate(db);
    const repo = new Repository(db);
    const idx = new Indexer(repo, new AdapterRegistry(), () => ({
      enabled: (id) => id === 'claude',
      options: () => ({ pathOverride: work, maxLineLengthChars: 1e6 }),
      archiveEnabled: true,
    }), path.join(work, '..', path.basename(work) + '-archive'));
    await idx.runFull();
    fs.rmSync(path.join(work, 'projects', '-work-api', '11111111-aaaa-bbbb-cccc-000000000001.jsonl'));
    await idx.runFull();
    const row = repo.getRow('claude:11111111-aaaa-bbbb-cccc-000000000001')!;
    expect(row.flags.isArchivedOnly).toBe(true);
    expect(repo.getTurns(row.id).length).toBe(3);
    // rebuild index restores from archive
    repo.clearDerived();
    await idx.runFull();
    expect(repo.getRow(row.id)?.flags.isArchivedOnly).toBe(true);
  });
});

describe('search', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
    await s.indexer.runFull();
  });
  it('full-text with BM25, phrases, negation, prefix', () => {
    expect(s.db.hasFts5).toBe(true);
    const r = s.search.search('backoff jitter');
    expect(r.results[0]?.sessionId).toBe('claude:11111111-aaaa-bbbb-cccc-000000000001');
    expect(s.search.search('"exponential backoff"').results.length).toBeGreaterThan(0);
    expect(s.search.search('backoff -jitter').results.filter((x) => x.label === 'R1')).toHaveLength(0);
    expect(s.search.search('backoff').results.some((x) => x.label === 'R1')).toBe(true);
    expect(s.search.search('expon*').results.length).toBeGreaterThan(0);
    expect(s.search.search('debounce source:copilot').results.every((x) => x.sessionId.startsWith('copilot:'))).toBe(true);
  });
  it('search-as-you-type matches word prefixes and titles (B2/B3)', () => {
    expect(s.search.search('backo').results.filter((x) => x.where === 'turn')).toHaveLength(0); // messages: whole tokens only
    const live = s.search.search('backo', { prefix: true });
    expect(live.results.some((x) => x.sessionId === 'claude:11111111-aaaa-bbbb-cccc-000000000001' && x.where === 'turn')).toBe(true);
    const title = s.repo.getRow('claude:11111111-aaaa-bbbb-cccc-000000000001')!.title;
    const word = title.split(/\s+/).find((w) => w.length > 4)!;
    expect(s.search.search(word.slice(0, 4), { prefix: true }).results.some((x) => x.where === 'meta' && x.sessionId.startsWith('claude:1111'))).toBe(true);
  });
  it('regex search with snippets', () => {
    const r = s.search.search('/TS\\d{4}/');
    expect(r.results.length).toBe(0); // command output is not indexed text
    const r2 = s.search.search('/fake\\s+timers/i');
    expect(r2.results[0]?.snippet).toContain('«fake timers»');
  });
  it('role filter and hidden turns are excluded (FR-RDR-009)', () => {
    const id = 'claude:11111111-aaaa-bbbb-cccc-000000000001';
    expect(s.search.search('backoff role:prompt').results.some((x) => x.where === 'turn')).toBe(true);
    s.meta.update(id, (m) => (m.removedTurns = [0]));
    expect(s.search.search('backoff role:prompt').results.filter((x) => x.where === 'turn')).toHaveLength(0);
  });
  it('metadata (description/annotations) is searchable', () => {
    const id = 'codex:019b0000-0000-7000-8000-000000000001';
    s.meta.update(id, (m) => (m.description = 'Investigated ECONNREFUSED on port 5432'));
    expect(s.search.search('ECONNREFUSED').results[0]?.sessionId).toBe(id);
  });
});

describe('query parser', () => {
  it('parses fields, phrases, negation, OR, regex', () => {
    const q = parseQuery('tag:Auth source:claude is:fav -is:archived status:revisit after:2026-11-01 ws:api "exact phrase" -skip foo* a OR b /re+/i');
    expect(q.tags).toEqual(['auth']);
    expect(q.sources).toEqual(['claude']);
    expect(q.is).toEqual(['fav']);
    expect(q.notIs).toEqual(['archived']);
    expect(q.after).toBe('2026-11-01');
    expect(q.regex?.source).toBe('re+');
    expect(q.terms.map((t) => t.text)).toEqual(['exact phrase', 'skip', 'foo', 'b']); // 'a' is a stop word
    expect(ftsMatch(q.terms)).toBe('"exact phrase" AND ("foo"* OR "b") NOT "skip"');
  });
  it('escapes quotes in FTS terms', () => {
    expect(ftsMatch(parseQuery('say"hi').terms)).toBe('"say""hi"');
  });
});

describe('metadata', () => {
  it('round-trips export/import and mirrors to JSON', async () => {
    const { meta, dir, repo } = await setup();
    const f = meta.ensureFolderPath('Clients/ACME/Login');
    meta.update('x:1', (m) => {
      m.tags = ['#Auth', 'decision ', 'auth'];
      m.folderIds = [f.id];
      m.favorite = true;
    });
    expect(meta.get('x:1').tags).toEqual(['auth', 'decision']);
    expect(meta.folderPath(f.id)).toBe('Clients/ACME/Login');
    const exp = meta.exportData();
    meta.flush();
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf8')).metadata).toHaveLength(1);
    // fresh DB restores from mirror (TR-DB-020)
    const db2 = await openDatabase(':memory:');
    migrate(db2);
    const m2 = new MetadataService(new Repository(db2), dir, () => '');
    m2.load();
    expect(m2.exportData().metadata).toEqual(exp.metadata);
    expect(m2.exportData().folders).toEqual(exp.folders);
    void repo;
  });
  it('deleting a folder unlinks sessions and prevents cycles', async () => {
    const { meta } = await setup();
    const a = meta.createFolder('A');
    const b = meta.createFolder('B', a.id);
    meta.moveToFolder(['s:1'], b.id, false);
    expect(() => meta.saveFolder({ ...a, parentId: b.id })).toThrow();
    meta.deleteFolder(a.id);
    expect(meta.get('s:1').folderIds).toEqual([]);
    expect(meta.getFolders()).toHaveLength(0);
  });
  it('links are bidirectional; tag rename/merge', async () => {
    const { meta } = await setup();
    meta.link('a', 'b', 'same bug');
    expect(meta.get('b').links[0]).toEqual({ sessionId: 'a', note: 'same bug' });
    meta.update('a', (m) => (m.tags = ['x', 'y']));
    meta.renameTag('x', 'y');
    expect(meta.get('a').tags).toEqual(['y']);
  });
});

describe('context pack', () => {
  it('builds sections, respects fromTurn, budget and redaction', async () => {
    const s = await setup();
    await s.indexer.runFull();
    const id = 'claude:11111111-aaaa-bbbb-cccc-000000000001';
    const session = s.repo.getSession(id)!;
    s.meta.update(id, (m) => m.annotations.push({ id: 'n1', turnIndex: 1, text: 'check PUT idempotency', createdAt: '', updatedAt: '' }));
    const pack = buildContextPack([{ session, meta: s.meta.get(id) }], { profile: 'balanced', redact: true, now: new Date('2026-12-11T09:12:00Z') });
    expect(pack.markdown).toMatch(/^<!-- chattrail:resume:claude:11111111-aaaa-bbbb-cccc-000000000001:all:2026-12-11T09:12:00.000Z -->/);
    expect(pack.markdown).toContain('## Decisions');
    expect(pack.markdown).toContain('exponential backoff');
    expect(pack.markdown).toContain('`src/http/client.ts` (edit)');
    expect(pack.markdown).toContain('`npm test` → exit 1');
    expect(pack.markdown).toContain('1. Use fake timers');
    expect(pack.markdown).toContain('📝 R1: "check PUT idempotency"');
    expect(pack.markdown).not.toContain('sk-ant-REDACTME');
    expect(pack.redactions).toBeGreaterThan(0);
    const small = buildContextPack([{ session, meta: s.meta.get(id), fromTurn: 0 }], { profile: 'minimal', maxInputTokens: 8000, redact: false });
    expect(small.markdown).not.toContain('fake timers');
    expect(small.markdown).toContain(':P1:');
    expect(small.tokens).toBeLessThanOrEqual(Math.max(1500, 800));
  });
});

describe('redaction', () => {
  it('masks common secrets but keeps hashes and uuids', () => {
    const txt = [
      'AKIAIOSFODNN7EXAMPLE',
      'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'postgres://user:s3cretpw@db:5432/app',
      'password = "hunter2xyz"',
      'commit 9fceb02d0ae598e95dc970b74767f19372d61af8',
      'id 123e4567-e89b-12d3-a456-426614174000',
    ].join('\n');
    const r = redactSecrets(txt);
    expect(r.text).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(r.text).not.toContain('ghp_');
    expect(r.text).not.toContain('s3cretpw');
    expect(r.text).not.toContain('hunter2xyz');
    expect(r.text).toContain('9fceb02d0ae598e95dc970b74767f19372d61af8');
    expect(r.text).toContain('123e4567-e89b-12d3-a456-426614174000');
  });
});

describe('recipes', () => {
  it('substitutes variables without shell concatenation', () => {
    const r = mergeRecipes({ 'claude-cli': { binary: ['claude2'] } });
    expect(r['claude-cli']!.binary).toEqual(['claude2']);
    expect(r['claude-cli']!.cli?.args).toEqual(['--resume', '${sourceSessionId}']);
    expect(substitute({ a: ['${x}', null, { q: '#file:${p} go' }] }, { x: '1', p: '/a b' })).toEqual({ a: ['1', null, { q: '#file:/a b go' }] });
  });
  it('quotes per shell (FR-RES-009)', () => {
    expect(quoteArg("it's", 'posix')).toBe(`'it'\\''s'`);
    expect(quoteArg("it's", 'powershell')).toBe(`'it''s'`);
    expect(quoteArg('a b', 'cmd')).toBe('"a b"');
    expect(commandLine('claude', ['--resume', 'abc'], '/My Proj', 'posix')).toBe(`cd '/My Proj' && claude --resume abc`);
  });
});

describe('misc', () => {
  it('normalizes model names', () => {
    expect(modelDisplayName('claude-sonnet-4-6')).toBe('Claude Sonnet 4.6');
    expect(modelDisplayName('claude-opus-5-5')).toBe('Claude Opus 5.5');
    expect(modelDisplayName('claude-3-5-sonnet-20241022')).toBe('claude-3-5-sonnet-20241022');
    expect(modelDisplayName('claude-haiku-4-5-20251001')).toBe('Claude Haiku 4.5');
  });
  it('JSONL reader tolerates corrupted/truncated lines (property-style)', async () => {
    const dir = tmp();
    const f = path.join(dir, 'x.jsonl');
    for (let seed = 0; seed < 25; seed++) {
      const lines = Array.from({ length: 40 }, (_, i) => JSON.stringify({ i, s: 'x'.repeat((i * 7 + seed) % 50) }));
      const broken = lines.map((l, i) => ((i + seed) % 9 === 0 ? l.slice(0, l.length / 2) : l));
      fs.writeFileSync(f, broken.join('\n'));
      const warn: unknown[] = [];
      const out = await readJsonl(f, 1e6, (w) => warn.push(w));
      expect(out.length + warn.length).toBe(40);
    }
  });
});

describe('folder filter (FR-SES-023)', () => {
  it('matches folder path segments by prefix, case-insensitive', async () => {
    const { matchesRow } = await import('../../src/services/query');
    const { emptyMetadata } = await import('../../src/core/model');
    const m = { ...emptyMetadata('s:1'), folderIds: ['f1'] };
    const ctx = { folderNames: () => ['clients/acme corp/login'] };
    const row = { id: 's:1', source: 'claude', flags: {}, stats: {}, updatedAt: '2026-12-01T00:00:00Z', createdAt: '2026-12-01T00:00:00Z' } as never;
    expect(matchesRow(row, m, parseQuery('folder:acme'), ctx)).toBe(true);
    expect(matchesRow(row, m, parseQuery('folder:clients/acme'), ctx)).toBe(true);
    expect(matchesRow(row, m, parseQuery('folder:Login'), ctx)).toBe(true);
    expect(matchesRow(row, m, parseQuery('folder:corp'), ctx)).toBe(false);
  });
});

describe('workspace paths are host-independent', () => {
  it('keeps POSIX and Windows paths in their own flavor', async () => {
    const { normalizeWorkspace } = await import('../../src/core/util');
    expect(normalizeWorkspace('/work/api/')).toEqual({ path: '/work/api', name: 'api' });
    expect(normalizeWorkspace('C:\\Users\\dev\\proj\\')).toEqual({ path: 'C:\\Users\\dev\\proj', name: 'proj' });
    expect(normalizeWorkspace('file:///c%3A/Users/dev/proj')).toEqual({ path: 'c:\\Users\\dev\\proj', name: 'proj' });
    expect(normalizeWorkspace('file:///work/algo')).toEqual({ path: '/work/algo', name: 'algo' });
  });
});

describe('manifest', () => {
  it('every media file referenced by package.json exists', () => {
    const root = path.resolve(__dirname, '..', '..');
    const text = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
    const refs = [...new Set(text.match(/media\/[\w.-]+/g) ?? [])];
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(fs.existsSync(path.join(root, r)), r).toBe(true);
  });
});

describe('sidebar search helpers', () => {
  it('snippetLabel strips «» markers into highlight ranges', async () => {
    const { snippetLabel } = await import('../../src/core/util');
    expect(snippetLabel('use «exponential»\n  «backoff» here')).toEqual({ text: 'use exponential backoff here', highlights: [[4, 15], [16, 23]] });
    expect(snippetLabel('no markers')).toEqual({ text: 'no markers', highlights: [] });
    expect(snippetLabel("I'll use a **token bucket** in «Redis» via `eval`")).toEqual({ text: "I'll use a token bucket in Redis via eval", highlights: [[27, 32]] });
  });
  it('panelQuery builds operator syntax from the filter panel', async () => {
    const { panelQuery } = await import('../../src/services/query');
    const now = new Date(2026, 11, 15, 10, 0, 0);
    expect(panelQuery({ source: '', status: '', period: 'any', fav: false }, now)).toBe('');
    expect(panelQuery({ source: 'codex', status: 'revisit', period: '7d', fav: true }, now)).toBe('source:codex status:revisit is:fav after:2026-12-08');
    expect(panelQuery({ source: '', status: '', period: 'today', fav: false }, now)).toBe('after:2026-12-15');
  });
});

describe('indexer resilience', () => {
  it('a burst of unreadable recent files does not hide older sessions', async () => {
    const db = await openDatabase(':memory:');
    migrate(db);
    const repo = new Repository(db);
    const reg = new AdapterRegistry();
    const day = 86_400_000;
    const now = Date.UTC(2026, 11, 15);
    // 8 newest files fail to parse, 20 older ones are fine (newest-first order hits failures first)
    const files = Array.from({ length: 28 }, (_, i) => ({ path: `/fake/s${i}.jsonl`, mtimeMs: now - i * day, size: 10, sourceKey: `s${i}` }));
    const fake = {
      ...reg.get('claude')!,
      roots: () => ['/fake'],
      discover: async function* () { yield* files; },
      parse: async (f: { path: string; mtimeMs: number }) => {
        const i = Number(/s(\d+)/.exec(f.path)![1]);
        if (i < 8) throw new Error('unexpected format');
        const at = new Date(f.mtimeMs).toISOString();
        return {
          sessions: [{
            id: `claude:s${i}`, source: 'claude', sourceSessionId: `s${i}`, sourceFile: f.path, title: `Session ${i}`,
            createdAt: at, updatedAt: at, models: [], turns: [{ index: 0, label: 'P1', role: 'user', timestamp: at, parts: [{ kind: 'text', text: 'hi' }] }],
            stats: { promptCount: 1, responseCount: 0, tokensEstimated: true, fileSizeBytes: 10 },
            flags: { isCompacted: false, isInterrupted: false, isArchivedOnly: false, hasWarnings: false, promptsOnly: false },
          }],
          logEvents: [], warnings: [],
        };
      },
      watchSpecs: () => [],
    };
    reg.register(fake as never);
    const idx = new Indexer(repo, reg, () => ({
      enabled: (id) => id === 'claude',
      options: () => ({ maxLineLengthChars: 1e6 }),
      archiveEnabled: false,
    }), path.join(tmp(), 'archive'));
    const failures: { adapter: string; errors: number; files: string[] }[][] = [];
    idx.on('failures', (f) => failures.push(f));
    await idx.runFull();
    expect(repo.listRows().length).toBe(20);
    expect(failures).toHaveLength(1);
    expect(failures[0]![0]).toMatchObject({ adapter: 'claude', errors: 8 });
    expect(failures[0]![0]!.files).toHaveLength(8);
  });
});

describe('source folders', () => {
  it('Claude Code sessions are found in ~/.claude and in the XDG folder ~/.config/claude, once each', async () => {
    const { ClaudeAdapter } = await import('../../src/adapters/claude');
    const h = tmp();
    const src = path.join(FX, 'claude', 'projects', '-work-api', '11111111-aaaa-bbbb-cccc-000000000001.jsonl');
    fs.mkdirSync(path.join(h, '.claude', 'projects', 'old'), { recursive: true });
    fs.copyFileSync(src, path.join(h, '.claude', 'projects', 'old', 'a.jsonl'));
    fs.mkdirSync(path.join(h, '.config', 'claude', 'projects', 'new'), { recursive: true });
    fs.copyFileSync(src, path.join(h, '.config', 'claude', 'projects', 'new', 'b.jsonl'));
    const env = { CHATTRAIL_HOME: process.env.CHATTRAIL_HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
    process.env.CHATTRAIL_HOME = h;
    delete process.env.XDG_CONFIG_HOME;
    delete process.env.CLAUDE_CONFIG_DIR;
    try {
      const a = new ClaudeAdapter();
      const list = async () => { const out: string[] = []; for await (const f of a.discover({ maxLineLengthChars: 1e6 })) out.push(path.basename(f.path)); return out.sort(); };
      expect(await list()).toEqual(['a.jsonl', 'b.jsonl']);
      // a symlinked alias is scanned once
      fs.rmSync(path.join(h, '.config', 'claude'), { recursive: true });
      fs.symlinkSync(path.join(h, '.claude'), path.join(h, '.config', 'claude'), process.platform === 'win32' ? 'junction' : 'dir');
      expect(await list()).toEqual(['a.jsonl']);
    } finally {
      for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
});

describe('copilot operation log', () => {
  it('a compacted log whose snapshot line is over the line cap still yields the session', async () => {
    const { CopilotAdapter } = await import('../../src/adapters/copilot');
    const dir = path.join(tmp(), 'chatSessions');
    fs.mkdirSync(dir, { recursive: true });
    const ts = Date.UTC(2026, 11, 14, 10);
    const state = {
      version: 3, sessionId: 'big', creationDate: ts,
      requests: [{ requestId: 'r1', timestamp: ts, message: { text: 'refactor the retry loop' }, response: [{ value: 'step '.repeat(300_000) }] }],
    };
    const file = path.join(dir, 'big.jsonl');
    fs.writeFileSync(file, JSON.stringify({ kind: 0, v: state }) + '\n' + JSON.stringify({ kind: 1, k: ['customTitle'], v: 'Retry loop' }) + '\n');
    const a = new CopilotAdapter();
    const st = fs.statSync(file);
    const res = await a.parse({ path: file, mtimeMs: st.mtimeMs, size: st.size, sourceKey: file }, { maxLineLengthChars: 1_000_000 });
    expect(st.size).toBeGreaterThan(1_000_000);
    expect(res.sessions).toHaveLength(1);
    expect(res.sessions[0]!.title).toBe('Retry loop');
    // a sizeable file with nothing recognizable is reported, not silently dropped
    const odd = path.join(dir, 'odd.jsonl');
    fs.writeFileSync(odd, JSON.stringify({ kind: 0, v: { version: 9, turns: [{ text: 'x'.repeat(5000) }] } }) + '\n');
    const so = fs.statSync(odd);
    const r2 = await a.parse({ path: odd, mtimeMs: so.mtimeMs, size: so.size, sourceKey: odd }, { maxLineLengthChars: 1_000_000 });
    expect(r2.sessions).toHaveLength(0);
    expect(r2.warnings.at(-1)?.message).toMatch(/no messages recognized .*keys: version,turns/);
  });
});

describe('copilot agent host (copilot-agent)', () => {
  it('parses events.jsonl + workspace.yaml: prompts, merged answers, tools, edits, usage; skips sub-agents and locks', async () => {
    const { CopilotAgentAdapter } = await import('../../src/adapters/copilotAgent');
    const a = new CopilotAgentAdapter();
    const opts = { pathOverride: path.join(FX, 'copilot-agent', 'session-state'), maxLineLengthChars: 1e6 };
    const files: string[] = [];
    for await (const f of a.discover(opts)) files.push(f.path);
    expect(files).toHaveLength(2); // .session-operation-locks is not a session
    const main = files.find((f) => f.includes('aaaaaaaa'))!;
    const st = fs.statSync(main);
    const { sessions } = await a.parse({ path: main, mtimeMs: st.mtimeMs, size: st.size, sourceKey: main }, opts);
    const s = sessions[0]!;
    expect(s.id).toBe('copilot-agent:aaaaaaaa-1111-2222-3333-444444444444');
    expect(s.title).toBe('Fix cart total rounding');
    expect(s.workspace?.name).toBe('shop');
    expect(s.git).toMatchObject({ branch: 'feature/cart', commit: 'abc1234', remote: 'acme/shop' });
    expect(s.createdAt).toBe('2026-12-14T09:00:00.000Z');
    expect(s.updatedAt).toBe('2026-12-14T09:20:00.000Z');
    expect(s.turns.map((t) => t.label)).toEqual(['P1', 'R1', 'P2', 'R2']);
    expect(s.stats).toMatchObject({ promptCount: 2, responseCount: 2, tokensIn: 2000, tokensOut: 400, tokensEstimated: false });
    const r1 = s.turns[1]!.parts;
    expect(r1.map((p) => p.kind)).toEqual(['thinking', 'text', 'toolCall', 'fileEdit', 'command', 'text', 'code']);
    expect(r1.find((p) => p.kind === 'command')).toMatchObject({ command: 'npm test -- cart', exitCode: 0 });
    expect(r1.find((p) => p.kind === 'fileEdit')).toMatchObject({ path: '/work/shop/src/cart.ts', op: 'edit' });
    const all = JSON.stringify(s.turns);
    expect(all).not.toContain('helper agent'); // sub-agent prompt/output excluded
    expect(all).not.toContain('<context>'); // the raw prompt, not the transformed one
    expect(s.turns[3]!.parts.map((p) => p.kind)).toEqual(['text', 'command', 'error']);
    expect(s.models.length).toBe(2);
    expect(s.parent).toBeUndefined();
    // a session started by another session's agent (source agent-<id>) is indexed and linked to it
    const del = files.find((f) => f.includes('bbbbbbbb'))!;
    const sd = fs.statSync(del);
    const d = (await a.parse({ path: del, mtimeMs: sd.mtimeMs, size: sd.size, sourceKey: del }, opts)).sessions[0]!;
    expect(d.turns.map((t) => t.label)).toEqual(['P1', 'R1']);
    expect(d.parent).toEqual({ sessionId: 'copilot-agent:aaaaaaaa-1111-2222-3333-444444444444' });
  });

  it('parseFlatYaml reads plain, quoted, multi-line quoted and block-scalar values (real workspace.yaml shapes)', async () => {
    const { parseFlatYaml } = await import('../../src/adapters/copilotAgent');
    const y = [
      'id: abc',
      'cwd: /a b',
      'empty:',
      'name: |-',
      '  come PO ti chiedo di creare una user story',
      '',
      '  Fino ad oggi: regole',
      'summary_count: 0',
      'q: "Fix \\"quotes\\" and',
      '  continue here"',
      "single: 'it''s'",
      'folded: >-',
      '  one',
      '  two',
      'nested:',
      '  child: x',
      'updated_at: 2026-12-14T09:20:00.000Z',
    ].join('\n');
    expect(parseFlatYaml(y)).toEqual({
      id: 'abc', cwd: '/a b',
      name: 'come PO ti chiedo di creare una user story\n\nFino ad oggi: regole',
      summary_count: '0', q: 'Fix "quotes" and continue here', single: "it's", folded: 'one two',
      updated_at: '2026-12-14T09:20:00.000Z',
    });
  });
});

describe('session compaction', () => {
  async function agentSession() {
    const { CopilotAgentAdapter } = await import('../../src/adapters/copilotAgent');
    const { emptyMetadata } = await import('../../src/core/model');
    const a = new CopilotAgentAdapter();
    const file = path.join(FX, 'copilot-agent', 'session-state', 'aaaaaaaa-1111-2222-3333-444444444444', 'events.jsonl');
    const st = fs.statSync(file);
    const session = (await a.parse({ path: file, mtimeMs: st.mtimeMs, size: st.size, sourceKey: file }, { maxLineLengthChars: 1e6 })).sessions[0]!;
    // a secret in the conversation must never reach the model
    session.turns[0]!.parts.push({ kind: 'text', text: 'my key is sk-proj-abcdefghijklmnopqrstuvwxyz123456' });
    return { session, meta: emptyMetadata(session.id) };
  }
  const reply = (n: number) => JSON.stringify({ goal: 'Fix cart rounding', summary: `state after part ${n}`, decisions: ['Use integer cents — avoids float drift'], files: ['src/cart.ts — rounding'], open_problems: n === 1 ? [] : ['npm test fails on empty cart'], next_steps: ['Fix the empty cart test'], facts: ['Run tests with npm test'] });

  it('summarizes in rolling chunks with a model, redacting secrets and carrying the state forward', async () => {
    const { compactSession } = await import('../../src/services/compactor');
    const { session, meta } = await agentSession();
    const prompts: string[] = [];
    const model = { id: 'test/fake', name: 'Fake', maxInputTokens: 8000, send: async (p: string) => { prompts.push(p); return 'Here you go:\n```json\n' + reply(prompts.length) + '\n```'; } };
    const progress: string[] = [];
    const c = await compactSession(session, meta, { model, maxChunkTokens: 60, onProgress: (d, t) => progress.push(`${d}/${t}`) });
    expect(c.mode).toBe('llm');
    expect(prompts.length).toBeGreaterThan(1);
    expect(c.calls).toBe(prompts.length);
    expect(prompts.join('\n')).not.toContain('sk-proj-abcdefghijklmnopqrstuvwxyz123456');
    expect(c.redactions).toBe(1);
    expect(prompts[1]).toContain('state after part 1'); // rolling state
    expect(progress.at(-1)).toBe(`${prompts.length}/${prompts.length}`);
    expect(c.markdown).toContain('**Goal:** Fix cart rounding');
    expect(c.markdown).toContain('### Open problems\n- npm test fails on empty cart');
    expect(c.markdown).toContain('### Key facts');
    expect(c.sourceUpdatedAt).toBe(session.updatedAt);
  });

  it('retries once on invalid JSON, falls back to the heuristic summary on failure, and honors cancel', async () => {
    const { compactSession } = await import('../../src/services/compactor');
    const { session, meta } = await agentSession();
    let n = 0;
    const flaky = { id: 'x/y', name: 'Flaky', maxInputTokens: 100_000, send: async () => (++n === 1 ? 'sorry, no' : reply(1)) };
    const ok = await compactSession(session, meta, { model: flaky });
    expect(ok.mode).toBe('llm');
    expect(n).toBe(2);
    let reason = '';
    const broken = { id: 'x/z', name: 'Broken', maxInputTokens: 100_000, send: async () => { throw new Error('quota exceeded'); } };
    const fb = await compactSession(session, meta, { model: broken, onFallback: (r) => (reason = r) });
    expect(fb.mode).toBe('heuristic');
    expect(reason).toBe('quota exceeded');
    expect(fb.markdown).toMatch(/### Summary/);
    const none = await compactSession(session, meta);
    expect(none.mode).toBe('heuristic');
    const ac = new AbortController();
    ac.abort();
    await expect(compactSession(session, meta, { model: flaky, signal: ac.signal })).rejects.toThrow('cancelled');
  });

  it('a Context Pack built from a summary carries it plus the last turns', async () => {
    const { session, meta } = await agentSession();
    const pack = buildContextPack([{ session, meta, compact: { markdown: '**Goal:** Fix cart rounding\n\n### Next steps\n- Fix the empty cart test\n', mode: 'llm' } }], { profile: 'balanced', redact: true });
    expect(pack.mode).toBe('llm');
    expect(pack.markdown).toContain('## Summary\n**Goal:** Fix cart rounding');
    expect(pack.markdown).toContain('## Last turns (verbatim)');
    expect(pack.markdown).not.toContain('## Relevant commands');
  });
});

describe('lighter archive', () => {
  it('stores gzip copies without noise, restores from them, and compresses 0.1.x copies', async () => {
    const zlib = await import('node:zlib');
    const work = tmp();
    fs.cpSync(path.join(FX, 'copilot-agent', 'session-state'), work, { recursive: true });
    const archiveDir = path.join(tmp(), 'archive');
    const db = await openDatabase(':memory:');
    migrate(db);
    const repo = new Repository(db);
    const idx = new Indexer(repo, new AdapterRegistry(), () => ({
      enabled: (id) => id === 'copilot-agent',
      options: () => ({ pathOverride: work, maxLineLengthChars: 1e6 }),
      archiveEnabled: true,
    }), archiveDir);
    await idx.runFull();
    const id = 'copilot-agent:aaaaaaaa-1111-2222-3333-444444444444';
    const gz = path.join(archiveDir, 'copilot-agent', 'aaaaaaaa-1111-2222-3333-444444444444', 'events.jsonl.gz');
    const copy = zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8');
    expect(copy).toContain('user.message');
    expect(copy).not.toContain('hook.start');
    expect(copy.split('\n').filter(Boolean).length).toBe(23); // 25 events - 2 hook lines
    // the session disappears at the source → archived-only, then a rebuild restores it from the .gz
    fs.rmSync(path.join(work, 'aaaaaaaa-1111-2222-3333-444444444444'), { recursive: true });
    await idx.runFull();
    expect(repo.getRow(id)?.flags.isArchivedOnly).toBe(true);
    repo.clearDerived();
    await idx.runFull();
    const restored = repo.getRow(id)!;
    expect(restored.flags.isArchivedOnly).toBe(true);
    expect(repo.getTurns(id).length).toBe(4);
    // an uncompressed copy from 0.1.x is compressed in place and the index updated
    const old = path.join(archiveDir, 'claude', 'p', 'x.jsonl');
    fs.mkdirSync(path.dirname(old), { recursive: true });
    fs.writeFileSync(old, '{"a":1}\n'.repeat(2000));
    repo.setKv('archive.index', JSON.stringify({ ...JSON.parse(repo.getKv('archive.index')!), 'claude:x': { adapterId: 'claude', archivePath: old, originalPath: '/gone/x.jsonl' } }));
    const r = await idx.compressArchive();
    expect(r.files).toBe(1);
    expect(r.after).toBeLessThan(r.before);
    expect(fs.existsSync(old)).toBe(false);
    expect(JSON.parse(repo.getKv('archive.index')!)['claude:x'].archivePath).toBe(old + '.gz');
  });
});

describe('indexer leadership across windows', () => {
  it('a newer version takes over from a live window running an older one, never the reverse', async () => {
    const { LeaderLock, compareVersions } = await import('../../src/storage/leaderLock');
    expect(compareVersions(undefined, '0.1.3')).toBe(-1);
    expect(compareVersions('0.1.10', '0.1.9')).toBe(1);
    expect(compareVersions('0.2.0', '0.2.0')).toBe(0);
    const file = path.join(tmp(), 'indexer.lock');
    const other = process.ppid; // a live process that is not us
    // a 0.1.x window (no version in the lock) holds the lock → the update takes over and says so
    fs.writeFileSync(file, JSON.stringify({ pid: other, at: Date.now() }));
    const fresh = new LeaderLock(file, '0.1.3');
    expect(fresh.tryAcquire()).toBe(true);
    expect(fresh.preemptedOlder).toBe('0.1.x');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).version).toBe('0.1.3');
    fresh.release();
    // a newer live holder is respected
    fs.writeFileSync(file, JSON.stringify({ pid: other, at: Date.now(), version: '0.2.0' }));
    const older = new LeaderLock(file, '0.1.3');
    expect(older.tryAcquire()).toBe(false);
    // same version: the first one keeps it
    fs.writeFileSync(file, JSON.stringify({ pid: other, at: Date.now(), version: '0.1.3' }));
    expect(new LeaderLock(file, '0.1.3').tryAcquire()).toBe(false);
  });
});

describe('titles VS Code gives to agent-host chats', () => {
  const A = 'copilot-agent:aaaaaaaa-1111-2222-3333-444444444444';
  const B = 'copilot-agent:bbbbbbbb-5555-6666-7777-888888888888';
  const VS = 'c0de0000-0000-4000-8000-000000000001'; // VS Code's own id for session A, mentioned in its prompts
  const VS_B = 'feed0000-0000-4000-8000-000000000002'; // VS Code's id for B: linked by agentSessionData/<id>/session.db
  /** synthetic VS Code <User> folder: one workspace state DB with the chat index and the agent sessions cache */
  async function userDir(titleA: string) {
    const u = path.join(tmp(), 'User'); // <VS Code data>/User, so agentSessionData sits next to it
    const ws = path.join(u, 'workspaceStorage', 'abc123');
    fs.mkdirSync(ws, { recursive: true });
    const write = async (t: string) => {
      const db = await openDatabase(path.join(ws, 'state.vscdb'));
      db.exec('CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
      const put = (k: string, v: unknown) => db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(k, JSON.stringify(v));
      put('chat.ChatSessionStore.index', {
        version: 1,
        entries: {
          [`agent-host-copilotcli:/${VS}`]: { sessionId: `agent-host-copilotcli:/${VS}`, title: t, timing: { created: Date.parse('2026-12-14T07:00:00Z') } },
          [`agent-host-copilotcli:/untitled-${VS_B}`]: { title: 'a draft' },
          'local-chat-1': { title: 'not an agent-host chat' },
        },
      });
      put('agentSessions.model.cache', [
        { providerType: 'agent-host-copilotcli', resource: `agent-host-copilotcli:/${VS_B}`, label: 'Regression test for rounding', timing: { created: Date.parse('2026-12-01T00:00:00Z') } },
        { providerType: 'agent-host-copilotcli', resource: 'agent-host-copilotcli:/0ddba11a-0000-4000-8000-000000000009', label: 'Some older chat', timing: { created: Date.parse('2026-11-01T10:00:00Z') } },
      ]);
      db.close();
    };
    await write(titleA);
    // VS Code's per-chat database names the CLI session it runs on (direct link, verified on real data)
    const chatDir = path.join(path.dirname(u), 'agentSessionData', VS_B);
    fs.mkdirSync(chatDir, { recursive: true });
    const sdb = await openDatabase(path.join(chatDir, 'session.db'));
    sdb.exec('CREATE TABLE session_metadata (key TEXT, value TEXT); CREATE TABLE turn_usage (turn_id TEXT, usage TEXT)');
    sdb.prepare('INSERT INTO session_metadata VALUES (?, ?)').run('sdk', JSON.stringify({ sdkSessionId: 'bbbbbbbb-5555-6666-7777-888888888888' }));
    sdb.close();
    return { u, ws, write };
  }

  it('reads agent-host chats from the index and the cache, skipping drafts and other schemes', async () => {
    const { hostChatsFrom } = await import('../../src/adapters/vscodeChatTitles');
    const m = hostChatsFrom(
      JSON.stringify({ entries: { [`agent-host-copilotcli:/${VS}`]: { title: 'Cart rounding\nsecond line', timing: { created: 5 } }, [`agent-host-copilotcli:/untitled-${VS_B}`]: { title: 'draft' }, x: { title: 'other' } } }),
      JSON.stringify([{ resource: `agent-host-copilotcli:/${VS}`, label: 'cache label' }, { resource: `agent-host-copilotcli:/${VS_B}`, label: 'From cache' }]),
    );
    expect(m.get(VS)).toEqual({ title: 'Cart rounding second line', created: 5, fromIndex: true });
    expect(m.get(VS_B)?.title).toBe('From cache');
    expect(m.size).toBe(2);
    expect(hostChatsFrom('not json', undefined).size).toBe(0);
  });

  it('matches by the id the prompts mention, then by creation time; ambiguity gives no title', async () => {
    const { matchHostTitles } = await import('../../src/adapters/vscodeChatTitles');
    const chats = new Map([
      ['v1', { title: 'One', created: 1_000_000, fromIndex: true }],
      ['v2', { title: 'Two', created: 2_000_000, fromIndex: true }],
      ['v3', { title: 'Three', created: 3_000_000, fromIndex: false }],
      ['v4', { title: 'Four', created: 3_002_000, fromIndex: false }],
    ]);
    const m = matchHostTitles([
      { id: 'a', createdAt: new Date(9e9).toISOString(), hostRefs: { v1: 3, zz: 9 } }, // unknown ids are ignored
      { id: 'b', createdAt: new Date(2_001_000).toISOString() }, // by time
      { id: 'c', createdAt: new Date(3_001_000).toISOString() }, // two chats that close: no guess
      { id: 'd', createdAt: new Date(9e9).toISOString(), hostRefs: { v2: 1, v1: 1 } }, // tie: no guess
    ], chats);
    expect([...m]).toEqual([['a', 'One'], ['b', 'Two']]);
    // a direct link wins over the content and the time, and takes the chat away from them
    const d = matchHostTitles([{ id: 'copilot-agent:CLI-1', createdAt: new Date(1_000_500).toISOString(), hostRefs: { v2: 5 } }, { id: 'e', createdAt: new Date(9e9).toISOString(), hostRefs: { v1: 2 } }], chats, new Map([['cli-1', 'v1']]));
    expect([...d]).toEqual([['copilot-agent:CLI-1', 'One']]);
  });

  it('indexes Copilot CLI sessions with the VS Code title, follows renames, keeps the first prompt', async () => {
    const db = await openDatabase(':memory:');
    migrate(db);
    const repo = new Repository(db);
    const { u, ws, write } = await userDir('Cart total rounding');
    const idx = new Indexer(repo, new AdapterRegistry(), () => ({
      enabled: (id) => id === 'copilot-agent',
      options: () => ({ pathOverride: path.join(FX, 'copilot-agent', 'session-state'), maxLineLengthChars: 1e6 }),
      archiveEnabled: false,
      chatTitleDirs: [u],
    }), path.join(tmp(), 'archive'));
    await idx.runFull();
    expect(repo.getRow(A)!.title).toBe('Cart total rounding'); // via the id in its prompts
    expect(repo.getRow(A)!.hostRefs).toEqual({ [VS]: 2, '0ddba11a-0000-4000-8000-000000000009': 1 });
    expect(repo.getRow(B)!.title).toBe('Regression test for rounding'); // direct link via agentSessionData (cache label)
    expect(repo.getRow(A)!.firstPrompt).toMatch(/^The cart total is off by one cent/);
    const changed: string[] = [];
    idx.on('sessionIndexed', (id: string) => changed.push(id));
    await write('Renamed in VS Code');
    await idx.refreshToolTitles(true);
    expect(repo.getRow(A)!.title).toBe('Renamed in VS Code');
    expect(changed).toEqual([A]);
    // VS Code's database is never written: only a temp copy is opened
    expect(fs.readdirSync(ws).filter((f) => f.startsWith('state.vscdb'))).toEqual(['state.vscdb']);
  });

  it('shows the prompt opening next to the title only when they differ', async () => {
    const { promptOpening } = await import('../../src/core/util');
    expect(promptOpening('DOB Security evidence audit', 'You are acting as a Senior Security Architect')).toBe('You are acting as a Senior Security Architect');
    expect(promptOpening('Fix the login bug', 'Fix the login bug please, it fails on Safari')).toBeUndefined();
    expect(promptOpening('Fix the login…', 'Fix the login bug')).toBeUndefined();
    expect(promptOpening('Anything', undefined)).toBeUndefined();
  });

  it('migration 2 fills the first prompt of sessions indexed before', async () => {
    const { MIGRATIONS } = await import('../../src/storage/migrations');
    const db = await openDatabase(':memory:');
    MIGRATIONS[0]!.up(db);
    db.prepare("INSERT INTO sessions (id, source, source_session_id, source_file, title) VALUES ('s1','claude','s1','f','T')").run();
    db.prepare("INSERT INTO turns (session_id, idx, label, role, text, parts) VALUES ('s1',0,'P1','user',?,'[]')").run('First\nprompt');
    MIGRATIONS[1]!.up(db);
    expect(new Repository(db).getRow('s1')!.firstPrompt).toBe('First prompt');
  });
});
