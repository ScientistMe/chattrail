import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeProjectSlug, restoreTarget, restoreTranscript } from '../../src/resume/restore';

const ID = '11111111-aaaa-bbbb-cccc-0000000000ff.jsonl';
let dir: string;
let root: string;
let copy: string;
const body = '{"type":"user"}\n{"type":"assistant"}\n';

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'chattrail-restore-test-')));
  root = path.join(dir, 'claude', 'projects');
  copy = path.join(dir, ID + '.gz');
  fs.writeFileSync(copy, gzipSync(body));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('restore of a chat deleted by Claude Code', () => {
  it('puts back an identical file with a fresh date', async () => {
    const target = path.join(root, '-proj', ID);
    expect(await restoreTranscript(copy, target, [root])).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe(body);
    expect(Date.now() - fs.statSync(target).mtimeMs).toBeLessThan(60_000);
    expect(fs.readdirSync(path.dirname(target))).toEqual([ID]);
  });
  it('never touches an existing file', async () => {
    const target = path.join(root, '-proj', ID);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'newer');
    expect(await restoreTranscript(copy, target, [root])).toBe(false);
    expect(fs.readFileSync(target, 'utf8')).toBe('newer');
  });
  it('refuses other places and damaged copies, leaving nothing behind', async () => {
    await expect(restoreTranscript(copy, path.join(dir, 'elsewhere', '-proj', ID), [root])).rejects.toThrow();
    await expect(restoreTranscript(copy, path.join(root, '-proj', 'settings.json'), [root])).rejects.toThrow();
    fs.writeFileSync(copy, gzipSync(body).subarray(0, 25));
    await expect(restoreTranscript(copy, path.join(root, '-proj', ID), [root])).rejects.toThrow();
    expect(fs.existsSync(path.join(root, '-proj', ID))).toBe(false);
  });
  it('uses the project of the open folder when the original one is gone', () => {
    const orig = path.join(root, '-old', ID);
    expect(restoreTarget(orig)).toBe(orig);
    expect(claudeProjectSlug('/no such/My_App-1.2')).toBe('-no-such-My-App-1-2');
    expect(restoreTarget(orig, '/no such/app')).toBe(path.join(root, '-no-such-app', ID));
    expect(restoreTarget(orig, '/' + 'x'.repeat(300))).toBeUndefined();
  });
});
