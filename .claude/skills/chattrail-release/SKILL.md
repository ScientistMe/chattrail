---
name: chattrail-release
description: Release ChatTrail — bump version, changelog, test, package VSIX, publish to VS Code Marketplace and Open VSX. Use when asked to release/publish/ship a new version of the extension.
---
# Releasing ChatTrail

Follow `docs/RELEASE.md`. Steps:
1. Confirm `package.json` has the real `publisher` and `repository` (not `chattrail` / `OWNER` placeholders). If placeholders remain, ask the user; also update `scripts/gen-manifest.py` defaults are taken from package.json, so run `npm run gen` after editing.
2. `npm run typecheck && npm test && npm run test:integration` must pass. Report failures; do not publish.
3. Update `CHANGELOG.md` (verified tool versions included) and `docs/plan/BACKLOG.md`.
4. `npm version <patch|minor>` then `npm run build -- --production && npx vsce package --no-dependencies`.
5. Publishing is outward-facing: ask the user to confirm, and get tokens from them (`VSCE_PAT`, `OVSX_PAT`) — never store tokens in files. Prefer pushing the tag so `.github/workflows/release.yml` publishes with repo secrets.
