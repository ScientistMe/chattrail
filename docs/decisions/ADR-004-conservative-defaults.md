# ADR-004 — Conservative choices made where the spec is ambiguous

**Date:** 2026-12-11 · **Status:** accepted · **Req:** §0.6

1. **Archive pruning** (FR-SES-082) only removes archived copies whose original file still exists: the only copy of a deleted session is never pruned automatically.
2. **Pending resume in a new window** is stored in `globalState` and expires after 2 minutes (FR-RES-004).
3. **Redaction** runs on every Context Pack sent to a different tool or to the clipboard (FR-RES-055). It does not run for native/CLI resume, which sends no content.
4. **Custom recipes** may only run a non-builtin binary after a modal confirmation that shows the full command line. The approval is stored per command line (FR-RES-023).
5. **`resume.autoSend`** is exposed but ignored: prompts are always left for the user to send (FR-RES-008).
