#!/usr/bin/env python3
"""Generates package.json contributes + package.nls.json / package.nls.it.json from one table (NFR-UX-001).
The other languages (package.nls.<lang>.json) are edited by hand; test/unit/l10n.test.ts fails when a key is missing."""
import json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent

# id, icon, en, it
CMDS = [
 ("chattrail.search","$(search)","Search…","Cerca…"),
 ("chattrail.quickSearch","$(search)","Quick Search (Command Bar)…","Ricerca rapida (barra comandi)…"),
 ("chattrail.searchAnnotations",None,"Search Annotations","Cerca nelle annotazioni"),
 ("chattrail.goToFavorite","$(star-full)","Go to Favorite…","Vai a preferito…"),
 ("chattrail.quickFilter","$(filter)","Filter Sessions…","Filtra sessioni…"),
 ("chattrail.filterContains","$(text-size)","Filter: Messages Contain…","Filtro: i messaggi contengono…"),
 ("chattrail.clearFilters","$(clear-all)","Clear Filters","Rimuovi filtri"),
 ("chattrail.groupBy","$(group-by-ref-type)","Group Sessions…","Raggruppa sessioni…"),
 ("chattrail.configureSort","$(list-ordered)","Configure Sort Order…","Configura ordinamento…"),
 ("chattrail.saveSmartFolder","$(filter-filled)","Save Current Filter as Smart Folder…","Salva filtro come cartella intelligente…"),
 ("chattrail.toggleScope","$(globe)","Toggle Scope (Workspace / All)","Cambia ambito (workspace / tutte)"),
 ("chattrail.refresh","$(refresh)","Refresh","Aggiorna"),
 ("chattrail.rebuildIndex",None,"Rebuild Index","Ricostruisci indice"),
 ("chattrail.openDashboard","$(graph)","Open Dashboard","Apri dashboard"),
 ("chattrail.showUnfinished","$(debug-pause)","Unfinished Chats","Chat in sospeso"),
 ("chattrail.recap","$(calendar)","Recap (Stand-up)","Riepilogo (stand-up)"),
 ("chattrail.findSimilar","$(lightbulb)","Find Similar Chats…","Trova chat simili…"),
 ("chattrail.fileHistory","$(history)","AI History of This File","Storia AI di questo file"),
 ("chattrail.openPrompts","$(library)","Prompt Library","Libreria di prompt"),
 ("chattrail.usePrompt",None,"Use a Prompt…","Usa un prompt…"),
 ("chattrail.savePrompt",None,"Save Selection as Prompt","Salva la selezione come prompt"),
 ("chattrail.openSession","$(book)","Open Session…","Apri sessione…"),
 ("chattrail.resume","$(play)","Resume Session","Riprendi sessione"),
 ("chattrail.resumeWith","$(debug-alt)","Resume With…","Riprendi con…"),
 ("chattrail.resumeFromTurn","$(debug-step-back)","Resume From Turn…","Riprendi da turno…"),
 ("chattrail.resumeTogether","$(combine)","Resume Together…","Riprendi insieme…"),
 ("chattrail.copyResumeCommand","$(terminal)","Copy Resume Command","Copia comando di resume"),
 ("chattrail.copyContextPack","$(clippy)","Copy Context Pack","Copia Context Pack"),
 ("chattrail.toggleFavorite","$(star-empty)","Toggle Favorite","Preferito sì/no"),
 ("chattrail.unfavorite","$(star-full)","Remove from Favorites","Rimuovi dai preferiti"),
 ("chattrail.togglePin","$(pin)","Toggle Pin","Fissa/sblocca"),
 ("chattrail.setStatus","$(pass)","Set Status…","Imposta stato…"),
 ("chattrail.setColor","$(symbol-color)","Color Label…","Colore…"),
 ("chattrail.addTag","$(tag)","Add Tag…","Aggiungi tag…"),
 ("chattrail.removeTag",None,"Remove Tag…","Rimuovi tag…"),
 ("chattrail.manageTags","$(tag)","Manage Tags…","Gestisci tag…"),
 ("chattrail.tagActiveSession","$(tag)","Tag Active Session","Tagga la sessione attiva"),
 ("chattrail.moveToFolder","$(folder)","Move to Folder…","Sposta in cartella…"),
 ("chattrail.createFolder","$(new-folder)","Create Folder","Crea cartella"),
 ("chattrail.renameFolder",None,"Rename Folder","Rinomina cartella"),
 ("chattrail.deleteFolder",None,"Delete Folder","Elimina cartella"),
 ("chattrail.setFolderStyle",None,"Folder Color and Icon…","Colore e icona cartella…"),
 ("chattrail.exportFolder",None,"Export Folder to Markdown","Esporta cartella in Markdown"),
 ("chattrail.linkSession","$(link)","Link to Session…","Collega a sessione…"),
 ("chattrail.editDescription","$(note)","Edit Description","Modifica descrizione"),
 ("chattrail.rename",None,"Rename","Rinomina"),
 ("chattrail.regenerateTitle",None,"Reset Title","Ripristina titolo"),
 ("chattrail.hideSession","$(eye-closed)","Hide Session","Nascondi sessione"),
 ("chattrail.unhideSession","$(eye)","Unhide Session","Mostra sessione"),
 ("chattrail.revealSource","$(go-to-file)","Show Source File","Mostra file sorgente"),
 ("chattrail.archiveStats",None,"Show Archive Statistics","Statistiche archivio"),
 ("chattrail.deleteArchivedCopy",None,"Delete Archived Copy","Elimina copia archiviata"),
 ("chattrail.compactSession","$(sparkle)","Compact Session (Summary)","Compatta sessione (riassunto)"),
 ("chattrail.continueFromSummary",None,"Continue from Summary…","Continua dal riassunto…"),
 ("chattrail.shareSummary",None,"Share Context…","Condividi contesto…"),
 ("chattrail.chooseModel",None,"Choose AI Model…","Scegli modello AI…"),
 ("chattrail.compactArchive",None,"Compress Archive","Comprimi archivio"),
 ("chattrail.exportMarkdown","$(markdown)","Export to Markdown","Esporta in Markdown"),
 ("chattrail.exportMetadata",None,"Export Metadata (JSON Backup)","Esporta metadati (backup JSON)"),
 ("chattrail.importMetadata",None,"Import Metadata (JSON Backup)","Importa metadati (backup JSON)"),
 ("chattrail.showOutput",None,"Show Output","Mostra output"),
 ("chattrail.openDataFolder",None,"Open Data Folder","Apri cartella dati"),
 ("chattrail.detectSources",None,"Detect Sources (Diagnostics)","Rileva sorgenti (diagnostica)"),
 ("chattrail.exportDiagnostics",None,"Export Diagnostics Bundle","Esporta pacchetto diagnostica"),
 ("chattrail.sessionClick",None,"Open","Apri"),
 ("chattrail.loadMore",None,"Load More","Carica altre"),
]
HIDDEN = {"chattrail.sessionClick","chattrail.unfavorite","chattrail.loadMore","chattrail.renameFolder","chattrail.deleteFolder","chattrail.setFolderStyle","chattrail.exportFolder","chattrail.unhideSession","chattrail.deleteArchivedCopy"}

SETTINGS = [
 ("enabled","boolean",True,"Master switch.","Interruttore generale.",None),
 ("language","string","auto","Language of ChatTrail's panels and messages: `auto` follows VS Code. Menus, commands and settings always follow the language of VS Code.","Lingua dei pannelli e dei messaggi di ChatTrail: `auto` segue VS Code. Menu, comandi e impostazioni seguono sempre la lingua di VS Code.",["auto","en","it","es","fr","de","zh-cn","hi"]),
 ("scope","string","workspace","`workspace` shows sessions of the open folders, `all` shows every session.","`workspace` mostra le sessioni delle cartelle aperte, `all` tutte.",["workspace","all"]),
 ("maxLineLengthChars","number",1000000,"Lines longer than this are replaced by a placeholder.","Le righe più lunghe vengono sostituite da un segnaposto.",None),
 ("sessions.tooltip","string","compact","Hover card on a session: `compact` (title, how the chat began, tool, project, date), `full` (also model, branch, tags, folders, resume options) or `off`. VS Code decides where hover cards appear; a smaller card covers fewer rows.","Scheda al passaggio del mouse su una sessione: `compact` (titolo, inizio chat, tool, progetto, data), `full` (anche modello, branch, tag, cartelle, modi di ripresa) o `off`. La posizione la decide VS Code; una scheda più piccola copre meno righe.",["compact","full","off"]),
 ("maxSessions","number",0,"Maximum sessions shown (0 = unlimited).","Numero massimo di sessioni mostrate (0 = illimitato).",None),
 ("oldestSessionDate","string","","Hide sessions older than this date (YYYY-MM-DD).","Nascondi sessioni più vecchie di questa data (AAAA-MM-GG).",None),
 ("sessionRetentionDays","number",0,"Hide (never delete) sessions older than N days (0 = off).","Nascondi (senza cancellare) sessioni più vecchie di N giorni (0 = off).",None),
 ("sessions.pageSize","number",200,"Rows per page in the Sessions view.","Righe per pagina nella vista Sessioni.",None),
 ("sessions.doubleClickAction","string","reader","Action on double click.","Azione al doppio click.",["reader","resume"]),
 ("folders.allowMultiple","boolean",False,"Allow a session in several folders (label mode).","Consenti una sessione in più cartelle (modalità etichetta).",None),
 ("activeSessionWindowMinutes","number",120,"A session updated within this window is 'active'.","Una sessione aggiornata entro questa finestra è 'attiva'.",None),
 ("workItemPattern","string","","Regex for work items (e.g. `[A-Z]+-\\d+`).","Regex per i work item (es. `[A-Z]+-\\d+`).",None),
 ("resume.strategyOrder","array",["native","cli","newChatWithContext","clipboard"],"Order in which resume strategies are tried.","Ordine di prova delle strategie di resume.",None),
 ("resume.disabledTargets","array",[],"Resume targets never offered, by recipe id. Example: `[\"copilot-cli\"]` where the Copilot CLI is not allowed.","Destinazioni di ripresa da non proporre mai, per id della ricetta. Esempio: `[\"copilot-cli\"]` dove la Copilot CLI non è permessa.",None),
 ("resume.copilotOpenIn","string","sidebar","Where a resumed Copilot chat opens: the chat `sidebar` or an `editor` tab.","Dove si apre una chat Copilot ripresa: nella `sidebar` della chat o in una scheda `editor`.",["sidebar","editor"]),
 ("unfinished.maxAgeDays","number",30,"Unfinished chats: ignore chats older than N days (0 = no limit).","Chat in sospeso: ignora le chat più vecchie di N giorni (0 = nessun limite).",None),
 ("similar.notify","boolean",False,"When you start a chat about something you already discussed, show a notification that points to the older chat.","Quando inizi una chat su un argomento già affrontato, mostra una notifica con la chat precedente.",None),
 ("costs.prices","object",{},"Prices per million tokens, used to estimate costs in the dashboard. The key is a model name or part of it. Example: `{\"Opus\": {\"input\": 5, \"output\": 25}}`. No price is built in.","Prezzi per milione di token, usati per stimare i costi nella dashboard. La chiave è il nome del modello o una sua parte. Esempio: `{\"Opus\": {\"input\": 5, \"output\": 25}}`. Nessun prezzo è preimpostato.",None),
 ("costs.currency","string","$","Currency symbol for estimated costs.","Simbolo di valuta per i costi stimati.",None),
 ("resume.autoSend","boolean",False,"Never used for now: prompts are always left for you to send.","Per ora non usato: il prompt resta sempre da inviare.",None),
 ("resume.previewPack","string","cross-tool","Preview the Context Pack before sending.","Anteprima del Context Pack prima dell'invio.",["always","cross-tool","never"]),
 ("llm.model","string","","AI model for session summaries, as `vendor/id` (set it with **ChatTrail: Choose AI Model…**). Empty: ask on first use. `none`: never send content to a model, use the local summary.","Modello AI per i riassunti delle sessioni, come `vendor/id` (impostalo con **ChatTrail: Scegli modello AI…**). Vuoto: chiedi al primo uso. `none`: non inviare mai contenuti a un modello, usa il riassunto locale.",None),
 ("resume.packProfile","string","balanced","Context Pack size profile.","Profilo di dimensione del Context Pack.",["minimal","balanced","full"]),
 ("resume.packLocation","string","storage","Where Context Pack files are written.","Dove vengono scritti i file Context Pack.",["storage","workspace","temp"]),
 ("resume.attachFiles","boolean",True,"Reference touched files when the target supports it.","Referenzia i file toccati se il target lo supporta.",None),
 ("resume.inheritMetadata","boolean",True,"Child sessions inherit tags and folders.","Le sessioni figlie ereditano tag e cartelle.",None),
 ("resume.recipes","object",{},"Override or add resume command recipes (see docs).","Sovrascrivi o aggiungi ricette di resume (vedi documentazione).",None),
 ("resume.cliPaths","object",{},"Explicit CLI paths, e.g. `{\"claude\": \"/opt/bin/claude\"}`.","Percorsi espliciti delle CLI, es. `{\"claude\": \"/opt/bin/claude\"}`.",None),
 ("redaction.patterns","array",[],"Extra secret patterns `{name, re}` for redaction.","Pattern aggiuntivi di segreti `{name, re}` da mascherare.",None),
 ("archive.enabled","boolean",True,"Keep a local copy of every indexed session file.","Conserva una copia locale di ogni file di sessione indicizzato.",None),
 ("archive.maxAgeDays","number",0,"Prune archived copies older than N days (0 = never).","Elimina copie archiviate più vecchie di N giorni (0 = mai).",None),
 ("archive.maxSizeMB","number",0,"Archive size cap in MB (0 = unlimited).","Dimensione massima archivio in MB (0 = illimitata).",None),
 ("sharedDataDir","string","","Share cache, metadata and archive between VS Code, Cursor, Windsurf.","Condividi cache, metadati e archivio tra VS Code, Cursor, Windsurf.",None),
 ("logLevel","string","INFO","Log level.","Livello di log.",["DEBUG","INFO","WARN","ERROR"]),
]
SOURCES = [("claude","Claude Code"),("codex","Codex"),("copilot","Copilot Chat"),("copilot-agent","Copilot CLI / agent"),("continue","Continue"),("cline","Cline"),("roo","Roo Code"),("kilo","Kilo Code")]

en, it = {}, {}
commands = []
for cid, icon, e, i in CMDS:
    key = cid.replace("chattrail.","cmd.")
    en[key], it[key] = e, i
    c = {"command": cid, "title": f"%{key}%", "category": "ChatTrail"}
    if icon: c["icon"] = icon
    commands.append(c)

props = {}
for k, typ, default, e, i, enum in SETTINGS:
    nk = f"cfg.{k}"
    en[nk], it[nk] = e, i
    p = {"type": typ, "default": default, "markdownDescription": f"%{nk}%"}
    if enum: p["enum"] = enum
    if k == "language": p["enumItemLabels"] = ["Auto","English","Italiano","Español","Français","Deutsch","简体中文","हिन्दी"]
    if k in ("sharedDataDir",): p["scope"] = "machine"
    if k.startswith("resume.cliPaths") or k.startswith("resume.recipes"): p["scope"] = "machine"
    props[f"chattrail.{k}"] = p
for sid, label in SOURCES:
    en[f"cfg.src.{sid}"] = f"Index {label} sessions."; it[f"cfg.src.{sid}"] = f"Indicizza le sessioni di {label}."
    en[f"cfg.srcpath.{sid}"] = f"Override the {label} data path."; it[f"cfg.srcpath.{sid}"] = f"Sovrascrivi il percorso dati di {label}."
    props[f"chattrail.sources.{sid}.enabled"] = {"type":"boolean","default":True,"markdownDescription":f"%cfg.src.{sid}%"}
    props[f"chattrail.sources.{sid}.path"] = {"type":"string","default":"","scope":"machine","markdownDescription":f"%cfg.srcpath.{sid}%"}

S = "viewItem =~ /^session/"
item_ctx = [
 ("chattrail.resume","inline@1",S), ("chattrail.toggleFavorite","inline@2","viewItem =~ /^session(?!.*;fav)/"), ("chattrail.unfavorite","inline@2",S+" && viewItem =~ /;fav/"),
 ("chattrail.resume","1_resume@1",S), ("chattrail.resumeWith","1_resume@2",S), ("chattrail.resumeFromTurn","1_resume@3",S), ("chattrail.copyResumeCommand","1_resume@4",S+" && viewItem =~ /;cli/"),
 ("chattrail.openSession","2_open@1",S), ("chattrail.findSimilar","2_open@3",S), ("chattrail.revealSource","2_open@2",S),
 ("chattrail.toggleFavorite","3_mark@1",S), ("chattrail.togglePin","3_mark@2",S), ("chattrail.setStatus","3_mark@3",S), ("chattrail.setColor","3_mark@4",S),
 ("chattrail.addTag","4_org@1",S), ("chattrail.removeTag","4_org@2",S), ("chattrail.moveToFolder","4_org@3",S), ("chattrail.linkSession","4_org@4",S),
 ("chattrail.editDescription","4_org@5",S), ("chattrail.rename","4_org@6",S), ("chattrail.regenerateTitle","4_org@7",S),
 ("chattrail.compactSession","5_ai@1",S), ("chattrail.continueFromSummary","5_ai@2",S), ("chattrail.shareSummary","5_ai@3",S),
 ("chattrail.exportMarkdown","5_export@1",S), ("chattrail.copyContextPack","5_export@2",S), ("chattrail.resumeTogether","5_export@3",S),
 ("chattrail.deleteArchivedCopy","6_archive@1",S), ("chattrail.hideSession","6_archive@2",S),
 ("chattrail.createFolder","1_folder@1","viewItem =~ /^(folder|foldersRoot)$/"), ("chattrail.renameFolder","1_folder@2","viewItem == folder"),
 ("chattrail.setFolderStyle","1_folder@3","viewItem == folder"), ("chattrail.deleteFolder","1_folder@9","viewItem =~ /folder|smartFolder/"),
 ("chattrail.resumeTogether","2_folder@1","viewItem =~ /folder|smartFolder/"), ("chattrail.exportFolder","2_folder@2","viewItem =~ /folder|smartFolder/"),
]
V = "view == chattrail.sessions"
title = [
 ("chattrail.search","navigation@1",V), ("chattrail.openDashboard","navigation@2",V), ("chattrail.clearFilters","navigation@3",V+" && chattrail.filtered"),
 ("chattrail.createFolder","navigation@5",V), ("chattrail.toggleScope","navigation@6",V),
 ("chattrail.configureSort","1_view@1",V), ("chattrail.groupBy","1_view@0",V), ("chattrail.quickFilter","1_view@5",V), ("chattrail.quickSearch","1_view@6",V), ("chattrail.refresh","1_view@2",V), ("chattrail.filterContains","1_view@3",V), ("chattrail.saveSmartFolder","1_view@4",V),
 ("chattrail.showUnfinished","1_insight@1",V), ("chattrail.recap","1_insight@2",V), ("chattrail.findSimilar","1_insight@3",V), ("chattrail.openPrompts","1_insight@4",V),
 ("chattrail.manageTags","2_org@1",V), ("chattrail.goToFavorite","2_org@2",V), ("chattrail.searchAnnotations","2_org@3",V),
 ("chattrail.exportMetadata","3_data@1",V), ("chattrail.importMetadata","3_data@2",V), ("chattrail.archiveStats","3_data@3",V),
 ("chattrail.detectSources","4_maint@1",V), ("chattrail.rebuildIndex","4_maint@2",V), ("chattrail.showOutput","4_maint@3",V),
]
en.update({"view.container":"ChatTrail","view.sessions":"Sessions","view.search":"Search & Filter","welcome.empty":"No AI sessions found yet.\n[Detect Sources](command:chattrail.detectSources)\n[Open Settings](command:workbench.action.openSettings?%5B%22chattrail.sources%22%5D)",
  "walk.title":"Get started with ChatTrail","walk.desc":"Find, organize and resume every AI chat.",
  "walk.s1":"Your sessions","walk.s1d":"ChatTrail indexes Claude Code, Codex, Copilot Chat, Continue and Cline sessions automatically.\n[Show sessions](command:chattrail.sessions.focus)",
  "walk.s2":"Tag and organize","walk.s2d":"Add tags, folders, favorites and notes.\n[Manage tags](command:chattrail.manageTags)",
  "walk.s3":"Resume anywhere","walk.s3d":"Reopen a session in its own tool, or continue it in another assistant with a Context Pack.\n[Resume a session](command:chattrail.resume)",
  "walk.s4":"Search everything","walk.s4d":"Full-text search across all tools and projects.\n[Search](command:chattrail.search)",
  "ext.desc":"Search, organize and resume every AI coding chat in one sidebar: Claude Code, Codex, Copilot Chat, Continue, Cline. Live search, tags, folders, usage dashboard, stand-up recap and one-click resume in any assistant. Local and read-only."})
it.update({"view.container":"ChatTrail","view.sessions":"Sessioni","view.search":"Cerca e filtra","welcome.empty":"Nessuna sessione AI trovata.\n[Rileva sorgenti](command:chattrail.detectSources)\n[Apri impostazioni](command:workbench.action.openSettings?%5B%22chattrail.sources%22%5D)",
  "walk.title":"Inizia con ChatTrail","walk.desc":"Trova, organizza e riprendi ogni chat AI.",
  "walk.s1":"Le tue sessioni","walk.s1d":"ChatTrail indicizza automaticamente le sessioni di Claude Code, Codex, Copilot Chat, Continue e Cline.\n[Mostra sessioni](command:chattrail.sessions.focus)",
  "walk.s2":"Tagga e organizza","walk.s2d":"Aggiungi tag, cartelle, preferiti e note.\n[Gestisci tag](command:chattrail.manageTags)",
  "walk.s3":"Riprendi ovunque","walk.s3d":"Riapri una sessione nel suo tool o continuala in un altro assistente con un Context Pack.\n[Riprendi una sessione](command:chattrail.resume)",
  "walk.s4":"Cerca tutto","walk.s4d":"Ricerca full-text su tutti i tool e progetti.\n[Cerca](command:chattrail.search)",
  "ext.desc":"Cerca, organizza e riprendi ogni chat AI di programmazione da un'unica sidebar: Claude Code, Codex, Copilot Chat, Continue, Cline. Ricerca live, tag, cartelle, dashboard d'uso, riepilogo per lo stand-up e ripresa con un clic in qualsiasi assistente. Locale e in sola lettura."})

pkg_path = root/"package.json"
base = json.loads(pkg_path.read_text()) if pkg_path.exists() else {}
pkg = {
 "name":"chattrail","displayName":"ChatTrail","description":"%ext.desc%",
 "version": base.get("version","0.1.0"),"publisher": base.get("publisher","chattrail"),"license":"MIT", "author": base.get("author", "Reeo"), "homepage":"https://github.com/ScientistMe/chattrail#readme", "bugs":{"url":"https://github.com/ScientistMe/chattrail/issues"},
 "icon":"media/icon.png","engines":{"vscode":"^1.101.0"},
 "categories":["AI","Chat","Other"],
 "keywords":["claude","claude code","codex","openai","copilot","copilot chat","chat history","ai history","conversation history","prompt history","sessions","resume","context","continue","cline","roo code","kilo code","gemini","aider","search","bookmarks","tags","agent","llm","productivity"],
 "galleryBanner":{"color":"#1F2430","theme":"dark"},
 "repository": base.get("repository",{"type":"git","url":"https://github.com/OWNER/chattrail"}),
 "main":"./dist/extension.js",
 "activationEvents":["onStartupFinished"],
 "capabilities":{"untrustedWorkspaces":{"supported":"limited","description":"Resume via CLI and command execution are disabled in untrusted workspaces."}},
 "extensionKind":["ui","workspace"],
 "contributes":{
  "viewsContainers":{"activitybar":[{"id":"chattrail","title":"%view.container%","icon":"media/chattrail.svg"}]},
  "views":{"chattrail":[{"type":"webview","id":"chattrail.searchPanel","name":"%view.search%","contextualTitle":"ChatTrail","initialSize":200},{"id":"chattrail.sessions","name":"%view.sessions%","icon":"media/chattrail.svg","contextualTitle":"ChatTrail","initialSize":600}]},
  "viewsWelcome":[{"view":"chattrail.sessions","contents":"%welcome.empty%","when":"!chattrail.hasSessions"}],
  "commands":commands,
  "menus":{
    "view/title":[{"command":c,"group":g,"when":w} for c,g,w in title],
    "view/item/context":[{"command":c,"group":g,"when":V+" && "+w} for c,g,w in item_ctx],
    "explorer/context":[{"command":"chattrail.fileHistory","group":"4_timeline@9","when":"resourceScheme == file && !explorerResourceIsFolder"}],
    "editor/title/context":[{"command":"chattrail.fileHistory","group":"4_timeline@9","when":"resourceScheme == file"}],
    "editor/context":[{"command":"chattrail.fileHistory","group":"z_chattrail@1","when":"resourceScheme == file"},{"command":"chattrail.findSimilar","group":"z_chattrail@2","when":"editorHasSelection"},{"command":"chattrail.savePrompt","group":"z_chattrail@3","when":"editorHasSelection"}],
    "commandPalette":[{"command":c,"when":"false"} for c in sorted(HIDDEN)],
  },
  "keybindings":[{"command":"chattrail.resume","key":"ctrl+alt+r","mac":"cmd+alt+r","when":"focusedView == chattrail.sessions"},
                 {"command":"chattrail.rename","key":"f2","when":"focusedView == chattrail.sessions"},
                 {"command":"chattrail.search","key":"ctrl+alt+f","mac":"cmd+alt+f","when":"!editorFocus"}],
  "configuration":{"title":"ChatTrail","properties":props},
  "walkthroughs":[{"id":"chattrail.start","title":"%walk.title%","description":"%walk.desc%","steps":[
     {"id":f"s{n}","title":f"%walk.s{n}%","description":f"%walk.s{n}d%","media":{"markdown":"media/walkthrough.md"}} for n in range(1,5)]}],
 },
 "scripts": base.get("scripts",{}), "devDependencies": base.get("devDependencies",{}), "dependencies": base.get("dependencies",{}),
}
pkg_path.write_text(json.dumps(pkg, indent=2, ensure_ascii=False)+"\n")
(root/"package.nls.json").write_text(json.dumps(en, indent=2, ensure_ascii=False)+"\n")
(root/"package.nls.it.json").write_text(json.dumps(it, indent=2, ensure_ascii=False)+"\n")
print("ok", len(commands), "commands", len(props), "settings")
