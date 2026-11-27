# ai_software_factory

Bringt Anforderungen aus GitHub-Issues durch einen festen Lebenszyklus:
Anforderung → Refinement-Loop → ready for dev → Implementierung → Deployment → QS.
Der Mensch schreibt Anforderungen und beantwortet Rückfragen, alles andere erledigen
Agenten. Design: `docs/specs/2026-11-27-ai-software-factory-design.md`.

Stand: Plan 1. Die Fabrik bringt Issues bis `ready-for-dev`. Implementierung,
Deployment und QS folgen mit Plan 2 und 3.

## Einrichtung

1. Ein leeres GitHub-Repo für das Produkt anlegen, z. B. `<owner>/factory-notes`.
2. `npm install`
3. `.env.example` nach `.env` kopieren und ausfüllen:
   - `FACTORY_REPO=<owner>/factory-notes`
   - `GITHUB_TOKEN`: Fine-grained Token für dieses Repo mit *Issues: Read and write*
     und *Contents: Read and write*
   - `OPENROUTER_API_KEY` oder `FACTORY_BACKEND=claude-login`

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
| `ready-for-dev` | Ende von Plan 1 |
| `eskaliert` | Die Fabrik kommt nicht weiter. Grund im letzten Kommentar. Fortsetzen: Status-Label von Hand ändern. |

Laufzeitdaten (alle in `.gitignore`):
- `runs.jsonl`: eine Zeile je Agentenlauf mit Issue, Status, Rolle, Kosten, Dauer
- `factory.log`: Konsolenausgabe mit Zeitstempel
- `work/product`: Klon des Produkt-Repos, den die Agenten lesen

## Tests

```powershell
npm test
npm run typecheck
```
