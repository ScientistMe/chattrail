# ADR-001 — SQLite driver: `node:sqlite` first, `sql.js` fallback

**Date:** 2026-12-11 · **Status:** accepted · **Req:** TR-DB-001/002, TR-PKG-002/003

## Context
`better-sqlite3` needs a native build per platform/arch and per Electron ABI (one VSIX per target, CI matrix, rebuild on every VS Code Electron bump).

## Decision
Use the built-in `node:sqlite` module. Verified on VS Code 1.130 (Electron 42.6, Node 24.18): `DatabaseSync` works and FTS5 + the `trigram` tokenizer are compiled in. Fallback: `sql.js` (WASM). The stock `sql.js` build has **no FTS5**, so in fallback mode search uses `LIKE` and the UI says "Basic search".

## Consequences
- A single universal VSIX, no native modules. `engines.vscode >= 1.101` (first release whose Node exposes `node:sqlite` without a flag).
- Forks with an older Electron (some Cursor/Windsurf builds) run in fallback mode. A custom `sql.js` build with FTS5 is in the backlog.
