# Adapter: GitHub Copilot CLI / agent host (`copilot-agent`)

**Verified:** 2026-12-15 on a user machine (Linux, VS Code with the Copilot CLI agent host, `producer: copilot-agent`), through the structure-only probe `scripts/probe-copilot-schema.mjs`: event types, field names and value types, never content. The fixture in `test/fixtures/copilot-agent` is synthetic and follows that structure.

Since late November 2026, Copilot chats in VS Code can run on the Copilot CLI agent host. Those sessions are **not** written to `workspaceStorage/*/chatSessions` any more (adapter `copilot`); they live here.

| | |
|---|---|
| Path | `~/.copilot/session-state/<sessionId>/` (override: `chattrail.sources.copilot-agent.path`). Dot folders such as `.session-operation-locks` are skipped |
| `workspace.yaml` | flat YAML: `id, cwd, git_root, repository, host_type, branch, client_name, last_client_name, name, user_named, summary_count, fork_count, created_at, updated_at`. `name` is the title (set by the user or by the agent's `rename_chat` tool) |
| `events.jsonl` | one event per line `{type, data, id, timestamp, parentId, agentId?}` |
| Used events | `session.start` (sessionId, startTime, selectedModel, context{cwd, gitRoot, repository, branch, headCommit}) · `session.resume` (context) · `session.model_change` (newModel) · `user.message` (`content`; `transformedContent` has injected context and is ignored) · `assistant.message` (content, reasoningText, model) · `tool.execution_start` (toolCallId, toolName, arguments) · `tool.execution_complete` (success, result.content, error.message, shellExecution.exitCode, fileEdits[{path, kind}]) · `session.usage_record` (usage.inputTokens/outputTokens: real token counts) |
| Ignored | `hook.*`, `system.message`, `model.*` (duplicates of the above with raw API payloads), `subagent.*`, `skill.*`, `session.usage_checkpoint`, `session.shutdown`, `external_tool.*` |
| Sub-agents | `user.message` with `data.parentAgentTaskId` / `source: agent-<id>` and `assistant.message` with `data.parentToolCallId` belong to a sub-agent task and are left out of the transcript |
| Turns | every `assistant.message` and tool result between two prompts is merged into one answer (R*n* answers P*n*) |
| Size | sessions reach tens of MB (hook events carry full tool results); lines over `maxLineLengthChars` are replaced by placeholders, which only affects those noisy events |
| Title | `workspace.yaml` `name` is the first prompt unless the chat was renamed. The short title VS Code shows is in VS Code's own state: `<User>/workspaceStorage/<hash>/state.vscdb`, table `ItemTable`, key `chat.ChatSessionStore.index`, JSON `entries["agent-host-copilotcli:/<sessionId>"].title` (verified 2026-12-15 on Linux, VS Code 1.147, with `scripts/probe-copilot-titles.mjs`, locations only). ChatTrail copies those databases to a temp folder, reads the copy and applies the title (`src/adapters/vscodeChatTitles.ts`, re-read at most every 30 s and only when a database changed). `agentSessions.model.cache` (`[].label`) holds it too; not used |
| Other data | `~/.copilot/session-store.db` (SQLite: sessions, turns, checkpoints, session_files, FTS `search_index`). Not used: the event log is the source of truth and the DB is another tool's file |
| Resume | `copilot --resume <sessionId>` in the session's `cwd`; new chat with context: `copilot -i "<instruction> @<pack>"`. From the Copilot CLI documentation — **not run on the dev machine** (no Copilot CLI there); recipe `copilot-cli` |
