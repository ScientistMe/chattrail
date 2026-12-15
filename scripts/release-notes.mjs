// Prints the CHANGELOG.md section of a version (e.g. `node scripts/release-notes.mjs 0.1.2`) for GitHub Release notes.
import fs from 'node:fs';
const v = (process.argv[2] || '').replace(/^v/, '');
const md = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const m = new RegExp(`^## ${v.replace(/\./g, '\\.')}\\b[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(md);
if (!m) { console.error(`no CHANGELOG section for ${v}`); process.exit(1); }
process.stdout.write(m[1].trim() + '\n\n---\nInstall from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=danieleciattaglia.chattrail) or [Open VSX](https://open-vsx.org/extension/danieleciattaglia/chattrail), or download the `.vsix` below.\n');
