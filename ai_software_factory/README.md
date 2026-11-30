# ai_software_factory

Bringt Anforderungen aus GitHub-Issues durch einen festen Lebenszyklus:
Anforderung → Refinement-Loop → ready for dev → Implementierung → Deployment → QS.
Der Mensch schreibt Anforderungen und beantwortet Rückfragen, alles andere erledigen
Agenten. Design: `docs/specs/2026-11-27-ai-software-factory-design.md`.

Stand: Plan 2. Die Fabrik bringt Issues bis `merged`: Spezifikation, Umsetzung,
Code-Review und Squash-Merge nach `main`. Deployment und QS folgen mit Plan 3.

## Einrichtung

1. Ein leeres GitHub-Repo für das Produkt anlegen, z. B. `<owner>/factory-notes`.
2. `npm install`
3. `.env.example` nach `.env` kopieren und ausfüllen:
   - `FACTORY_REPO=<owner>/factory-notes`
   - `GITHUB_TOKEN`: Fine-grained Token für dieses Repo mit *Issues*, *Contents* und
     *Pull requests*, jeweils *Read and write*
   - `OPENROUTER_API_KEY` oder `FACTORY_BACKEND=claude-login`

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
| `ready-for-dev` | Startet, wenn kein anderes Ticket in Arbeit ist, das älteste zuerst. Hat sich `main` seit dem Review geändert, zuerst zurück in `refinement-review`. Sonst Implementierer im Worktree, Prüfung, Push, PR. |
| `implementierung` | Implementierer arbeitet Prüffehler oder Review-Wünsche ab. Nach 3 roten Runden `eskaliert`. |
| `code-review` | Fabrik prüft erneut, Code-Reviewer liest den Diff: Squash-Merge oder Änderungswünsche in PR und Issue. Nach 3 Runden `eskaliert`. |
| `merged` | Ende von Plan 2 |
| `eskaliert` | Die Fabrik kommt nicht weiter. Grund im letzten Kommentar. Fortsetzen: Status-Label von Hand ändern. |

Laufzeitdaten (alle in `.gitignore`):
- `runs.jsonl`: eine Zeile je Agentenlauf mit Issue, Status, Rolle, Kosten, Dauer
- `factory.log`: Konsolenausgabe mit Zeitstempel
- `work/product`: Klon des Produkt-Repos, den die Agenten lesen
- `work/worktrees`: ein git-Worktree je Ticket in Arbeit, nach dem Merge entfernt

## Tests

```powershell
npm test
npm run typecheck
```
