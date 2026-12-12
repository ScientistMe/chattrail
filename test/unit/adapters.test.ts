import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DiscoveredFile, SourceAdapter } from '../../src/adapters/adapter';
import { ClaudeAdapter } from '../../src/adapters/claude';
import { ClineFamilyAdapter } from '../../src/adapters/cline';
import { CodexAdapter } from '../../src/adapters/codex';
import { ContinueAdapter } from '../../src/adapters/continue';
import { CopilotAdapter, replayOperationLog } from '../../src/adapters/copilot';

const FX = path.join(__dirname, '..', 'fixtures');
const opts = (p: string) => ({ pathOverride: path.join(FX, p), maxLineLengthChars: 1_000_000 });

async function all(a: SourceAdapter, o: ReturnType<typeof opts>) {
  const files: DiscoveredFile[] = [];
  for await (const f of a.discover(o)) files.push(f);
  const results = await Promise.all(files.map((f) => a.parse(f, o)));
  return { files, sessions: results.flatMap((r) => r.sessions), warnings: results.flatMap((r) => r.warnings) };
}

describe('Claude Code adapter', () => {
  it('parses sessions, merges assistant records, maps tools, flags', async () => {
    const { files, sessions, warnings } = await all(new ClaudeAdapter(), opts('claude'));
    expect(files).toHaveLength(2);
    expect(sessions).toHaveLength(1); // empty session discarded (TR-ADP-006)
    const s = sessions[0]!;
    expect(s.id).toBe('claude:11111111-aaaa-bbbb-cccc-000000000001');
    expect(s.title).toBe('HTTP retry with backoff');
    expect(s.workspace?.path).toBe('/work/api');
    expect(s.git?.branch).toBe('feat/retry');
    expect(s.models).toEqual(['Claude Sonnet 4.6']);
    expect(s.turns.map((t) => t.label)).toEqual(['P1', 'R1', 'P2']);
    const r1 = s.turns[1]!;
    expect(r1.parts.map((p) => p.kind)).toEqual(['thinking', 'text', 'code', 'fileEdit', 'command', 'text']);
    const cmd = r1.parts.find((p) => p.kind === 'command');
    expect(cmd).toMatchObject({ command: 'npm test', exitCode: 1 });
    expect(s.flags.isInterrupted).toBe(true);
    expect(s.stats.tokensEstimated).toBe(false);
    expect(s.stats.tokensOut).toBe(50);
    expect(warnings.some((w) => w.line === 10)).toBe(true); // malformed line tolerated (TR-ADP-003)
    expect(s.turns.some((t) => JSON.stringify(t.parts).includes('subagent prompt'))).toBe(false);
  });
});

describe('Codex adapter', () => {
  it('parses rollout events', async () => {
    const { sessions } = await all(new CodexAdapter(), opts('codex'));
    expect(sessions).toHaveLength(1);
    const s = sessions[0]!;
    expect(s.title).toBe('Fix the failing build');
    expect(s.git).toEqual({ branch: 'main', commit: 'abc123' });
    expect(s.models).toEqual(['GPT-5.1-codex-max']);
    expect(s.turns.map((t) => t.label)).toEqual(['P1', 'R1']);
    const kinds = s.turns[1]!.parts.map((p) => p.kind);
    expect(kinds).toEqual(['thinking', 'command', 'fileEdit', 'text']);
    expect(s.turns[1]!.parts[1]).toMatchObject({ command: 'npm run build', exitCode: 2 });
    expect(s.turns[1]!.parts[2]).toMatchObject({ path: 'src/app.ts' });
    expect(s.stats.tokensIn).toBe(1200);
  });
});

describe('Copilot adapter', () => {
  it('replays the operation log', () => {
    const st = replayOperationLog([
      { kind: 0, v: { requests: [] } },
      { kind: 2, k: ['requests'], v: [{ a: 1 }] },
      { kind: 1, k: ['requests', 0, 'a'], v: 2 },
      { kind: 2, k: ['requests', 0, 'list'], v: ['x', 'y'] },
      { kind: 2, k: ['requests', 0, 'list'], v: ['z'], i: 1 },
      { kind: 3, k: ['requests', 0, 'gone'] },
    ]);
    expect(st).toEqual({ requests: [{ a: 2, list: ['x', 'z'] }] });
  });
  it('parses json and jsonl sessions with workspace', async () => {
    const { sessions } = await all(new CopilotAdapter(), opts('copilot'));
    expect(sessions).toHaveLength(2);
    const a = sessions.find((s) => s.sourceSessionId.startsWith('aaaa'))!;
    expect(a.workspace?.path).toBe('/work/mobile');
    expect(a.models).toEqual(['GPT-4.1']);
    expect(a.turns[1]!.parts.map((p) => p.kind)).toEqual(['text', 'code', 'toolCall', 'fileEdit']);
    const b = sessions.find((s) => s.sourceSessionId.startsWith('bbbb'))!;
    expect(b.turns.map((t) => t.label)).toEqual(['P1', 'R1', 'P2', 'R2']);
    expect(b.turns[1]!.parts[0]).toMatchObject({ kind: 'text', text: 'It matches digits.' });
    expect(b.flags.isInterrupted).toBe(true);
  });
});

describe('Continue adapter', () => {
  it('parses sessions', async () => {
    const { sessions } = await all(new ContinueAdapter(), opts('continue/sessions'));
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.title).toBe('Bubble sort');
    expect(sessions[0]!.workspace?.path).toBe('/work/algo');
    expect(sessions[0]!.turns[1]!.parts[0]).toMatchObject({ kind: 'code', language: 'js' });
  });
});

describe('Cline adapter', () => {
  it('parses task folders and strips environment details', async () => {
    const { sessions } = await all(new ClineFamilyAdapter('cline', 'Cline', []), opts('cline/tasks'));
    expect(sessions).toHaveLength(1);
    const s = sessions[0]!;
    expect(s.title).toBe('Create a README');
    expect(JSON.stringify(s.turns)).not.toContain('noise');
    expect(s.turns[1]!.parts.map((p) => p.kind)).toEqual(['text', 'toolCall', 'command']);
  });
});
