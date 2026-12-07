# ai_software_factory

Bringt Anforderungen aus GitHub-Issues durch einen festen Lebenszyklus:
Anforderung → Refinement-Loop → ready for dev → Implementierung → Deployment → QS.
Der Mensch schreibt Anforderungen und beantwortet Rückfragen, alles andere erledigen
Agenten. Design: `docs/specs/2026-11-27-ai-software-factory-design.md`.

Stand: Plan 3. Die Fabrik bringt Issues bis `erledigt`: Spezifikation, Umsetzung, Code-Review,
Merge, lokales Deployment und QS mit Playwright. Fehler aus der QS kommen als Bug-Issues zurück.

## Einrichtung

1. Ein leeres GitHub-Repo für das Produkt anlegen, z. B. `<owner>/factory-notes`.
2. `npm install`
3. `.env.example` nach `.env` kopieren und ausfüllen:
   - `FACTORY_REPO=<owner>/factory-notes`
   - `GITHUB_TOKEN`: Fine-grained Token für dieses Repo mit *Issues*, *Contents* und
     *Pull requests*, jeweils *Read and write*
   - `OPENROUTER_API_KEY`: nötig, sobald mindestens eine Rolle in `workflow.yaml` auf
     `openrouter` läuft (Default). Läuft keine Rolle darauf, genügt `FACTORY_BACKEND=claude-login`.
     Siehe „Workflow konfigurieren und anzeigen“.
   - optional `FACTORY_APP_PORT` (Default 3100): Port der lokal deployten App
4. Die erste QS lädt Chromium für Playwright herunter (rund 150 MB).

Ist das Produkt-Repo leer, legt der erste Tick `main` mit dem Inhalt von
`product-template/` an.

## Benutzung

Issue im Produkt-Repo anlegen, ohne Label. Dann:

```powershell
npm run tick
```

Ein Tick bringt jedes offene Issue um höchstens einen Schritt weiter. Den Stand zeigen
die Labels `status:*` und die Kommentare der Fabrik am Issue. Rückfragen beantwortest
du als Kommentar, der nächste Tick nimmt die Antwort auf.

| Status | Was passiert beim Tick |
|---|---|
| `neu`, `refinement` | Refiner schreibt die Spezifikation in die Beschreibung, stellt ggf. Rückfragen |
| `refinement-review` | Reviewer prüft gegen `definition-of-ready.md`: bereit, nachbessern oder fragen |
| `wartet-auf-antwort` | wartet auf deinen Kommentar, dann zurück ins Refinement |
| `ready-for-dev` | Startet, wenn kein anderes Ticket in Arbeit ist: Bug-Issues zuerst, sonst das älteste. Hat sich `main` seit dem Review geändert, zuerst zurück in `refinement-review`. Sonst Implementierer im Worktree, Prüfung, Push, PR. |
| `implementierung` | Implementierer arbeitet Prüffehler oder Review-Wünsche ab. Nach 3 roten Runden `eskaliert`. |
| `code-review` | Fabrik prüft erneut, Code-Reviewer liest den Diff: Squash-Merge oder Änderungswünsche in PR und Issue. Nach 3 Runden `eskaliert`. |
| `merged` | Baut `main`, Probestart auf Port + 1, ersetzt dann die laufende App. Fehlschlag: alte Version läuft weiter, zurück in `implementierung`, nach 3 Fehlschlägen `eskaliert`. |
| `deployed` | Läuft die App, weiter in die QS, sonst neu deployen |
| `qs` | QS schreibt Playwright-Tests unter `e2e/`, die Fabrik führt sie aus. Grün: Tests nach `main`, Issue `erledigt` und geschlossen. Rot: je Befund ein Bug-Issue (`typ:bug`), Ticket `qs-blockiert`. Rot ohne Befund der QS (meist ein instabiler Test): neue Runde, die die Ausgabe der Fabrik sieht. Nach 3 Runden `eskaliert`. |
| `qs-blockiert` | wartet, bis alle Bug-Issues mit `blockiert #<n>` geschlossen sind, dann zurück in die QS |
| `erledigt` | Ende. Das Issue ist geschlossen. |
| `eskaliert` | Die Fabrik kommt nicht weiter. Grund im letzten Kommentar. Fortsetzen: Status-Label von Hand ändern. |

Rundenlimits und Budgets: siehe `workflow.yaml`. Die „3 Runden“ in der Tabelle sind der
Default von `maxRounds`.

Laufzeitdaten (alle in `.gitignore`):
- `runs.jsonl`: eine Zeile je Agentenlauf mit Issue, Status, Rolle, Kosten, Dauer
- `factory.log`: Konsolenausgabe mit Zeitstempel
- `work/product`: Klon des Produkt-Repos, den die Agenten lesen
- `work/worktrees`: ein git-Worktree je Ticket in Arbeit, nach dem Merge entfernt
- `work/deploy`: Releases der App, ihre Datenbank (`data/app.db`) und `current.json` mit PID
  und Stand. Die App läuft nach dem Tick weiter. Stoppen:
  `Stop-Process -Id (Get-Content work/deploy/current.json | ConvertFrom-Json).pid`

## Workflow konfigurieren und anzeigen

Die Parameter jeder Rolle stehen in `workflow.yaml`: Modell, Backend, `maxTurns`,
`maxBudgetUsd`, Rundenlimit (`maxRounds`) und Prompt-Datei. Ist die Datei ungültig,
bricht `npm run tick` vor jedem Agentenlauf mit Exit-Code 2 ab und nennt die Fehler.

Vorrang für Modell und Backend: Angabe der Rolle, dann `FACTORY_MODEL`/`FACTORY_BACKEND`,
dann `defaults`. Modellnamen hängen am Backend (`anthropic/claude-opus-5` über OpenRouter,
`claude-opus-5` über den Login). Ein Modell aus `defaults` oder `FACTORY_MODEL` gilt darum
nur für Rollen mit dem passenden Backend, sonst das Default-Modell des Backends.

Status und Übergänge stehen weiter in `src/lifecycle.ts`, der Modus einer Rolle
(read, write, qs) in `src/agents/role.ts`.

```powershell
npm run ui
```

zeigt den Workflow als Graph unter `http://127.0.0.1:4310/` (Port: `FACTORY_UI_PORT`).
Ein Klick auf einen Agent-Knoten zeigt die Parameter seiner Rolle. Die Ansicht liest
`workflow.yaml` bei jedem „Neu laden“ und ändert nichts.

## Tests

```powershell
npm test
npm run typecheck
```
