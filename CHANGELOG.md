# Changelog

## 0.4.1 — 2026-12-26
Verified on: Claude Code 2.1.358, VS Code 1.130 and 1.151, with synthetic data. Not verified yet: sending a new message in a restored Claude chat.

- **Reopen Claude chats that Claude Code deleted**: Claude Code removes old chats (after 30 days by default). Resume now offers to put ChatTrail's archived copy back and reopen the real chat, instead of silently continuing from a summary. It asks every time, adds only the missing file and never overwrites anything.
- Resumed Claude chats open where you prefer them, side bar or tab (`claudeCode.preferredLocation`), and ChatTrail no longer resets that setting.
- Fixed: "New chat with context" failed with recent versions of the Claude Code extension.
- Fixed: a Claude chat reopened in the side bar, or already open, could be taken for a failure.
- A Claude chat of another project now opens in its own folder: Claude cannot find it from a different one.

## 0.4.0 — 2026-12-23
Verified on: VS Code 1.151 and 1.130 (full integration suite on both, synthetic data). Not verified yet: reopening Copilot CLI **agent** sessions in the Chat view, and sending a new message in a reopened Copilot chat.

![The dashboard in six languages](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/languages.png)

- **Five new languages**: Spanish, French, German, Simplified Chinese and Hindi, besides English and Italian. Panels, dashboard, messages, menus, commands and settings are translated.
- **Choose the language** with `chattrail.language`; by default ChatTrail follows VS Code. Menus, commands and settings always use the language of VS Code, which has no Hindi pack: with Hindi they stay in English.
- Dates and numbers follow the chosen language.
- Fixed: on recent VS Code versions, resuming a Copilot chat already open in the Chat view left a duplicate tab in the editor.
- Dashboard: the five figures stay on one row with the sidebar open.

## 0.3.0 — 2026-12-23
Verified on: VS Code 1.130 with synthetic chats in an isolated profile. Not verified yet: reopening Copilot CLI **agent** sessions in the Chat view, and sending a new message in a reopened Copilot chat.

![Dashboard](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/dashboard.gif)

- **Copilot chats reopen in VS Code**: Resume now opens the original Copilot chat in the Chat view (or an editor tab, `chattrail.resume.copilotOpenIn`), without the CLI. A chat of another project opens its folder first. Copilot CLI / agent sessions use the same method, as a preview.
- **Hide resume targets** you can't use: `chattrail.resume.disabledTargets`, for example `["copilot-cli"]`.
- **Dashboard**: prompts, active days, chats completed and commands succeeded in gauges; activity per day and tool, busiest hours, a year calendar, type of work, projects, models, files, tokens and optional cost estimates with your own prices. Click a chart to see its chats, or view it as a table. Light, dark and high-contrast themes.
- **Unfinished chats**: the ones that ended with an error, an interruption, a question for you or steps left to do.
- **Recap**: what you did with AI today, yesterday or in the week, by project, ready to copy for the stand-up. Secrets are masked.
- **Already discussed?**: finds older chats on the same topic, from a description, a selection or a session. An optional notification appears when you start a chat on a familiar topic (`chattrail.similar.notify`, off by default).
- **AI history of a file**: right-click a file to see every chat that edited it.
- **Prompt library**: save prompts from the reader or the editor, with `{{name}}` parts to fill in, and see the ones you keep retyping. Included in the metadata backup and export.
- After the update, the figures for existing sessions are computed once in the background.

![Unfinished chats, recap, similar chats, file history, prompt library](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/insights.gif)

## 0.2.4 — 2026-12-15
Verified on: VS Code 1.147 with the Copilot CLI agent host — link locations and counts checked on real data (84 of 90 sessions linked directly).

- Copilot CLI titles: a **direct link** from VS Code's per-chat data to the Copilot CLI session, so far more sessions get the title you see in VS Code (on the test machine: 70 instead of 48). Each chat's data is read once; the two earlier methods remain as a fallback.

## 0.2.3 — 2026-12-15
Verified on: VS Code 1.147 with the Copilot CLI agent host — dry run on real data (counts only): 48 of 82 sessions get their VS Code title, 0 mismatches where both linking methods apply.

- Fixed: Copilot CLI sessions still showed the first prompt instead of the VS Code title. VS Code uses its own id for these chats, not the Copilot CLI one; ChatTrail now links them through the id VS Code passes to the agent with each prompt, or by creation time when that is unambiguous, and also reads the titles from VS Code's agent sessions list.

## 0.2.2 — 2026-12-15
Verified on: VS Code 1.147 with the Copilot CLI agent host (title locations found with a locations-only probe on a user machine).

- Copilot CLI / agent sessions now show the **title VS Code gives them** (read from VS Code's chat index, on a temporary copy) instead of the first prompt, and you can search by it. A rename in VS Code shows up within seconds.
- Every session row shows **Title — how the chat began**: the title, then the opening of the first prompt in the dimmed text, so you can recognize a chat either way. The opening is left out when the title already is the first prompt. It also appears in the tooltip.
- The hover card on a session is now **compact** (title, how the chat began, tool, project, date), so it covers fewer rows. Setting `chattrail.sessions.tooltip`: `compact`, `full` (the previous card) or `off`.
- Docs: Marketplace version and installs badges now use vsmarketplacebadges.dev (shields.io retired them).

## 0.2.1 — 2026-12-15
- Docs: every action of the session right-click menu (and the folder menu) is now described on the Marketplace page, grouped by Resume, Open, Mark, Organize, AI, Export and Archive.
- Docs: animated demo of Compact Session and Share Context.

## 0.2.0 — 2026-12-15
Verified on: VS Code 1.147 with the Copilot CLI agent host (real data, counts-only diagnostics), VS Code 1.130, Claude Code 2.1.345.

- Fixed: Copilot CLI session titles showed `|-`. Long names are written as YAML block scalars in `workspace.yaml`; they are now read correctly, and titles copied from a whole prompt are cut to one line (Copilot Chat titles too).
- Fixed: most Copilot CLI / agent sessions from VS Code were skipped. Every prompt typed in VS Code is marked as a task of the agent host (`parentAgentTaskId`), which was read as "sub-agent". Only in-session sub-agents are now left out; sessions started by another session's agent are indexed and linked to it ("Derived from"). Verified on real data from VS Code 1.147.
- Fixed: after an update, a VS Code window not yet reloaded kept running the old version as the indexing "leader", so the new version never indexed. The newest version now takes over and asks you to reload the other windows.
- **Compact a session**: a short briefing of a long chat (goal, state, decisions, files, open problems, next steps, key facts), written by an AI model you choose in VS Code (Copilot, Claude, …) or built locally without AI. Very large sessions are summarized part by part. ChatTrail asks before sending a session to a provider and masks secrets first.
- **Continue from summary**: a new chat in any tool, carrying the summary and the last messages instead of the whole history.
- **Share context**: copy, save or open the summary or a full Context Pack for a colleague or another AI chat, always redacted.
- The summary is shown at the top of the reader, is searchable, and is flagged as outdated when the session continues.
- **Lighter archive**: archive copies are gzip-compressed and Copilot CLI copies drop hook and raw model payloads; copies are refreshed at most every 10 minutes while a session is active. Existing copies are compressed automatically (or with "Compress Archive").
- New settings and commands: `chattrail.llm.model`, "Choose AI Model…", "Compact Session", "Continue from Summary…", "Share Context…", "Compress Archive".

## 0.1.2 — 2026-12-15
Verified on: Claude Code 2.1.345, VS Code 1.130 (Copilot Chat), Copilot CLI agent host (`producer: copilot-agent`, structure probe on a user machine).

- **New source: GitHub Copilot CLI and agent sessions** (`~/.copilot/session-state`). Copilot chats in VS Code that run on the Copilot CLI agent are stored there, not in VS Code's chat storage, so they were missing. ChatTrail indexes their prompts, answers, tool calls, commands, file edits, models, branch and real token counts, and resumes them with `copilot --resume`.
- Fixed: long GitHub Copilot Chat sessions were missing. VS Code stores each chat as a log that it compacts into one line holding the whole conversation; lines over 1,000,000 characters were skipped, so those chats were dropped without any error. They are now read in full, and existing files are re-read once after the update.
- A sizeable session file from which no messages can be recognized is now logged and counted in "Detect Sources", instead of being ignored silently.
- Claude Code sessions are now also read from `~/.config/claude` (XDG location) and from `$CLAUDE_CONFIG_DIR` together with `~/.claude`; Codex from both `$CODEX_HOME` and `~/.codex`. Before, only one folder was read, so sessions written to another one were missing.
- "Detect Sources (Diagnostics)" now lists every folder looked at (found or not) with file counts and the newest file date, the indexed sessions and their latest activity per tool, and what the Sessions view hides (other workspaces, search, filters, limits).
- Fixed: when several of the most recent session files could not be read, older sessions were skipped for the rest of the indexing pass, so the list could start at a recent date. The full scan now reads every file; unreadable files are reported once ("Show details" opens the ChatTrail log with the file names).
- Paged groups now say how many sessions are shown ("200 of 1,240"), and the row at the bottom reads "Show more sessions" with the number still hidden.

## 0.1.1 — 2026-12-15
- New **Search & Filter** panel in the sidebar: results appear while you type (partial words too), sessions without matches disappear and matching lines are nested under each session; click a line to open the session at that message with the word highlighted. Searches titles and messages in every workspace.
- Sort by last modified, created, title, length, last resumed or workspace, ascending or descending; date groups follow the chosen order.
- Filters: source, status, period, favorites only, all workspaces.
- Fixed: the activity bar icon was blank.
- The command-bar search is still available as "Quick Search".
- Fixed: a folder's count now includes its subfolders, and non-empty folders open expanded.
- Fixed: a search or filter with no results no longer shows the "No AI sessions found yet" welcome; it says that nothing matches.
- Fixed: sessions with search matches open expanded every time (VS Code was reusing a remembered collapsed state).
- Matching lines no longer show raw Markdown markers.
- `Ctrl/Cmd+Alt+F` focuses ChatTrail search only outside the editor, so VS Code's Find & Replace keeps working.
- New Marketplace page with animated demos of every feature.

## 0.1.0 — 2026-12-12 (preview)
- Sources: Claude Code, Codex, Copilot Chat (json + jsonl), Continue, Cline / Roo / Kilo (unverified).
- Sessions view: grouping, multi-key sorting, paging, quick filter with operators, smart folders, drag and drop, pinned group.
- Organization: tags, nested folders, favorites, pins, status, colors, descriptions, bookmarks, annotations, links, hidden turns, JSON export/import.
- Reader webview with progressive loading, in-session find, action chips and native diff.
- Full-text search (FTS5/BM25, regex, filters).
- Resume: native (Claude Code), CLI (Claude, Codex, Aider, Gemini), context handoff (Copilot, Claude, Continue, Cline), clipboard. Context Pack with token budget and secret redaction. Resume from a turn, from selected turns, or several sessions at once.
- Local archive of session files. English and Italian UI.
- Always-visible Folders and Favorites sections, a notice when the workspace scope hides sessions, and live sync between VS Code windows.
- Workspace paths keep their own format (POSIX/Windows) on every OS.

Source tool versions verified: Claude Code 2.1.345 · Codex CLI 0.131 rollouts · VS Code 1.130 Copilot chatSessions · Continue 2.0.0.
