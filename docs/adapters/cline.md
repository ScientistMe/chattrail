# Adapter: Cline / Roo Code / Kilo Code

**Status: [VERIFICARE]**. None of these tools is installed on the dev machine, so the adapter follows the documented format.

- `<UserData>/…/globalStorage/{saoudrizwan.claude-dev | rooveterinaryinc.roo-cline | kilocode.kilo-code}/tasks/<taskId>/api_conversation_history.json` + `ui_messages.json`
- Cline 4.x: `$CLINE_DIR` or `~/.cline/data/sessions/<id>/` (de-duplicated by id)
- `<task>` and `<environment_details>` wrappers are stripped. Commands come from `ui_messages` (`ask/say: command`)
- Resume: focus the sidebar and put the pack on the clipboard (verify which commands each extension exposes)
