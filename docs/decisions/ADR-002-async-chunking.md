# ADR-002 — Async chunked parsing instead of worker threads (v0.x)

**Date:** 2026-12-11 · **Status:** accepted · **Req:** TR-ARC-002

TR-ARC-002 allows either worker threads or async chunking with `setImmediate`. Parsers yield every 2,000 lines and the indexer yields between files. Measured on real data on the dev machine: 5 Claude sessions/134 turns in 370 ms, activation 135 ms. Worker threads are planned for embeddings (Phase 4b), where CPU-bound work is heavier.
