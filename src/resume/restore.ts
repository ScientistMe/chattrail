// Puts back a Claude Code transcript that Claude deleted (cleanupPeriodDays, 30 days by default), from ChatTrail's archive.
// The only exception to NFR-SEC-001, decided by the user on 2026-12-26: it runs only after an explicit confirmation,
// adds one missing file and never overwrites or changes an existing one. vscode-free.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pipeline } from 'node:stream/promises';
import * as zlib from 'node:zlib';
import { claudeConfigDirs } from '../core/paths';

/** Claude's folder name for a project: every character that is not a letter or a digit becomes '-'. Longer names get a
 *  hash we do not reproduce: undefined. */
export function claudeProjectSlug(folder: string): string | undefined {
  let real = folder;
  try {
    real = fs.realpathSync(folder);
  } catch {
    /* the folder is gone: use the path as given */
  }
  const slug = real.replace(/[^a-zA-Z0-9]/g, '-');
  return slug.length <= 200 ? slug : undefined;
}

/** Where the transcript goes: its original place, or the project of `folder` when the original folder no longer exists
 *  (Claude looks a chat up only in the project of the open folder). */
export function restoreTarget(originalPath: string, folder?: string): string | undefined {
  if (!folder) return originalPath;
  const slug = claudeProjectSlug(folder);
  return slug && path.join(path.dirname(path.dirname(originalPath)), slug, path.basename(originalPath));
}

/** Returns false when the file is already there (left untouched). Throws when it cannot be restored. */
export async function restoreTranscript(archivePath: string, target: string, roots = claudeConfigDirs().map((d) => path.join(d, 'projects'))): Promise<boolean> {
  const root = path.dirname(path.dirname(target));
  if (!roots.some((r) => path.resolve(r) === path.resolve(root)) || !/^[\w-]+\.jsonl$/.test(path.basename(target))) {
    throw new Error('not a Claude Code transcript path');
  }
  if (fs.existsSync(target)) return false;
  // inflate elsewhere first: Claude must never see half a file, nor one from a damaged archive
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chattrail-restore-'));
  try {
    const tmp = path.join(tmpDir, 'copy.jsonl');
    if (archivePath.endsWith('.gz')) await pipeline(fs.createReadStream(archivePath), zlib.createGunzip(), fs.createWriteStream(tmp, { mode: 0o600 }));
    else await fs.promises.copyFile(archivePath, tmp);
    if (!fs.statSync(tmp).size) throw new Error('the archived copy is empty');
    fs.chmodSync(tmp, 0o600);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    try {
      await fs.promises.copyFile(tmp, target, fs.constants.COPYFILE_EXCL);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw e;
    }
    // a fresh date, or Claude's clean-up would delete it again at the next start
    const now = new Date();
    fs.utimesSync(target, now, now);
    return true;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
