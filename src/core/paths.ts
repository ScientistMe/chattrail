import * as os from 'node:os';
import * as path from 'node:path';

/** <UserData> roots for VS Code flavors (FR-SRC-005). */
export function userDataRoots(): { flavor: string; dir: string }[] {
  const home = os.homedir();
  let base: string;
  if (process.platform === 'win32') base = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
  else if (process.platform === 'darwin') base = path.join(home, 'Library', 'Application Support');
  else base = process.env.XDG_CONFIG_HOME ?? path.join(home, '.config');
  return ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf'].map((flavor) => ({
    flavor,
    dir: path.join(base, flavor, 'User'),
  }));
}

export function home(): string {
  return process.env.CHATTRAIL_HOME ?? os.homedir();
}

const uniq = (xs: (string | undefined)[]): string[] => [...new Set(xs.filter((x): x is string => !!x).map((x) => path.resolve(x)))];

export function claudeConfigDir(): string {
  return claudeConfigDirs()[0]!;
}

/** Every place Claude Code may keep its data: `$CLAUDE_CONFIG_DIR`, `~/.claude` and the XDG location
 *  (`$XDG_CONFIG_HOME/claude`, default `~/.config/claude`). Claude Code writes to whichever one applies
 *  on that machine, so a change of variable or version can move new sessions to another folder. */
export function claudeConfigDirs(): string[] {
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home(), '.config');
  return uniq([process.env.CLAUDE_CONFIG_DIR, path.join(home(), '.claude'), path.join(xdg, 'claude')]);
}

export function codexHome(): string {
  return codexHomes()[0]!;
}

/** `$CODEX_HOME` and `~/.codex` (the variable may be set only in some shells). */
export function codexHomes(): string[] {
  return uniq([process.env.CODEX_HOME, path.join(home(), '.codex')]);
}
