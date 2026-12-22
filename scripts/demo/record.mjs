// Records animated GIFs of ChatTrail features for the Marketplace README (macOS: screencapture + ffmpeg).
// Launches an isolated VS Code with SYNTHETIC demo data, runs scripts/demo/scenes.js and captures only
// that window between the scene markers. Output: media/demo/<scene>.gif
// Usage: node scripts/demo/record.mjs [scene,scene]   (needs: npm run build, ffmpeg)
import { runTests } from '@vscode/test-electron';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

delete process.env.ELECTRON_RUN_AS_NODE;
const root = path.resolve(import.meta.dirname, '..', '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'chattrail-demo-')));
const data = path.join(tmp, 'data-src');
execFileSync('node', [path.join(root, 'scripts/demo/make-demo-data.mjs'), data], { stdio: 'inherit' });
const marks = path.join(tmp, 'marks');
const frames = path.join(tmp, 'frames');
fs.mkdirSync(marks);
fs.mkdirSync(frames);
const ws = path.join(tmp, 'shop-api');
fs.mkdirSync(ws);
const userDir = path.join(tmp, 'user');
fs.mkdirSync(path.join(userDir, 'User'), { recursive: true });
// Copilot chats live in this profile's own workspace storage, like in real life (native resume needs it)
const wsStorage = path.join(userDir, 'User', 'workspaceStorage');
fs.cpSync(path.join(data, 'copilot'), wsStorage, { recursive: true });
fs.writeFileSync(path.join(userDir, 'User', 'settings.json'), JSON.stringify({
  'chattrail.scope': 'all',
  'chattrail.language': process.env.DEMO_LANG ?? 'en',
  'chattrail.sources.copilot.path': wsStorage,
  'chattrail.sources.continue.path': path.join(data, 'continue', 'sessions'),
  'chattrail.sources.cline.path': path.join(data, 'cline', 'tasks'),
  'chattrail.sources.roo.enabled': false,
  'chattrail.sources.kilo.enabled': false,
  'chattrail.sharedDataDir': path.join(tmp, 'store'),
  'chattrail.llm.model': 'none', // demo: local summary, no model/consent prompts
  'chattrail.costs.prices': { Opus: { input: 5, output: 25 }, Sonnet: { input: 3, output: 15 }, GPT: { input: 2, output: 10 } }, // invented, demo only
  'security.workspace.trust.enabled': false,
  'workbench.startupEditor': 'none',
  'workbench.colorTheme': process.env.DEMO_THEME ?? 'Default Dark Modern',
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'chat.commandCenter.enabled': false,
  'workbench.tips.enabled': false,
  'window.commandCenter': false,
  'update.mode': 'none',
}));

const outDir = process.env.DEMO_OUT ?? path.join(root, 'media', 'demo');
fs.mkdirSync(outDir, { recursive: true });

const winScript = `ObjC.import('CoreGraphics');
const l = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0)));
const w = l.find((x) => (x.kCGWindowName || '').includes('Extension Development Host'));
w ? String(w.kCGWindowNumber) : '';`;
const windowId = () => spawnSync('osascript', ['-l', 'JavaScript', '-e', winScript], { encoding: 'utf8' }).stdout.trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** capture loop: frames are taken only while a scene is "open" (start marker without end marker) */
async function recorder(stop) {
  let id = '';
  const done = new Set();
  while (!stop.v) {
    if (!id) id = windowId();
    const starts = fs.readdirSync(marks).filter((f) => f.endsWith('.start')).map((f) => f.slice(0, -6));
    const scene = starts.find((s) => !done.has(s));
    if (!scene || !id) {
      await sleep(50);
      continue;
    }
    const dir = path.join(frames, scene);
    fs.mkdirSync(dir, { recursive: true });
    const times = [];
    let i = 0;
    while (!fs.existsSync(path.join(marks, `${scene}.end`))) {
      const f = path.join(dir, `${String(i++).padStart(4, '0')}.png`);
      spawnSync('screencapture', ['-x', '-o', '-l', id, f]);
      times.push(Date.now());
    }
    done.add(scene);
    // drop frames grabbed after the scene ended (a slow capture can overrun into the next scene)
    const endTs = Number(fs.readFileSync(path.join(marks, `${scene}.end`), 'utf8'));
    while (times.length > 1 && times[times.length - 1] > endTs) {
      fs.rmSync(path.join(dir, `${String(times.length - 1).padStart(4, '0')}.png`));
      times.pop();
    }
    fs.writeFileSync(path.join(dir, 'times.json'), JSON.stringify(times));
    console.log(`[demo] ${scene}: ${i} frames`);
  }
}

const stop = { v: false };
const rec = recorder(stop);
await runTests({
  vscodeExecutablePath: fs.existsSync('/Applications/Visual Studio Code.app/Contents/MacOS/Electron') ? '/Applications/Visual Studio Code.app/Contents/MacOS/Electron' : undefined,
  extensionDevelopmentPath: root,
  extensionTestsPath: path.join(root, 'scripts', 'demo', 'scenes.js'),
  launchArgs: [ws, '--user-data-dir', userDir, '--extensions-dir', path.join(tmp, 'ext'), '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'],
  extensionTestsEnv: {
    CHATTRAIL_TEST: '1', DEMO_MARK_DIR: marks, DEMO_SCENES: process.argv[2] ?? '',
    CLAUDE_CONFIG_DIR: path.join(data, 'claude'), CODEX_HOME: path.join(data, 'codex'), CHATTRAIL_HOME: tmp,
  },
});
stop.v = true;
await rec;

// frames -> GIF (variable frame timing preserved with the concat demuxer)
for (const scene of fs.readdirSync(frames)) {
  const dir = path.join(frames, scene);
  const times = JSON.parse(fs.readFileSync(path.join(dir, 'times.json'), 'utf8'));
  const list = times.map((t, i) => `file '${String(i).padStart(4, '0')}.png'\nduration ${((times[i + 1] ?? t + 1500) - t) / 1000}`).join('\n') + `\nfile '${String(times.length - 1).padStart(4, '0')}.png'\n`;
  fs.writeFileSync(path.join(dir, 'list.txt'), list);
  const sidebar = ['organize', 'sort'].includes(scene); // only the sidebar matters there
  const crop = process.env[`CROP_${scene.toUpperCase()}`] ?? process.env.DEMO_CROP ?? (sidebar ? '780:900:0:0' : 'iw:ih:0:0');
  const width = process.env[`WIDTH_${scene.toUpperCase()}`] ?? process.env.DEMO_WIDTH ?? (sidebar ? '780' : '960');
  const ext = scene === 'still' ? 'png' : 'gif';
  const out = path.join(outDir, `${scene}.${ext}`);
  // window captures carry an alpha channel that GIF palettes treat as transparency: go through an
  // opaque intermediate video first, then build the palette from it.
  const mp4 = path.join(dir, 'clip.mp4');
  if (scene === 'still') {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(dir, '0000.png'), '-vf', `crop=${crop},format=rgb24`, out], { stdio: 'inherit' });
  } else {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', `crop=${crop},fps=10,format=yuv444p`, '-c:v', 'libx264', '-crf', '10', mp4], { stdio: 'inherit' });
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', `scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, '-loop', '0', out], { stdio: 'inherit' });
  }
  console.log(`[demo] wrote ${path.relative(root, out)} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
}
console.log('[demo] raw frames in', frames);
