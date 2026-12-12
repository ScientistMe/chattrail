# ChatTrail

**Find, organize and resume every AI chat — across all your assistants.**

One trail for Claude Code, Codex, Copilot Chat, Continue and Cline: search it, tag it, and pick up any conversation where you left off, in the same tool or in a different one.

ChatTrail indexes your AI conversations **locally and read-only**: Claude Code, OpenAI Codex, GitHub Copilot Chat, Continue, Cline, Roo Code and Kilo Code. It puts them in one searchable, taggable library and lets you **resume** any of them with one click, either in the tool that created it or in another assistant.

## Features

- **One library for every tool**: sessions grouped by date, source, workspace, branch, work item, tag, folder or status, with pinned sessions on top and paging for large histories.
- **Organize like bookmarks**: tags (with `key:value`), nested folders with drag and drop, smart folders (saved filters), favorites, pins, status (open / resolved / revisit), color labels, descriptions, links between sessions.
- **Reader**: read any session with rendered Markdown, code blocks (copy / insert / open as file), collapsible commands, diffs (open in the native diff editor), tool calls and thinking. Bookmark and annotate turns, hide noise, and search inside the session (`Ctrl/Cmd+F`, regex supported).
- **Search everything** (`Ctrl/Cmd+Alt+F`): full-text BM25 search across all tools and projects, with `"phrases"`, `-exclusions`, `prefix*`, `/regex/` and filters such as `tag:auth source:claude is:fav status:revisit after:2026-11-01 ws:api`.
- **Resume anywhere**:
  - **Native**: reopens the same conversation in its own extension (Claude Code).
  - **CLI**: opens a terminal in the right folder with `claude --resume <id>` or `codex resume <id>`.
  - **Context handoff**: starts a new chat in another assistant (Copilot Chat, Claude Code, Continue, Cline, Gemini CLI, Aider…), pre-loaded with a **Context Pack**. The pack is a Markdown summary with goal, decisions, files touched, commands, open errors, next steps, your notes and the last turns. Secrets are redacted and you can preview it before sending.
  - Resume **from a specific turn**, from **selected turns**, or **several sessions together**.
- **Archive**: keeps a local copy of every session, so chats survive when a tool cleans up its history.
- **Private by design**: no network calls. Your tags and notes are stored in SQLite and mirrored to JSON with rotating backups.

## Requirements

VS Code **1.101+**. The built-in `node:sqlite` engine provides full-text search. On older hosts the extension falls back to basic search.

## Settings (main)

| Setting | Default | |
|---|---|---|
| `chattrail.scope` | `workspace` | Show the sessions of the open folders, or `all` |
| `chattrail.sources.<id>.enabled` / `.path` | `true` / `""` | Turn a source on or off, or override its data path |
| `chattrail.resume.strategyOrder` | native → cli → newChatWithContext → clipboard | Order in which resume strategies are tried |
| `chattrail.resume.previewPack` | `cross-tool` | Preview the Context Pack before sending it |
| `chattrail.resume.recipes` | `{}` | Override the resume commands without waiting for an update |
| `chattrail.sharedDataDir` | `""` | Share the library between VS Code, Cursor and Windsurf |

## Privacy

ChatTrail reads your AI tools' history files and never modifies them. Nothing leaves your machine. See [docs/privacy.md](docs/privacy.md).

---
🇮🇹 *ChatTrail indicizza in locale (sola lettura) le chat di Claude Code, Codex, Copilot, Continue e Cline. Ti permette di taggarle, organizzarle in cartelle, cercarle e riprenderle con un click, anche in un assistente diverso. Interfaccia in italiano e inglese.*
