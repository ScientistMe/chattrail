# ChatTrail

**Every AI coding chat you ever had, in one sidebar: search it, organize it, resume it, learn from it.**

[![VS Code Marketplace](https://vsmarketplacebadges.dev/version-short/danieleciattaglia.chattrail.svg?label=VS%20Code%20Marketplace&colorB=0e639c)](https://marketplace.visualstudio.com/items?itemName=danieleciattaglia.chattrail)
[![Installs](https://vsmarketplacebadges.dev/installs-short/danieleciattaglia.chattrail.svg?colorB=0e639c)](https://marketplace.visualstudio.com/items?itemName=danieleciattaglia.chattrail)
[![Open VSX](https://img.shields.io/open-vsx/v/danieleciattaglia/chattrail?label=Open%20VSX&color=a60ee5)](https://open-vsx.org/extension/danieleciattaglia/chattrail)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/ScientistMe/chattrail/blob/main/LICENSE)

You solved that bug with Claude Code last Tuesday. Or was it Codex? Copilot Chat? It was in another project, and the history panel only shows the current one.

ChatTrail indexes the chat history of **Claude Code, OpenAI Codex, GitHub Copilot (Chat and CLI agent), Continue, Cline, Roo Code and Kilo Code**, across all your projects, into one library you can search as you type, organize like bookmarks, and **resume with one click**. You can resume in the tool that created the chat, or hand the conversation over to a different assistant.

It runs locally, makes no network calls, and **never modifies your AI tools' files**. Only if you confirm it, it can put back a Claude chat that Claude Code deleted.

![ChatTrail: live search in the sidebar, matching lines under each session, the conversation open at the match](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/still.png)

**New in 0.3**: a [dashboard](#-dashboard-see-how-you-work-with-ai) of your work with AI, and Copilot chats that [reopen right inside VS Code](#️-resume-anywhere).

![ChatTrail dashboard: prompts sent, gauges, activity per day and tool, type of work, busiest hours, a year calendar](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/dashboard.gif)

---

## Features at a glance

| | |
|---|---|
| 🔎 **Live search** | Results while you type (partial words too), over titles and every message, in all projects |
| 🗂️ **Organize** | Favorites, pins, tags, nested folders, smart folders, status, colors, notes, links |
| ↕️ **Sort & filter** | Last modified, created, title, length… ascending or descending; filter by tool, status, period |
| 📖 **Reader** | Rendered Markdown, code you can copy or insert, diffs in the native diff editor, find in session |
| 📊 **Dashboard** | Activity, tools, models, type of work, busiest hours, tokens and costs, in charts you can click |
| ⏳ **Unfinished chats** | The chats that stopped halfway, and why |
| 📅 **Recap** | What you did with AI today or last week, ready to paste for the stand-up |
| 💡 **Already discussed?** | Finds older chats on the same topic before you ask again |
| 📄 **AI history of a file** | Every chat that edited a file |
| 💾 **Prompt library** | Save the prompts that work, with fill-in parts, and reuse them |
| ▶️ **Resume anywhere** | Reopen in the same tool, in its CLI, or continue in another assistant with a Context Pack |
| ✨ **Compact** | Turn a huge session into a short briefing (with AI or fully local), continue from it or share it |
| 🖱️ **Right-click menu** | 26 actions on every session: [see them all](#️-right-click-a-session-everything-it-can-do) |
| 🗄️ **Archive** | A local copy of every session, so chats survive when a tool cleans up its history |
| 🌍 **7 languages** | English, Italian, Spanish, French, German, Simplified Chinese and Hindi |
| 🔒 **Private** | Read-only, offline, no telemetry; secrets are redacted from Context Packs |

## Supported tools

| Tool | Indexed | Resume in the same tool | Continue elsewhere |
|---|---|---|---|
| **Claude Code** (extension and CLI) | ✅ | ✅ native, or `claude --resume` | ✅ |
| **OpenAI Codex** (CLI and IDE) | ✅ | ✅ `codex resume` | ✅ |
| **GitHub Copilot Chat** | ✅ | ✅ native, in VS Code's Chat view | ✅ |
| **GitHub Copilot CLI / agent sessions** (also VS Code chats run on the Copilot CLI agent) | ✅ | in VS Code's Chat view (preview), or `copilot --resume` | ✅ |
| **Continue** | ✅ | new chat with context | ✅ |
| **Cline / Roo Code / Kilo Code** | ✅ (preview) | new chat with context | ✅ |
| Gemini CLI · Aider | — | — | ✅ as resume targets |

---

## 📊 Dashboard: see how you work with AI

**ChatTrail: Open Dashboard** (or the 📊 button above the sessions) turns your history into a page you will want to look at:

- **Prompts sent**, compared with the previous period, and gauges for active days, chats completed and commands that succeeded;
- **activity** per day and tool, **when you work** by weekday and hour, and **your year** at a glance;
- **what you use AI for**: new features, bug fixing, tests, refactoring, questions…
- top **projects, models, files** and longest chats;
- **tokens**, and **estimated costs** if you enter your prices (`chattrail.costs.prices`).

Pick the period and the tool, **click a chart to see the chats behind it**, or switch any chart to a table. It follows your light, dark or high-contrast theme.

Everything is computed on your machine. Token counts are estimated for tools that don't record them, and the type of work is recognized from the words in your prompts, so read both as indications.

## 💡 Pick up, recap, reuse

The dashboard has five more pages. Each one also has its own command.

- ⏳ **Unfinished**: chats from the last 30 days that stopped with an error, an interruption, a question for you or steps left to do. Resume one or mark it as done.
- 📅 **Recap**: what you did today, yesterday, this week or last week, by project, with the files touched. **Copy** it into your stand-up notes; secrets are masked.
- 💡 **Already discussed?**: describe a problem, or select text and right-click, to find older chats about it. With `chattrail.similar.notify` ChatTrail tells you when you start a chat on a familiar topic.
- 📄 **File history**: right-click a file → **AI History of This File** to see every chat that edited it.
- 💾 **Prompts**: save a prompt from the reader, the editor or scratch. Write `{{name}}` where something changes and ChatTrail asks for it when you use the prompt. It also lists the prompts you keep retyping.

![Unfinished chats, weekly recap, similar chats, AI history of a file and the prompt library](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/insights.gif)

## 🔎 Search as you type

The **Search & Filter** panel sits at the top of the sidebar. Start typing and the list filters itself:

- sessions without a match **disappear**;
- each matching session **opens up and shows the matching lines**, with the words highlighted;
- **click a line** to open the conversation at that exact message, with the word already highlighted.

ChatTrail searches titles, notes and **every message**, in **every project**, not only the one you have open. Partial words work too: `retr` finds *retry*.

Every session shows its **title — and how the chat began** (the opening of your first prompt, dimmed), so you recognize it either way. Titles are the ones you see in the tool: Claude Code's generated titles, Copilot Chat's and Copilot CLI's titles from VS Code, or your own.

![Live search: typing filters the list and shows the matching lines under each session](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/search.gif)

Power users can type operators straight into the box:

| Query | Finds |
|---|---|
| `retry backoff` | both words (BM25 ranking, recent and favorite chats first) |
| `"exponential backoff"` | the exact phrase |
| `redis -cluster` | *redis* but not *cluster* |
| `auth*` | words starting with *auth* |
| `/TS\d{4}/` | a regular expression |
| `tag:auth` · `source:codex` · `is:fav` · `status:revisit` | metadata filters |
| `after:2026-11-01` · `ws:api` · `folder:clients` · `model:opus` · `branch:main` | dates, workspaces, folders, models, branches |

> Prefer the command bar? **ChatTrail: Quick Search** opens the same search in a Quick Pick.

## 🗂️ Organize like bookmarks

Right-click any session, or select several:

- ⭐ **Favorites** and 📌 **pins** get their own sections at the top;
- 🏷️ **Tags**, including `key:value` (`client:acme`, `ticket:PAY-142`);
- 📁 **Nested folders** (`Clients/ACME/Login`), with drag and drop and counts that include subfolders;
- 🔍 **Smart folders**: save the current filter as a folder that updates itself;
- **Status** (open / resolved / revisit), **color labels**, a Markdown **description**, a custom **title**, and **links** between related sessions.

Your favorites, pins and folders stay visible even when the list is limited to the current workspace.

![Organizing sessions: favorite, tags, status and folders](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/organize.gif)

## ↕️ Sort and filter

- **Sort by** last modified (the default, so recent work is on top), created, title, length, last resumed or workspace, with a one-click **↓ / ↑** direction toggle.
- **Group by** date, tool, workspace, folder, tag or status, or show a flat list. Date groups follow the date and direction you sort by.
- **Filters**: tool, status, period (today, 7 / 30 / 90 days, last year), favorites only, all workspaces or just this one.

![Sorting by creation date, grouping by tool, filtering to Codex](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/sort.gif)

## 📖 Read any conversation

The reader renders the whole session the way you would like to read it:

- Markdown and **code blocks** you can copy, insert at the cursor or open as a file;
- **diffs** that open in VS Code's native diff editor; collapsible commands, tool calls and thinking;
- **find in session** (`Ctrl/Cmd+F`, whole word, regex);
- **bookmarks and annotations** on single messages; hide noisy turns;
- select turns and **copy, export or resume from just those**.

![The reader: header with status, tags and actions, messages with code blocks](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/reader.gif)

## ▶️ Resume anywhere

**Resume** (`Ctrl/Cmd+Alt+R`) picks the best way to continue, and **Resume with…** lets you choose:

- **Native**: reopens the same conversation where it lives: Claude Code in its extension, **Copilot Chat in VS Code's own Chat view**, no CLI needed. If a Copilot chat belongs to another project, ChatTrail opens that folder first.
- Reopening Copilot CLI / **agent** sessions in the Chat view is a preview: if it doesn't work for you, [tell us](https://github.com/ScientistMe/chattrail/issues).
- **CLI**: opens a terminal in the right folder with `claude --resume <id>` or `codex resume <id>`.
- **Hand over to another assistant**: starts a new chat in Copilot Chat, Claude Code, Codex, Continue, Cline, Gemini CLI or Aider, pre-loaded with a **Context Pack**.

A **Context Pack** is a compact Markdown briefing: goal, decisions, files touched, commands run, open errors, next steps, your notes and the last messages. It fits a token budget, **redacts secrets** (API keys, tokens, passwords), and you can preview it before sending.

You can also resume **from a specific message**, from **selected messages**, or **several sessions together**. The resume commands are declarative recipes you can override in settings, so you don't have to wait for an update when a CLI changes a flag. Is a tool not allowed at your company? Hide it with `chattrail.resume.disabledTargets`, for example `["copilot-cli"]`.

![Resume with…: a Copilot chat reopens in VS Code's Chat view with its title and messages](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/resume.gif)

## ✨ Compact a session

Long agent sessions grow to thousands of messages and tens of megabytes. **Compact Session** (right-click a session, or ✨ in the reader) turns one into a short briefing: goal, current state, decisions and why, important files, open problems, next steps and key facts.

- **With AI**: uses a model you already have in VS Code (Copilot, Claude, …), chosen once with **Choose AI Model…**. Huge sessions are read in parts and the summary is refined part by part. ChatTrail asks before sending a session to a provider and **masks secrets** first.
- **Without AI**: pick *No AI* and the summary is built locally; nothing leaves your machine.
- **Continue from summary**: start a new chat, in the same tool or another, carrying the summary and the last messages instead of the whole history.
- **Share context**: copy or save the summary or a full Context Pack for a colleague or another AI chat, always redacted.
- The summary is shown at the top of the reader, is **searchable**, and is marked *outdated* when the session goes on. It is stored by ChatTrail: the tools' own files are never changed.

![Compact Session: the summary appears at the top of the reader, then Share context offers copy, Context Pack, save or open](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/compact.gif)

## 🖱️ Right-click a session: everything it can do

Most of ChatTrail lives in the context menu of a session. Select several sessions (`Ctrl/Cmd`/`Shift`+click) and most actions apply to all of them at once. Two buttons are always visible on the row: **▶ Resume** and **☆ Favorite**.

| | Action | What it does |
|---|---|---|
| **▶️ Resume** | **Resume Session** | Continues the chat the best available way: native in its extension, its CLI, or a new chat with a Context Pack (`Ctrl/Cmd+Alt+R`). |
| | **Resume With…** | Lists every target for this session (same tool, CLI, Copilot Chat, Claude Code, Codex, Continue, Cline, Gemini CLI, Aider) and lets you choose. |
| | **Resume From Turn…** | Pick a message; the new chat starts with the context up to that point. Useful to retry from before things went wrong. |
| | **Copy Resume Command** | Copies `claude --resume <id>`, `codex resume <id>` or `copilot --resume <id>` to paste into any terminal. Shown for sessions with a CLI. |
| **📖 Open** | **Open Session…** | Opens the conversation in the reader. |
| | **Find Similar Chats…** | Shows the other chats about the same topic, with a match score. |
| | **Show Source File** | Reveals the tool's original session file in Finder / Explorer. |
| **⭐ Mark** | **Toggle Favorite** | Adds it to *Favorites*, at the top of the sidebar. |
| | **Toggle Pin** | Keeps it on top of its group, whatever the sort order. |
| | **Set Status…** | *Open*, *Resolved* or *Revisit*: track which chats still need work, and filter by status. |
| | **Color Label…** | A colored marker (red, orange, yellow, green, blue, purple, pink, gray) to spot sessions at a glance. |
| **🗂️ Organize** | **Add Tag… / Remove Tag…** | Free tags, with suggestions from the ones you already use; group or filter the list by tag. |
| | **Move to Folder…** | Puts it in a folder (nested folders like `Clients/ACME` are created for you). A session can live in several folders. |
| | **Link to Session…** | Connects two related sessions, with an optional note; links show in the reader both ways. |
| | **Edit Description** | A Markdown note on the session: what it was about, what's left. It is searchable. |
| | **Rename / Reset Title** | Gives it a title that makes sense to you; *Reset Title* goes back to the tool's title. |
| **✨ AI** | **Compact Session (Summary)** | Builds the short briefing described [above](#-compact-a-session) and shows it in the reader. |
| | **Continue from Summary…** | Starts a new chat, in any tool, with the summary and the last messages instead of the whole history. |
| | **Share Context…** | Copies or saves the summary or a full Context Pack for a colleague or another AI, with secrets masked. |
| **📤 Export** | **Export to Markdown** | The whole conversation as a Markdown document (several sessions: one document). |
| | **Copy Context Pack** | Copies the redacted briefing to paste into any AI chat, inside or outside VS Code. |
| | **Resume Together…** | Merges several sessions (multi-selection or a folder, up to 30) into one Context Pack and starts a chat with it. |
| **🗄️ Archive** | **Delete Archived Copy** | Removes ChatTrail's local backup of the session, after confirmation. The tool's own file is not touched. |
| | **Hide Session** | Hides it from the list without deleting anything; search `is:hidden` to find it again. |

**On a folder**: *Create Folder* (subfolders too), *Rename Folder*, *Folder Color and Icon…*, *Delete Folder* (sessions are only unlinked, never deleted), *Resume Together…* to continue all its sessions at once, and *Export Folder to Markdown*.

## 🗄️ Archive and multi-window

- **Archive**: ChatTrail keeps a compressed local copy of every session file it indexes (noise such as Copilot CLI hook payloads is dropped). If a tool deletes or rotates its history, the chat stays in your library, marked *archived*.
- **Multiple windows**: one window indexes and every window stays in sync. Tag a chat in one window and it shows up in the others within seconds.
- **Share between editors**: point `chattrail.sharedDataDir` at the same folder in VS Code, Cursor and Windsurf to share one library.
- **Backup**: tags, folders and notes are stored in SQLite and mirrored to a JSON file with 10 rotating backups. Use **Export / Import Metadata** to move them to another machine.

## 🌍 Languages

ChatTrail speaks **English, Italiano, Español, Français, Deutsch, 简体中文 and हिन्दी**. It follows the language of VS Code, or the one you pick in `chattrail.language`.

Menus, command names and settings always use the language of VS Code. VS Code has no Hindi language pack, so with Hindi those stay in English. See a wording that sounds odd? [Tell us](https://github.com/ScientistMe/chattrail/issues) or send a pull request: the texts are in `l10n/` and `package.nls.<language>.json`.

![The ChatTrail dashboard in Italian, Spanish, French, German, Chinese and Hindi](https://raw.githubusercontent.com/ScientistMe/chattrail/main/media/demo/languages.png)

## 🔒 Privacy

- **Read-only**: ChatTrail never changes your AI tools' files. One exception, only after you confirm it each time: it can put back the file of a chat that Claude Code deleted. It never overwrites a file.
- **Offline**: no network calls and no telemetry. The search index lives in VS Code's extension storage.
- **Redaction**: secrets (API keys, tokens, passwords) are masked in every Context Pack handed to another assistant. Markdown exports are a faithful copy of the conversation, so review them before sharing.

Details: [privacy notes](https://github.com/ScientistMe/chattrail/blob/main/docs/privacy.md).

---

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+Alt+F` / `Cmd+Alt+F` (outside the editor) | Focus the search box |
| `Ctrl+Alt+R` / `Cmd+Alt+R` (in the Sessions view) | Resume the selected session |
| `F2` (in the Sessions view) | Rename the session |
| `Ctrl/Cmd+F` (in the reader) | Find in the session |

All commands are in the Command Palette under **ChatTrail:**.

## Main settings

| Setting | Default | |
|---|---|---|
| `chattrail.scope` | `workspace` | Show the sessions of the open folders, or `all` (search always looks everywhere) |
| `chattrail.language` | `auto` | Language of the panels and messages: `en`, `it`, `es`, `fr`, `de`, `zh-cn`, `hi`, or the one of VS Code |
| `chattrail.sources.<tool>.enabled` / `.path` | `true` / `""` | Turn a tool on or off, or point it at a custom data folder |
| `chattrail.resume.strategyOrder` | native → cli → new chat with context → clipboard | Order in which resume strategies are tried |
| `chattrail.resume.previewPack` | `cross-tool` | Preview the Context Pack before sending it |
| `chattrail.resume.recipes` | `{}` | Override resume commands |
| `chattrail.resume.disabledTargets` | `[]` | Resume targets never offered, e.g. `["copilot-cli"]` |
| `chattrail.resume.copilotOpenIn` | `sidebar` | Reopen Copilot chats in the Chat view or in an `editor` tab |
| `chattrail.unfinished.maxAgeDays` | `30` | How far back unfinished chats go (`0` = no limit) |
| `chattrail.similar.notify` | `false` | Tell me when I start a chat on a topic I already discussed |
| `chattrail.costs.prices` / `.currency` | `{}` / `$` | Your prices per million tokens, for the cost estimate |
| `chattrail.redaction.patterns` | `[]` | Extra secret patterns to mask |
| `chattrail.archive.enabled` / `.maxAgeDays` / `.maxSizeMB` | `true` / `0` / `0` | Local archive and its limits |
| `chattrail.sharedDataDir` | `""` | Share the library between VS Code, Cursor and Windsurf |
| `chattrail.sessions.doubleClickAction` | `reader` | Double-click opens the reader, or resumes |
| `chattrail.sessions.tooltip` | `compact` | Hover card on a session: `compact`, `full` or `off` |

## Requirements

VS Code **1.101** or later (also Cursor, Windsurf and VSCodium via Open VSX). Full-text search uses the SQLite engine built into VS Code. On older hosts ChatTrail falls back to a simpler search.

## FAQ

**Where does ChatTrail find my chats?**
In each tool's own history folder: for example `~/.claude/projects` for Claude Code, `~/.codex/sessions` for Codex, VS Code's workspace storage for Copilot Chat and `~/.copilot/session-state` for Copilot CLI and agent sessions. Run **ChatTrail: Detect Sources** to see what was found, and use `chattrail.sources.<tool>.path` for custom locations.

**My list only shows a few sessions.**
By default the list shows the sessions of the open workspace, and a message tells you how many are hidden. Click the 🌐 globe button or tick *All workspaces* in the filters. Search always looks in every workspace.

**Does it send my code or chats anywhere?**
No. Everything stays on your machine.

## Roadmap

Semantic search, AI-generated titles, a snippet library, more tools (Cursor, Windsurf, Gemini CLI, Aider), and export to HTML, Obsidian and Notion. Ideas and bug reports are welcome in [GitHub issues](https://github.com/ScientistMe/chattrail/issues).

## Contributing

ChatTrail is open source under the MIT license: [github.com/ScientistMe/chattrail](https://github.com/ScientistMe/chattrail). The animations above are recorded automatically from synthetic demo data (`scripts/demo/record.mjs`).

---

🇮🇹 **In italiano.** ChatTrail raccoglie in un'unica sidebar le chat di Claude Code, Codex, Copilot (Chat e CLI/agent), Continue e Cline, di tutti i tuoi progetti. Puoi cercarle mentre scrivi, organizzarle con preferiti, tag e cartelle, e riprenderle con un clic, anche in un assistente diverso; le chat di Copilot si riaprono direttamente in VS Code. Una dashboard mostra come lavori con l'AI, le chat rimaste in sospeso e il riepilogo per lo stand-up. Funziona in locale, in sola lettura e senza inviare dati. L'interfaccia è disponibile in italiano.
