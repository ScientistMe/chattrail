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

export function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? path.join(home(), '.claude');
}

export function codexHome(): string {
  return process.env.CODEX_HOME ?? path.join(home(), '.codex');
}
