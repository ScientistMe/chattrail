# Guida al rilascio — ChatTrail

## Cosa serve (una tantum)

| # | Cosa | Dove si crea | Note |
|---|---|---|---|
| 1 | **Publisher** del VS Code Marketplace | https://marketplace.visualstudio.com/manage → *Create publisher* (login Microsoft) | L'ID va in `package.json` → `publisher` (oggi è il segnaposto `chattrail`) |
| 2 | **PAT Azure DevOps** | https://dev.azure.com → *User settings → Personal access tokens* · Organization **All accessible organizations** · Scope **Marketplace → Manage** | Variabile `VSCE_PAT` / secret GitHub `VSCE_PAT` |
| 3 | **Token Open VSX** (per Cursor, Windsurf, VSCodium) | https://open-vsx.org → login GitHub → firma l'Eclipse Publisher Agreement → *Settings → Access Tokens*. Crea il namespace: `npx ovsx create-namespace <publisher> -p <token>` | Variabile `OVSX_PAT` |
| 4 | **Repo GitHub** (pubblico, consigliato) | github.com/new | URL in `package.json` → `repository` (oggi è il segnaposto `OWNER`) |
| 5 | **Licenza / titolare del copyright** | `LICENSE` | Oggi: MIT, "The ChatTrail authors". Cambialo se vuoi il tuo nome o quello di un'azienda |

## Rilascio manuale (dal tuo Mac)

```bash
npm ci
npm test && npm run test:integration       # unit + VS Code reale
npm run build -- --production
npx vsce package --no-dependencies         # crea chattrail-<versione>.vsix
code --install-extension chattrail-*.vsix   # prova locale
VSCE_PAT=… npx vsce publish --no-dependencies
OVSX_PAT=… npx ovsx publish chattrail-*.vsix
```

## Rilascio automatico (consigliato)

1. Aggiungi i secret `VSCE_PAT` e `OVSX_PAT` al repo GitHub (*Settings → Secrets and variables → Actions*).
2. Aggiorna la versione e il `CHANGELOG.md`, poi esegui `npm version 0.1.1` (crea commit + tag).
3. `git push --follow-tags`. Il workflow `release.yml` esegue i test, impacchetta il VSIX, lo pubblica sul Marketplace e su Open VSX e crea la GitHub Release con il VSIX allegato. Se un secret manca, quel passo viene saltato.

## Checklist pre-rilascio (manuale, §15)
- [ ] `npm test` e `npm run test:integration` verdi
- [ ] Con il VSIX installato: le sessioni Claude/Codex/Copilot reali compaiono, il Reader si apre, la ricerca trova risultati
- [ ] Resume nativo Claude: si apre la stessa conversazione, un nuovo messaggio finisce nello stesso JSONL (AC-RES-001)
- [ ] Resume CLI Claude con l'estensione disattivata (AC-RES-002)
- [ ] "Riprendi con… → Copilot Chat": l'input viene pre-compilato e non viene inviato nulla (AC-RES-003)
- [ ] Sessione di un altro workspace: compare il dialogo a 3 opzioni e la nuova finestra riprende la sessione (AC-RES-005)
- [ ] UI in italiano (`"locale": "it"`) e in inglese
- [ ] `docs/adapters/*.md` aggiornati con le versioni dei tool verificate
