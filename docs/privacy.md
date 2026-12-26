# Privacy

ChatTrail runs **100% locally**. It reads AI tool history files **read-only** and never writes to them (checked by a test that hashes the fixtures before and after indexing).

One exception, only after you confirm it each time: when you resume a chat that Claude Code deleted, ChatTrail can put its archived copy back in Claude's `projects` folder. It adds that one file and never overwrites an existing one.

Network calls: **none**, except through an AI model you choose for Compact Session, which ChatTrail reaches through VS Code after asking you. Future opt-in features (embedding model download, Notion, Gist, cloud LLM providers) will be listed here.

The dashboard, recap, unfinished chats, similar chats and file history are computed locally from the index. Copied recaps are redacted. When you resume a Copilot chat, VS Code opens it and may update its own file; ChatTrail does not write to it.

Saved prompts are stored with your tags and notes, in the database and its JSON mirror.

Data written by the extension: `cache.db`, `metadata.json`, `folders.json` (+ backups), `archive/` and `packs/` in the extension's global storage, or in `chattrail.sharedDataDir`. Secrets are redacted from Context Packs sent to another tool or to the clipboard.
