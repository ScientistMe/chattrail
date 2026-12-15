# Adapter: GitHub Copilot Chat (`copilot`)

**Verified:** 2026-12-11 on VS Code 1.130 (Code + Insiders/VSCodium/Cursor/Windsurf user-data folders are scanned).

| | |
|---|---|
| Path | `<UserData>/<flavor>/User/workspaceStorage/<hash>/chatSessions/*.json(l)` and `globalStorage/emptyWindowChatSessions/` |
| `.json` | version 3: `requests[]` with `message.text`, `response[]` (markdown `value`, `toolInvocationSerialized`, `textEditGroup`, `inlineReference`), `timestamp`, `modelId`, `result.errorDetails`, `isCanceled` |
| `.jsonl` | operation log: `{kind:0,v}` initial state · `{kind:1,k,v}` set at path · `{kind:2,k,v[],i?}` append/splice · `{kind:3,k}` delete. It is replayed deterministically (`replayOperationLog`). VS Code compacts it into a single `kind:0` snapshot line, which for long agent sessions is several MB: it is read **without** the `maxLineLengthChars` cap (adapter v2; before, such sessions were dropped silently) |
| Workspace | `../workspace.json` (`folder` / `workspace`) |
| Native resume | not available to third-party extensions (risk R3). New chat via `workbench.action.chat.open({query:'#file:<pack> …', isPartialQuery:true})` |
| Agent-host sessions | `~/.copilot/session-state` — backlog |
