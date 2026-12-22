// FR-RES-020/021 declarative command recipes. Users override/extend via `chattrail.resume.recipes`.
// Verified 2026-12-11: anthropic.claude-code 2.1.345 registers `claude-vscode.editor.open(sessionId?, initialPrompt?, viewColumn?)`.
// claude CLI: `--resume <id>`, `--fork-session`. Others: [VERIFICARE] (see docs/adapters/*.md).

export interface CommandSpec {
  command: string;
  args: unknown[];
}
export interface CliSpec {
  args: string[];
  cwd?: string;
}

export interface Recipe {
  label: string;
  /** source ids this target can resume natively / via CLI */
  sources: string[];
  requiresExtension?: string;
  binary?: string[];
  native?: CommandSpec;
  /** the sources are chats stored by VS Code itself: native resume reopens them by address (vscodeChat.ts) */
  nativeChat?: boolean;
  cli?: CliSpec;
  newChatWithContext?: CommandSpec;
  newChatCli?: CliSpec;
  forkCli?: CliSpec;
  acceptsAttachments?: boolean;
  /** how the pack is referenced in prompts */
  fileRefPrefix?: string;
  verify?: { timeoutMs: number };
}

export const BUILTIN_RECIPES: Record<string, Recipe> = {
  'claude-ext': {
    label: 'Claude Code (extension)',
    sources: ['claude'],
    requiresExtension: 'anthropic.claude-code',
    native: { command: 'claude-vscode.editor.open', args: ['${sourceSessionId}'] },
    newChatWithContext: { command: 'claude-vscode.editor.open', args: [null, '${instruction} @${packPath}'] },
    fileRefPrefix: '@',
    acceptsAttachments: true,
    verify: { timeoutMs: 5000 },
  },
  'claude-cli': {
    label: 'Claude Code (CLI)',
    sources: ['claude'],
    binary: ['claude'],
    cli: { args: ['--resume', '${sourceSessionId}'], cwd: '${workspacePath}' },
    forkCli: { args: ['--resume', '${sourceSessionId}', '--fork-session'], cwd: '${workspacePath}' },
    newChatCli: { args: ['${instruction} @${packPath}'], cwd: '${workspacePath}' },
    fileRefPrefix: '@',
  },
  'codex-ext': {
    label: 'Codex (extension)',
    sources: ['codex'],
    requiresExtension: 'openai.chatgpt',
    native: { command: 'vscode.openWith', args: ['openai-codex://route/local/${sourceSessionId}', 'chatgpt.conversationEditor'] },
    verify: { timeoutMs: 5000 },
  },
  'codex-cli': {
    label: 'Codex (CLI)',
    sources: ['codex'],
    binary: ['codex'],
    cli: { args: ['resume', '${sourceSessionId}'], cwd: '${workspacePath}' },
    newChatCli: { args: ['${instruction} (context file: ${packPath})'], cwd: '${workspacePath}' },
  },
  'copilot-chat': {
    label: 'GitHub Copilot Chat',
    // listed before the CLI: a Copilot chat is best continued in VS Code
    sources: ['copilot', 'copilot-agent'],
    nativeChat: true,
    requiresExtension: 'github.copilot-chat',
    newChatWithContext: { command: 'workbench.action.chat.open', args: [{ query: '#file:${packPath} ${instruction}', isPartialQuery: true }] },
    fileRefPrefix: '#file:',
    acceptsAttachments: true,
  },
  'copilot-cli': {
    // Copilot CLI: `--resume <sessionId>` and `-i <prompt>` (from the CLI docs; the session id is the
    // session-state folder name). Not runnable on the dev machine — see docs/adapters/copilot-agent.md.
    label: 'GitHub Copilot CLI',
    sources: ['copilot-agent'],
    binary: ['copilot'],
    cli: { args: ['--resume', '${sourceSessionId}'], cwd: '${workspacePath}' },
    newChatCli: { args: ['-i', '${instruction} @${packPath}'], cwd: '${workspacePath}' },
    fileRefPrefix: '@',
  },
  'continue': {
    label: 'Continue',
    sources: [],
    requiresExtension: 'continue.continue',
    newChatWithContext: { command: 'continue.focusContinueInput', args: [] },
  },
  'cline': {
    label: 'Cline',
    sources: [],
    requiresExtension: 'saoudrizwan.claude-dev',
    newChatWithContext: { command: 'claude-dev.SidebarProvider.focus', args: [] },
  },
  'gemini-cli': {
    label: 'Gemini CLI',
    sources: [],
    binary: ['gemini'],
    newChatCli: { args: ['-i', '${instruction} @${packPath}'], cwd: '${workspacePath}' },
  },
  'aider-cli': {
    label: 'Aider',
    sources: ['aider'],
    binary: ['aider'],
    cli: { args: ['--restore-chat-history'], cwd: '${workspacePath}' },
    newChatCli: { args: ['--read', '${packPath}'], cwd: '${workspacePath}' },
  },
};

export type Vars = Record<string, string | undefined>;

/** Substitute ${var} in strings, recursively in arrays/objects. Unknown vars become ''. A string that is exactly a
 *  `null` literal stays null. Values are never shell-concatenated (FR-RES-023). */
export function substitute<T>(v: T, vars: Vars): T {
  if (typeof v === 'string') return v.replace(/\$\{(\w+)\}/g, (_, k: string) => vars[k] ?? '') as T;
  if (Array.isArray(v)) return v.map((x) => substitute(x, vars)) as T;
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = substitute(x, vars);
    return o as T;
  }
  return v;
}

export function mergeRecipes(user: Record<string, Partial<Recipe>>): Record<string, Recipe> {
  const out: Record<string, Recipe> = structuredClone(BUILTIN_RECIPES);
  for (const [id, r] of Object.entries(user ?? {})) {
    out[id] = { ...(out[id] ?? { label: id, sources: [] }), ...r } as Recipe;
  }
  return out;
}

// ---------- shell quoting (FR-RES-009) ----------
export type ShellKind = 'posix' | 'fish' | 'powershell' | 'cmd';

export function quoteArg(a: string, shell: ShellKind): string {
  if (/^[\w@%+=:,./-]+$/.test(a)) return a;
  switch (shell) {
    case 'powershell': return `'${a.replace(/'/g, "''")}'`;
    case 'cmd': return `"${a.replace(/"/g, '""')}"`;
    case 'fish': return `'${a.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
    default: return `'${a.replace(/'/g, `'\\''`)}'`;
  }
}

export function commandLine(binary: string, args: string[], cwd: string | undefined, shell: ShellKind): string {
  const cmd = [binary, ...args].map((a) => quoteArg(a, shell)).join(' ');
  if (!cwd) return cmd;
  const cd = shell === 'cmd' ? `cd /d ${quoteArg(cwd, shell)}` : `cd ${quoteArg(cwd, shell)}`;
  const sep = shell === 'powershell' ? '; ' : shell === 'fish' ? '; and ' : ' && ';
  return cd + sep + cmd;
}
