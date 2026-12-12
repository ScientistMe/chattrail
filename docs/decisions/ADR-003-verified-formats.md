# ADR-003 — Formats verified on real data; unverified adapters are flagged

**Date:** 2026-12-11 · **Status:** accepted · **Req:** §0.4, TR-ADP-010

Claude Code, Codex, Copilot Chat (workspaceStorage `.json` and `.jsonl` operation log) and Continue were checked against real files on the dev machine (counts only, no content copied). Test fixtures are **synthetic**, not real chats. Cline/Roo/Kilo follow the documented format and are flagged as `[VERIFICARE]` in `docs/adapters/cline.md` until they are checked on a real install.
