// esbuild: extension host (CJS/node) + webview (IIFE/browser). TR-PKG-001
import * as esbuild from 'esbuild';
import fs from 'node:fs';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');
if (production) fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist/webview', { recursive: true });
fs.copyFileSync('node_modules/sql.js/dist/sql-wasm.wasm', 'dist/sql-wasm.wasm');
fs.copyFileSync('src/webview/reader.css', 'dist/webview/reader.css');
fs.copyFileSync('src/webview/search.css', 'dist/webview/search.css');
fs.copyFileSync('src/webview/dashboard.css', 'dist/webview/dashboard.css');

const common = { bundle: true, sourcemap: !production, minify: production, logLevel: 'info', legalComments: 'none' };
const ctxs = [
  await esbuild.context({ ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', platform: 'node', format: 'cjs', target: 'node20', external: ['vscode', 'node:sqlite'] }),
  await esbuild.context({ ...common, entryPoints: ['src/webview/reader.ts'], outfile: 'dist/webview/reader.js', platform: 'browser', format: 'iife', target: 'es2022' }),
  await esbuild.context({ ...common, entryPoints: ['src/webview/dashboard.ts'], outfile: 'dist/webview/dashboard.js', platform: 'browser', format: 'iife', target: 'es2022' }),
  await esbuild.context({ ...common, entryPoints: ['src/webview/search.ts'], outfile: 'dist/webview/search.js', platform: 'browser', format: 'iife', target: 'es2022' }),
];
if (watch) await Promise.all(ctxs.map((c) => c.watch()));
else {
  await Promise.all(ctxs.map((c) => c.rebuild()));
  await Promise.all(ctxs.map((c) => c.dispose()));
}
