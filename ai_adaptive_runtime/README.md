# AKR – Adaptive KI-Runtime

Führt Fachanwendungen direkt aus ihrer Spezifikation aus. Die KI erzeugt für eine Operation einen Plan aus registrierten Capabilities; die Runtime prüft ihn strukturell und über die Szenarien der Spezifikation, speichert ihn und führt ihn danach ohne KI-Aufruf aus. Eingabe, Policies und Invarianten prüft die Runtime bei jeder Ausführung selbst.

Design: [docs/specs/2026-12-16-akr-design.md](docs/specs/2026-12-16-akr-design.md), Ausgangsentwurf: [docs/specs/adaptive-ki-runtime-entwurf-0.1.md](docs/specs/adaptive-ki-runtime-entwurf-0.1.md)

## Voraussetzungen

Node 22.14 oder neuer.

```bash
npm install
npm test
npm run typecheck
```

## CLI

```bash
npm run akr -- load usecases/order-management/spec-v1.yaml
npm run akr -- seed usecases/order-management/seed.yaml
npm run akr -- exec CreateOrder --as CUSTOMER --input '{"customerId":"c1","positions":[{"productId":"p1","quantity":12}]}'
npm run akr -- plans
npm run akr -- audit <ausführungs-id>
```

`AKR_DB` setzt die Datenbankdatei (Standard `data/akr.db`). Plan 1 kennt nur das Fake-LLM (`AKR_LLM=fake`) mit den Antworten aus `usecases/order-management/fake.ts`.

## Aufbau

| Verzeichnis | Inhalt |
|---|---|
| `src/expr/` | Ausdruckssprache |
| `src/spec/` | Spezifikation laden, prüfen, versionieren |
| `src/capabilities/`, `src/ir/` | Capability-Verträge und Plan-Schema |
| `src/validation/` | Strukturprüfung, Policies, Invarianten, Szenarien |
| `src/engine/` | Interpreter und transaktionale Ausführung |
| `src/planner/`, `src/plans/` | Planer mit LLM-Port, Abhängigkeiten, Plan Store |
| `src/audit/`, `src/runtime.ts`, `src/cli.ts` | Audit, Orchestrierung, Kommandozeile |
| `usecases/order-management/` | Referenzfall Bestellverwaltung |
| `test/acceptance.test.ts` | ein Test je Akzeptanzkriterium |

## Stand

Plan 1 (Ausführungskern) umgesetzt: AK-01–AK-06, AK-09–AK-14, AK-16, AK-20 und die Freigabe von Plänen ohne Szenario. Offen (Plan 2): Versionierung mit Invalidierung (AK-07, AK-08), Kosten (AK-15), Specification Issues (AK-17), mehrere Anwendungen (AK-18), `invalidate` (AK-19), `dryRun` (AK-21), Nebenläufigkeit (AK-22), OpenRouter und Demo.
