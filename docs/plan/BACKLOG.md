# Backlog

Legenda: ✅ fatto · 🔄 in corso · ⏳ da fare · ⏸ rimandato (motivo) · ❓ serve input utente

## ✅ Crescita prodotto — scheda Marketplace (2026-12-15)
- ✅ M1 · Dati demo sintetici ricchi (`scripts/demo/make-demo-data.mjs`: 7 Claude + 2 Codex + fixture Copilot/Continue/Cline, 4 progetti, date da oggi a 40 giorni fa) — mai chat reali
- ✅ M2 · `scripts/demo/record.mjs`: istanza VS Code isolata, scene scriptate (`scenes.js`), cattura della sola finestra di prova, GIF via mp4 intermedio (le catture hanno alpha) → `media/demo/{search,organize,sort,reader,resume}.gif` + `still.png` (esclusi dalla VSIX, serviti da GitHub)
- ✅ Bug trovati registrando e corretti (con test): conteggio cartelle senza sottocartelle; benvenuto "nessuna sessione" mostrato quando una ricerca non trova nulla; sessioni con risultati non espanse (VS Code riusava lo stato per id); markdown grezzo nelle righe trovate; `Cmd+Alt+F` rubava Trova e sostituisci
- ✅ M3 · README Marketplace riscritto: hero, tabella feature, tool supportati, sezioni con GIF, sintassi query, scorciatoie, impostazioni, FAQ, privacy, roadmap, badge shields.io
- ✅ M4 · Metadati: descrizione en/it riscritta, 25 keyword, banner scuro
- ✅ M5 · **v0.1.1 pubblicata** (2026-12-15) sul VS Code Marketplace (primo tentativo: timeout del Marketplace, rilanciato) e caricata su Open VSX + GitHub Release
- ✅ Immagini README con URL assoluti `raw.githubusercontent.com` (i link `github.com/.../raw/HEAD` generati da vsce rispondono 404) · `.vscodeignore`: in vsce le inclusioni `!` vincono sempre → media elencati puntualmente, GIF fuori dalla VSIX (577 KB)
- ❓ Open VSX: entrambe le versioni accettate ("Published") ma il namespace non ha estensioni pubbliche → l'utente deve controllare lo stato (revisione/scansione) da open-vsx.org/user-settings/extensions

## ✅ Feedback utente 2026-12-15 (v0.1.1)
- ✅ B1 · Icona activity bar invisibile → era disegnata solo a tratti (stroke) e VS Code la usa come maschera: rifatta a forme piene (fumetto + scia di punti). Prima il file mancava proprio (`vault.svg`)
- ✅ B2 · La ricerca non trova sessioni. Diagnosi sui dati reali (copia del DB): il motore FTS trova tutto; ma (a) il filtro dell'albero cercava solo titolo/descrizione/riassunto, non i messaggi; (b) la ricerca QuickPick partiva limitata al workspace corrente → risolto dal pannello B3: cerca in titoli + messaggi, in tutti i workspace, con match per prefisso mentre scrivi ("market" → "marketplace")
- ✅ B3 · Pannello di ricerca e filtri **dentro la sidebar** (non la QuickPick in alto): filtro live mentre scrivo, le sessioni senza riscontri spariscono, quelle con riscontri mostrano un sotto-albero con le righe trovate → vista webview "Cerca e filtra" sopra Sessioni: ricerca live, righe evidenziate, clic = apre il lettore su quel messaggio con la parola evidenziata; filtri sorgente/stato/periodo/preferiti/tutti i workspace. La QuickPick resta come "Ricerca rapida"
- ✅ B4 · Ordinamento nel pannello: ultima modifica (default), creazione, titolo, lunghezza, ultima ripresa, workspace + ↑/↓; i gruppi per data seguono la data e la direzione scelte
- ✅ Ritocco grafico richiesto (2026-12-15): tendine con bordo arrotondato, freccia nel colore del tema, più spaziatura; direzione d'ordinamento come pulsante compatto ↓/↑; contatore risultati sotto la casella di ricerca; righe dei Filtri spaziate (contenitore flex dedicato: Chromium ignora `gap` su `<details>`)
- ✅ Verificato: 29 unit test, 40 passi di integrazione, controllo visivo su istanza VS Code con dati sintetici

## Fase 0 — Fondamenta
- ✅ Scaffolding repo, package.json (generato da `scripts/gen-manifest.py`), esbuild, tsconfig strict
- ✅ Logger strutturato + output channel (NFR-MNT-003)
- ✅ Config tipizzata (sez. 11)
- ✅ SqlDriver node:sqlite + sql.js (sql.js senza FTS5 ⇒ ricerca LIKE degradata), migrazioni (TR-DB-001..004)
- ✅ i18n en/it (218 stringhe host + manifest), `scripts/extract-l10n.mjs` segnala le mancanti
- ✅ Vitest: 23 test (adapter, pipeline, read-only, archivio, ricerca, query, metadati, pack, redazione, ricette)

## Fase 1 — Indicizzazione
- ✅ Adapter Claude Code (verificato su dati reali 2.1.345) · ⏳ sidechain/subagent come sotto-thread
- ✅ Adapter Codex (rollout jsonl, verificato su dati reali)
- ✅ Adapter Copilot legacy (.json v3 + .jsonl op-log, verificato) · ⏳ Copilot agent-host (`~/.copilot/session-state`)
- ✅ Adapter Continue (verificato)
- ✅ Adapter Cline / Roo / Kilo (da formato documentato, ❗ non verificato: tool non installati)
- ✅ Indexer (skip file invariati mtime+size+versione adapter) + watcher 750 ms + circuit breaker · ⏳ parsing incrementale per offset (TR-ADP-002) · ⏳ worker thread (ADR-002)
- ✅ Archivio + sessioni archived-only + ripristino dopo Rebuild + pruning (solo copie con originale ancora presente)

## Fase 2 — UI
- ✅ Tree Sessions: gruppi (9 modalità), ordinamento multi-chiave, paginazione 200, tooltip, contextValue, DnD, pinned
- ✅ Quick filter con operatori, "contiene…" full-text, smart folder · ⏳ dialogo filtri a form
- ✅ Reader webview (CSP, progressivo 50/20, find con regex, chip azioni, diff nativo, selezione turni, bookmark, annotazioni, entità, relazioni)

## Fase 3 — Organizzazione
- ✅ Tag + gestione tag · Cartelle annidate + DnD · Preferiti/pin · Stato · Colore · Descrizione · Bookmark/annotazioni · Link bidirezionali · Turni nascosti · Export/import JSON (round-trip testato) · mirror JSON atomico con 10 backup

### Bug dalla prova utente (2026-12-11) — risolti e coperti da test di integrazione
- ✅ Cartelle invisibili se il raggruppamento non era "Cartella" → nodo **Cartelle** sempre visibile in cima (+ "Nuova cartella" dal menu contestuale)
- ✅ Preferiti senza feedback → gruppo **Preferiti**, stella piena inline per rimuovere, messaggio in status bar
- ✅ Scope "workspace" nascondeva sessioni senza dirlo → messaggio "Mostro X di Y…" e pulsante globo nella barra del pannello; pinned/preferiti/cartelle ignorano lo scope
- ✅ Due finestre: la finestra leader non vedeva le modifiche dell'altra → sync via `PRAGMA data_version` in tutte le finestre (baseline all'avvio), mirror JSON scritto dal DB
- ✅ `folder:` ora fa match per prefisso di segmento (`folder:acme` trova "Acme Corp")
- ✅ Comandi pilotabili da argomenti (test/API) · suite di integrazione con 31 passi che verifica metadati **e** albero renderizzato

## Fase 4 — Ricerca
- ✅ FTS5 BM25 + boost + parser query + regex (budget 50 ms) + QuickPick con scope/ruolo · ⏳ indice trigram · ⏳ pannello risultati persistente
- ⏸ Semantica (transformers.js) — dopo v0.1

## Fase 5 — Resume
- ✅ Ricette dichiarative + override utente + conferma binari non builtin
- ✅ Claude native (`claude-vscode.editor.open`) + CLI `claude --resume` (+ fork)
- ✅ Codex CLI · Copilot new chat · Continue/Cline (appunti+focus) · Gemini/Aider CLI · clipboard — ❗ native Codex da verificare
- ✅ Context Pack euristico + budget + redazione · resume da turno · multi-sessione · cambio workspace/nuova finestra · verifica + fallback · collegamento sessione figlia

## Rilascio
- ✅ Nome scelto: **ChatTrail** (2026-12-11): libero su Marketplace, Open VSX (namespace), GitHub (org), npm. Prefisso interno `chattrail.*`. Nota: esiste "Session Trail" (solo Claude Code) → ci differenziamo come multi-tool + resume
- ✅ Publisher ID `danieleciattaglia` (display "Daniele Ciattaglia") · autore/copyright **Reeo** · licenza MIT · repo `github.com/ScientistMe/chattrail` (pubblico, da creare)
- ✅ Repo pubblico creato e pushato (2026-12-12): https://github.com/ScientistMe/chattrail — commit firmati "Reeo" con email noreply GitHub (config locale al repo); CI verde su macOS/Linux/Windows
- ✅ Fix emerso dalla CI Windows: i percorsi workspace mantengono il proprio formato (POSIX/win32) su ogni OS
- ✅ **v0.1.0 pubblicata sul VS Code Marketplace** (2026-12-12) — https://marketplace.visualstudio.com/items?itemName=danieleciattaglia.chattrail
- ✅ **v0.1.0 pubblicata su Open VSX** (2026-12-12, namespace `danieleciattaglia` creato; primo token invalido, rigenerato) — in attesa di comparire pubblicamente (controlli Open VSX) · GitHub Release v0.1.0 con VSIX
- ✅ v0.1.1 pubblicata (B1–B4 + scheda Marketplace)
- ✅ Note delle GitHub Release generate dal CHANGELOG (`scripts/release-notes.mjs` nel workflow); v0.1.0–v0.1.2 aggiornate. Marketplace/Open VSX mostrano CHANGELOG.md dal VSIX
- ✅ v0.2.0 rilasciata (2026-12-15): fix Copilot CLI (prompt VS Code, titoli), leader multi-finestra con versione, compattazione/condivisione, archivio gzip
- ✅ v0.2.1 rilasciata (2026-12-15): solo documentazione Marketplace (menu contestuale, GIF compattazione)
- ✅ v0.2.2 rilasciata (2026-12-15): titoli Copilot CLI da VS Code, "Titolo — inizio chat", tooltip compatto, badge Marketplace, GIF aggiornate
- ✅ v0.1.2 rilasciata (2026-12-15): adapter Copilot CLI/agent, chat Copilot lunghe, cartelle Claude/Codex, diagnostica, breaker
- ✅ Workflow release ripetibile (`--skip-duplicate`, workflow_dispatch) · fix icona activity bar (`media/chattrail.svg`)
- ✅ v0.1.0 installata in locale per la prova (2026-12-11)

### Segnalazione utente 2026-12-15 — "vedo solo le chat dal 26 novembre" (v0.1.2)
- Precisazione utente: mancano le sessioni **più recenti** (26/11 → oggi), nessun `parse failed` nel log. Su questo Mac non riproducibile (sessioni di oggi indicizzate)
- ✅ Ipotesi principale: le nuove sessioni sono in un'altra cartella. Claude Code legge ora `$CLAUDE_CONFIG_DIR` + `~/.claude` + `~/.config/claude` (XDG), Codex `$CODEX_HOME` + `~/.codex`; cartelle alias (symlink) lette una volta sola. Test unitario
- ✅ "Detect Sources" riscritto: cartelle (trovate/mancanti) con n. file e data file più recente, sessioni indicizzate e ultima attività per tool, cosa nasconde la vista (altri workspace, ricerca, filtri, limiti). Step di integrazione
- Precisazione utente: le chat mancanti sono soprattutto di **Copilot**
- ✅ Causa trovata: l'oplog `.jsonl` di Copilot viene compattato da VS Code in una sola riga `kind:0` con tutta la sessione; oltre 1M caratteri `readJsonl` la sostituiva con un placeholder → 0 richieste → sessione scartata in silenzio (solo log debug). Fix: nessun limite di riga per Copilot, adapter v2 (rilettura dei file già visti). Test che fallisce col codice precedente
- ✅ File "consistenti" (>4 KB) da cui non si ricava nessuna sessione: log `no session recognized` (con chiavi di primo livello, mai contenuto) + conteggio in "Detect Sources"
- ✅ `scripts/probe-copilot.mjs`: sonda in sola lettura (data, dimensione, riga più lunga) da far girare sul PC dell'utente
- ✅ Sonda sul PC utente: 195 file Copilot, 3 di ottobre con riga > 1M (persi, ora recuperati) — ma il file più recente è del 20/11: **le chat recenti non sono più in `chatSessions`**
- ✅ `scripts/probe-copilot-where.mjs`: cartelle con file modificati negli ultimi N giorni (hash/id mascherati) + chiavi chat in `state.vscdb` (solo nomi e dimensioni)
- ✅ Trovata (PC utente, Linux): le chat Copilot recenti sono sessioni dell'**agent host Copilot CLI** in `~/.copilot/session-state/<id>/*.jsonl` (44 sessioni, 614 MB, fino a oggi) + `~/.copilot/*.db`; VS Code non scrive più in `chatSessions` per queste chat
- ✅ `scripts/probe-copilot-schema.mjs`: sonda della sola struttura (tipi evento, campi, enum) — testata: nessun testo/percorso stampato
- ✅ Schema reale ricevuto (eventi `session.start`, `user.message`, `assistant.message`, `tool.execution_*`, `session.usage_record`, hook, sub-agent; `workspace.yaml`; `session-store.db`)
- ✅ Nuovo adapter **`copilot-agent`** ("Copilot CLI"): prompt (non `transformedContent`), risposte unite per turno, tool/comandi/modifiche file, modelli, branch/commit/repo, token reali; esclude sub-agent, hook, `model.*`, cartelle `.`; titolo da `workspace.yaml name`. Fixture sintetica + test. Doc `docs/adapters/copilot-agent.md`
- ✅ Recipe `copilot-cli`: `copilot --resume <id>` / `copilot -i` — ⚠️ da documentazione, non eseguita (Copilot CLI assente su questo Mac)
- ✅ Impostazioni `chattrail.sources.copilot-agent.enabled/path`; README aggiornato
- ✅ Causa: il circuit breaker per adapter (5 errori → pausa 10 min) durante la scansione completa (ordinata dalle più recenti) saltava in silenzio tutti i file più vecchi. Ora la scansione completa legge sempre tutti i file; il breaker resta solo per i reindex da watcher
- ✅ Avviso una tantum con il numero di file illeggibili + "Show details" (log con i percorsi)
- ✅ Paginazione evidente: gruppo "200 of N", riga "Show more sessions" con "N more not shown"
- ✅ Test unitario: 8 file recenti illeggibili + 20 vecchi → 20 indicizzati (con il codice precedente: 0)
- ❓ Da verificare sul PC dell'utente: righe `parse failed` in Output → ChatTrail; pulizia automatica di Claude Code (`cleanupPeriodDays`, default 30 giorni)

### Segnalazione utente 2026-12-15 (2) — con la 0.1.2 le sessioni Copilot CLI ancora assenti
Diagnosi con prompt eseguito sul PC utente (solo conteggi): `smoke` del repo → copilot-agent 82 file, solo 14 sessioni; nei 68 scartati il 100% dei `user.message` ha `parentAgentTaskId`. L'indice dell'utente: `session-state` mai scansionato, file Copilot tutti ancora `adapter v1` ⇒ l'indicizzatore 0.1.2 non è mai partito.
- ✅ Adapter `copilot-agent` v2: `parentAgentTaskId` è su ogni prompt di VS Code → escludo solo eventi con `agentId` di primo livello (sub-agent interni) se esiste un thread principale; sessioni con `source: agent-<id>` indicizzate e collegate come figlie (reader: "Derivata da" / "Fork / derivate" anche per link creati dal tool). Fixture aggiornata alla forma reale + sessione delegata
- ✅ Leader multi-finestra con versione nel lock: una versione più nuova subentra a una finestra viva con versione vecchia (0.1.x non scriveva la versione) e chiede di ricaricare le altre finestre; il leader vecchio-ma-aggiornato cede a uno più nuovo. Test
- ✅ Verifica sul PC utente dopo il fix: copilot-agent **82/82** sessioni riconosciute (prima 14)
- ✅ Titoli `|-`: `workspace.yaml` scrive i nomi lunghi come block scalar YAML (`name: |-` + righe indentate); `parseFlatYaml` gestisce block scalar, stringhe quotate su più righe; titoli ridotti a una riga (anche Copilot Chat `customTitle`). Adapter copilot-agent v3, copilot v3
- ✅ Script diagnostici: `scripts/diagnose-db.mjs` (indice ChatTrail: conteggi/date per sorgente, parse_state), `smoke-adapters` modalità dettaglio, motivo dettagliato quando un file non produce sessioni

## Compattazione sessioni (richiesta utente 2026-12-15) — v0.2.0
Scelte utente: riassunto **AI + fallback senza AI**; usi: continuare da riassunto, riassunto nel reader, archivio più leggero, condivisione (collega / altro LLM). Anticipa parte della Fase 6 (FR-RES-052 modalità LLM, FR-LLM-010..014).
- ✅ C1 · Livello LLM via `vscode.lm`: scelta modello (`ChatTrail: Choose AI Model…`, setting `chattrail.llm.model` = vuoto/`none`/`<vendor>/<id>`), consenso esplicito per modello prima di inviare contenuti (FR-LLM-013), segreti sempre redatti
- ✅ C2 · Compattatore (core vscode-free): sessione → blocchi per budget token → riassunto "rolling" in JSON validato con zod (+1 retry, FR-LLM-014) → Markdown (Riassunto, Decisioni, File, Problemi aperti, Prossimi passi, Fatti chiave); fallback euristico; annullabile, con avanzamento
- ✅ C3 · Riassunto salvato nei metadati di ChatTrail (mai nei file dei tool), ricercabile, mostrato in cima al reader con stato "superato" se la sessione è cambiata
- ✅ C4 · "Continua dal riassunto": nuova chat (stesso tool o altro) con Context Pack = riassunto + ultimi turni
- ✅ C5 · "Condividi contesto…": copia/salva/apri il riassunto o il pack completo, redatto, per un collega o un altro LLM
- ✅ C6 · Archivio più leggero: copie gzip, senza rumore (hook, payload `model.*`) per Copilot CLI; migrazione delle copie esistenti; ripristino da `.gz`; copia non più sincrona né a ogni modifica
- ❓ Percorso AI reale (`vscode.lm.sendRequest`) non provato su questo Mac: nessun modello installato (niente Copilot); provato con modello finto nei test unitari e senza AI nei test di integrazione
- ✅ C7 · Test unitari (modello finto: blocchi, retry JSON, redazione, fallback; archivio gz) + integrazione (comandi, reader, condivisione) · CHANGELOG · README
- ✅ C8 · Scheda Marketplace: GIF `media/demo/compact.gif` (scena demo `compact`, demo senza AI con `chattrail.llm.model: none`), sezione README "🖱️ Right-click a session" con tutte le 25 azioni del menu contestuale + menu cartella, riga nella tabella funzioni
- ❓ Menu contestuale nativo non registrabile in GIF senza pilotare mouse/tastiera reali: documentato con tabella


### Segnalazione utente 2026-12-15 (3) — titoli Copilot e "Titolo — inizio chat"
- ✅ Le sessioni Copilot CLI mostravano il primo prompt: `workspace.yaml` `name` = primo prompt se la chat non è rinominata. Il titolo visto in VS Code è in `workspaceStorage/*/state.vscdb` → `chat.ChatSessionStore.index` → `entries["agent-host-copilotcli:/<id>"].title` (trovato sul PC dell'utente con `scripts/probe-copilot-titles.mjs`, solo posizioni)
- ✅ `VsCodeChatTitles` (vscode-free): copia temporanea dei DB, lettura in sola lettura, cache per mtime/size (+ `-wal`), refresh ogni pass completo e max ogni 30 s dopo un reindex; l'indexer applica il titolo al parse e aggiorna le righe già indicizzate (`Repository.setTitle`)
- ✅ Colonna `first_prompt` (migrazione 2 con backfill dai turni); riga sessione = titolo + "— inizio chat" nella description (attenuata), solo se diverso dal titolo; anche nel tooltip. Il grassetto nelle label degli alberi non esiste: gli highlights sembrano match di ricerca, scartati dopo la prova
- ✅ Test unitari (state.vscdb sintetico, rinomina, regole titolo/inizio, migrazione) · demo con titoli `ai-title` · GIF ri-registrate
- ❌→✅ 0.2.2 non mostrava i titoli: l'id di VS Code (`agent-host-copilotcli:/<id>`) NON è l'id della sessione Copilot CLI (0/104 uguali, probe 3). Collegamento: id di VS Code citato in `user.message.transformedContent`/allegati (adapter `hostRefs`, colonna `host_refs`, migrazione 3, adapter v4) poi ora di creazione ±5 s se univoca; titoli anche da `agentSessions.model.cache`. Test con id diversi come nella realtà
- ✅ Verifica sul PC utente con `scripts/probe-copilot-titles4.mjs`: 48/82 sessioni con titolo (30 per contenuto, 18 per ora), controllo incrociato 8/8 concordi, 0 discordi. Cartella prima dell'id: `agentSessionData`
- ✅ 34 sessioni senza titolo: `~/.config/Code/agentSessionData/<vscodeId>/session.db` contiene `sdkSessionId` (= id CLI) in `session_metadata` / `turn_usage` → collegamento diretto, 84/90 sessioni, 70 con titolo (probe 7). Letto una volta per chat (link salvati in kv), solo chat con titolo, copia temporanea; log del driver silenziato per le copie
- ✅ v0.2.3 rilasciata (2026-12-15)
- ✅ v0.2.4 rilasciata (2026-12-15): collegamento diretto agentSessionData → titoli Copilot CLI
- ⏳ Conferma utente: quante sessioni Copilot mostrano il titolo dopo la 0.2.4 (atteso ~70/82)
- ✅ Tooltip sessione copriva le righe sotto: posizione/opacità degli hover non sono controllabili dalle estensioni (li posiziona VS Code). Tooltip compatto di default (titolo, inizio chat, tool · progetto · data · tag) + setting `chattrail.sessions.tooltip` = compact/full/off

## Fasi successive (dopo v0.1)
- ⏳ Fase 6 LLM (vscode.lm, Ollama) · Fase 7 librerie prompt/codice, Agent Activity, storico per file (status bar/CodeLens) · Fase 8 analytics · Fase 9 export HTML/Obsidian/Notion, Combine · Fase 10 MCP/@chattrail/REST · Fase 11 Cursor/Windsurf/Aider/Gemini/… · Fase 12 KB/sync
- ⏳ Highlight sintassi nel reader · Confronta sessioni · Walkthrough con media dedicati

## Proposte 2026-12-22 (approvate, v0.3.0)

- ✅ **Resume nativo Copilot Chat** (`copilot`): `vscode.open` su `vscode-chat-session://local/<base64url(sessionId)>`, poi `workbench.action.chat.openInSidebar`. Provato su VS Code 1.130 isolato con una chat sintetica: si apre col suo titolo e passa nella sidebar, senza scritture di ChatTrail (NFR-SEC-001). Id inesistente ⇒ VS Code apre una chat vuota senza errore: controllare prima che il file esista. La chat si carica solo dal workspace a cui appartiene ⇒ aprire prima quella cartella.
- 🔶 **Resume nativo sessioni agente Copilot** (`copilot-agent`): stesso metodo con `agent-host-copilotcli:/<vscodeId>` (id già ricavato per i titoli). Implementato, **non provato**: serve una verifica sulla macchina dell'utente. La CLI resta solo come ripiego.
- ✅ **Dashboard d'uso** (FR-AN-001/002/004/005), con costi stimati solo sui prezzi inseriti dall'utente.
- ✅ Altre idee: riepilogo giornaliero/settimanale, "chat già fatta" (sessioni simili), chat rimaste in sospeso, storico AI per file, libreria di prompt.
- ⏳ Da verificare: invio di un nuovo messaggio in una chat Copilot riaperta (nel profilo di prova Copilot non ha l'accesso).
- ✅ **Multilingua** (NFR-UX-001): en, it, es, fr, de, zh-cn, hi; impostazione `chattrail.language`; `test/unit/l10n.test.ts` blocca testi mancanti o segnaposto rotti. Menu/comandi/impostazioni seguono VS Code (nessun language pack hindi).
- ⏳ Traduzioni es/fr/de/zh-cn/hi da far rileggere a madrelingua.
- ⏳ Tipo di lavoro, chat in sospeso (frasi come "prossimi passi") e parole ignorate nelle chat simili: regole solo in inglese e italiano, da estendere alle altre lingue.
- ⏳ Descrizione Marketplace (README) solo in inglese, con un riassunto in italiano.
- ✅ **v0.3.0 pubblicata il 2026-12-23** (Marketplace, Open VSX, GitHub Release). Il primo tentativo è fallito perché Azure DevOps non era disponibile: basta `gh run rerun <id> --failed`.

## Resume Claude (segnalazione utente 2026-12-26)
- ✅ Riprendi apriva il Context Pack `.md` invece della chat: Claude Code aveva cancellato l'originale (pulizia dopo 30 giorni) → ripristino dall'archivio con conferma (eccezione a NFR-SEC-001 decisa dall'utente)
- ✅ "Nuova chat con contesto" in errore con Claude 2.1.358 (`null` come id) · ✅ rispetta sidebar/scheda e non cambia più `claudeCode.preferredLocation` · ✅ "Apri qui" tolto per l'estensione Claude (cerca solo nel progetto aperto)
- ✅ Verifiche: 69 unit, 51 passi di integrazione su VS Code 1.130 e 1.151, prova con la vera estensione Claude in profilo isolato
- ✅ Ripristino confermato dall'utente su una chat vera (2026-12-26) · ❓ invio di un nuovo messaggio dopo il ripristino: non confermato esplicitamente
- ⏳ Chat Claude ancora presente ma con cartella di progetto spostata o eliminata: Claude non la trova dalla cartella aperta

## Proposte 2026-12-26 (ordine concordato, da iniziare)
Vincolo: niente server MCP (bloccati nell'azienda dell'utente); ChatTrail non chiama un'AI propria.
- 🔄 1 · Memoria condivisa (con cartelle e file del progetto scelti dall'utente, `chattrail.memory.folders`; `.chattrail/decisions` sempre inclusa; percorsi fuori dal progetto solo dalle impostazioni personali; Markdown e testo): pulsante "Chiedi con memoria" + strumento per Copilot (`lm.registerTool`; blocco aziendale separato: `chat.extensionTools.enabled`)
- ⏳ 2 · "Perché questo codice è così?" · ⏳ 3 · Regole dalle correzioni ripetute · ⏳ 4 · Descrizione PR dalle chat
- ⏳ 5 · Memoria del team in `.chattrail/decisions/`, con rimando nei file di istruzioni
