# Adapter: GitHub Copilot Chat (`copilot`)

**Verified:** 2026-12-11 on VS Code 1.130 (Code + Insiders/VSCodium/Cursor/Windsurf user-data folders are scanned).

| | |
|---|---|
| Path | `<UserData>/<flavor>/User/workspaceStorage/<hash>/chatSessions/*.json(l)` and `globalStorage/emptyWindowChatSessions/` |
| `.json` | version 3: `requests[]` with `message.text`, `response[]` (markdown `value`, `toolInvocationSerialized`, `textEditGroup`, `inlineReference`), `timestamp`, `modelId`, `result.errorDetails`, `isCanceled` |
| `.jsonl` | operation log: `{kind:0,v}` initial state · `{kind:1,k,v}` set at path · `{kind:2,k,v[],i?}` append/splice · `{kind:3,k}` delete. It is replayed deterministically (`replayOperationLog`). VS Code compacts it into a single `kind:0` snapshot line, which for long agent sessions is several MB: it is read **without** the `maxLineLengthChars` cap (adapter v2; before, such sessions were dropped silently) |
| Workspace | `../workspace.json` (`folder` / `workspace`) |
| Native resume | **verified 2026-12-22** on VS Code 1.130, isolated profile, synthetic chat: `vscode.open` on `vscode-chat-session://local/<base64url(file name without extension)>`, then `workbench.action.chat.openInSidebar`. The chat loads only from the storage folder of the current workspace (or `emptyWindowChatSessions` in a window without folder), so ChatTrail opens the owning folder first. An unknown id opens an empty chat without an error, so the file is checked before. VS Code itself rewrites the chat file when it opens it; ChatTrail does not. `github.copilot-chat` is not needed to reopen. Not tested: sending a new message afterwards (no Copilot sign-in there). Code: `src/resume/vscodeChat.ts`. New chat via `workbench.action.chat.open({query:'#file:<pack> …', isPartialQuery:true})` |
| Agent-host sessions | `~/.copilot/session-state`: adapter [copilot-agent](copilot-agent.md) |
