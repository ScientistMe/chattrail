# ChatTrail — project notes for Claude

- Spec: `Requirements/requisiti-estensione-ai-sessions.md`. Cite requirement IDs in code/tests (`// FR-RES-012`).
- **Plan & backlog live in `docs/plan/`**: update `BACKLOG.md` (and `PLAN.md` phase status) as work progresses.
- `package.json` contributes + `package.nls*.json` are **generated**: edit `scripts/gen-manifest.py`, then `npm run gen`.
- Host strings use `vscode.l10n.t('English text')`; after adding strings run `node scripts/extract-l10n.mjs --missing` and add Italian to `l10n/bundle.l10n.it.json`.
- Adapters (`src/adapters`) and core services must stay **vscode-free** (unit-tested with vitest on `test/fixtures`, which are synthetic — never copy real chats).
- Never write to AI tools' files (NFR-SEC-001). Only exception: `src/resume/restore.ts` puts back a chat deleted by Claude Code, after the user confirms, never overwriting. Verify formats/commands on the real tool before changing an adapter or recipe; record it in `docs/adapters/<id>.md`.
- Checks: `npm run typecheck && npm test && npm run test:integration` (integration launches the local VS Code with an isolated profile).
