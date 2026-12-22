// Dashboard facts, analytics, unfinished chats, recap, similar chats, file history, prompt library, Copilot chat address.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { NormalizedSession, Turn, TurnPart } from '../../src/core/model';
import { emptyMetadata } from '../../src/core/model';
import { chatAddress } from '../../src/resume/vscodeChat';
import { addDays, dashboard, dayKey, priceOf, recap, recapDays, recapMarkdown, sessionsIn, streaks, unfinished } from '../../src/services/analytics';
import { classify, factsOf, resolveEdited } from '../../src/services/facts';
import { MetadataService } from '../../src/services/metadataService';
import { fillPrompt, keyTerms, placeholders, similarChats } from '../../src/services/similar';
import { migrate } from '../../src/storage/migrations';
import { Repository } from '../../src/storage/repository';
import { openDatabase } from '../../src/storage/sqlDriver';

const NOW = new Date(2026, 11, 16, 15, 30).getTime(); // a Wednesday, local time
const H = 3_600_000;
const text = (t: string): TurnPart[] => [{ kind: 'text', text: t }];

function session(id: string, o: { title?: string; ago?: number; qa: [string, TurnPart[] | undefined][]; ws?: string; source?: NormalizedSession['source']; tokens?: [number, number]; model?: string; flags?: Partial<NormalizedSession['flags']> }): NormalizedSession {
  const start = NOW - (o.ago ?? 0);
  const turns: Turn[] = [];
  o.qa.forEach(([q, a], i) => {
    const timestamp = new Date(start + i * 60_000).toISOString();
    turns.push({ index: turns.length, label: `P${i + 1}`, role: 'user', timestamp, parts: text(q) });
    if (a) turns.push({ index: turns.length, label: `R${i + 1}`, role: 'assistant', timestamp, model: o.model ?? 'Claude Opus 4.6', parts: a });
  });
  const ws = o.ws ?? '/work/api';
  return {
    id, source: o.source ?? 'claude', sourceSessionId: id, sourceFile: `/x/${id}.jsonl`, title: o.title ?? o.qa[0]![0], createdAt: new Date(start).toISOString(), updatedAt: new Date(start + o.qa.length * 60_000).toISOString(),
    workspace: { path: ws, name: path.basename(ws) }, models: [o.model ?? 'Claude Opus 4.6'], turns,
    stats: { promptCount: o.qa.length, responseCount: o.qa.filter((x) => x[1]).length, tokensIn: o.tokens?.[0], tokensOut: o.tokens?.[1], tokensEstimated: false, fileSizeBytes: 1 },
    flags: { isCompacted: false, isInterrupted: false, isArchivedOnly: false, hasWarnings: false, promptsOnly: false, ...o.flags },
  };
}
async function lib(...ss: NormalizedSession[]) {
  const db = await openDatabase(':memory:');
  migrate(db);
  const repo = new Repository(db);
  ss.forEach((s) => repo.upsertSession(s));
  const input = () => ({ rows: repo.listRows(), facts: repo.allFacts(), files: repo.allFiles(), meta: (id: string) => emptyMetadata(id) });
  return { db, repo, input };
}

describe('session facts', () => {
  it('classifies the type of work in English and Italian', () => {
    expect(classify('Checkout e2e', ['The checkout page crashes with a 500 error, fix it'])).toBe('bugfix');
    expect(classify('x', ['Aggiungi il login con Google'])).toBe('feature');
    expect(classify('x', ['Non funziona il login, correggi l\'errore'])).toBe('bugfix');
    expect(classify('x', ['Write unit tests for the parser with vitest'])).toBe('tests');
    expect(classify('x', ['Refactor and simplify the cart module'])).toBe('refactor');
    expect(classify('x', ['Update the README documentation'])).toBe('docs');
    expect(classify('x', ['How does the garbage collector work?'])).toBe('question');
    expect(classify('x', ['Deploy with terraform in the CI pipeline'])).toBe('devops');
    expect(classify('x', ['ok'])).toBe('other');
  });

  it('collects hours, models, commands and edited files', () => {
    const { facts, files } = factsOf(session('a', { qa: [
      ['Fix it', [{ kind: 'command', command: 'npm test', exitCode: 1 }, { kind: 'fileEdit', path: 'src/a.ts', op: 'edit' }, { kind: 'fileEdit', path: '/work/api/src/a.ts', op: 'edit' }]],
      ['Again', [{ kind: 'command', command: 'npm test', exitCode: 0 }, ...text('Done.')]],
    ] }));
    expect(facts).toMatchObject({ commands: 2, commandsDone: 2, commandsFailed: 1, edits: 2, models: { 'Claude Opus 4.6': 2 } });
    expect(facts.hours).toEqual([[Math.floor(NOW / H), 2]]);
    expect(files).toEqual([{ path: path.posix.normalize('/work/api/src/a.ts'), edits: 2, lastTurn: 1 }]);
    expect(facts.end).toBeUndefined();
    expect(resolveEdited('src\\a.ts', 'C:\\w')).toBe('C:\\w\\src\\a.ts');
  });

  it('spots chats that were left hanging', () => {
    const end = (a: TurnPart[] | undefined, flags = {}) => factsOf(session('a', { qa: [['Do it', a]], flags })).facts.end?.reasons;
    expect(end(undefined)).toEqual(['noAnswer']);
    expect(end(text('Done. Do you want me to add tests?'))).toEqual(['question']);
    expect(end(text('Part one is ready.\n\n- [x] API\n- [ ] UI'))).toEqual(['todo']);
    expect(end([...text('Running'), { kind: 'command', command: 'make', exitCode: 2 }])).toEqual(['error']);
    expect(end(text('All done.'))).toBeUndefined();
    expect(end(text('Stopped here'), { isInterrupted: true })).toEqual(['interrupted']);
  });
});

describe('dashboard', () => {
  const DAY = 24 * H;
  const build = () => lib(
    session('today', { qa: [['Fix the login bug', text('Done')], ['Thanks', text('ok')]], tokens: [1_000_000, 200_000] }),
    session('yday', { ago: DAY, source: 'codex', model: 'GPT-5.1', ws: '/work/web', qa: [['Add dark mode', [{ kind: 'fileEdit', path: '/work/web/a.css', op: 'edit' }]]] }),
    session('old', { ago: 10 * DAY, qa: [['Explain closures', text('…')]], tokens: [100, 100] }),
  );

  it('counts a period, the one before, and never mixes them', async () => {
    const { input } = await build();
    const d = dashboard(input(), { days: 7, now: NOW });
    expect(d.totals).toMatchObject({ sessions: 2, prompts: 3, projects: 2, tokensIn: 1_000_000, tokensOut: 200_000, files: 1 });
    expect(d.previous).toEqual({ sessions: 1, prompts: 1, tokens: 200 });
    expect(d.activity.buckets).toHaveLength(7);
    expect(d.activity.buckets.at(-1)).toMatchObject({ start: '2026-12-16', total: 2, bySource: { claude: 2 } });
    expect(d.sources.map((s) => [s.name, s.value])).toEqual([['claude', 2], ['codex', 1]]);
    expect(d.categories.map((c) => c.name).sort()).toEqual(['bugfix', 'feature']);
    expect(d.punch[2]![15]).toBe(2); // Wednesday, 15:00
    expect(d.streak).toEqual({ current: 2, longest: 2 });
    expect(d.gauges).toMatchObject({ activeDays: 2, periodDays: 7 });
    expect(d.costs).toBeUndefined();
    expect(dashboard(input(), { days: 7, now: NOW, source: 'codex' }).totals.prompts).toBe(1);
    const all = dashboard(input(), { days: 0, now: NOW });
    expect(all.totals.prompts).toBe(4);
    expect(all.previous).toBeUndefined();
  });

  it('computes costs only from the prices the user set (FR-AN-004)', async () => {
    const { input } = await build();
    const d = dashboard(input(), { days: 7, now: NOW, prices: { opus: { input: 5, output: 25 } } });
    expect(d.costs!.total).toBeCloseTo(10);
    expect(priceOf('Claude Opus 4.6', { claude: { input: 1 }, 'claude opus': { input: 2 } })).toEqual({ input: 2, output: 0 });
    expect(priceOf('GPT-5.1', { opus: { input: 1 } })).toBeUndefined();
  });

  it('drills down to the sessions behind a mark', async () => {
    const { input } = await build();
    const ids = (kind: 'day' | 'category' | 'project', value: string) => sessionsIn(input(), { days: 30, now: NOW }, { kind, value }).map((r) => r.id);
    expect(ids('day', '2026-12-15')).toEqual(['yday']);
    expect(ids('category', 'bugfix')).toEqual(['today']);
    expect(ids('project', '/work/api')).toEqual(['today', 'old']);
  });

  it('day arithmetic and streaks', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(dayKey(NOW)).toBe('2026-12-16');
    // no chat yet today: yesterday's streak is still alive
    expect(streaks(new Set(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-14', '2026-12-15']), '2026-12-16')).toEqual({ current: 2, longest: 3 });
    expect(recapDays('week', NOW)).toEqual({ from: '2026-12-14', to: '2026-12-16' });
    expect(recapDays('lastWeek', NOW)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
  });

  it('lists unfinished chats, except resolved ones', async () => {
    const { input } = await lib(session('q', { qa: [['Do it', text('Shall I go on?')]] }), session('ok', { qa: [['Do it', text('Done.')]] }), session('anc', { ago: 90 * DAY, qa: [['Do it', undefined]] }));
    expect(unfinished(input(), { maxAgeDays: 30, now: NOW }).map((u) => [u.row.id, u.reasons])).toEqual([['q', ['question']]]);
    expect(unfinished({ ...input(), meta: (id) => ({ ...emptyMetadata(id), status: 'resolved' }) }, { maxAgeDays: 0, now: NOW })).toEqual([]);
    expect(unfinished({ ...input(), meta: (id) => ({ ...emptyMetadata(id), status: id === 'ok' ? 'revisit' : 'resolved' }) }, { maxAgeDays: 30, now: NOW }).map((u) => u.reasons)).toEqual([['revisit']]);
  });

  it('writes a recap grouped by project', async () => {
    const { input } = await build();
    const r = recap(input(), 'week', NOW);
    expect(r).toMatchObject({ sessions: 2, prompts: 3, files: 1 });
    const md = recapMarkdown(r, { title: 'Week', totals: '2 chats', noProject: '-', open: 'open', files: (n) => `${n} files`, category: (c) => c });
    expect(md).toContain('## api\n\n- **Fix the login bug** (bugfix)');
    expect(md).toContain('  - 1 files: `a.css`');
  });
});

describe('similar chats and file history', () => {
  it('ranks chats about the same thing first and ignores coincidences', async () => {
    const { repo } = await lib(
      session('rate', { qa: [['Add rate limiting to the public API with Redis', text('Token bucket in Redis')]] }),
      session('ci', { qa: [['Our pipeline takes 18 minutes', text('Cache the packages')]] }),
      session('redis', { qa: [['Upgrade the Redis container', text('Done')]] }),
    );
    const hits = similarChats(repo, repo.listRows(), 'How do we limit requests per client? Rate limits with redis');
    expect(hits[0]!.sessionId).toBe('rate');
    expect(hits.map((h) => h.sessionId)).not.toContain('ci');
    expect(hits[0]!.snippet).toMatch(/rate limiting/i);
    expect(similarChats(repo, repo.listRows(), 'Add rate limiting with Redis', { exclude: 'rate' }).map((h) => h.sessionId)).not.toContain('rate');
    expect(similarChats(repo, repo.listRows(), 'the and of')).toEqual([]);
    expect(similarChats(repo, repo.listRows(), 'say "hello" AND (redis* container"')[0]!.sessionId).toBe('redis'); // no FTS syntax errors
    expect(keyTerms('Fix the THE cart cart total')).toEqual(['cart', 'total', 'fix']);
  });

  it('finds the chats that edited a file; facts follow the session', async () => {
    const { repo } = await lib(session('a', { qa: [['x', [{ kind: 'fileEdit', path: 'src/a.ts', op: 'edit' }]]] }));
    expect(repo.sessionsForFile('/work/api/src/a.ts')).toEqual([{ sessionId: 'a', edits: 1, lastTurn: 1 }]);
    expect(repo.sessionsForFile('/other/src/a.ts')).toEqual([]);
    repo.db.exec('DELETE FROM session_facts; DELETE FROM session_files');
    expect(repo.sessionsWithoutFacts()).toEqual(['a']); // as after an update from 0.2.x
    repo.computeFacts('a');
    expect(repo.sessionsWithoutFacts()).toEqual([]);
    expect(repo.sessionsForFile('/work/api/src/a.ts')).toHaveLength(1);
    repo.deleteSession('a');
    expect(repo.allFacts().size + repo.allFiles().length).toBe(0);
  });
});

describe('prompt library', () => {
  it('saves, exports, restores and fills prompts', async () => {
    const { repo } = await lib(session('a', { qa: [['Review this change for security', text('ok')]] }), session('b', { qa: [['Review this change for security', text('ok')]] }));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chattrail-prompts-'));
    const meta = new MetadataService(repo, dir, (id) => id);
    meta.load();
    const p = meta.savePrompt({ text: ' Review {{file}} for {{ risk }} ', tags: ['Security'] });
    expect(p).toMatchObject({ title: 'Review {{file}} for {{ risk }}', tags: ['security'], uses: 0 });
    meta.savePrompt({ ...p, uses: 1 });
    expect(meta.getPrompts()).toHaveLength(1);
    expect(repo.repeatedPrompts()).toEqual([{ text: 'Review this change for security', sessions: 2 }]);
    const data = meta.exportData();
    meta.deletePrompt(p.id);
    expect(repo.getPrompts()).toEqual([]);
    meta.importData(data, 'merge');
    expect(meta.getPrompts()[0]!.uses).toBe(1);
    expect(placeholders(p.text)).toEqual(['file', 'risk']);
    expect(fillPrompt(p.text, { file: 'a.ts', risk: 'XSS' })).toBe('Review a.ts for XSS');
  });
});

describe('Copilot chat address (FR-RES-001)', () => {
  const U = path.join(path.sep, 'home', 'me', 'Code', 'User');
  it('points to the chat VS Code stored, in the workspace it belongs to', () => {
    const id = 'aaaa0000-0000-0000-0000-000000000001';
    const dir = path.join(U, 'workspaceStorage', 'h1');
    expect(chatAddress({ source: 'copilot', sourceFile: path.join(dir, 'chatSessions', `${id}.jsonl`) }, U)).toEqual({
      address: { scheme: 'vscode-chat-session', authority: 'local', path: '/' + Buffer.from(id).toString('base64url'), storageDir: dir },
    });
    expect(chatAddress({ source: 'copilot', sourceFile: path.join(U, 'globalStorage', 'emptyWindowChatSessions', 'x.json') }, U)).toMatchObject({ address: { emptyWindow: true } });
    expect(chatAddress({ source: 'copilot', sourceFile: path.join(path.sep, 'home', 'me', 'Cursor', 'User', 'workspaceStorage', 'h', 'chatSessions', 'x.json') }, U)).toEqual({ problem: 'otherEditor' });
    expect(chatAddress({ source: 'copilot-agent', sourceFile: '/x' }, U, 'v1')).toEqual({ address: { scheme: 'agent-host-copilotcli', authority: '', path: '/v1' } });
    expect(chatAddress({ source: 'copilot-agent', sourceFile: '/x' }, U)).toEqual({ problem: 'unknownChat' });
  });
});
