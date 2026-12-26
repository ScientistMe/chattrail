# Specifica dei requisiti — Estensione VS Code "SessionVault" (nome provvisorio)

**Gestione, ricerca, organizzazione e ripresa (resume) delle sessioni di tutti gli assistenti AI/LLM configurati**

| Campo | Valore |
|---|---|
| Versione documento | 1.0 |
| Data | 11 dicembre 2026 |
| Destinatario | LLM / team di sviluppo incaricato di implementare l'estensione da zero |
| Stato | Baseline per lo sviluppo |
| Lingua del codice | TypeScript (strict) |
| Lingua UI | Inglese + Italiano (i18n obbligatoria fin dall'inizio) |

---

## 0. Istruzioni per chi implementa (leggere per prime)

0.1. Questo documento descrive **cosa** deve fare l'estensione (requisiti funzionali, `FR-*`) e **come** deve essere costruita (requisiti tecnici e non funzionali, `TR-*` / `NFR-*`). Ogni requisito ha un ID stabile: citalo nei commit, nei test e nei commenti del codice (`// FR-RES-012`).

0.2. Parole chiave (RFC 2119): **MUST** = obbligatorio; **SHOULD** = fortemente consigliato, deroga solo motivata; **MAY** = opzionale.

0.3. L'estensione si ispira per funzionalità a estensioni esistenti (es. ChatWizard, Threadly). **Non copiare codice, testi, icone o asset da progetti di terzi**: implementa tutto da zero. Alcuni di questi progetti hanno licenze che vietano la vendita (es. "MIT + Commons Clause"); questo progetto deve restare libero da vincoli di derivazione.

0.4. I formati di storage dei tool AI (Copilot, Claude Code, Cursor, Windsurf, Cline…) **non sono API pubbliche** e cambiano senza preavviso. I percorsi, le chiavi e gli ID di comando riportati qui sono il miglior punto di partenza noto, ma **MUST essere verificati sul tool installato** prima di implementare ciascun adapter. Ogni punto marcato **[VERIFICARE]** richiede un'indagine esplicita (ispezione dei file su disco, `package.json` dell'estensione target, `Developer: Show Running Extensions`, `Developer: Inspect Context Keys`, elenco comandi via `vscode.commands.getCommands(true)`).

0.5. Procedi **per fasi** (sezione 17). Ogni fase deve chiudersi con test verdi e criteri di accettazione soddisfatti prima di passare alla successiva. Non implementare funzioni "beta" prima che il nucleo (indicizzazione, lista sessioni, reader, ricerca, resume) sia stabile.

0.6. Quando un requisito è ambiguo, scegli l'interpretazione più conservativa per privacy e integrità dei dati, documenta la scelta in `docs/decisions/ADR-xxx.md` e prosegui.

---

## 1. Glossario

| Termine | Definizione |
|---|---|
| **Sorgente / Source** | Un tool AI che scrive cronologia chat su disco (Copilot Chat, Claude Code, Codex, Cline, Roo Code, Cursor, Windsurf, Aider, Continue, Amazon Q, Gemini Code Assist, Gemini CLI, Antigravity, Zed AI, Tabnine…). |
| **Adapter** | Modulo che sa scoprire, leggere, osservare e (se possibile) riprendere le sessioni di una sorgente. |
| **Sessione** | Una conversazione completa con un assistente AI, identificata da `source` + `sourceSessionId`. |
| **Turn / Turno** | Un singolo messaggio (prompt utente o risposta assistente). Etichette stabili `P1..Pn` (prompt) e `R1..Rn` (risposte). |
| **Evento agente** | Azione eseguita da un agente durante un turno: comando shell, modifica file, tool call, errore, step di piano. |
| **Metadati utente** | Dati aggiunti dall'utente (tag, cartelle, pin, stato, bookmark, annotazioni, link, titolo personalizzato, descrizione). Non vivono mai nei file della sorgente. |
| **Resume nativo** | Riapertura della *stessa* sessione nel tool originale, che continua a scrivere nello stesso file di cronologia. |
| **Resume via CLI** | Ripresa della stessa sessione lanciando la CLI del tool in un terminale integrato (es. `claude --resume <id>`). |
| **Resume per contesto (Context Handoff)** | Creazione di una *nuova* sessione (nello stesso tool o in un altro) pre-caricata con un "Context Pack" derivato dalla sessione originale. |
| **Context Pack** | Documento Markdown generato che riassume una sessione (sintesi, decisioni, file toccati, TODO aperti, ultimi N turni verbatim) entro un budget di token. |
| **Provider LLM** | Modello linguistico usato dall'estensione stessa per funzioni AI (riassunti, classificazione, merge, context pack). Ottenuto via API `vscode.lm` o provider esterni configurati. |
| **Archivio** | Copia locale gestita dall'estensione dei file sorgente, per sopravvivere alla cancellazione/pruning da parte del tool originale. |

---

## 2. Visione, obiettivi e non-obiettivi

### 2.1 Visione
Un unico "strato di memoria" dentro VS Code (e fork compatibili: Cursor, Windsurf, VSCodium) per **tutte** le conversazioni AI dello sviluppatore: le trova, le organizza come segnalibri (stile raindrop.io), le arricchisce con note, e soprattutto permette di **riprenderle** con un click — nel tool originale quando possibile, oppure trasferendo il contesto in qualunque altro assistente/LLM configurato.

### 2.2 Obiettivi (MUST)
- G1. Indicizzare automaticamente, in sola lettura, le sessioni di tutte le sorgenti supportate presenti sulla macchina, senza configurazione per le installazioni standard.
- G2. Ricerca full-text (con regex) e semantica su tutto lo storico, cross-tool e cross-workspace.
- G3. Organizzazione completa: tag, cartelle annidate, preferiti/pin, stato, bookmark, annotazioni, descrizioni, link tra sessioni.
- G4. **Resume universale**: per ogni sessione, offrire la miglior modalità di ripresa disponibile (nativa → CLI → handoff di contesto) verso qualsiasi tool/LLM configurato.
- G5. Riuso: libreria di prompt, libreria di blocchi di codice, export (Markdown, HTML, Obsidian, Notion).
- G6. Analitiche d'uso (token stimati, modelli, timeline).
- G7. Integrazione con altri agenti: server MCP locale, chat participant `@vault`, REST API opzionale.
- G8. 100% locale per default: nessuna chiamata di rete salvo funzioni esplicitamente opt-in.

### 2.3 Non-obiettivi
- NG1. Non è un client chat: non invia prompt ai modelli per conto proprio, tranne per le funzioni AI interne opt-in (sez. 10) e per avviare/riprendere una chat nel tool scelto dall'utente.
- NG2. Non modifica mai i file di cronologia delle sorgenti (vedi `NFR-SEC-001`).
- NG3. Non sincronizza con servizi cloud dei vendor (es. cronologia web di claude.ai o chatgpt.com) nella v1. MAY essere valutato in futuro tramite import di export ufficiali (sez. 9.19).

---

## 3. Utenti e scenari d'uso

### 3.1 Persona
- **Dev "multi-tool"**: usa Copilot nel lavoro, Claude Code per refactor grossi, Cursor in progetti personali; ha decine di sessioni al giorno.
- **Tech lead**: vuole report standup, decisioni tracciate, condivisione di sessioni con il team.
- **Dev in ambiente aziendale**: rete bloccata/proxy, policy restrittive, deve funzionare offline.

### 3.2 User story principali (con ID per tracciabilità)

| ID | Come… | voglio… | così che… |
|---|---|---|---|
| US-01 | dev | cercare "ECONNREFUSED 5432" in tutte le chat di tutti i tool | ritrovo la soluzione di due settimane fa |
| US-02 | dev | taggare una sessione `#auth #decisione` e filtrare per tag | ritrovo i temi ricorrenti |
| US-03 | dev | mettere sessioni in cartelle annidate (`Clienti/ACME/Login`) | organizzo per progetto |
| US-04 | dev | aggiungere una descrizione e note ai singoli messaggi | conservo il contesto e le correzioni |
| US-05 | dev | segnare preferiti e vederli in cima | accesso rapido |
| US-06 | dev | cliccare "Riprendi" su una sessione Claude Code | riapro *quella* conversazione e continuo |
| US-07 | dev | riprendere in Copilot una sessione nata in Claude Code | cambio tool senza perdere contesto |
| US-08 | dev | riprendere una sessione "dal turno P7" | scarto una strada sbagliata presa dopo |
| US-09 | dev | unire tre chat sullo stesso problema in un unico documento | ho una visione completa |
| US-10 | dev | vedere "4 sessioni hanno toccato questo file" nell'editor | recupero il ragionamento dietro al codice |
| US-11 | tech lead | generare un digest settimanale raggruppato per branch | preparo lo standup |
| US-12 | dev | che Claude Desktop/Copilot interroghino il mio storico via MCP | gli agenti usano le mie decisioni passate |
| US-13 | dev | esportare in Obsidian con frontmatter e tag | integro nella mia knowledge base |
| US-14 | dev | sapere quanti token/quali modelli ho usato questo mese | controllo costi |
| US-15 | dev | non perdere le chat quando un tool fa pulizia | archivio locale |

---

## 4. Sorgenti supportate e matrice delle capacità

### 4.1 Requisito generale
- **FR-SRC-001** (MUST) Ogni sorgente è implementata come adapter indipendente (sez. 6) attivabile/disattivabile da setting `vault.sources.<id>.enabled`.
- **FR-SRC-002** (MUST) Ogni adapter dichiara una **matrice di capacità** a runtime (`AdapterCapabilities`, sez. 6.1) usata dalla UI per mostrare/nascondere azioni.
- **FR-SRC-003** (MUST) Se una sorgente non è installata/non ha dati, l'adapter si disattiva silenziosamente (log a livello DEBUG), senza notifiche.
- **FR-SRC-004** (SHOULD) Ogni percorso di default MUST essere sovrascrivibile da setting (`vault.sources.<id>.path`), utile per installazioni portabili, Insiders, WSL, container.
- **FR-SRC-005** (MUST) Supporto sia di VS Code Stable sia Insiders (percorsi `Code` e `Code - Insiders`), e dei fork (Cursor, Windsurf, VSCodium) dove applicabile.

### 4.2 Matrice (stato atteso; ogni cella con resume MUST essere verificata — [VERIFICARE])

Legenda percorsi: `%APPDATA%` (Windows), `~/Library/Application Support` (macOS), `~/.config` (Linux) indicati come `<UserData>`.

| Sorgente | Dove legge (default noto) | Formato | Live update | Resume nativo | Resume CLI | Handoff contesto |
|---|---|---|---|---|---|---|
| **GitHub Copilot Chat (legacy)** | `<UserData>/Code/User/workspaceStorage/<hash>/chatSessions/*.json(l)` + `state.vscdb` per metadati workspace | JSON/JSONL (log di operazioni append-only da "riprodurre") | Sì (FS watcher) | [VERIFICARE] comando di apertura sessione chat di VS Code | No | Sì |
| **GitHub Copilot Chat (agent-host, VS Code recenti)** | `<COPILOT_HOME o ~/.copilot>/session-state/<id>/` con `workspace.yaml` + `events.jsonl` | YAML + JSONL eventi | Sì | [VERIFICARE] (le "Sessions" della finestra Agents) | [VERIFICARE] Copilot CLI | Sì |
| **Claude Code** (CLI + estensione VS Code) | `~/.claude/projects/<slug-progetto>/*.jsonl` | JSONL, una riga per evento/messaggio, con `sessionId`, `uuid`, `parentUuid`, `type`, `message`, `timestamp`, voci di summary/compaction | Sì | Sì: comando dell'estensione Claude (noto: `claude-vscode.editor.open` con session ID) [VERIFICARE firma] | Sì: `claude --resume <sessionId>` (e `claude --continue` per l'ultima) | Sì |
| **OpenAI Codex** (CLI + estensione) | `~/.codex/sessions/**/rollout-*.jsonl` | JSONL "rollout" (eventi `event_msg`, `response_item`…) | Sì | Sì: schema URI `openai-codex:` aperto con `vscode.openWith` [VERIFICARE] | Sì: `codex resume <id>` [VERIFICARE] | Sì |
| **Cline (legacy)** | `<UserData>/Code/User/globalStorage/saoudrizwan.claude-dev/tasks/<taskId>/` (`api_conversation_history.json`, `ui_messages.json`) | JSON | Sì | [VERIFICARE] comando "open task from history" di Cline | No | Sì |
| **Cline 4.x** | `~/.cline/data/sessions/<id>/` (`<id>.json` + `<id>.messages.json`); override `CLINE_DATA_DIR`/`CLINE_DIR` | JSON | Sì | [VERIFICARE] | [VERIFICARE] Cline CLI | Sì |
| **Roo Code** | `<UserData>/Code/User/globalStorage/rooveterinaryinc.roo-cline/tasks/<taskId>/` | JSON (compatibile Cline) | Sì | [VERIFICARE] | No | Sì |
| **Kilo Code** e altri fork Cline | globalStorage dell'estensione, `tasks/` | JSON | Sì | [VERIFICARE] | No | Sì |
| **Cursor** | `<UserData>/Cursor/User/workspaceStorage/<hash>/state.vscdb` (chiave `composer.composerData`) + `globalStorage/state.vscdb` (tabella `cursorDiskKV`, chiavi `composerData:*`, `bubbleId:*`) | SQLite + JSON | Polling (DB SQLite) | Solo se l'estensione gira *dentro* Cursor [VERIFICARE] | [VERIFICARE] `cursor-agent` CLI | Sì |
| **Windsurf (Cascade)** | `<UserData>/Windsurf/User/workspaceStorage/<hash>/state.vscdb` (chiave `cascade.sessionData`) | SQLite + JSON (eventualmente protobuf) | Polling | Solo dentro Windsurf [VERIFICARE] | No | Sì |
| **Aider** | `.aider.chat.history.md` nelle root di progetto (+ `.aider.conf.yml` per il modello) | Markdown | Sì | No | Sì: `aider --restore-chat-history` nella cartella di progetto | Sì |
| **Continue.dev** | `~/.continue/sessions/*.json` (+ `sessions.json` indice) | JSON | Sì | [VERIFICARE] | No | Sì |
| **Amazon Q Developer** | `~/.aws/amazonq/` e varianti per piattaforma [VERIFICARE] | JSON | Sì | No | [VERIFICARE] `q chat --resume` | Sì |
| **Gemini Code Assist** | `globalStorage` dell'estensione Google [VERIFICARE] | JSON | Sì | No | No | Sì |
| **Gemini CLI** | `~/.gemini/tmp/<project-hash>/` (chat salvate/checkpoint) [VERIFICARE] | JSON | Sì | No | [VERIFICARE] `/chat resume <tag>` | Sì |
| **Google Antigravity** | `~/.gemini/antigravity/brain/<uuid>/…` (log step; risposte potenzialmente cifrate/protobuf) | JSONL / protobuf | Sì | No | No | Sì (solo prompt se le risposte non sono leggibili) |
| **Zed AI** | directory dati di Zed (conversations/threads) [VERIFICARE] | JSON/SQLite | Sì | No | No | Sì |
| **Tabnine Chat** | globalStorage dell'estensione Tabnine [VERIFICARE] | JSON | Sì | No | No | Sì |
| **Import manuale** (sez. 9.19) | file scelti dall'utente: export ufficiali ChatGPT/Claude.ai (`conversations.json`), Markdown | JSON/MD | No | No | No | Sì |

- **FR-SRC-010** (MUST) La sorgente "Import manuale" permette di portare nel vault conversazioni da LLM non integrati (ChatGPT web, Claude.ai web, Gemini web, LM Studio, Open WebUI…) tramite i loro export ufficiali o file Markdown/JSON generici con un mapper configurabile.
- **FR-SRC-011** (SHOULD) Architettura aperta: un'API pubblica di estensione (`vault.registerAdapter`) consente a terze parti di aggiungere adapter (sez. 6.4).

---

## 5. Architettura

### 5.1 Vista d'insieme

```
┌──────────────────────────── VS Code Extension Host ─────────────────────────────┐
│                                                                                  │
│  ┌───────────── UI Layer ─────────────┐   ┌──────── Integration Layer ────────┐  │
│  │ TreeViews (Sessions, Prompts, Code,│   │ Chat Participant @vault           │  │
│  │  Commands, KB, Model Usage)        │   │ MCP Server (localhost, token)     │  │
│  │ Webviews (Reader, Analytics,       │   │ REST API (opt-in)                 │  │
│  │  Timeline, KB dashboard, Resume)   │   │ Public Extension API              │  │
│  │ StatusBar, CodeLens, QuickPicks    │   └───────────────┬───────────────────┘  │
│  └──────────────┬─────────────────────┘                   │                      │
│                 │            Command Bus / Services        │                      │
│  ┌──────────────▼──────────────────────────────────────────▼───────────────────┐ │
│  │ SessionService · SearchService · MetadataService · ResumeService ·          │ │
│  │ ExportService · AnalyticsService · LlmService · ClassificationService ·     │ │
│  │ ArchiveService · LogEventService · SyncService                              │ │
│  └──────────────┬───────────────────────────────┬──────────────────────────────┘ │
│                 │                               │                                │
│  ┌──────────────▼─────────────┐   ┌─────────────▼──────────────┐                 │
│  │ Indexer (orchestratore)    │   │ Storage                     │                 │
│  │  - AdapterRegistry         │   │  - cache.db (SQLite+FTS5)   │                 │
│  │  - FileWatchers / Pollers  │   │  - log-events.db            │                 │
│  │  - Parse queue (p-queue)   │   │  - metadata.json (sidecar)  │                 │
│  │  - Worker threads          │   │  - folders.json             │                 │
│  └──────────────┬─────────────┘   │  - archive/                 │                 │
│                 │                 │  - embeddings.db / vectors  │                 │
│  ┌──────────────▼─────────────┐   └─────────────────────────────┘                 │
│  │ Adapters (uno per sorgente)│                                                   │
│  └──────────────┬─────────────┘                                                   │
└─────────────────┼────────────────────────────────────────────────────────────────┘
                  │ lettura read-only
     ~/.claude  ~/.codex  workspaceStorage  state.vscdb  ~/.continue  …
```

### 5.2 Principi architetturali
- **TR-ARC-001** (MUST) Separazione netta: *adapter* (I/O specifico sorgente) → *modello normalizzato* (sez. 7) → *servizi* → *UI*. Nessun componente UI legge file di sorgenti.
- **TR-ARC-002** (MUST) Tutte le operazioni pesanti (parsing di file > 1 MB, embedding, FTS rebuild, lettura di SQLite di Cursor/Windsurf) avvengono in **worker thread** (`node:worker_threads`) o in modo asincrono a chunk con `setImmediate` per non bloccare l'extension host (budget: nessun task sincrono > 50 ms sul thread principale).
- **TR-ARC-003** (MUST) Dependency injection semplice (container manuale o `tsyringe`) per testabilità: ogni servizio ha un'interfaccia e un'implementazione.
- **TR-ARC-004** (MUST) Event bus interno tipizzato (`SessionIndexed`, `SessionRemoved`, `MetadataChanged`, `IndexReady`, `ResumeCompleted`…) basato su `vscode.EventEmitter`.
- **TR-ARC-005** (MUST) Attivazione lazy: `activationEvents: ["onStartupFinished"]` + eventi su view/comandi. L'attivazione MUST completare in < 300 ms; l'indicizzazione parte dopo, in background.
- **TR-ARC-006** (SHOULD) Supporto Remote (SSH/WSL/Dev Containers): l'estensione è di tipo `"extensionKind": ["workspace", "ui"]` [VERIFICARE la scelta migliore]; i dati dei tool AI possono stare sul lato UI (es. Copilot) o sul lato remoto (es. Claude Code eseguito nel container). Documentare il comportamento e permettere di configurare percorsi aggiuntivi.

### 5.3 Stack tecnologico

| Ambito | Scelta | Note |
|---|---|---|
| Linguaggio | TypeScript 5.x, `strict: true`, `noUncheckedIndexedAccess: true` | |
| Bundler | esbuild (bundle unico `dist/extension.js` + `dist/worker.js` + bundle webview) | tree-shaking, sourcemap |
| Target engine | `"engines": { "vscode": "^1.95.0" }` minimo [VERIFICARE in base alle API usate: `vscode.lm`, chat participant, `vscode.lm.registerTool`] | Feature detection per API più recenti |
| SQLite | `better-sqlite3` (modulo nativo, build prebuilt per ogni piattaforma/arch e ABI di Electron) **oppure** `node:sqlite` se disponibile nel Node di Electron [VERIFICARE]; fallback `sql.js` (WASM) compilato con FTS5 | Astrarre dietro `SqlDriver` (sez. 8.1) |
| Ricerca full-text | SQLite FTS5 (tokenizer `unicode61 remove_diacritics 2` + tabella trigram per substring/regex prefiltro) | |
| Embedding locali | `@huggingface/transformers` (transformers.js) + ONNX Runtime, modello `Xenova/all-MiniLM-L6-v2` (~22–25 MB, 384 dim) | download verificato SHA-256, poi offline |
| Vector search | Brute-force cosine su Float32Array in worker (fino a ~50k chunk) ; opzionale `sqlite-vec` se il driver lo supporta | |
| Webview UI | Vanilla TS + Lit **oppure** Preact, CSS con variabili tema VS Code (`--vscode-*`) ; `@vscode/codicons` | Niente framework pesanti |
| Grafici | Chart.js (bundle locale, niente CDN) | CSP restrittiva |
| Markdown | `markdown-it` + `highlight.js` o `shiki` (bundle locale) + sanitizzazione `DOMPurify` | |
| YAML | `yaml` | Copilot agent-host |
| Protobuf (Antigravity/Windsurf) | parser wire-format minimale custom o `protobufjs` | solo stringhe |
| MCP | `@modelcontextprotocol/sdk` (transport Streamable HTTP + SSE legacy) | bind 127.0.0.1 |
| HTTP | `node:http` (REST API), `undici` per chiamate opt-in (Notion, Gist) | rispetta proxy |
| Concorrenza | `p-queue` | limiti configurabili |
| Validazione | `zod` per input MCP/REST/config import | |
| Test | Vitest (unit), `@vscode/test-electron` + `@vscode/test-cli` (integration), Playwright (webview, opzionale) | |
| Lint/format | ESLint + Prettier, `husky` + `lint-staged` | |
| i18n | `vscode.l10n` + `package.nls.json` / `package.nls.it.json` + `l10n/bundle.l10n.it.json` | |

### 5.4 Struttura del repository

```
/
├─ package.json                 # contributes: views, commands, menus, settings, chatParticipants, languageModelTools
├─ package.nls.json / package.nls.it.json
├─ l10n/
├─ src/
│  ├─ extension.ts              # activate/deactivate, wiring DI
│  ├─ core/
│  │  ├─ model/                 # tipi normalizzati (sez. 7)
│  │  ├─ events.ts
│  │  ├─ config.ts              # accesso tipizzato ai setting
│  │  ├─ logger.ts
│  │  └─ paths.ts               # risoluzione percorsi per OS/flavor
│  ├─ adapters/
│  │  ├─ adapter.ts             # interfacce SourceAdapter, ResumeProvider
│  │  ├─ registry.ts
│  │  ├─ copilot/ claude/ codex/ cline/ roo/ cursor/ windsurf/ aider/
│  │  ├─ continue/ amazonq/ gemini-ca/ gemini-cli/ antigravity/ zed/ tabnine/ import/
│  ├─ indexer/                  # orchestrazione, watcher, coda, worker bridge
│  ├─ storage/                  # SqlDriver, migrazioni, repository
│  ├─ services/                 # session, search, metadata, resume, export, analytics, llm, …
│  ├─ resume/                   # strategie di resume + context pack builder
│  ├─ llm/                      # LlmService, provider vscode.lm, provider esterni
│  ├─ integrations/             # mcp/, rest/, chatParticipant/, notion/, obsidian/, gist/
│  ├─ ui/
│  │  ├─ trees/                 # TreeDataProvider
│  │  ├─ webviews/              # host-side controller
│  │  ├─ statusbar/ codelens/ quickpicks/
│  └─ workers/                  # entry worker thread
├─ webview-src/                 # codice frontend webview (bundle separato)
├─ test/
│  ├─ fixtures/<source>/        # file di sessione anonimizzati per ogni sorgente e versione formato
│  ├─ unit/ integration/
├─ scripts/                     # build per-piattaforma, download modello, generazione fixture
└─ docs/ (user-guide.md, decisions/, adapters/<source>.md)
```

---

## 6. Framework degli adapter

### 6.1 Interfacce (contratto vincolante)

```ts
export type SourceId =
  | 'copilot' | 'copilot-agent' | 'claude' | 'codex' | 'cline' | 'roo' | 'kilo'
  | 'cursor' | 'windsurf' | 'aider' | 'continue' | 'amazonq' | 'gemini-ca'
  | 'gemini-cli' | 'antigravity' | 'zed' | 'tabnine' | 'import'
  | `ext:${string}`;                       // adapter di terze parti

export interface AdapterCapabilities {
  liveUpdates: 'watch' | 'poll' | 'none';
  readsAssistantText: boolean;             // false es. Antigravity cifrato
  readsToolEvents: boolean;                // comandi, diff, tool call
  exitCodes: boolean;
  tokenUsage: 'exact' | 'estimated' | 'none';
  resume: {
    native: ResumeAvailability;            // riapre la stessa sessione nel tool
    cli: ResumeAvailability;               // riprende via terminale
    newChatWithContext: ResumeAvailability;// apre nuova chat del tool pre-caricata
  };
  canFork: boolean;                        // il tool supporta fork nativo da un turno
}

export type ResumeAvailability =
  | { available: true; requires?: string[] }       // es. ['extension:anthropic.claude-code']
  | { available: false; reason: string };

export interface DiscoveredFile {
  uri: vscode.Uri;            // o path assoluto per file fuori workspace
  mtimeMs: number;
  size: number;
  sourceKey: string;          // chiave stabile per lo stato di parsing (es. path o path#dbKey)
}

export interface SourceAdapter {
  readonly id: SourceId;
  readonly displayName: string;
  readonly icon: vscode.ThemeIcon | { light: vscode.Uri; dark: vscode.Uri };

  isEnabled(cfg: VaultConfig): boolean;
  detect(): Promise<DetectionResult>;              // installato? percorsi trovati? versione formato?
  capabilities(): Promise<AdapterCapabilities>;    // dinamiche (dipendono da estensioni installate)

  discover(signal: AbortSignal): AsyncIterable<DiscoveredFile>;
  parse(file: DiscoveredFile, prev: ParseState | undefined, signal: AbortSignal)
    : Promise<ParseResult>;                        // incrementale quando possibile
  watch(onChange: (f: DiscoveredFile, kind: 'created'|'changed'|'deleted') => void)
    : vscode.Disposable;

  resumeProviders(): ResumeProvider[];             // sez. 9.3
}

export interface ParseResult {
  sessions: NormalizedSession[];                   // un file può contenere 0..n sessioni
  logEvents: AgentLogEvent[];
  warnings: ParseWarning[];
  nextState: ParseState;                           // offset byte/ultima riga/hash per incrementale
}
```

### 6.2 Requisiti comuni agli adapter
- **TR-ADP-001** (MUST) Accesso **read-only**: file aperti in sola lettura; database SQLite aperti con `readonly: true, fileMustExist: true`. Se il DB è bloccato (`SQLITE_BUSY`) MUST copiare il file (+ `-wal`, `-shm`) in una cartella temporanea e leggere la copia.
- **TR-ADP-002** (MUST) **Parsing incrementale** per formati append-only (JSONL): memorizzare offset in byte e hash dell'ultima riga; ri-parsare da capo solo se il file è stato troncato/riscritto (dimensione < offset o hash diverso).
- **TR-ADP-003** (MUST) **Tolleranza agli errori**: una riga/record malformato produce un `ParseWarning` (con file, riga, motivo) e non interrompe il parsing. Righe più lunghe di `vault.maxLineLengthChars` (default 1.000.000) sono sostituite da un placeholder.
- **TR-ADP-004** (MUST) **Versioning dei formati**: ogni adapter riconosce la versione del formato (campi presenti, `version` nei file, versione dell'estensione sorgente) e usa un parser specifico per versione. Formato sconosciuto ⇒ parsing "best effort" + warning + telemetria locale.
- **TR-ADP-005** (MUST) Normalizzazione di: ruoli, timestamp (ISO 8601 UTC), modello (`modelId` grezzo + `modelDisplayName` normalizzato, es. `claude-sonnet-4-6` → "Claude Sonnet 4.6"), workspace (path assoluto normalizzato, case-insensitive su Windows), branch git se disponibile.
- **TR-ADP-006** (MUST) Sessioni vuote o placeholder (0 messaggi, data epoch 1970) sono scartate.
- **TR-ADP-007** (MUST) Rilevamento sessioni **compattate** (es. voce di summary di Claude Code dopo compaction) ⇒ flag `isCompacted` + conservazione del summary.
- **TR-ADP-008** (MUST) Rilevamento sessioni **interrotte** (risposta troncata/cancellata) ⇒ flag `isInterrupted`.
- **TR-ADP-009** (SHOULD) Debounce degli eventi di watch (default 750 ms) e coalescenza per file.
- **TR-ADP-010** (MUST) Ogni adapter ha fixture di test reali anonimizzate per ogni versione di formato supportata e un documento `docs/adapters/<id>.md` che descrive percorsi, schema, mappature e comandi di resume verificati, con data di verifica e versione del tool.

### 6.3 Note specifiche per adapter (punti di partenza, tutti [VERIFICARE])

**Copilot (legacy workspaceStorage)**
- Ogni sessione è un log di operazioni che va "riprodotto" per ricostruire lo stato (richieste, risposte a parti, `toolInvocationSerialized`, `textEditGroup`, notifiche terminale con exit code). Implementare un *replayer* deterministico con test di regressione su sessioni lunghe (centinaia di messaggi).
- Il workspace associato si ricava da `workspace.json` nella cartella `<hash>` e/o da `state.vscdb`.

**Copilot (agent-host / session-state)**
- `workspace.yaml` contiene titolo, `cwd`, info git; `events.jsonl` il transcript con eventi `tool.execution_start` / `tool.execution_complete`.
- Lo storage è globale per macchina: la vista Sessions di default filtra per `cwd` ∈ cartelle aperte (setting `vault.scope`: `workspace` | `all`).

**Claude Code**
- `~/.claude/projects/<slug>/` dove lo slug deriva dal path del progetto. Una sessione = un file `<sessionId>.jsonl`. Gestire catene `parentUuid` (rami/fork, sidechain dei subagent), messaggi `tool_use`/`tool_result`, blocchi `thinking`, voci `summary`. I subagent (`isSidechain`) SHOULD essere mostrati come sotto-thread collassabili.
- Rispettare la variabile d'ambiente che sposta la config dir di Claude (es. `CLAUDE_CONFIG_DIR`) [VERIFICARE].

**Codex**
- File `rollout-*.jsonl` sotto `~/.codex/sessions/AAAA/MM/GG/`. Gli eventi `event_msg` con messaggi user/assistant vanno mostrati come normali bolle di chat; `response_item` con function call come eventi agente.

**Cline / Roo / Kilo**
- `api_conversation_history.json` (formato messaggi API) + `ui_messages.json` (eventi UI: `say:'command'`, `command_output`, `editedExistingFile` con diff SEARCH/REPLACE, `error`, `task_progress`). Modello e workspace da `ui_messages.json`/metadati task.
- Cline 4.x: indicizzare sia `~/.cline/data/sessions/` sia le vecchie cartelle `tasks/` lasciate dopo l'upgrade, de-duplicando per ID.

**Cursor / Windsurf**
- Lettura di SQLite privati; schema instabile ⇒ adapter con "schema probes" all'avvio che verificano la presenza delle chiavi attese e degradano con warning chiaro nella vista ("Formato Cursor non riconosciuto: aggiorna l'estensione").
- Polling con controllo `mtime` del DB e del file `-wal` (default ogni 30 s, configurabile).

**Aider**
- Nessuna cartella centrale: scansione delle cartelle del workspace + `vault.sources.aider.searchRoots` fino a `searchDepth` (default 3). Parsing Markdown: prompt `#### `, comandi `> !cmd`, `/run`, `/test`, `/lint`, "Applied edit to …", blocchi ` ```diff `.

**Antigravity**
- Se le risposte non sono leggibili, indicizzare solo i prompt e mostrare un banner informativo nel reader.

**Import manuale**
- Wizard: scelta file/cartella → riconoscimento automatico del formato (export ChatGPT `conversations.json`, export Claude.ai, Markdown con intestazioni di ruolo, JSON generico) → anteprima → mappatura campi (per JSON generico, via JSONPath) → import nel vault (copiati in `archive/import/`, sorgente `import`, `provider` = nome scelto dall'utente).

### 6.4 API pubblica per adapter esterni
- **FR-API-001** (SHOULD) `activate()` restituisce un oggetto API versionato: `{ apiVersion: 1, registerAdapter(adapter): Disposable, getSession(id), search(query), onDidIndexSession }`.
- **FR-API-002** (SHOULD) Gli adapter esterni girano con le stesse garanzie (read-only dichiarato, timeout di parsing, isolamento errori).

---

## 7. Modello dati normalizzato

```ts
export interface NormalizedSession {
  id: string;                    // `${source}:${sourceSessionId}` — stabile
  source: SourceId;
  sourceSessionId: string;
  sourceFile: string;            // path del file principale
  title: string;                 // dal tool o generato
  customTitle?: string;          // impostato dall'utente (metadati)
  createdAt: string;             // ISO
  updatedAt: string;             // timestamp ultimo turno
  workspace?: { path: string; name: string };
  git?: { branch?: string; commit?: string; remote?: string };
  models: string[];              // modelli usati (normalizzati)
  turns: Turn[];
  stats: {
    promptCount: number; responseCount: number;
    tokensIn?: number; tokensOut?: number; tokensEstimated: boolean;
    fileSizeBytes: number; durationMs?: number;
  };
  flags: {
    isCompacted: boolean; isInterrupted: boolean; isArchivedOnly: boolean;
    hasWarnings: boolean; promptsOnly: boolean;
  };
  parent?: { sessionId: string; fromTurn?: string };   // fork / subagent / resume per contesto
  raw?: unknown;                 // mai persistito in cache; solo debug
}

export interface Turn {
  index: number;                 // posizione assoluta, stabile
  label: string;                 // 'P3' | 'R3'
  role: 'user' | 'assistant' | 'system' | 'tool';
  timestamp?: string;
  model?: string;
  parts: TurnPart[];
  sourceTurnId?: string;         // uuid nel file originale (serve per fork/resume da turno)
}

export type TurnPart =
  | { kind: 'text'; text: string }
  | { kind: 'code'; language?: string; code: string; filePath?: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'toolCall'; tool: string; target?: string; input?: unknown; output?: string; success?: boolean }
  | { kind: 'command'; command: string; cwd?: string; shell?: string; exitCode?: number; outputSummary?: string }
  | { kind: 'fileEdit'; path: string; op: 'create'|'edit'|'delete'|'move'|'rename'; diff?: string; newPath?: string }
  | { kind: 'attachment'; name: string; mime?: string; path?: string }
  | { kind: 'error'; message: string; stack?: string };

export interface AgentLogEvent {
  id: string; sessionId: string; turnIndex: number; timestamp?: string;
  kind: 'command' | 'fileOp' | 'diff' | 'toolCall' | 'error' | 'planStep';
  derived: boolean;              // true se ricostruito (es. comandi proposti ma non eseguiti)
  payload: Record<string, unknown>;
}

export interface SessionMetadata {          // di proprietà dell'utente
  sessionId: string;
  customTitle?: string;
  description?: string;                     // testo Markdown libero (US-04)
  tags: string[];                           // normalizzati lowercase, senza '#'
  folderIds: string[];                      // una sessione può stare in più cartelle (SHOULD; default 1)
  pinned: boolean; pinOrder?: number;
  favorite: boolean;                        // stella (distinta dal pin: preferito ≠ in cima)
  status: 'open' | 'resolved' | 'revisit';
  color?: string;                           // etichetta colore (8 colori tema-aware)
  bookmarks: { turnIndex: number; note?: string; createdAt: string }[];
  annotations: { id: string; turnIndex: number; text: string; createdAt: string; updatedAt: string }[];
  links: { sessionId: string; note?: string }[];   // bidirezionali (scritti su entrambi)
  removedTurns: number[];                   // turni nascosti dall'utente (non cancellati alla fonte)
  summary?: { text: string; generatedBy: string; at: string };
  entities?: Entity[];
  manualOrder?: number;                     // drag-and-drop
  lastResumedAt?: string; resumeHistory: ResumeRecord[];
  updatedAt: string;
}

export interface Folder {
  id: string; name: string; parentId?: string; color?: string; icon?: string;
  order: number; createdAt: string; kind: 'user' | 'auto';
  smart?: SmartFolderQuery;                 // cartella "intelligente" = filtro salvato (SHOULD)
}
```

- **TR-DM-001** (MUST) I metadati utente sono separati dai dati derivati: la cache sessioni è ricostruibile; i metadati **no** e devono essere protetti (scrittura atomica: file temporaneo + `rename`, backup rotanti ultimi 10, schema versionato con migrazioni).
- **TR-DM-002** (MUST) Le etichette `P#/R#` restano stabili anche quando l'utente nasconde dei turni.
- **TR-DM-003** (MUST) Se una sessione viene "re-identificata" (es. il tool cambia ID dopo un upgrade), un meccanismo di riconciliazione (hash del primo prompt + createdAt + workspace) MUST ricollegare i metadati esistenti, chiedendo conferma all'utente in caso di ambiguità.

---

## 8. Storage, indicizzazione e cache

### 8.1 Driver SQLite
- **TR-DB-001** (MUST) Interfaccia `SqlDriver { exec, prepare, transaction, close }` con implementazioni `BetterSqliteDriver`, `NodeSqliteDriver` (se disponibile), `SqlJsDriver` (fallback WASM, persistenza su file con flush periodico). Scelta automatica all'avvio con log del driver attivo.
- **TR-DB-002** (MUST) Se nessun driver nativo è caricabile (host esotici), l'estensione funziona con `sql.js`; le funzioni che richiedono scrittura persistente frequente (rimozione turni, log events) degradano con messaggio esplicito.
- **TR-DB-003** (MUST) `PRAGMA journal_mode=WAL; synchronous=NORMAL; foreign_keys=ON;` sul DB proprio.
- **TR-DB-004** (MUST) Migrazioni numerate (`migrations/0001_init.sql` …) con tabella `schema_version`; downgrade non supportato ⇒ se lo schema è più nuovo della build, aprire in sola lettura e avvisare.

### 8.2 Posizione dei dati
- **TR-DB-010** (MUST) Default: `context.globalStorageUri`. Setting `vault.sharedDataDir` per condividere cache, metadati, archivio e log tra VS Code/Cursor/Windsurf sulla stessa macchina (default suggerito quando attivato: `%LOCALAPPDATA%\SessionVault`, `~/Library/Application Support/SessionVault`, `~/.local/share/sessionvault`).
- **TR-DB-011** (MUST) Accesso concorrente da più finestre/IDE: lock cooperativo (file `.lock` con PID + heartbeat) per il ruolo di "indexer leader"; le altre finestre leggono e ricevono aggiornamenti via polling leggero di `data_version`. Le scritture di metadati usano transazioni SQLite o merge a livello di record per evitare la perdita di modifiche (last-write-wins per campo, con `updatedAt`).

### 8.3 Schema (bozza, da raffinare)

```sql
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, source_session_id TEXT NOT NULL,
  source_file TEXT NOT NULL, title TEXT, created_at TEXT, updated_at TEXT,
  workspace_path TEXT, workspace_name TEXT, git_branch TEXT, git_commit TEXT,
  models TEXT,                      -- JSON array
  prompt_count INT, response_count INT, tokens_in INT, tokens_out INT, tokens_estimated INT,
  file_size INT, flags INT,         -- bitmask
  parent_session_id TEXT, parent_turn TEXT,
  content_hash TEXT, indexed_at TEXT
);
CREATE INDEX ix_sessions_updated ON sessions(updated_at DESC);
CREATE INDEX ix_sessions_ws ON sessions(workspace_path);
CREATE INDEX ix_sessions_source ON sessions(source);

CREATE TABLE turns (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  idx INT NOT NULL, label TEXT NOT NULL, role TEXT NOT NULL, ts TEXT, model TEXT,
  text TEXT,                        -- testo concatenato "pulito" per FTS
  parts TEXT NOT NULL,              -- JSON TurnPart[] (compresso se > 64 KB)
  source_turn_id TEXT,
  PRIMARY KEY (session_id, idx)
);

CREATE VIRTUAL TABLE turns_fts USING fts5(
  text, content='turns', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE turns_tri USING fts5(text, content='turns', content_rowid='rowid', tokenize='trigram');

CREATE TABLE code_blocks (
  id INTEGER PRIMARY KEY, session_id TEXT, turn_idx INT, language TEXT,
  code TEXT, code_hash TEXT, role TEXT, created_at TEXT
);
CREATE TABLE prompts (
  hash TEXT PRIMARY KEY, normalized TEXT, sample TEXT, count INT,
  first_seen TEXT, last_seen TEXT, cluster_id INT
);
CREATE TABLE prompt_occurrences (hash TEXT, session_id TEXT, turn_idx INT);

CREATE TABLE parse_state (source_key TEXT PRIMARY KEY, mtime INT, size INT, offset INT, tail_hash TEXT, adapter_version TEXT);
CREATE TABLE removed_turns (session_id TEXT, idx INT, removed_at TEXT, PRIMARY KEY(session_id, idx));
CREATE TABLE embeddings (session_id TEXT, chunk INT, turn_from INT, turn_to INT, vector BLOB, model TEXT, PRIMARY KEY(session_id, chunk));
CREATE TABLE entities (session_id TEXT, type TEXT, value TEXT, turn_idx INT);
CREATE TABLE warnings (session_id TEXT, source_key TEXT, line INT, message TEXT);
-- metadati utente: tabelle dedicate (metadata, tags, session_tags, folders, session_folders,
-- bookmarks, annotations, links, resume_history) + export JSON speculare (metadata.json) per portabilità
```

- **TR-DB-020** (MUST) Metadati utente salvati in SQLite **e** esportati automaticamente in `metadata.json` / `folders.json` (debounced, atomici) come backup leggibile e portabile; all'avvio, se il DB è assente/corrotto, ricostruzione dai JSON.
- **TR-DB-021** (MUST) Log degli eventi agente in DB separato (`log-events.db`) per non gonfiare la cache principale.

### 8.4 Pipeline di indicizzazione
1. **Startup**: carica dalla cache (vista disponibile < 1 s anche con 10.000 sessioni).
2. **Discovery** per adapter abilitato (parallelo, max 4).
3. **Diff** con `parse_state`: salta file invariati (mtime+size+tail_hash).
4. **Parse** in worker (coda con priorità: workspace corrente > sessioni recenti > resto).
5. **Upsert** transazionale (sessione + turni + FTS + code blocks + prompt + log events).
6. **Archive** del file sorgente (sez. 9.1.10).
7. **Post-processing asincrono** (bassa priorità, interrompibile): embedding, entità, summary, classificazione.

- **TR-IDX-001** (MUST) Progresso nell'output channel e nel titolo della vista ("Indicizzazione 1.240/3.100…"), **mai** notifiche popup per l'indicizzazione ordinaria.
- **TR-IDX-002** (MUST) Indicizzazione cancellabile e ripresa al riavvio dal punto in cui era rimasta.
- **TR-IDX-003** (MUST) Comando `Vault: Rebuild Index` (svuota cache derivata, conserva metadati).
- **TR-IDX-004** (MUST) Limiti: `vault.maxSessions`, `vault.oldestSessionDate`, `vault.sessionRetentionDays` (nasconde, non cancella), gestione workspace osservati (multi-select con dimensione e conteggio sessioni per workspace).

---

## 9. Requisiti funzionali

Ogni area elenca requisiti con ID e, dove utile, criteri di accettazione (**AC**).

### 9.1 Pannello Sessioni (TreeView `vault.sessions`)

**9.1.1 Navigazione**
- **FR-SES-001** (MUST) Container dedicato nella Activity Bar ("Session Vault") con le viste: Sessions, Prompt Library, Code Blocks, Agent Activity, Knowledge Base, Analytics, Model Usage, Timeline. Ogni vista è richiudibile/spostabile.
- **FR-SES-002** (MUST) Ogni riga mostra: icona sorgente, stato (✓ resolved / ⟲ revisit), ★ se preferito, titolo (custom > tool > generato), e come `description`: workspace · data/ora locale dell'ultimo turno (`16-lug-26 14:32`) · n° messaggi · dimensione. Chip tag (`#auth`) in coda.
- **FR-SES-003** (MUST) Tooltip ricco (`MarkdownString`): titolo, descrizione utente, summary AI, modello/i, workspace, branch, "Ultimo turno: 5 min fa" (relativo se < 7 giorni), tag, cartelle, capacità di resume disponibili.
- **FR-SES-004** (MUST) Paginazione: 200 righe per volta con nodo "Carica altre…". Il cambio di filtro/ordinamento/raggruppamento ripristina la prima pagina.
- **FR-SES-005** (MUST) Click ⇒ apre il Reader (9.2). Doppio click (configurabile `vault.sessions.doubleClickAction`: `reader` | `resume`) ⇒ Resume con la strategia preferita.
- **FR-SES-006** (MUST) Aggiornamento live: una sessione in corso risale in cima con orario aggiornato, senza perdere selezione/espansione.
- **FR-SES-007** (MUST) Navigazione da tastiera completa (frecce, Invio, `F2` rinomina, `Del` rimuovi da cartella, `Ctrl/Cmd+Click` e `Shift+Click` multiselezione).

**9.1.2 Raggruppamento e ordinamento**
- **FR-SES-010** (MUST) Group by: Data (Oggi/Ieri/Questa settimana/Questo mese/Più vecchie), Sorgente, Workspace, Branch, Work item (regex `vault.workItemPattern`), Tag (sessioni senza tag in un bucket dedicato), Cartella (`(senza cartella)`), Contesto auto-classificato, Stato, Nessuno.
- **FR-SES-011** (MUST) Sort by: data aggiornamento, data creazione, titolo, workspace, lunghezza, modello, dimensione, ultimo resume; asc/desc; ordinamento composto multi-chiave via QuickPick.
- **FR-SES-012** (MUST) Gruppo "📌 Fissate" sempre in cima quando ci sono sessioni pinnate; drag-and-drop per riordinarle (`manualOrder`).

**9.1.3 Filtri**
- **FR-SES-020** (MUST) Dialogo filtri combinabili (AND tra criteri, OR dentro lo stesso criterio): titolo (substring), "contiene…" (full-text sui messaggi con anteprima e conferma ✓), intervallo date, sorgente (multi), modello, workspace, n° messaggi min/max, stato, tag (OR / AND configurabile), cartella (inclusi sottocartelle; per nome o per spunta), preferiti, con annotazioni, con bookmark, solo interrotte, solo con warning, nascondi interrotte, archiviate sì/no, capacità di resume nativo disponibile.
- **FR-SES-021** (MUST) Filtri attivi riassunti nel titolo/`description` della vista (`⊘ tag:auth · source:claude`) + pulsante "Rimuovi filtri".
- **FR-SES-022** (MUST) **Filtri salvati / Smart folder** (stile raindrop.io): salvare la combinazione corrente con un nome; appare come cartella "intelligente" (icona dedicata) il cui contenuto si aggiorna da solo.
- **FR-SES-023** (SHOULD) Barra di ricerca rapida in cima alla vista (via `TreeView` + comando `vault.quickFilter` con input box persistente) con sintassi a operatori: `tag:auth source:claude is:fav status:revisit after:2026-11-01 ws:api "frase esatta" /regex/`.
- **AC-SES-020**: con 10.000 sessioni, applicare un filtro combinato restituisce la vista aggiornata in < 300 ms (escluso "contiene…" full-text: < 800 ms).

**9.1.4 Preferiti e pin**
- **FR-SES-030** (MUST) Toggle ★ preferito (inline action sulla riga) e 📌 pin. Preferiti filtrabili e con vista rapida "Preferiti".
- **FR-SES-031** (MUST) Comando "Vault: Go to Favorite…" (QuickPick fuzzy tra i preferiti) con keybinding suggerito.

**9.1.5 Cartelle**
- **FR-SES-040** (MUST) Creare cartella (root o sottocartella), rinominare (`F2`), eliminare (le sessioni vengono scollegate, mai cancellate; conferma se non vuota), colore e icona (codicon) per cartella.
- **FR-SES-041** (MUST) Spostare sessioni in cartella: menu "Sposta in cartella…" (QuickPick con percorso completo e creazione al volo), drag-and-drop (anche multiselezione), drag-and-drop di cartelle per riorganizzare l'albero.
- **FR-SES-042** (SHOULD) Una sessione può appartenere a più cartelle (modalità "etichetta") se `vault.folders.allowMultiple = true`; default `false` (modalità "directory").
- **FR-SES-043** (MUST) Esporta cartella (inclusi sottocartelle) in un unico Markdown con separatori; Resume/Context Pack di un'intera cartella (9.3.6).
- **FR-SES-044** (MUST) Filtro per cartella con modalità checkbox (le righe cartella diventano spuntabili; uscire dalla modalità azzera le spunte).

**9.1.6 Tag**
- **FR-SES-050** (MUST) Aggiungi tag (input con autocompletamento dei tag esistenti, più tag separati da virgola, supporto `chiave:valore` es. `topic:auth`), rimuovi tag (multi-select), cancella tutti.
- **FR-SES-051** (MUST) Normalizzazione: lowercase, `#` iniziale rimosso in storage e mostrato in UI, spazi → `-`.
- **FR-SES-052** (MUST) **Gestione tag** globale (vista o QuickPick): rinomina tag (su tutte le sessioni), unisci tag, elimina tag, colore per tag, conteggio d'uso, ordinamento per uso/nome.
- **FR-SES-053** (MUST) Tagga la sessione attiva: comando, pulsante in status bar visibile quando c'è una chat aggiornata negli ultimi `vault.activeSessionWindowMinutes` (default 120), e via chat `@vault /tag …`.
- **FR-SES-054** (SHOULD) Suggerimento automatico di tag (LLM o TF-IDF) con conferma dell'utente; mai applicati in automatico salvo setting `vault.tags.autoApply`.
- **FR-SES-055** (SHOULD) Regole di auto-tag configurabili: `{ when: { workspace?: glob, source?, branch?: regex, contains?: regex }, addTags: [] }`.

**9.1.7 Stato, descrizione, titolo**
- **FR-SES-060** (MUST) Stato Open/Resolved/Revisit con badge, filtro, e regola opzionale "tag X ⇒ stato Y".
- **FR-SES-061** (MUST) **Descrizione** Markdown per sessione, modificabile dal reader (editor inline) e dal menu contestuale; indicizzata nel full-text; mostrata nel tooltip.
- **FR-SES-062** (MUST) Titolo personalizzato (`F2`) e "Rigenera titolo" (LLM o euristica) su singola, selezione, gruppo o tutte.

**9.1.8 Link tra sessioni**
- **FR-SES-070** (MUST) "Collega a sessione…" (QuickPick con ricerca); link bidirezionali con nota opzionale; sezione "Sessioni collegate" nel reader.
- **FR-SES-071** (SHOULD) Suggerimento di sessioni correlate/duplicate (similarità semantica ≥ soglia) con azioni "Collega", "Unisci (Combine)", "Ignora".

**9.1.9 Menu contestuale della sessione (ordine e gruppi)**
1. ▶ **Riprendi** (strategia migliore) · **Riprendi con…** (sottomenu strategie/target) · Riprendi da turno… · Copia comando di resume
2. Apri nel reader · Mostra file sorgente (Reveal in Explorer/OS)
3. ★ Preferito · 📌 Fissa · Stato… · Colore…
4. Tag… · Sposta in cartella… · Collega a sessione… · Modifica descrizione · Rinomina · Rigenera titolo · Rigenera summary
5. Esporta (Markdown / estratto / HTML / Obsidian / Notion) · Condividi come HTML · Copia come Context Pack
6. Archivia ora · Elimina copia archiviata · Nascondi sessione

**9.1.10 Archivio**
- **FR-SES-080** (MUST) Ogni file sorgente indicizzato è copiato in `archive/<source>/<id>.<ext>` (copia solo se cambiato; per SQLite si archivia l'export JSON della sessione, non il DB intero).
- **FR-SES-081** (MUST) Se la sorgente cancella la sessione, essa resta visibile con suffisso `· archiviata` e tooltip esplicativo; il resume nativo è disabilitato (motivo mostrato) ma resta disponibile il resume per contesto.
- **FR-SES-082** (MUST) Pruning configurabile (`vault.archive.maxAgeDays`, `vault.archive.maxSizeMB`, default illimitato), eseguito all'avvio dopo il caricamento; comando "Statistiche archivio".

### 9.2 Reader della sessione (Webview)

- **FR-RDR-001** (MUST) Un pannello per sessione (riuso del pannello se già aperto). Header: badge sorgente, titolo modificabile, workspace, date, modello/i, n° messaggi, token stimati, stato (chip cliccabile), tag (chip con aggiunta/rimozione inline), cartelle, descrizione (espandibile/modificabile), summary AI, link "📂 Mostra file", **barra azioni Resume** (pulsante principale + menu strategie, sez. 9.3).
- **FR-RDR-002** (MUST) Transcript con ruoli (`Tu` / nome assistente), timestamp, Markdown renderizzato e sanificato, blocchi di codice con evidenziazione, pulsanti copia/inserisci nell'editor/salva come file, link cliccabili (Markdown e URL nudi, escluso dentro code).
- **FR-RDR-003** (MUST) Chip azioni dentro il turno (collassati): `command` (riga di comando, cwd, exit code, output), `fileEdit` (diff con pulsante "Apri diff visuale" nel diff editor nativo), `toolCall` (`tool [target]`, input/output JSON), `thinking`.
- **FR-RDR-004** (MUST) Caricamento progressivo: primi 50 messaggi, poi "Carica altri" a blocchi da 20 e "Carica tutto" con spinner.
- **FR-RDR-005** (MUST) Ricerca nel transcript (`Ctrl/Cmd+F`): carica automaticamente tutto, contatore risultati, ▲/▼, parola intera, regex, `Esc` per pulire.
- **FR-RDR-006** (MUST) Hover su turno: ★ bookmark, 📝 annotazione, ⧉ copia riferimento (`P3`), 📋 copia turno completo con intestazione `[Session: titolo] P3 · Tu`, ⊗ nascondi turno, **↪ Riprendi da qui** (fork da questo turno, 9.3.5).
- **FR-RDR-007** (MUST) Modalità selezione turni (checkbox): Copia selezionati, Nascondi selezionati, Esporta estratto, **Crea Context Pack dai selezionati**, **Riprendi con i selezionati**.
- **FR-RDR-008** (MUST) Sezione "★ Bookmark" con jump list; annotazioni renderizzate sotto il turno con modifica/elimina; ricerca globale delle annotazioni (comando dedicato).
- **FR-RDR-009** (MUST) Turni nascosti: non cancellano nulla alla fonte; header mostra "Nascosti: N turni" + link "conversazione originale completa"; esclusi da ricerca, prompt library, code blocks e conteggi.
- **FR-RDR-010** (MUST) Riga "Entità" con due dropdown (tipo → valore) che posizionano sulla prima occorrenza.
- **FR-RDR-011** (MUST) Sezione "Sessioni collegate" e "Fork/derivate" (sessioni create con resume per contesto da questa, e viceversa sessione madre).
- **FR-RDR-012** (MUST) Accessibilità: navigazione da tastiera, ruoli ARIA, contrasto con temi chiaro/scuro/alto contrasto.
- **FR-RDR-013** (MUST) CSP: `default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-…'; font-src ${webview.cspSource}`. Nessuna risorsa remota. `localResourceRoots` ristretto a `dist/webview`.
- **FR-RDR-014** (SHOULD) Vista affiancata "Confronta sessioni" (due transcript sincronizzabili per data).

### 9.3 Resume della sessione (funzione chiave)

#### 9.3.1 Concetti
Tre famiglie di strategie, provate in ordine di preferenza configurabile (`vault.resume.strategyOrder`, default `["native", "cli", "newChatWithContext", "clipboard"]`):

| Strategia | Risultato | Continuità | Requisiti |
|---|---|---|---|
| **native** | Si riapre *la stessa* conversazione nell'estensione del tool | Piena (stesso file) | Estensione del tool installata, sessione presente su disco, comando di apertura per ID noto |
| **cli** | Terminale integrato nella cartella giusta con la CLI che riprende *la stessa* sessione | Piena | CLI installata nel PATH (o percorso configurato) |
| **newChatWithContext** | Nuova chat in un tool/LLM a scelta, pre-compilata con un Context Pack | Logica (nuova sessione) | Target che accetta prompt/allegati |
| **clipboard** | Context Pack copiato negli appunti + file .md aperto | Manuale | Nessuno |

#### 9.3.2 Interfaccia ResumeProvider

```ts
export interface ResumeTarget {
  id: string;                    // 'claude-ext' | 'claude-cli' | 'codex-ext' | 'codex-cli' | 'copilot-chat'
                                 // | 'cline' | 'continue' | 'aider-cli' | 'gemini-cli' | 'cursor-chat'
                                 // | 'lm:<vendor>/<family>' | 'external:<name>' | 'clipboard'
  label: string; icon: string;
  kind: 'native' | 'cli' | 'newChatWithContext' | 'clipboard';
  acceptsAttachments: boolean;   // es. #file
  maxInputTokens?: number;       // per dimensionare il Context Pack
}

export interface ResumeProvider {
  readonly target: ResumeTarget;
  canResume(session: NormalizedSession, opts: ResumeOptions): Promise<ResumeAvailability>;
  resume(session: NormalizedSession, opts: ResumeOptions, token: vscode.CancellationToken)
    : Promise<ResumeOutcome>;
}

export interface ResumeOptions {
  fromTurn?: number;             // fork: includi solo turni <= fromTurn
  selectedTurns?: number[];      // usa solo questi turni
  includeSessions?: string[];    // resume multi-sessione (cartella/selezione)
  extraInstruction?: string;     // testo aggiunto dall'utente ("continua dal punto X")
  packProfile?: 'minimal' | 'balanced' | 'full';
  autoSend?: boolean;            // default false: il messaggio resta da inviare
  openInNewWindow?: boolean;
}

export interface ResumeOutcome {
  ok: boolean; strategyUsed: ResumeTarget['kind']; targetId: string;
  newSessionHint?: { source: SourceId; expectedWithinMs: number }; // per collegare la nuova sessione
  message?: string;
}
```

#### 9.3.3 Requisiti generali
- **FR-RES-001** (MUST) Azione **"▶ Riprendi"** disponibile da: riga del tree (inline action), menu contestuale, header del reader, risultati di ricerca (pulsante nella QuickPick), Command Palette (`Vault: Resume Session…` con picker fuzzy delle sessioni recenti), `@vault /resume <query>`, tool MCP `vault_resume_session` (solo se abilitato esplicitamente, sez. 9.12).
- **FR-RES-002** (MUST) "Riprendi" usa la prima strategia disponibile secondo `strategyOrder` **per la sorgente della sessione**; "Riprendi con…" apre un QuickPick che elenca **tutti** i target disponibili, raggruppati (Stesso tool · Altri tool installati · Modelli LLM configurati · Appunti), con motivazione per quelli non disponibili (disabilitati ma visibili, con `detail` = motivo e azione correttiva, es. "Installa Claude Code", "CLI `codex` non trovata nel PATH").
- **FR-RES-003** (MUST) Rilevamento dinamico dei target: estensioni installate (`vscode.extensions.getExtension(id)`), comandi registrati (`vscode.commands.getCommands(true)`), CLI nel PATH (ricerca cross-platform con `which`/`where` o scansione `PATH` + `PATHEXT`), modelli LLM disponibili (`vscode.lm.selectChatModels({})`). Cache dei risultati 60 s, invalidata su `vscode.extensions.onDidChange`.
- **FR-RES-004** (MUST) Il resume nativo/CLI apre la sessione nella **cartella di lavoro corretta**: se il workspace della sessione è diverso da quello aperto, chiedere: "Apri qui", "Apri la cartella in una nuova finestra e riprendi", "Annulla". Per la nuova finestra, salvare un'intenzione di resume (`pendingResume` in globalState con scadenza 2 min) eseguita all'attivazione nella nuova finestra.
- **FR-RES-005** (MUST) Se il resume nativo fallisce (comando lancia eccezione, timeout 5 s senza apertura di un tab/webview atteso), passare automaticamente alla strategia successiva notificandolo in modo non invasivo ("Resume nativo non riuscito, aperto via CLI").
- **FR-RES-006** (MUST) Registrare ogni resume in `resumeHistory` (data, target, strategia, esito) e aggiornare `lastResumedAt` (ordinabile).
- **FR-RES-007** (MUST) Collegamento automatico della sessione nata da un resume per contesto: dopo il resume, osservare per `expectedWithinMs` (default 10 min) le nuove sessioni della sorgente target nel workspace; la prima che contiene il marcatore del Context Pack (`<!-- vault:resume:<sessionId> -->` o titolo/allegato riconoscibile) viene collegata con `parent = { sessionId, fromTurn }` e ne eredita (opzionalmente, `vault.resume.inheritMetadata`) tag e cartelle.
- **FR-RES-008** (MUST) Mai inviare automaticamente il prompt nel tool target salvo `autoSend: true` esplicito (setting `vault.resume.autoSend`, default `false`).
- **FR-RES-009** (MUST) Comando "Copia comando di resume" (es. `cd "/path/progetto" && claude --resume 1234-…`) per uso in terminali esterni; quoting corretto per bash/zsh/fish/PowerShell/cmd in base al terminale predefinito.

#### 9.3.4 Strategie per sorgente (implementazione attesa — tutte [VERIFICARE])

| Sorgente | native | cli | newChatWithContext |
|---|---|---|---|
| Claude Code | Eseguire il comando dell'estensione Anthropic che apre un editor/tab Claude per un session ID (noto: `claude-vscode.editor.open`, argomenti da verificare). Dopo un reload di VS Code può aprirsi un tab duplicato: gestire de-duplicando i tab aperti quando possibile | `claude --resume <sessionId>` nel terminale integrato con `cwd` = progetto della sessione | Aprire una nuova chat Claude con prompt pre-compilato se l'estensione espone un comando con testo iniziale; altrimenti CLI `claude` con prompt iniziale che referenzia il file Context Pack (`@path/al/pack.md`) |
| Codex | `vscode.openWith(<URI openai-codex:…>, <viewType>)` con l'ID sessione | `codex resume <id>` | Nuova chat Codex + Context Pack |
| Copilot Chat | Riapertura della sessione nella vista Chat/finestra Agents tramite il comando di VS Code per aprire una sessione chat per ID, se esistente (cercare tra i comandi `workbench.action.chat.*`). Se non disponibile per estensioni terze ⇒ non disponibile con motivo | Copilot CLI se presente e se la sessione è di tipo agent-host | `workbench.action.chat.open` con `{ query, isPartialQuery: true }` (verificare la forma degli argomenti) che pre-compila `#file:<pack.md> …` senza inviare; scelta della modalità (Ask/Edit/Agent) e del modello se l'API lo consente |
| Cline / Roo / Kilo | Comando dell'estensione che apre un task dalla cronologia per ID, se esposto; altrimenti non disponibile | Cline CLI se presente | Aprire la vista dell'estensione + inserire il Context Pack (comando "add to chat"/"new task with text" se esposto; altrimenti appunti + focus vista) |
| Continue | Comando per caricare una sessione per ID se esposto | — | Comando "nuova sessione" + testo / appunti |
| Aider | — | `aider --restore-chat-history` nella root del progetto (+ modello da `.aider.conf.yml`) | `aider` con `--message-file <pack.md>`? [VERIFICARE] oppure `/read pack.md` suggerito |
| Gemini CLI | — | ripresa chat salvata [VERIFICARE sintassi] | `gemini` con prompt che referenzia il pack (`@pack.md`) |
| Cursor / Windsurf | Solo quando l'estensione gira dentro quell'IDE e il comando interno esiste | `cursor-agent` [VERIFICARE] | Comandi chat interni dell'IDE se presenti, altrimenti appunti |
| Import / Antigravity / Tabnine / Zed / Amazon Q / Gemini CA | — | Amazon Q CLI [VERIFICARE] | Sempre disponibile verso qualunque altro target |

- **FR-RES-020** (MUST) Ogni comando esterno è invocato tramite un **registro di "command recipes"** dichiarativo e aggiornabile senza ricompilare la logica (file JSON interno + override utente `vault.resume.recipes`), es.:

```json
{
  "claude-ext": {
    "requiresExtension": "anthropic.claude-code",
    "native": { "command": "claude-vscode.editor.open", "args": ["${sessionId}"] },
    "verify": { "expectTabViewTypePrefix": "claude" , "timeoutMs": 5000 }
  },
  "claude-cli": {
    "binary": ["claude"],
    "cli": { "args": ["--resume", "${sessionId}"], "cwd": "${workspacePath}" },
    "newWithPrompt": { "args": ["${promptFileRef}"] }
  },
  "copilot-chat": {
    "requiresExtension": "github.copilot-chat",
    "newChatWithContext": { "command": "workbench.action.chat.open",
      "args": [{ "query": "#file:${packPath} ${instruction}", "isPartialQuery": true }] }
  }
}
```
  Così, quando un vendor rinomina un comando, la correzione è una modifica di configurazione (anche fatta dall'utente) e non una nuova release.
- **FR-RES-021** (MUST) Variabili disponibili nelle ricette: `${sessionId}`, `${sourceSessionId}`, `${workspacePath}`, `${packPath}`, `${packUri}`, `${instruction}`, `${model}`, `${promptFileRef}`, `${fromTurnSourceId}`.
- **FR-RES-022** (MUST) Esecuzione CLI: creare un terminale integrato nominato (`Resume: <titolo>`), con `cwd`, env ereditato, `shellIntegration` se disponibile per rilevare fallimenti immediati (exit code ≠ 0 entro 3 s ⇒ fallback).
- **FR-RES-023** (MUST) **Sicurezza ricette**: le ricette utente non possono eseguire binari arbitrari diversi da quelli dichiarati senza conferma esplicita (dialog modale con la riga di comando completa) la prima volta; argomenti passati come array (niente concatenazione in stringa shell non quotata).

#### 9.3.5 Resume da un turno (fork)
- **FR-RES-030** (MUST) "↪ Riprendi da qui" su un turno Pn/Rn: crea un Context Pack contenente solo i turni ≤ n (esclusi quelli nascosti) e avvia `newChatWithContext` verso il target scelto.
- **FR-RES-031** (SHOULD) Se la sorgente supporta un fork nativo da un messaggio (es. catene `parentUuid` di Claude Code con opzione di fork della CLI) [VERIFICARE], offrire anche "Fork nativo".
- **FR-RES-032** (MUST) La nuova sessione è collegata con `parent.fromTurn = 'Pn'` e mostrata nella sezione "Fork/derivate".

#### 9.3.6 Resume multi-sessione
- **FR-RES-040** (MUST) Da selezione multipla, cartella, tag o risultato di filtro: "Riprendi insieme…" ⇒ costruisce un Context Pack combinato (vedi Combine 9.11) e lo invia al target.
- **FR-RES-041** (MUST) Limite configurabile di sessioni per pack (default 30) con indicazione di quali sono incluse.

#### 9.3.7 Context Pack
- **FR-RES-050** (MUST) Struttura Markdown (sezioni presenti solo se non vuote):
  1. Commento marcatore `<!-- vault:resume:<sessionId>:<fromTurn|all>:<timestamp> -->`
  2. **Istruzione per l'assistente** (template configurabile, i18n): "Stai riprendendo una conversazione precedente avuta con <tool/modello> il <data> nel progetto <ws>. Leggi il contesto, non ripetere il lavoro già fatto, conferma brevemente lo stato e prosegui da 'Prossimi passi'."
  3. **Sintesi** (5–15 righe): obiettivo, stato attuale.
  4. **Decisioni prese** (con riferimento `R#`).
  5. **File toccati** (percorsi relativi al workspace, operazione, ultimo diff abbreviato) — i percorsi diventano `#file:`/`@file` quando il target li supporta e `vault.resume.attachFiles = true`.
  6. **Comandi eseguiti rilevanti** ed **errori aperti** (ultimo errore non risolto in evidenza).
  7. **TODO / Prossimi passi** (estratti o generati).
  8. **Note dell'utente**: descrizione sessione, annotazioni e bookmark.
  9. **Ultimi N turni verbatim** (con etichette `P#/R#`).
  10. **Appendice opzionale**: transcript completo (profilo `full`).
- **FR-RES-051** (MUST) **Budget di token**: dimensionare il pack per il target (`maxInputTokens` del modello quando noto via `vscode.lm`, altrimenti default per target configurabile; usare il 25% del contesto per `balanced`, 10% per `minimal`, 60% per `full`). Strategia di riduzione in ordine: troncare output dei comandi → riassumere turni vecchi → ridurre N turni verbatim → eliminare appendice. Stima token: tokenizer approssimato (caratteri/4) o `model.countTokens` se disponibile.
- **FR-RES-052** (MUST) Generazione **senza LLM** sempre possibile (estrazione euristica: ultimi turni, file da eventi, errori, TF-IDF); **con LLM** (sez. 10) quando abilitato per sintesi/decisioni/TODO di qualità superiore. Mostrare quale modalità è stata usata.
- **FR-RES-053** (MUST) Anteprima modificabile prima dell'invio (setting `vault.resume.previewPack`: `always` | `cross-tool` | `never`, default `cross-tool`): il pack si apre come documento Markdown non salvato o in un pannello con pulsante "Invia a <target>".
- **FR-RES-054** (MUST) Posizione del file pack: `vault.resume.packLocation` = `storage` (default, `globalStorage/packs/`) | `workspace` (`.vault/packs/`, con proposta di aggiunta a `.gitignore`) | `temp`. Pulizia automatica dei pack più vecchi di 14 giorni.
- **FR-RES-055** (MUST) **Redazione segreti** prima di creare un pack destinato a un tool diverso dall'originale: rilevamento di chiavi API, token, password, stringhe di connessione (regex + entropia, set di pattern configurabile) con mascheramento `***REDACTED***` e riepilogo all'utente.
- **AC-RES-001**: Sessione Claude Code esistente su disco, estensione Claude installata ⇒ "Riprendi" apre la stessa conversazione entro 3 s; un nuovo messaggio inviato compare nello stesso file JSONL e la sessione risale in cima al tree.
- **AC-RES-002**: Stessa sessione, estensione non installata ma CLI presente ⇒ si apre un terminale nella cartella del progetto con `claude --resume <id>`.
- **AC-RES-003**: "Riprendi con… → Copilot Chat" ⇒ la chat di Copilot si apre con input pre-compilato che allega il pack; nulla viene inviato finché l'utente non preme Invio; la nuova sessione Copilot risultante viene collegata alla sessione madre entro 10 min.
- **AC-RES-004**: Sessione Antigravity (solo prompt) ⇒ native/cli non disponibili con motivo visibile; Context Pack generato con i soli prompt e banner di avviso.
- **AC-RES-005**: Sessione con workspace diverso da quello aperto ⇒ dialogo a tre opzioni; con "nuova finestra" la ripresa avviene automaticamente all'apertura.

### 9.4 Ricerca

**Full-text**
- **FR-SRH-001** (MUST) Comando `Vault: Search…` (QuickPick) su tutti i turni + descrizioni + annotazioni + titoli. Risultati: snippet con match evidenziato, ruolo (`Tu:` / `Claude:`), sorgente, data, workspace; selezione ⇒ apre il reader posizionato sul messaggio.
- **FR-SRH-002** (MUST) Sintassi: parole (AND implicito), `"frase esatta"`, `-escludi`, `OR`, prefisso `term*`, regex con `/pattern/flags` (eseguita su candidati prefiltrati via indice trigram; timeout per sessione 50 ms per evitare regex patologiche), operatori di campo come in FR-SES-023.
- **FR-SRH-003** (MUST) Filtri nella QuickPick (pulsanti): sorgente (ciclico o multi), ruolo (tutti/prompt/risposte), solo preferiti, scope (workspace corrente/tutti).
- **FR-SRH-004** (MUST) Ranking BM25 (FTS5) con boost: titolo ×3, descrizione/annotazioni ×2, recentezza (decadimento 90 giorni), preferiti +10%.
- **FR-SRH-005** (MUST) Risultati troncati ⇒ banner "Mostrati i primi N di M — affina la ricerca".
- **FR-SRH-006** (MUST) Stop-word (it/en) e de-pluralizzazione leggera per la query; diacritici ignorati.
- **FR-SRH-007** (SHOULD) Cronologia ricerche recenti e ricerche salvate (collegate alle smart folder).
- **FR-SRH-008** (MUST) Pannello risultati persistente opzionale (webview "Search Results") per ricerche con molti risultati, con raggruppamento per sessione e azioni (Apri, Riprendi, Tagga in blocco, Sposta in cartella in blocco).

**Semantica**
- **FR-SRH-020** (MUST) `Vault: Find Sessions by Topic` con embedding locali (chunk di ~512 token per gruppi di turni consecutivi, sovrapposizione 1 turno). Soglia `vault.semantic.minScore` (default 0.35).
- **FR-SRH-021** (MUST) Download modello al primo uso con verifica dimensione + SHA-256 da manifest incluso nella build; poi caricamento solo da disco (`allowRemoteModels=false`). Sorgenti in ordine: cartella locale configurata → cache → mirror (`vault.semantic.mirror` / `HF_ENDPOINT`) → hub ufficiale → asset della release GitHub del progetto.
- **FR-SRH-022** (MUST) Supporto proxy (`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, `http.proxy` di VS Code, CONNECT + basic auth) e CA aziendali (store OS + `NODE_EXTRA_CA_CERTS`).
- **FR-SRH-023** (MUST) Fallimento download ⇒ un solo avviso con azioni "Configura sorgente modello / Riprova / Disattiva"; nessun altro tentativo per 24 h; tutto il resto continua a funzionare.
- **FR-SRH-024** (MUST) Embedding in worker, incrementale, progress solo nell'output channel; limite età `vault.semantic.maxAgeDays` (default 365).
- **FR-SRH-025** (SHOULD) **Ricerca ibrida** (default nella QuickPick quando il modello è disponibile): fusione RRF (Reciprocal Rank Fusion) di BM25 e coseno.
- **FR-SRH-026** (MAY) Provider di embedding alternativi: modello locale diverso, Ollama/LM Studio locali (`vault.semantic.provider`), mai cloud senza opt-in esplicito.

### 9.5 Libreria blocchi di codice
- **FR-CB-001** (MUST) Vista con tutti i blocchi di codice generati (e opzionalmente quelli dell'utente), deduplicati per hash.
- **FR-CB-002** (MUST) Filtri: linguaggio, contenuto, sorgente, ruolo, workspace, data; raggruppa per linguaggio; ordina per data/lunghezza/workspace/linguaggio; paginazione da 200.
- **FR-CB-003** (MUST) Azioni: copia, inserisci al cursore, apri come nuovo file non salvato con linguaggio corretto, apri la sessione posizionata sul blocco (evidenziato), salva come snippet VS Code (`.code-snippets` utente).
- **FR-CB-004** (SHOULD) Preferiti e tag anche sui blocchi di codice.

### 9.6 Libreria dei prompt
- **FR-PL-001** (MUST) Tutti i prompt dell'utente, deduplicati (normalizzazione spazi/case) con conteggio d'uso e n° progetti.
- **FR-PL-002** (MUST) Raggruppamento per similarità (trigram Jaccard ≥ 0.7, configurabile) con varianti espandibili; raggruppamento alternativo per mese.
- **FR-PL-003** (MUST) Ricerca inline, copia, "Apri sessione", "Usa in nuova chat" (verso un target come nel resume, senza Context Pack).
- **FR-PL-004** (MUST) Rilevamento quasi-duplicati con azione "Unisci" (crea un prompt canonico).
- **FR-PL-005** (SHOULD) **Template**: trasformare un prompt in template con variabili `{{nome}}` compilabili all'uso; esportabili come prompt file di Copilot (`.prompt.md`) o comandi personalizzati di Claude Code (`.claude/commands/*.md`) [VERIFICARE formati correnti].
- **FR-PL-006** (SHOULD) `@vault /getPrompts <tema>`: estrae i 10 prompt più riusabili su un tema.

### 9.7 Attività dell'agente (vista "Agent Activity")
- **FR-AG-001** (MUST) Sezioni collassabili: **Comandi terminale** (più recenti in alto, raggruppati per sessione, badge exit code, copia, apri sessione, **Esegui nel terminale** con `cwd` originale se esiste e conferma), **Tool call** (`tool [target]`), **Timeline unificata** (comandi, file op, diff, tool call, errori, step di piano), **Diff Explorer** (chat → file → modifiche; doppio click ⇒ diff editor nativo con `vscode.diff` su documenti virtuali; "Apri patch", "Copia", "Apri file").
- **FR-AG-002** (MUST) Clic su un evento ⇒ un unico pannello dettagli riutilizzato: descrizione in linguaggio naturale (template o LLM), input, output.
- **FR-AG-003** (MUST) Filtro unico per tutte le sezioni: testo libero, agente, solo fallimenti, tipo evento, pulisci. I conteggi riflettono il filtrato (`12 comandi · 2 falliti · filtrato`).
- **FR-AG-004** (MUST) Scope al workspace aperto (repo annidati inclusi, path normalizzati); budget righe (2000/5000) con indicazione `· limitato`.
- **FR-AG-005** (MUST) Statistiche: totali, tasso di successo dei comandi con exit code, per agente e per sessione.
- **FR-AG-006** (MUST) Eventi marcati `derived` quando ricostruiti (es. comandi solo proposti).

### 9.8 Knowledge Base e classificazione automatica
- **FR-KB-001** (MUST) Classificazione automatica in background (default ogni 10 min, solo se ci sono sessioni nuove/modificate) in albero argomento → sotto-argomento (`maxDepth` 1–2) usando un LLM configurato (sez. 10), con fallback embedding + clustering (k-means/HDBSCAN-lite) e infine euristica.
- **FR-KB-002** (MUST) "Group by Contesto" nel pannello Sessioni e dashboard KB (grafico a ciambella con drill-down) mostrano **la stessa** classificazione.
- **FR-KB-003** (MUST) Le modifiche manuali (rinomina, sposta, crea, elimina categorie; sposta sessione) sono rispettate dalle esecuzioni successive (pinning delle decisioni utente).
- **FR-KB-004** (MUST) Tipi di voce KB: Decisioni, Apprendimenti, Pattern, Gotcha, Architettura; auto-tag opzionali `kb-category:*`, `kb-group:*`.
- **FR-KB-005** (MUST) Export KB in Markdown compatibile Obsidian, incrementale, che non sovrascrive file con `locked: true` nel frontmatter.
- **FR-KB-006** (MUST) Durante una classificazione in corso la vista mostra uno stato "classificazione in corso…" invece di risultati parziali.
- **FR-KB-007** (MUST) Costi: mostrare stima chiamate/token prima del primo run completo; setting `vault.llm.budget.maxRequestsPerHour`.

### 9.9 Analitiche, uso modelli, timeline
- **FR-AN-001** (MUST) Dashboard (webview e tab editor): card riepilogo (sessioni, prompt, risposte, token stimati/esatti, periodo), card per sorgente, attività giornaliera, top progetti per token, top 20 termini, sessioni più lunghe (messaggi e token), nota "stime".
- **FR-AN-002** (MUST) Stima token: esatti se la sorgente li registra (usage), altrimenti caratteri/4 (Claude/Gemini) o parole×1.3 (GPT) — sempre etichettati come stima.
- **FR-AN-003** (MUST) Uso modelli: richieste per modello in un intervallo (default mese corrente), drill-down modello → workspace → sessione; nomi modello normalizzati.
- **FR-AN-004** (SHOULD) **Costi stimati**: tabella prezzi configurabile per modello (`vault.pricing`, valori iniziali vuoti — l'utente li inserisce; nessun prezzo hard-coded che invecchierebbe); suggerimenti post-sessione (es. sessioni molto lunghe ⇒ suggerire compaction/nuova sessione).
- **FR-AN-005** (MUST) Timeline: feed cronologico per mese, heatmap calendario (click ⇒ filtro giorno), "work burst" (sessioni entro 2 h), nastro argomenti settimanali (top 3 keyword), barra statistiche (giorni attivi, streak, "un mese fa oggi"), vai a data `AAAA-MM`, filtro sorgente, ricerca inline.

### 9.10 Export e condivisione
- **FR-EXP-001** (MUST) Markdown: singola sessione, selezione, tutte (un file per sessione o file unico con indice), cartella (inclusi sottocartelle, separatori), estratto (turni scelti). Header con metadati (sorgente, modello, data, workspace, tag), H2 per prompt, H3 per risposte, codice evidenziato, opzione includi/escludi thinking e tool call.
- **FR-EXP-002** (MUST) HTML autocontenuto (CSS inline, nessuna risorsa esterna, tema chiaro/scuro con `prefers-color-scheme`), con annotazioni, tag, e opzione di **redazione** (blocchi di codice e/o segreti).
- **FR-EXP-003** (MUST) Obsidian: un `.md` per sessione con frontmatter YAML (`title`, `source`, `date`, `tags`, `summary`, `vault_id`, `folder`), wikilink per i file citati, file esistenti saltati (o aggiornati se `vault.obsidian.overwrite`).
- **FR-EXP-004** (MUST) Notion: pagine in un database via API pubblica; API key in `SecretStorage`; comando "Dimentica chiave Notion"; mappatura proprietà configurabile.
- **FR-EXP-005** (SHOULD) JSON (modello normalizzato + metadati) per backup/migrazione e re-import.
- **FR-EXP-006** (MUST) "Copia come Context Pack" negli appunti (riusa 9.3.7).

### 9.11 Combina chat (Combine)
- **FR-CMB-001** (MUST) Da vista filtrata, selezione o cartella: unisce fino a 30 sessioni in un unico documento organizzato **per argomento** (non per chat), preservando verbatim comandi, manifest, messaggi d'errore, versioni e decisioni; rimuove duplicati e vicoli ciechi; mantiene le contraddizioni annotando la fonte. Struttura: Panoramica → Argomenti → Prossimi passi → Chat sorgenti.
- **FR-CMB-002** (MUST) Se il materiale eccede il contesto: map-reduce (condensa ogni chat, poi unisci) con progresso e annullamento.
- **FR-CMB-003** (MUST) Senza LLM disponibile: concatenazione strutturata con nota esplicativa.
- **FR-CMB-004** (MUST) Risultato come documento Markdown non salvato; nessuna modifica alle sessioni; azioni "Salva", "Riprendi con questo documento".

### 9.12 Server MCP
- **FR-MCP-001** (MUST) Opt-in (`vault.mcp.enabled`, default false) con dialogo di consenso al primo avvio. Bind esclusivo `127.0.0.1` (porta default 6789, configurabile). Transport Streamable HTTP + SSE legacy.
- **FR-MCP-002** (MUST) Autenticazione bearer token (32 byte casuali da `crypto.randomBytes`), in `SecretStorage`, mai loggato; rotazione su comando (con conferma e riavvio server). `/health` senza auth restituisce solo `{status, sessions}`.
- **FR-MCP-003** (MUST) Tool (read-only):
  `vault_get_context(topic, limit)` (ibrido semantico+keyword, reranking TF-IDF opzionale) ·
  `vault_search(query, source?, workspace?, tags?, folder?, limit?, entityType?, entityValue?)` ·
  `vault_find_similar(query, minScore?, limit?)` ·
  `vault_get_session(sessionId, maxChars?, includeCode?)` · `vault_get_session_full(sessionId)` ·
  `vault_list_recent(limit?, source?, since?)` · `vault_list_sources()` · `vault_server_info()` ·
  `vault_sessions_for_file(filePath)` · `vault_sessions_for_branch(branch)` · `vault_sessions_for_work_item(id)` ·
  `vault_list_tags()` · `vault_list_folders()` · `vault_get_context_pack(sessionId, fromTurn?, profile?)`.
- **FR-MCP-004** (SHOULD) Tool con effetti (disattivati di default, setting `vault.mcp.allowWrites`): `vault_tag_session`, `vault_add_annotation`, `vault_resume_session` (quest'ultimo richiede sempre conferma UI nella finestra VS Code).
- **FR-MCP-005** (MUST) Prompt MCP: `queryHistory`, `continueFromHistory`, `getPrompts`, `referMessage`.
- **FR-MCP-006** (MUST) Comando "Copia configurazione MCP" con QuickPick del client (VS Code/Copilot, Claude Desktop, Claude Code, Cursor, Continue, Windsurf, Generico) che produce lo snippet corretto con token e apre le istruzioni. Verificare il formato attuale di ogni client [VERIFICARE].
- **FR-MCP-007** (SHOULD) In VS Code, registrare anche il server tramite l'API di definizione dei server MCP delle estensioni, se disponibile, così Copilot lo vede senza config manuale [VERIFICARE API].
- **FR-MCP-008** (MUST) Rate limiting (es. 20 req/s), dimensione massima risposta (default 200 KB, troncamento esplicito), validazione input con zod, CORS disabilitato.

### 9.13 Chat participant e Language Model Tools
- **FR-CP-001** (MUST) Participant `@vault` (attivo dove esiste l'API chat di VS Code) con comandi: `/search`, `/queryHistory` (top 3 sessioni + risposta sintetizzata), `/continueFromHistory <tema>` (5 sessioni recenti + 3 prossime azioni), `/resume <query|id>` (propone sessioni e avvia il resume), `/pack <id>` (inserisce il Context Pack in chat), `/tag`, `/removeTags`, `/referMessage P3 [domanda]`, `/getPrompts`, `/digest`.
- **FR-CP-002** (MUST) Risposte con riferimenti cliccabili (comandi `vault.openSession`), file come `anchor`, follow-up suggeriti.
- **FR-CP-003** (SHOULD) Registrare i tool principali anche come **Language Model Tools** (`vscode.lm.registerTool` + `contributes.languageModelTools`) così la modalità Agent di Copilot può usarli senza MCP.

### 9.14 REST API (opt-in)
- **FR-REST-001** (MUST) `vault.rest.enabled` (default false), `127.0.0.1:6790`, solo `GET` (+ `OPTIONS`), stesso token del MCP, documentazione su `/` disattivabile.
- **FR-REST-002** (MUST) Endpoint: `GET /health`, `/v1/sessions?limit&offset&source&tag&folder`, `/v1/sessions/:id`, `/v1/sessions/:id/pack?fromTurn&profile`, `/v1/search?q&limit`, `/v1/stats`, `/v1/tags`, `/v1/folders`; paginazione con link `next`.

### 9.15 Sincronizzazione cloud (opt-in)
- **FR-SYNC-001** (MUST) Backup cifrato dei **metadati utente** (e opzionalmente della cache) su backend configurabile: GitHub Gist privato (token con scope `gist` in `SecretStorage` o env), cartella sincronizzata dall'utente (OneDrive/Dropbox/iCloud — nessuna API, solo file), S3/Azure Blob come estensioni future.
- **FR-SYNC-002** (MUST) Cifratura AES-256-GCM con chiave derivata da **passphrase dell'utente** (scrypt/argon2id, salt casuale) — non da dati della macchina, così il restore funziona su un altro PC. Passphrase in `SecretStorage`.
- **FR-SYNC-003** (MUST) Sync ogni 5 min solo se ci sono modifiche; merge per record con `updatedAt` (multi-macchina); conflitti risolti per campo (last-write-wins) con log.
- **FR-SYNC-004** (MUST) Limiti dimensione backend (es. Gist 50 MB/file ⇒ saltare la cache con avviso).

### 9.16 Digest / standup
- **FR-DIG-001** (MUST) `Vault: Generate Digest`: finestra Oggi / Ieri / Settimana / Sprint (durata sprint configurabile) ⇒ Markdown raggruppato per branch e modello: titolo, durata, argomenti chiave, file toccati, stato; con LLM opzionale per una sintesi narrativa. Apre in nuovo tab.

### 9.17 Storico per file, branch e work item
- **FR-FH-001** (MUST) Status bar `$(comment-discussion) N sessioni` per il file attivo (nascosta se 0) e CodeLens in cima al file (`vault.codeLens.enabled`).
- **FR-FH-002** (MUST) Menu Explorer/tab "Mostra sessioni per questo file" ⇒ pannello con data, sorgente, summary, Apri, **Riprendi**.
- **FR-FH-003** (MUST) Associazione file↔sessione da eventi `fileEdit`, path citati nei messaggi e allegati.
- **FR-FH-004** (MUST) Branch: registrare branch/commit corrente al momento della sessione (da dati sorgente o, per sessioni live, dall'API Git di VS Code `vscode.git`); group/filter per branch.
- **FR-FH-005** (MUST) Work item: regex `vault.workItemPattern` (es. `[A-Z]+-\d+`, `AB#\d+`, `#\d+`) applicata a branch, titolo e prompt.

### 9.18 Funzioni AI interne (summary, entità, titoli, suggerimenti)
- **FR-AI-001** (MUST) Summary di una riga per sessione in background, strategia a livelli: dati di checkpoint del tool se esistono → LLM configurato → TF-IDF offline. "Rigenera summary" a mano.
- **FR-AI-002** (MUST) Estrazione entità: file, funzioni/classi, errori, decisioni, URL (regex) + entità semantiche via LLM (framework, API, concetti, tool, linguaggi) in formato `[tipo] valore`.
- **FR-AI-003** (MUST) Tutte le funzioni AI sono disattivabili singolarmente e globalmente (`vault.ai.enabled`) e non bloccano mai l'avvio.

### 9.19 Import manuale
- **FR-IMP-001** (MUST) Wizard descritto in 6.3 ("Import manuale"); i dati importati sono trattati come qualsiasi altra sessione (ricerca, tag, resume per contesto).
- **FR-IMP-002** (SHOULD) Cartella "inbox" osservata (`vault.import.watchFolder`): file depositati vengono importati automaticamente.

### 9.20 Onboarding, suggerimenti, notifiche
- **FR-ONB-001** (MUST) Walkthrough VS Code (`contributes.walkthroughs`): sorgenti rilevate, primo tag, prima cartella, primo resume, attivazione MCP.
- **FR-ONB-002** (MAY) Suggerimento "Lo sapevi?" in status bar ogni 15 min (`vault.tips.intervalSeconds`, 0 = off), uno alla volta, cliccabile verso la sezione della guida.
- **FR-ONB-003** (MUST) Politica notifiche: popup solo per errori che richiedono azione o per completamento di operazioni avviate dall'utente; tutto il resto in output channel/status bar.

---

## 10. Livello LLM: lavorare con tutti i modelli configurati

Due significati di "tutti gli LLM configurati", entrambi obbligatori:
1. **Come sorgenti e target di resume**: ogni assistente AI installato (sez. 4 e 9.3).
2. **Come motore delle funzioni AI interne** (summary, classificazione, combine, context pack, titoli, tag suggeriti, descrizioni eventi): l'utente sceglie quale modello usare tra quelli disponibili.

### 10.1 Interfaccia

```ts
export interface LlmProvider {
  id: string;                         // 'vscode-lm' | 'ollama' | 'openai-compatible' | 'anthropic' | 'none'
  listModels(): Promise<LlmModelInfo[]>;
  complete(req: LlmRequest, token: vscode.CancellationToken): AsyncIterable<string>;
  countTokens?(text: string, modelId: string): Promise<number>;
}
export interface LlmModelInfo {
  id: string; vendor: string; family: string; name: string;
  maxInputTokens?: number; isLocal: boolean; costHint?: 'free' | 'included' | 'paid' | 'unknown';
}
```

### 10.2 Provider
- **TR-LLM-001** (MUST) **`vscode-lm`**: `vscode.lm.selectChatModels({})` elenca tutti i modelli esposti in VS Code (Copilot e qualsiasi altra estensione che registra modelli tramite l'API dei provider di modelli linguistici, inclusi modelli BYOK configurati dall'utente). Usare `sendRequest` con `CancellationToken`; gestire `LanguageModelError` (permesso negato, quota, modello non trovato). Primo utilizzo ⇒ VS Code chiede il consenso all'utente: rispettarlo e non richiederlo in loop.
- **TR-LLM-002** (MUST) Reagire a `vscode.lm.onDidChangeChatModels` aggiornando il picker.
- **TR-LLM-003** (SHOULD) **Locali**: Ollama (`http://localhost:11434`), LM Studio / qualsiasi server **OpenAI-compatible** (`baseUrl` configurabile, solo localhost di default).
- **TR-LLM-004** (MAY) **Cloud diretti** (Anthropic, OpenAI, Google, Azure OpenAI, OpenRouter) con API key in `SecretStorage`, solo opt-in esplicito con avviso privacy.
- **TR-LLM-005** (MUST) Provider `none`: tutte le funzioni hanno fallback non-LLM.
- **TR-LLM-006** (MUST) Negli host senza `vscode.lm` (alcuni fork) si usano automaticamente i provider locali configurati o `none`; feature detection, mai crash.

### 10.3 Selezione del modello
- **FR-LLM-010** (MUST) Setting per funzione: `vault.llm.models.summary`, `.classification`, `.combine`, `.contextPack`, `.titles`, `.tags`, `.eventDescriptions` con valori `auto` | `<vendor>/<family>` | `none`. `auto` = preferisci modelli `free/included` più economici (es. famiglie "mini/flash/haiku") per i job di background, modelli più capaci per combine/context pack.
- **FR-LLM-011** (MUST) Comando `Vault: Choose AI Model…` con QuickPick di tutti i modelli disponibili da tutti i provider, raggruppati per provider, con indicazione locale/cloud e contesto massimo.
- **FR-LLM-012** (MUST) Budget e protezioni: max richieste/ora per job di background, max token per richiesta, pausa automatica su errori di quota (backoff esponenziale fino a 1 h), indicatore in status bar quando un job AI è in corso.
- **FR-LLM-013** (MUST) **Privacy**: mai inviare contenuti a un provider cloud senza che l'utente l'abbia selezionato; i job in background usano provider cloud solo se `vault.llm.allowCloudInBackground = true` (default `false` per provider diretti; per `vscode-lm` default `true` ma disattivabile). Redazione segreti (FR-RES-055) applicata a ogni richiesta LLM.
- **FR-LLM-014** (MUST) Prompt interni in file template versionati (`src/llm/prompts/*.md`), con output JSON validato da zod e retry singolo con messaggio di correzione in caso di JSON invalido.

---

## 11. Configurazione (setting principali)

Prefisso `vault.`. Tutti con descrizione i18n, scope adeguato (`application` per percorsi e segreti non sincronizzabili, `window`/`resource` dove sensato) e `markdownDescription`.

| Setting | Default | Descrizione |
|---|---|---|
| `enabled` | `true` | Interruttore generale |
| `scope` | `"workspace"` | `workspace` = mostra sessioni delle cartelle aperte; `all` = tutte |
| `sources.<id>.enabled` | `true` | Per ogni sorgente |
| `sources.<id>.path` | `""` | Override percorso |
| `sources.aider.searchRoots` / `.searchDepth` | `[]` / `3` | Ricerca file Aider |
| `sources.cursor.pollSeconds` | `30` | Polling DB |
| `sharedDataDir` | `""` | Condivisione dati tra IDE |
| `maxSessions` / `oldestSessionDate` / `sessionRetentionDays` | `0` / `""` / `0` | Limiti |
| `maxLineLengthChars` | `1000000` | Protezione righe giganti |
| `sessions.pageSize` | `200` | Paginazione |
| `sessions.doubleClickAction` | `"reader"` | `reader` \| `resume` |
| `folders.allowMultiple` | `false` | Sessione in più cartelle |
| `tags.autoApply` / `tags.rules` | `false` / `[]` | Auto-tag |
| `activeSessionWindowMinutes` | `120` | Sessione "attiva" |
| `workItemPattern` | `""` | Regex work item |
| `resume.strategyOrder` | `["native","cli","newChatWithContext","clipboard"]` | Ordine strategie |
| `resume.defaultTarget` | `"same-tool"` | `same-tool` \| id target |
| `resume.autoSend` | `false` | Invio automatico |
| `resume.previewPack` | `"cross-tool"` | Anteprima pack |
| `resume.packProfile` | `"balanced"` | `minimal` \| `balanced` \| `full` |
| `resume.packLocation` | `"storage"` | `storage` \| `workspace` \| `temp` |
| `resume.attachFiles` | `true` | Allegare file citati se il target lo supporta |
| `resume.inheritMetadata` | `true` | Tag/cartelle ereditati dalla sessione figlia |
| `resume.recipes` | `{}` | Override ricette comandi |
| `resume.cliPaths` | `{}` | Percorsi espliciti delle CLI (`{"claude": "/opt/bin/claude"}`) |
| `redaction.patterns` | set predefinito | Pattern segreti |
| `semantic.enabled` / `.minScore` / `.maxAgeDays` | `true` / `0.35` / `365` | Ricerca semantica |
| `semantic.modelPath` / `.mirror` / `.provider` | `""` / `""` / `"local"` | Origine modello |
| `ai.enabled` | `true` | Funzioni AI interne |
| `llm.models.*` | `"auto"` | Modello per funzione |
| `llm.providers` | `{}` | Config Ollama/OpenAI-compatible/cloud |
| `llm.allowCloudInBackground` | `false` | Privacy |
| `llm.budget.maxRequestsPerHour` | `120` | Budget |
| `autoClassify.enabled` / `.intervalMinutes` / `.categoryCount` / `.maxDepth` | `true` / `10` / `0` / `2` | Classificazione |
| `kb.autoTagSessions` / `kb.refineLabels` | `true` / `true` | KB |
| `archive.maxAgeDays` / `.maxSizeMB` | `0` / `0` | Archivio |
| `mcp.enabled` / `.port` / `.allowWrites` / `.allowTokenRotation` | `false` / `6789` / `false` / `false` | MCP |
| `rest.enabled` / `.port` / `.enableDocs` | `false` / `6790` / `true` | REST |
| `sync.enabled` / `.backend` | `false` / `"gist"` | Sync |
| `codeLens.enabled` | `true` | CodeLens storico file |
| `pricing` | `{}` | Prezzi per modello (costi stimati) |
| `tips.intervalSeconds` | `900` | Suggerimenti |
| `logLevel` | `"INFO"` | `DEBUG`…`ERROR` |
| `telemetry.local` | `false` | Eventi d'uso solo su file locale |

---

## 12. Comandi e contributi `package.json`

### 12.1 Command Palette (raggruppati, prefisso categoria "Session Vault")
- **Vista**: Show Sessions, Show Analytics, Show Timeline, Show Model Usage, Show Knowledge Base, Show Agent Activity.
- **Cerca**: Search…, Find by Topic (Semantic), Search Annotations, Go to Favorite…, Quick Filter…
- **Filtra & Ordina**: Filter Sessions…, Clear Filters, Configure Sort Order…, Group Sessions…, Save Current Filter as Smart Folder…
- **Sessione**: Open Session…, **Resume Session…**, **Resume With…**, **Resume From Turn…**, Copy Resume Command, Copy Context Pack, Set Status…, Add Tag…, Remove Tag…, Tag Active Session, Move to Folder…, Link to Session…, Edit Description, Rename, Regenerate Title(s), Regenerate Summary, Combine Chats (current view)…, Compare Sessions…
- **Cartelle & Tag**: Create Folder, Create Subfolder, Rename/Delete Folder, Manage Tags…, Rename Tag…, Merge Tags…
- **Archivio**: Archive Session, Delete Archived Copy, Show Archive Statistics.
- **Export**: Export Session/Selected/All/Folder/Excerpt to Markdown, Share as HTML, Export to Obsidian, Export to Notion, Export JSON Backup, Import Conversations…
- **AI**: Choose AI Model…, Generate Knowledge Base, Generate Digest.
- **Integrazioni**: Start/Stop MCP Server, Copy MCP Config…, Rotate MCP Token, Start/Stop REST API, Connect Copilot (@vault), Forget Notion Key.
- **Manutenzione**: Rebuild Index, Manage Watched Workspaces, Detect Sources (diagnostica), Show Output, Open Data Folder, Reset AI Model Cache, Retry Loading AI Model, Configure AI Model Source…, Export Diagnostics Bundle.

### 12.2 Contributi
- `viewsContainers.activitybar`, `views` (8 viste), `viewsWelcome` (stati vuoti con azioni: "Nessuna sorgente trovata — Configura percorsi"), `menus` (`view/title`, `view/item/context` con `when` basati su `viewItem` e context key es. `vault.canResumeNative`), `keybindings` suggerite (non invasive, es. `ctrl+alt+r` resume sessione selezionata quando focus nel tree), `configuration`, `chatParticipants`, `languageModelTools`, `walkthroughs`, `customEditors` (se il reader diventa custom editor per file `.jsonl` di sessione — MAY), `icons` (icone sorgenti come font o SVG).
- `contextValue` delle righe composto per abilitare menu condizionali: `session;src=claude;native;cli;fav;pinned;archived`.

---

## 13. Requisiti non funzionali

### 13.1 Prestazioni (misurate su macchina di riferimento: 8 core, SSD, 16 GB)
| ID | Requisito |
|---|---|
| NFR-PERF-001 | Attivazione estensione < 300 ms; vista sessioni popolata da cache < 1 s con 10.000 sessioni |
| NFR-PERF-002 | Primo indice completo: ≥ 2.000 messaggi/s per JSONL; UI sempre reattiva (nessun task sincrono > 50 ms) |
| NFR-PERF-003 | Ricerca full-text < 200 ms su 1 M di turni (P95); regex < 2 s con banner se troncata |
| NFR-PERF-004 | Apertura reader < 500 ms (primi 50 messaggi), qualunque sia la lunghezza della sessione |
| NFR-PERF-005 | Memoria extension host: < 250 MB a regime con 10.000 sessioni (turni non tenuti in RAM; caricati on demand) |
| NFR-PERF-006 | Aggiornamento live: modifica di un file sessione visibile in UI entro 2 s (watch) / intervallo di polling |
| NFR-PERF-007 | Resume nativo/CLI: azione completata < 3 s; Context Pack senza LLM < 1 s, con LLM < 30 s con progress e annullamento |

### 13.2 Sicurezza e privacy
- **NFR-SEC-001** (MUST) Nessuna scrittura nei file/DB delle sorgenti. Test automatico: suite di integrazione che verifica hash dei fixture prima/dopo. *Eccezione decisa il 2026-12-26:* ripristino di una chat cancellata da Claude Code, solo dopo conferma esplicita, aggiungendo il file mancante e senza mai sovrascrivere (`src/resume/restore.ts`).
- **NFR-SEC-002** (MUST) Nessuna chiamata di rete salvo: download modello embedding, Notion, Gist, provider LLM cloud, controllo aggiornamenti (se implementato) — tutti opt-in o su azione esplicita, tutti elencati in `docs/privacy.md`. Test che intercetta `http/https/net` e fallisce su chiamate non previste.
- **NFR-SEC-003** (MUST) Segreti solo in `SecretStorage`; mai in setting, log, export.
- **NFR-SEC-004** (MUST) Webview: CSP restrittiva, sanificazione HTML, nessun `eval`, messaggi webview↔host validati con zod e whitelist di comandi.
- **NFR-SEC-005** (MUST) Server locali: bind 127.0.0.1, token, rate limit, controllo header `Host` contro DNS rebinding, niente CORS permissivo.
- **NFR-SEC-006** (MUST) Esecuzione di comandi ("Esegui nel terminale", ricette di resume): sempre visibili all'utente prima dell'esecuzione, mai eseguiti in background.
- **NFR-SEC-007** (MUST) Rispetto di **Workspace Trust**: in workspace non attendibili, disabilitare esecuzione comandi e resume via CLI (`capabilities.untrustedWorkspaces: { supported: "limited" }`).
- **NFR-SEC-008** (MUST) Policy aziendali: se le policy disabilitano estensioni/agent (es. Claude/Codex disattivati da impostazioni gestite), i target relativi vengono mostrati come non disponibili con motivo.

### 13.3 Affidabilità
- **NFR-REL-001** Nessuna perdita di metadati utente: scritture atomiche, backup rotanti, ricostruzione da JSON, test di crash (kill durante scrittura).
- **NFR-REL-002** Un adapter che fallisce non impatta gli altri (isolamento, circuit breaker: dopo 5 errori consecutivi l'adapter si sospende per 10 min e mostra stato nella diagnostica).
- **NFR-REL-003** Upgrade dell'estensione: migrazioni automatiche con backup preventivo.

### 13.4 Compatibilità
- **NFR-CMP-001** Windows 10+/11 (x64, arm64), macOS 12+ (x64, arm64), Linux (x64, arm64; glibc e musl/Alpine se si usano moduli nativi ⇒ build dedicate o fallback WASM).
- **NFR-CMP-002** VS Code Stable e Insiders; Cursor, Windsurf, VSCodium via Open VSX (feature detection per API mancanti: chat participant, `vscode.lm`, LM tools).
- **NFR-CMP-003** Remote SSH / WSL / Dev Containers / Codespaces: documentare dove gira l'estensione e quali sorgenti vede; permettere percorsi aggiuntivi.
- **NFR-CMP-004** Percorsi con spazi, Unicode, path lunghi Windows (`\\?\`), case-insensitivity su Windows/macOS.

### 13.5 Usabilità, accessibilità, i18n
- **NFR-UX-001** Tutte le stringhe via `vscode.l10n.t` / `package.nls.*`; italiano e inglese completi al rilascio; formati data/numero con `Intl` secondo `vscode.env.language`.
- **NFR-UX-002** Supporto temi chiaro/scuro/alto contrasto; solo variabili `--vscode-*` nelle webview.
- **NFR-UX-003** Screen reader: `accessibilityInformation` sui TreeItem, ARIA nelle webview, ordine di tab logico.
- **NFR-UX-004** Stati vuoti informativi ovunque (nessuna vista bianca senza spiegazione).

### 13.6 Manutenibilità
- **NFR-MNT-001** Copertura test ≥ 80% su `core`, `adapters`, `storage`, `resume`, `search`; ≥ 60% complessiva.
- **NFR-MNT-002** Ogni adapter documentato (`docs/adapters/<id>.md`) con data di verifica e versione tool; job CI mensile "format drift" che rigira i parser sui fixture più recenti.
- **NFR-MNT-003** Log strutturati (`[timestamp] [livello] [componente] messaggio {json}`) nell'output channel; comando "Export Diagnostics Bundle" (log + versioni + capacità adapter + conteggi, **senza contenuti delle chat**).

---

## 14. Build, packaging e rilascio
- **TR-PKG-001** (MUST) esbuild con bundle separati: extension host (CJS, `platform: node`, `external: ['vscode', moduli nativi]`), worker, webview (ESM, browser).
- **TR-PKG-002** (MUST) Moduli nativi (es. `better-sqlite3`, `onnxruntime-node`): pubblicare **VSIX per piattaforma** (`vsce package --target win32-x64 | win32-arm64 | darwin-x64 | darwin-arm64 | linux-x64 | linux-arm64 | alpine-x64 …`) con binari compilati per l'ABI Electron della versione minima supportata (`@electron/rebuild` / `prebuild-install`). In alternativa a `onnxruntime-node`, valutare il backend WASM di transformers.js per evitare un secondo modulo nativo.
- **TR-PKG-003** (MUST) VSIX universale di fallback senza moduli nativi (sql.js + WASM).
- **TR-PKG-004** (MUST) Modello embedding **non** incluso nel VSIX (dimensione); scaricato on demand e pubblicato anche come asset della release GitHub con manifest SHA-256.
- **TR-PKG-005** (MUST) CI (GitHub Actions): lint, typecheck, unit, integration su matrice OS (ubuntu/windows/macos) con `xvfb` su Linux, build VSIX per target, smoke test di caricamento del modulo nativo per ogni target, pubblicazione su VS Code Marketplace e Open VSX con tag semver.
- **TR-PKG-006** (MUST) CHANGELOG con sezioni per versione; note di compatibilità con le versioni dei tool sorgente verificate.
- **TR-PKG-007** (MUST) Licenza del progetto definita all'inizio (es. MIT) e file `THIRD_PARTY_NOTICES` generato dalle dipendenze.

---

## 15. Strategia di test

| Livello | Cosa | Strumenti |
|---|---|---|
| Unit | Parser di ogni adapter su fixture per versione di formato; normalizzazione modelli; replayer Copilot; query parser della ricerca; ranking; Context Pack builder (budget, riduzione, redazione); merge metadati; migrazioni DB | Vitest |
| Property-based | Parser JSONL con righe troncate/corrotte; parsing incrementale (append casuali ⇒ stesso risultato del parsing completo) | fast-check |
| Integration | Attivazione, indicizzazione di una home finta (`HOME` puntata a fixture), tree con filtri/gruppi, reader, comandi, resume con **estensioni finte** che registrano comandi omonimi (`claude-vscode.editor.open` mock) e CLI finte nel PATH (script che scrivono i propri argomenti su file) | @vscode/test-electron |
| Webview | Rendering, ricerca nel transcript, selezione turni, CSP | Playwright o test DOM con happy-dom |
| Sicurezza | Read-only (hash fixture), nessuna rete non prevista, token MCP, DNS rebinding, XSS nei transcript (payload malevoli nei messaggi) | Vitest + test dedicati |
| Prestazioni | Dataset sintetico 10.000 sessioni / 1 M turni; benchmark NFR-PERF | script `bench/` in CI notturna |
| Manuale | Checklist per ogni sorgente reale e ogni target di resume prima di ogni release | `docs/release-checklist.md` |

- **TR-TST-001** (MUST) Fixture anonimizzate: script `scripts/anonymize-fixture` che sostituisce testo con lorem coerente mantenendo struttura, lunghezze e casi limite.
- **TR-TST-002** (MUST) Ogni bug di parsing risolto aggiunge una fixture di regressione.

---

## 16. Rischi e punti da verificare

| # | Rischio | Impatto | Mitigazione |
|---|---|---|---|
| R1 | Formati privati dei tool cambiano | Sorgente invisibile | Adapter versionati, probe di schema, CI "format drift", messaggio chiaro, archivio locale |
| R2 | Comandi di resume nativo non pubblici / rinominati | Resume nativo rotto | Ricette dichiarative sovrascrivibili, verifica post-invocazione, fallback automatico a CLI/contesto |
| R3 | Copilot non espone apertura di sessione per ID a estensioni terze | Niente resume nativo Copilot | Fallback `newChatWithContext` + collegamento automatico della nuova sessione |
| R4 | Moduli nativi incompatibili con l'ABI di Electron di alcuni fork | Estensione non si attiva | VSIX per piattaforma + fallback WASM + feature detection |
| R5 | Privacy: contenuti sensibili inviati a LLM cloud | Fuga dati | Default locali, opt-in, redazione segreti, anteprima pack |
| R6 | Concorrenza multi-finestra/multi-IDE sul DB | Corruzione/perdita metadati | Leader election, WAL, scritture atomiche, merge per campo |
| R7 | Dataset enormi (anni di chat) | Lentezza | Paginazione, caricamento on demand, worker, limiti configurabili |
| R8 | Ambienti remoti: dati su un lato diverso da dove gira l'estensione | Sessioni mancanti | Documentazione + percorsi aggiuntivi + futura modalità doppia (UI+workspace) |

**Elenco di verifiche obbligatorie prima dell'implementazione di ogni adapter/target** ([VERIFICARE] nel testo): percorsi reali su Win/macOS/Linux; struttura file per la versione corrente; ID estensione (`publisher.name`); comandi registrati e loro argomenti; sintassi CLI di resume; comportamento con sessione cancellata; comportamento dopo reload della finestra; policy aziendali che disattivano il tool.

---

## 17. Piano di sviluppo per fasi (con Definition of Done)

**Fase 0 — Fondamenta** (scaffolding, DI, config, logger, i18n, SqlDriver + migrazioni, CI, build per piattaforma, fixture tooling).
DoD: estensione si attiva su tutti gli OS di CI; DB creato; walkthrough vuoto visibile.

**Fase 1 — Indicizzazione nucleo**: adapter Claude Code, Copilot (legacy + agent-host), Codex, Cline/Roo; pipeline incrementale; archivio; watcher.
DoD: fixture parse al 100%; dataset sintetico rispetta NFR-PERF-001/002; test read-only verdi.

**Fase 2 — Pannello Sessioni + Reader**: lista, gruppi, ordinamenti, filtri, paginazione, reader con caricamento progressivo, ricerca nel transcript, chip azioni, link.
DoD: AC-SES-020; reader < 500 ms; accessibilità tastiera.

**Fase 3 — Organizzazione**: metadati utente completi (tag + gestione tag, cartelle annidate + drag-and-drop, preferiti, pin, stato, descrizione, bookmark, annotazioni, link, turni nascosti, smart folder), export/import JSON dei metadati.
DoD: test di crash senza perdita; round-trip export/import identico.

**Fase 4 — Ricerca**: FTS5 + sintassi operatori + regex + pannello risultati; semantica con download verificato e proxy; ibrida RRF.
DoD: NFR-PERF-003; scenario offline e scenario proxy testati.

**Fase 5 — Resume**: registro target e ricette, rilevamento estensioni/CLI/modelli, native+CLI per Claude e Codex, newChatWithContext per Copilot e altri, clipboard, Context Pack (euristico) con budget e redazione, resume da turno, multi-sessione, cambio workspace/nuova finestra, collegamento automatico sessione figlia.
DoD: AC-RES-001…005 verdi con mock e verificati manualmente con i tool reali.

**Fase 6 — Livello LLM**: provider `vscode-lm`, Ollama/OpenAI-compatible, picker modelli, budget, prompt template; Context Pack con LLM; summary, titoli, tag suggeriti.
DoD: funziona con 0 modelli (fallback), con solo Copilot, con solo Ollama.

**Fase 7 — Librerie e attività**: code blocks, prompt library (+ template), agent activity (comandi, tool call, timeline, diff explorer), storico per file/branch/work item, CodeLens.

**Fase 8 — Analitiche**: dashboard, uso modelli, timeline, costi stimati configurabili, digest.

**Fase 9 — Export e Combine**: Markdown (tutte le varianti), HTML con redazione, Obsidian, Notion, Combine con map-reduce.

**Fase 10 — Integrazioni**: MCP server (+ config per client), chat participant `@vault`, LM tools, REST API.

**Fase 11 — Altri adapter**: Cursor, Windsurf, Aider, Continue, Amazon Q, Gemini CA, Gemini CLI, Antigravity, Zed, Tabnine, Import manuale (+ inbox).

**Fase 12 — KB e classificazione, sync cloud, onboarding/tips, rifinitura, documentazione utente completa (`docs/user-guide.md` it/en), release 1.0.**

---

## 18. Appendici

### A. Template prompt interni (bozza)

**A.1 Summary (output JSON)**
```
Sistema: Sei un assistente che riassume conversazioni di programmazione. Rispondi SOLO con JSON valido.
Utente: Riassumi questa conversazione in una riga (max 140 caratteri) e indica 3-6 parole chiave.
Schema: {"summary": string, "keywords": string[]}
Conversazione (troncata):
<<<TRANSCRIPT>>>
```

**A.2 Context Pack (output Markdown con sezioni fisse)**
```
Sistema: Prepari un "passaggio di consegne" per un altro assistente AI che continuerà questo lavoro.
Mantieni VERBATIM: comandi, percorsi, messaggi d'errore, versioni, nomi di funzioni.
Non inventare nulla che non sia nella conversazione. Se uno stato è incerto, dillo.
Produci esattamente queste sezioni: ## Obiettivo, ## Stato attuale, ## Decisioni (con riferimenti R#),
## File toccati, ## Problemi aperti, ## Prossimi passi.
Budget massimo: <<<TOKENS>>> token.
Conversazione:
<<<TRANSCRIPT>>>
```

**A.3 Classificazione (output JSON)**
```
Assegna alla conversazione un argomento principale e un sotto-argomento, scegliendo preferibilmente
tra quelli esistenti: <<<EXISTING_TOPICS>>>. Crea un nuovo argomento solo se nessuno è adatto.
Schema: {"topic": string, "subtopic": string, "kbType": "decision"|"learning"|"pattern"|"gotcha"|"architecture"|null}
```

**A.4 Combine (map → reduce)**: map = "estrai punti chiave per argomento con riferimenti alla chat sorgente"; reduce = "unisci per argomento, de-duplica, conserva contraddizioni annotate, chiudi con Prossimi passi e Chat sorgenti".

### B. Esempio di Context Pack (atteso)

```markdown
<!-- vault:resume:claude:7f3c…:R14:2026-12-11T09:12:00Z -->
> Stai riprendendo una conversazione avuta con Claude Code (Claude Sonnet) il 9 dic 2026
> nel progetto `api-gateway`. Non ripetere il lavoro già fatto: conferma lo stato in 2 righe e
> prosegui da "Prossimi passi".

## Obiettivo
Aggiungere retry con backoff al client HTTP verso il servizio pagamenti.

## Stato attuale
Retry implementato in `src/http/client.ts`; 2 test su 14 falliscono per timeout nel mock (R12).

## Decisioni
- Backoff esponenziale con jitter, max 3 tentativi (R6).
- Nessun retry su POST non idempotenti (R9).

## File toccati
- `src/http/client.ts` (edit) · `test/http/client.test.ts` (edit)

## Problemi aperti
- `npm test` → exit 1: `Timeout - Async callback was not invoked within 5000 ms` (R13)

## Prossimi passi
1. Usare fake timers nei test di retry.
2. Aggiungere metrica `http_retry_total`.

## Note dell'utente
📝 su R9: "verificare con il team pagamenti se PUT è idempotente".

## Ultimi turni (verbatim)
**P13 · Tu**: …
**R13 · Claude**: …
```

### C. Checklist "Definition of Done" per ogni requisito
1. Implementato con riferimento all'ID nel codice.
2. Test unit/integration che coprono il caso principale e almeno un caso d'errore.
3. Stringhe localizzate it/en.
4. Accessibile da tastiera; funziona in tema chiaro/scuro/alto contrasto.
5. Nessuna regressione prestazionale oltre il 10% sui benchmark.
6. Documentato nella guida utente (sezione e, se è un setting, tabella setting).
7. Per adapter/target: `docs/adapters/<id>.md` aggiornato con data e versione verificata.

### D. Mappa user story → requisiti
| User story | Requisiti |
|---|---|
| US-01 | FR-SRH-001…008 |
| US-02 | FR-SES-050…055, FR-SES-020 |
| US-03 | FR-SES-040…044 |
| US-04 | FR-SES-061, FR-RDR-008 |
| US-05 | FR-SES-030/031, FR-SES-012 |
| US-06 | FR-RES-001…009, 9.3.4 |
| US-07 | FR-RES-002, FR-RES-050…055 |
| US-08 | FR-RES-030…032 |
| US-09 | FR-CMB-001…004 |
| US-10 | FR-FH-001…003 |
| US-11 | FR-DIG-001 |
| US-12 | FR-MCP-001…008, FR-CP-003 |
| US-13 | FR-EXP-003 |
| US-14 | FR-AN-001…004 |
| US-15 | FR-SES-080…082 |
