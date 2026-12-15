# Adapter: Claude Code (`claude`)

**Verified:** 2026-12-11 · Claude Code CLI/extension **2.1.345** (`anthropic.claude-code`), macOS.

| | |
|---|---|
| Path | every existing one of `$CLAUDE_CONFIG_DIR`, `~/.claude`, `$XDG_CONFIG_HOME/claude` (default `~/.config/claude`), deduplicated by real path → `projects/<slug>/<sessionId>.jsonl` (subagent transcripts in deeper folders are skipped for now) |
| Records | `type: user/assistant` (`message.content` = string or blocks `text`/`thinking`/`tool_use`/`tool_result`/`image`/`document`), `ai-title` (`aiTitle`), `summary`, `last-prompt`, plus bookkeeping types that are ignored |
| Fields used | `uuid`, `timestamp`, `cwd`, `gitBranch`, `isSidechain`, `isMeta`, `isCompactSummary`, `message.model`, `message.usage` |
| Mapping | consecutive assistant records are merged into one turn `Rn`. `tool_result` is attached to its `tool_use`. `Bash` → command (exit code from `Exit code N`). `Edit/Write/MultiEdit/NotebookEdit` → fileEdit. Everything else → toolCall |
| Flags | interrupted: `[Request interrupted by user…`; compacted: `summary` / `isCompactSummary` |
| Native resume | `claude-vscode.editor.open(sessionId?, initialPrompt?, viewColumn?)`, checked in the bundled `extension.js`. New chat with a prompt: `(undefined, prompt)` |
| CLI | `claude --resume <id>`, `--fork-session`, `--continue` (`claude --help`) |
