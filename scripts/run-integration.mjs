// Integration test: real VS Code (local install or downloaded), isolated profile, HOME paths pointed at fixtures.
import { runTests } from '@vscode/test-electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

delete process.env.ELECTRON_RUN_AS_NODE; // set when launched from a VS Code terminal
const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'chattrail-it-')));
const userDir = path.join(tmp, 'user');
fs.mkdirSync(path.join(userDir, 'User'), { recursive: true });
const fx = path.join(root, 'test', 'fixtures');
// Claude fixtures are copied so the suite can add sessions (watcher test) and so one session belongs
// to the opened workspace folder (scope test). All content is synthetic.
const claudeDir = path.join(tmp, 'claude');
fs.cpSync(path.join(fx, 'claude'), claudeDir, { recursive: true });
const wsDir = path.join(tmp, 'wsproj');
fs.mkdirSync(wsDir, { recursive: true });
const wsSlug = wsDir.replace(/[^A-Za-z0-9]/g, '-');
fs.mkdirSync(path.join(claudeDir, 'projects', wsSlug), { recursive: true });
const wsId = '99999999-aaaa-bbbb-cccc-000000000009';
// Copilot chats live in this profile's own workspace storage, like in real life (native resume needs it)
const wsStorage = path.join(userDir, 'User', 'workspaceStorage');
fs.cpSync(path.join(fx, 'copilot'), wsStorage, { recursive: true });
const now = new Date().toISOString();
fs.writeFileSync(path.join(claudeDir, 'projects', wsSlug, `${wsId}.jsonl`), [
  { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'Workspace scoped question about the parser' }, uuid: 'w1', timestamp: now, cwd: wsDir, sessionId: wsId },
  { parentUuid: 'w1', isSidechain: false, type: 'assistant', message: { model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'text', text: 'The parser is fine.' }] }, uuid: 'w2', timestamp: now, cwd: wsDir, sessionId: wsId },
].map((x) => JSON.stringify(x)).join('\n') + '\n');
fs.writeFileSync(path.join(userDir, 'User', 'settings.json'), JSON.stringify({
  'chattrail.scope': 'all',
  'chattrail.sources.copilot.path': wsStorage,
  'chattrail.sources.continue.path': path.join(fx, 'continue', 'sessions'),
  'chattrail.sources.cline.path': path.join(fx, 'cline', 'tasks'),
  'chattrail.sources.roo.enabled': false,
  'chattrail.sources.kilo.enabled': false,
  'chattrail.sharedDataDir': path.join(tmp, 'data'),
  'security.workspace.trust.enabled': false,
}));
const local = process.platform === 'darwin' ? '/Applications/Visual Studio Code.app/Contents/MacOS/Electron' : undefined;
await runTests({
  vscodeExecutablePath: process.env.VSCODE_PATH ?? (local && fs.existsSync(local) ? local : undefined),
  extensionDevelopmentPath: root,
  extensionTestsPath: path.join(root, 'test', 'integration', 'suite.js'),
  launchArgs: [wsDir, '--user-data-dir', userDir, '--extensions-dir', path.join(tmp, 'ext'), '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'],
  extensionTestsEnv: { ...(process.env.IT_ONLY ? { IT_ONLY: process.env.IT_ONLY } : {}), CHATTRAIL_TEST: '1', CHATTRAIL_IT_WS: wsDir, CLAUDE_CONFIG_DIR: claudeDir, CODEX_HOME: path.join(fx, 'codex'), CHATTRAIL_HOME: tmp },
});
