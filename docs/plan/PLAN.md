# ChatTrail — Piano di sviluppo

Riferimento: [requisiti](../../Requirements/requisiti-estensione-ai-sessions.md) · Backlog vivo: [BACKLOG.md](BACKLOG.md)

## Decisioni chiave (dettagli in `docs/decisions/`)

| # | Decisione | Motivo |
|---|---|---|
| ADR-001 | Driver SQLite primario `node:sqlite` (Node 24 di VS Code 1.130, FTS5 + trigram verificati il 2026-12-11); fallback `sql.js` (WASM) | Nessun modulo nativo ⇒ **un solo VSIX universale**, niente build per piattaforma; `engines.vscode >= 1.101` |
| ADR-002 | Parsing asincrono a chunk con `setImmediate` (alternativa ammessa da TR-ARC-002) invece di worker thread nella v0.x | Semplicità di bundling; worker previsti per embedding (Fase 4b) |
| ADR-003 | Formati e comandi verificati sui dati reali della macchina di sviluppo (vedi `docs/adapters/*.md`) | Requisito 0.4 |
| ADR-004 | Scelte conservative dove il requisito è ambiguo (pruning archivio, redazione, ricette custom, autoSend ignorato) | Requisito 0.6 |

## Fasi e stato

| Fase | Contenuto | Stato |
|---|---|---|
| 0 Fondamenta | scaffolding, config, logger, i18n it/en, SqlDriver + migrazioni, build esbuild, test vitest, CI | ✅ |
| 1 Indicizzazione | adapter Claude Code, Codex, Copilot (json + jsonl op-log), Continue, Cline/Roo/Kilo; incrementale; archivio; watcher | ✅ (offset-incrementale e subagent in backlog) |
| 2 Sessioni + Reader | tree con gruppi/ordinamenti/filtri/paginazione, reader webview (CSP, progressivo, ricerca) | ✅ |
| 3 Organizzazione | tag, cartelle annidate, preferiti, pin, stato, descrizione, bookmark, annotazioni, link, turni nascosti, export/import metadati | ✅ |
| 4 Ricerca | FTS5 BM25 + operatori + regex; (4b) semantica | ✅ / 4b rimandata |
| 5 Resume | ricette dichiarative, native/CLI Claude+Codex, Copilot new chat, clipboard, Context Pack euristico con budget e redazione, resume da turno, multi-sessione | ✅ (verifica manuale con i tool reali: vedi checklist in RELEASE.md) |
| 6 (parziale) | Compattazione sessioni con `vscode.lm` + fallback euristico, continua dal riassunto, condivisione, archivio gzip | ✅ (v0.2.0) |
| 7–8 (parziale) | Dashboard d'uso, chat in sospeso, riepilogo, chat simili, storia AI dei file, libreria di prompt; resume nativo Copilot | ✅ (v0.3.0; resume delle sessioni agente da verificare) |
| 6–12 | resto LLM (titoli, tag, classificazione), libreria di snippet, export avanzati, MCP/REST/@chattrail, altri adapter, KB/sync | ⏳ dopo la v0.1 |

## Scope della prima release (v0.1.0 "preview")
Fasi 0–5 (senza ricerca semantica), sorgenti: Claude Code, Codex, Copilot Chat, Continue, Cline/Roo/Kilo.

## Rilascio
Vedi [RELEASE.md](../RELEASE.md). VSIX v0.1.0 generato e testato (566 KB, attivazione 135–169 ms nel VS Code reale). Servono dall'utente: publisher ID Marketplace + PAT Azure DevOps, token Open VSX, repo GitHub.
