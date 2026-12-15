# Adapter: OpenAI Codex (`codex`)

**Verified:** 2026-12-11 on rollouts written by cli 0.91 → 0.131.0-alpha.9 (`originator` codex_cli_rs / codex_vscode).

| | |
|---|---|
| Path | both `$CODEX_HOME` and `~/.codex` (when they exist) → `sessions/YYYY/MM/DD/rollout-*.jsonl` |
| Records | `session_meta` (id, cwd, git), `turn_context` (model, cwd), `event_msg` (`user_message`, `agent_message`, `agent_reasoning`, `token_count`, `turn_aborted`), `response_item` (`function_call`, `custom_tool_call` [apply_patch], `*_output`) |
| Mapping | user/agent messages → turns. `shell`/`exec_command` → command (exit code from `metadata.exit_code`). `apply_patch` → fileEdit |
| Native resume | **[VERIFICARE]** The Codex extension (`openai.chatgpt`) is not installed on the dev machine. The recipe `codex-ext` is a best guess and falls back to CLI automatically |
| CLI | `codex resume <id>` **[VERIFICARE]** (the local codex binary is broken on the dev machine) |
