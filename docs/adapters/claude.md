# Adapter: Claude Code (`claude`)

**Verified:** 2026-12-11 · Claude Code CLI/extension **2.1.345** (`anthropic.claude-code`), macOS.

| | |
|---|---|
| Path | every existing one of `$CLAUDE_CONFIG_DIR`, `~/.claude`, `$XDG_CONFIG_HOME/claude` (default `~/.config/claude`), deduplicated by real path → `projects/<slug>/<sessionId>.jsonl` (subagent transcripts in deeper folders are skipped for now) |
| Records | `type: user/assistant` (`message.content` = string or blocks `text`/`thinking`/`tool_use`/`tool_result`/`image`/`document`), `ai-title` (`aiTitle`), `summary`, `last-prompt`, plus bookkeeping types that are ignored |
| Fields used | `uuid`, `timestamp`, `cwd`, `gitBranch`, `isSidechain`, `isMeta`, `isCompactSummary`, `message.model`, `message.usage` |
| Mapping | consecutive assistant records are merged into one turn `Rn`. `tool_result` is attached to its `tool_use`. `Bash` → command (exit code from `Exit code N`). `Edit/Write/MultiEdit/NotebookEdit` → fileEdit. Everything else → toolCall |
| Flags | interrupted: `[Request interrupted by user…`; compacted: `summary` / `isCompactSummary` |
| Native resume | `claude-vscode.editor.open(sessionId?, initialPrompt?, viewColumn?, …, …, {programmatic})`. New chat with a prompt: `(undefined, prompt)` |
| CLI | `claude --resume <id>`, `--fork-session`, `--continue` (`claude --help`) |

## Resume: re-checked 2026-12-26 on 2.1.358 (VS Code 1.130, isolated profile, synthetic chats)
- A `null` session id throws `Cannot read properties of null (reading 'startsWith')`: pass `undefined`.
- Without `{programmatic: 'honor-preferred-location'}` as 6th argument the chat always opens in a tab and the command resets the user's `claudeCode.preferredLocation` to `panel`. With it, the chat opens in the side bar or in a tab, as set there. In the side bar no editor tab changes, so tabs cannot be used to tell whether it worked.
- A chat is found only from its own project folder (or its git worktrees). `claude --resume <id>` from another folder: `No conversation found with session ID`.
- Claude Code deletes old chats (`cleanupPeriodDays` in its settings, 30 days by default). A copy put back in `projects/<slug>/<id>.jsonl` is found again: the extension opened it with its title, and the CLI accepted the id. NOT verified: the full messages on screen and sending a new one, because the isolated profile is not signed in.
