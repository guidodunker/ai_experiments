# AKR – Adaptive KI-Runtime

Führt Fachanwendungen direkt aus ihrer Spezifikation aus. Die KI erzeugt für eine Operation einen Plan aus registrierten Capabilities; die Runtime prüft ihn strukturell und über die Szenarien der Spezifikation, speichert ihn und führt ihn danach ohne KI-Aufruf aus. Eingabe, Policies und Invarianten prüft die Runtime bei jeder Ausführung selbst. Eine neue Version der Spezifikation invalidiert genau die Pläne, deren Grundlage sich geändert hat.

Design: [docs/specs/2026-12-16-akr-design.md](docs/specs/2026-12-16-akr-design.md), Ausgangsentwurf: [docs/specs/adaptive-ki-runtime-entwurf-0.1.md](docs/specs/adaptive-ki-runtime-entwurf-0.1.md)

## Voraussetzungen

Node 22.14 oder neuer.

```bash
npm install
npm test
npm run typecheck
```

## KI

`AKR_LLM` wählt das Modell. `fake` (Standard) antwortet mit den Plänen aus `usecases/order-management/fake.ts` oder dem Modul in `AKR_FAKE_FIXTURES`. `openrouter` ruft OpenRouter auf: `.env.example` nach `.env` kopieren und `OPENROUTER_API_KEY` eintragen; `AKR_MODEL` wählt das Modell (Standard `~anthropic/claude-sonnet-latest`). `claude-code` ruft die Claude-Code-CLI (`claude -p`) ohne Werkzeuge auf und nutzt das dort angemeldete Konto, bei einem Abo also dessen Kontingent; `AKR_MODEL` ist dann ein Modellname der CLI (Standard `sonnet`, z. B. `opus`), `AKR_CLAUDE_BIN` der Pfad zur CLI, falls sie nicht gefunden wird. Die angezeigten Kosten sind der Listenpreis, den die CLI meldet, nicht der abgerechnete Betrag. CLI und Demo lesen `.env` selbst.

## Demo

```bash
npm run demo
```

Die Demo lädt Version 1.0 der Bestellverwaltung, bestellt zweimal 12 Stück (erst geplant, dann aus dem Cache) und einmal 500 Stück (abgelehnt). Dann lädt sie Version 2.0 mit 10 % statt 5 % Rabatt, zeigt die invalidierten Pläne und bestellt erneut (neu geplant). Zum Schluss steht die Statistik mit KI-Aufrufen, Tokens und Kosten. Standard ist OpenRouter; ohne Key mit dem Fake-LLM: `AKR_LLM=fake npm run demo` (PowerShell: `$env:AKR_LLM='fake'; npm run demo`).

## CLI

```bash
npm run akr -- load usecases/order-management/spec-v1.yaml
npm run akr -- seed usecases/order-management/seed.yaml
npm run akr -- exec CreateOrder --as CUSTOMER --input '{"customerId":"c1","positions":[{"productId":"p1","quantity":12}]}'
npm run akr -- exec CreateOrder --as CUSTOMER --dry-run --input '{"customerId":"c1","positions":[{"productId":"p1","quantity":12}]}'
npm run akr -- load usecases/order-management/spec-v2.yaml --replan
npm run akr -- plans
npm run akr -- approve <plan-id>
npm run akr -- invalidate <plan-id>
npm run akr -- issues
npm run akr -- audit <ausführungs-id>
npm run akr -- stats
```

In Windows PowerShell 5.1 kommen die Optionen über `npm` nicht bei der CLI an: PowerShell verschluckt beim Aufruf von `npm.ps1` das `--`, npm hält `--app`, `--as` und `--input` dann für eigene Einstellungen. Dort `npm.cmd` statt `npm` aufrufen und die Anführungszeichen im JSON mit `\` maskieren:

```powershell
npm.cmd run akr -- exec CreateOrder --as CUSTOMER --input '{\"customerId\":\"c1\",\"positions\":[{\"productId\":\"p1\",\"quantity\":12}]}'
```

`AKR_DB` setzt die Datenbankdatei (Standard `data/akr.db`), `AKR_COST_LIMITS` das Kostenlimit je Anwendung in USD als JSON, z. B. `{"OrderManagement": 0.5}`. Ist es erreicht, plant die Runtime nicht mehr; gespeicherte Pläne laufen weiter.

## Spec-Editor

```bash
npm --prefix web install
npm run web
```

Öffnet den Editor unter `http://localhost:5173`: links der Chat mit der KI, rechts oben die Spezifikation, rechts unten Prüfung und Sandbox-Tests je Operation. Vorschläge der KI erscheinen als Diff und werden erst mit „Übernehmen“ zur aktuellen Fassung. „Testen“ lässt die KI eine Operation planen und prüft den Plan gegen die Szenarien, ohne die Runtime-Datenbank zu berühren; jeder Test ist ein KI-Aufruf. Gespeichert wird als Datei, „In Runtime aktivieren …“ lädt eine gespeicherte, gültige Fassung als neue Version nach einer Vorschau. „Pläne …“ zeigt die gespeicherten Pläne der Runtime je Anwendung mit Status, Spec-Version und dem Plan, den `akr exec` je Operation verwendet (`GET /api/runtime/plans?app=…`).

`npm run web:build` baut das Frontend nach `web/dist`; danach liefert `npm run web:api` Editor und API zusammen unter `http://127.0.0.1:4800` aus.

### API

```bash
npm run web:api
```

Startet nur die API auf `http://127.0.0.1:4800` (`AKR_WEB_PORT`). Sie prüft Spezifikationen, ändert sie im Dialog mit der KI, testet Operationen in einer Sandbox, lädt und speichert Dateien unter `AKR_SPEC_DIR` (Standard `usecases`) und aktiviert Versionen in der Runtime-Datenbank (`AKR_DB`). Der Chat nutzt `AKR_CHAT_MODEL`, sonst `AKR_MODEL`. Endpunkte: Design [docs/specs/2026-12-17-akr-spec-editor-design.md](docs/specs/2026-12-17-akr-spec-editor-design.md). Das Frontend folgt mit Plan 4.

```bash
curl -s -X POST http://127.0.0.1:4800/api/check -H "content-type: application/json" -d '{"source":"application: Shop"}'
```

## Aufbau

| Verzeichnis | Inhalt |
|---|---|
| `src/expr/` | Ausdruckssprache |
| `src/spec/` | Spezifikation laden, prüfen, versionieren, Kompatibilität |
| `src/capabilities/`, `src/ir/` | Capability-Verträge, Plan- und Antwortschema |
| `src/validation/` | Strukturprüfung, Policies, Invarianten, Szenarien |
| `src/engine/` | Interpreter, transaktionale Ausführung, Probelauf |
| `src/planner/` | Planer, Prompt, Fake-LLM, OpenRouter |
| `src/plans/` | Plan Store, Abhängigkeiten, Migration, Specification Issues |
| `src/audit/`, `src/runtime.ts`, `src/cli.ts` | Audit und Statistik, Orchestrierung, Kommandozeile |
| `src/authoring/`, `src/server/` | Spec-Editor: Prüfung, Dateien, Assistent, Sandbox, Aktivierung, HTTP-API |
| `usecases/order-management/` | Referenzfall Bestellverwaltung in zwei Versionen, Demo |
| `test/acceptance.test.ts`, `test/acceptance-lifecycle.test.ts` | Akzeptanztests AK-01 bis AK-22 |

## Stand

Plan 1 (Ausführungskern) und Plan 2 (Lebenszyklus) umgesetzt. Jedes Akzeptanzkriterium AK-01 bis AK-22 hat mindestens einen Test.
