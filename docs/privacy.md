# Privacy

ChatTrail runs **100% locally**. It reads AI tool history files **read-only** and never writes to them (checked by a test that hashes the fixtures before and after indexing).

Network calls: **none** in v0.1. Future opt-in features (embedding model download, Notion, Gist, cloud LLM providers) will be listed here.

Data written by the extension: `cache.db`, `metadata.json`, `folders.json` (+ backups), `archive/` and `packs/` in the extension's global storage, or in `chattrail.sharedDataDir`. Secrets are redacted from Context Packs sent to another tool or to the clipboard.
