# ai_software_factory – Workflow-Graph und Rollenkonfiguration

Stand: 2026-12-04

## Ziel

Der Workflow der Fabrik wird als Graph sichtbar, und die Parameter jeder Rolle
werden aus einer versionierten Datei statt aus Code-Konstanten gelesen.

Ausbaustufen:

1. **Diese Spec:** `workflow.yaml` als einzige Quelle für Rollenparameter,
   lokale Web-Seite zeigt den Graphen lesend an.
2. **Später:** Die Web-Seite schreibt Parameter in `workflow.yaml` (Editor).
3. **Später:** Auch Status und Übergänge stehen in der Datei, Schritte lassen sich
   einfügen, entfernen und umhängen.

Der Graph ist ein Zustandsgraph mit Schleifen (Review ↔ Implementierung,
QS → merged), kein DAG.

## Rahmen

| Punkt | Entscheidung |
|---|---|
| Struktur | Status und Übergänge bleiben in `src/lifecycle.ts` (`STATUSES`, `NEXT`). |
| Parameter | `workflow.yaml` im Repo-Root, je Rolle: Modell, Backend, `maxTurns`, `maxBudgetUsd`, `maxRounds`, Prompt-Datei |
| Format | YAML wegen Kommentaren, neue Abhängigkeit `yaml` |
| Anzeige | Lokaler Server auf `node:http`, `npm run ui`, nur `127.0.0.1`, nur lesend |
| Darstellung | Mermaid-Flowchart, Mermaid aus `node_modules` ausgeliefert, kein externer Netzzugriff |
| Verhalten | Die mitgelieferte `workflow.yaml` bildet das heutige Verhalten exakt ab. |

## Konfigurationsdatei

```yaml
defaults:
  backend: openrouter
  model: anthropic/claude-opus-5

roles:
  refiner:
    maxTurns: 30
    maxBudgetUsd: 1
    prompt: src/agents/prompts/refiner.md
  refinement-reviewer:
    maxTurns: 20
    maxBudgetUsd: 1
    maxRounds: 3
    prompt: src/agents/prompts/refinement-reviewer.md
  implementer:
    maxTurns: 100
    maxBudgetUsd: 3
    maxRounds: 3
    prompt: src/agents/prompts/implementer.md
  code-reviewer:
    maxTurns: 30
    maxBudgetUsd: 1
    maxRounds: 3
    prompt: src/agents/prompts/code-reviewer.md
  qs:
    maxTurns: 80
    maxBudgetUsd: 3
    maxRounds: 3
    prompt: src/agents/prompts/qs.md
```

Regeln:

- Jede der fünf Rollen aus `Role` (`src/agents/role.ts`) muss vorkommen. Eine
  unbekannte Rolle ist ein Fehler.
- `model` und `backend` sind je Rolle optional. Ohne Angabe gilt `defaults`.
- Vorrang für Modell und Backend, von hoch nach niedrig: Wert der Rolle,
  Umgebungsvariable (`FACTORY_MODEL`, `FACTORY_BACKEND`), `defaults`.
  Die Umgebungsvariablen überschreiben damit nur `defaults`, nicht eine
  ausdrückliche Angabe in einer Rolle.
- `backend` ist `openrouter` oder `claude-login`. Die Modellnamen unterscheiden
  sich je Backend (`anthropic/claude-opus-5` gegenüber `claude-opus-5`). Darum
  gilt `defaults.model` nur, wenn das wirksame Backend der Rolle gleich
  `defaults.backend` ist. Sonst gilt das Default-Modell je Backend aus
  `src/agents/backend.ts`, sofern weder Rolle noch `FACTORY_MODEL` ein Modell
  nennen.
- Aus demselben Grund gilt `FACTORY_MODEL` nur für Rollen, deren Backend gleich
  dem Basis-Backend ist (`FACTORY_BACKEND`, sonst `defaults.backend`).
- `maxTurns` und `maxRounds` sind ganze Zahlen ≥ 1, `maxBudgetUsd` ist eine Zahl > 0.
- `maxRounds` ist für `refinement-reviewer`, `implementer`, `code-reviewer` und
  `qs` Pflicht. Für `refiner` ist es verboten, weil der Refiner keine Runden zählt.
- `prompt` ist ein Pfad relativ zum Repo-Root. Er muss innerhalb des Repos liegen,
  und die Datei muss existieren. Sie muss eine Markdown-Datei (`.md`) sein, damit
  der Prompt keine Geheimnisse wie `.env` laden kann. Symlinks werden aufgelöst
  und dürfen nicht aus dem Repo hinausführen.

Bleibt im Code:

- `mode` (read, write, qs) je Rolle. Das ist eine Sicherheitsgrenze der
  Tool-Policy und kein Tuning-Parameter.
- `MAX_DEPLOY_FAILURES` in `src/steps/deploy.ts`, weil am Deploy keine Rolle
  arbeitet.

## Komponenten

### `src/workflow/config.ts`

- `loadWorkflowConfig(root, env)` liest `workflow.yaml`, prüft sie mit einem
  zod-Schema und löst Modell, Backend und Prompt-Text je Rolle auf.
- Ergebnis je Rolle: `{ model, backend, modelSource, maxTurns, maxBudgetUsd,
  maxRounds?, promptPath, instructions }`. `modelSource` ist `role`, `env`,
  `defaults` oder `backend` (Default-Modell des Backends) und dient der Anzeige.
- Fehler liefern Pfad und Grund je Feld, zum Beispiel
  `roles.qs.maxRounds: muss ganze Zahl ≥ 1 sein`.

### Status-Rollen-Zuordnung

Eine exportierte Tabelle `STATUS_ROLE` ordnet jedem Status, an dem ein Agent
arbeitet, seine Rolle zu:

| Status | Rolle |
|---|---|
| `neu`, `refinement` | `refiner` |
| `refinement-review` | `refinement-reviewer` |
| `ready-for-dev`, `implementierung` | `implementer` |
| `code-review` | `code-reviewer` |
| `qs` | `qs` |

`main.ts` und der Graph nutzen dieselbe Tabelle.

### Umbau bestehender Module

- `ROLE_LIMITS` in `src/agents/role.ts` wird zu `ROLE_MODES` und enthält nur noch `mode`. `runRole`
  bekommt `maxTurns` und `maxBudgetUsd` aus der Rollenkonfiguration.
- `MAX_REVIEW_ROUNDS`, `MAX_IMPLEMENTATION_ROUNDS`, `MAX_CODE_REVIEW_ROUNDS` und
  `MAX_QS_ROUNDS` entfallen. Die `create…Step`-Funktionen erhalten die
  Rollenkonfiguration als Parameter.
- Die Schritte lesen ihren Prompt nicht mehr per `readFileSync` beim Import,
  sondern bekommen `instructions` aus der Konfiguration.
- `main.ts` lädt die Konfiguration vor Lock und Sitzungen. Es baut je
  unterschiedlichem Paar aus Backend und Modell eine Session und gibt jedem
  Schritt die Session seiner Rolle. `chooseBackend` wird zu
  `prepareBackend(backend, env, root)` und je verwendetem Backend aufgerufen; die Prüfung auf `OPENROUTER_API_KEY` greift nur, wenn eine Rolle
  `openrouter` nutzt.

### `src/workflow/graph.ts`

`buildGraph(config)` ist eine reine Funktion und liefert:

- **Knoten:** ein Knoten je Status mit Typ
  - `agent`: Status aus `STATUS_ROLE`, mit den Parametern der Rolle
  - `mensch`: `wartet-auf-antwort`
  - `system`: `merged`, `deployed`, `qs-blockiert`
  - `ende`: `erledigt`, `eskaliert`
- **Kanten:** jede Kante aus `NEXT`, mit den Markierungen
  - `escalation`, wenn das Ziel `eskaliert` ist
  - `loop`, wenn das Ziel in der Reihenfolge von `STATUSES` vor der Quelle liegt

### `src/ui/server.ts` und `npm run ui`

- `node:http` ohne Framework, gebunden an `127.0.0.1`, Port aus
  `FACTORY_UI_PORT`, Default 4310.
- `GET /` liefert `src/ui/index.html`.
- `GET /api/workflow` liest `workflow.yaml` bei jedem Request neu und liefert
  `{ graph, config, errors }`. Bei ungültiger Datei: Graph ohne
  Rollenparameter, `config: null`, `errors` mit den Validierungsfehlern.
- `GET /vendor/mermaid.js` liefert Mermaid aus `node_modules`.
- Andere Pfade: 404. Andere Methoden: 405.

### `src/ui/index.html`

- Eine Datei mit Inline-Script.
- Mermaid-Flowchart von oben nach unten. Knotenform nach Typ, `loop`-Kanten
  gestrichelt, `escalation`-Kanten per Schalter ein- und ausblendbar
  (Default: aus).
- Klick auf einen Agent-Knoten öffnet ein Panel mit Rolle, Modell, Backend,
  Herkunft des Modells, `maxTurns`, `maxBudgetUsd`, `maxRounds`, Prompt-Pfad
  und den ersten 20 Zeilen des Prompts.
- Validierungsfehler stehen als Balken über dem Graphen.
- Knopf „Neu laden“ ruft `/api/workflow` erneut ab.

## Fehlerbehandlung

- Ungültige oder fehlende `workflow.yaml`: `npm run tick` bricht vor Lock und
  Sitzungen ab, mit allen Fehlern in der Meldung. Kein Issue ändert seinen
  Status, es entstehen keine Kosten.
- Es gibt keinen Rückfall auf Werte im Code.
- Der UI-Server bleibt bei ungültiger Datei erreichbar und zeigt die Fehler an.

## Tests

`node:test`, wie im Rest des Projekts.

- `test/workflow-config.test.ts`
  - Die mitgelieferte `workflow.yaml` ist gültig und ergibt genau die bisherigen
    Werte aus `ROLE_LIMITS` und den `MAX_*_ROUNDS`-Konstanten.
  - Fehler bei: fehlender Rolle, unbekannter Rolle, `maxTurns: 0`, negativem
    Budget, fehlendem `maxRounds` bei `qs`, `maxRounds` beim `refiner`,
    fehlender Prompt-Datei, Prompt-Pfad außerhalb des Repos.
  - Vorrang: Rolle vor Umgebung vor `defaults`.
- `test/workflow-graph.test.ts`
  - Jeder Status ist genau ein Knoten, jede Kante aus `NEXT` ist genau eine Kante.
  - Jeder `agent`-Knoten trägt Parameter.
  - `loop`- und `escalation`-Markierungen stimmen.
- `test/workflow-status-role.test.ts`
  - Jede Rolle arbeitet an mindestens einem Status, `agentHandlers` ordnet jedem
    Agent-Status den Schritt seiner Rolle zu.
- `test/ui-server.test.ts`
  - Server auf freiem Port, `GET /api/workflow` mit gültiger und mit ungültiger
    Datei, 404 für unbekannte Pfade.
- Bestehende Schritt-Tests übergeben eine Test-Rollenkonfiguration statt die
  Konstanten zu importieren.

Die Mermaid-Darstellung im Browser wird nicht automatisiert getestet.

## Doku

- `README.md`: Abschnitt „Workflow konfigurieren und anzeigen“ mit
  `workflow.yaml`, Vorrangregel und `npm run ui`.
- `docs/specs/2026-11-27-ai-software-factory-design.md`, „Nicht im Umfang“:
  „Eigene Web-Oberfläche“ wird zu „Eigene Web-Oberfläche über die lesende
  Workflow-Ansicht hinaus“.

## Nicht im Umfang

- Schreiben von `workflow.yaml` aus der Oberfläche (Stufe 2)
- Status und Übergänge in der Datei (Stufe 3)
- Freigabe-Gates
- Laufzeitdaten im Graphen (Anzahl Issues je Status, Kosten aus `runs.jsonl`)
- Automatisches Neuladen bei Dateiänderung
