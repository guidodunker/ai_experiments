# AIMV – AI-powered Materialized View Engine: Design

Stand: 2026-12-11. Grundlage ist die Anforderung „Entwicklung einer AI-powered Materialized View Engine (AIMV)" mit F01–F12 und AK01–AK23. Begriffe (Fact, Insight, Materialized Insight, Dependency, Insight Graph, Semantic Invalidation, AIMV) wie dort.

## Umfang

Erster Durchgang: Engine-Kern, Projektstatusbericht als Referenzfall, zweiter Anwendungsfall `support`, Kosten- und Konsistenznachweis, HTTP-API mit Web-UI. Alle AK01–AK23 werden erfüllt. Jeder Erweiterungspunkt bekommt nur die Implementierungen, die der Nachweis braucht.

Nicht enthalten: Postgres-, REST-, GraphQL- und CDC-Provider, echte Authentifizierung, Maskierung einzelner Felder, automatisches Ausweichen auf einen anderen LLM-Anbieter.

## Technik

- Node 22.14 mit `--experimental-strip-types`, TypeScript ohne Build-Schritt, ES-Module.
- `node:sqlite` für Quelldaten und Insight Store (getrennte Dateien).
- `zod` für Ergebnisschemata, `yaml` für Sichtdefinitionen, `mermaid` im Web-UI.
- `node:http` für API, SSE und statische Auslieferung.
- `node:test` für Tests.
- LLM: OpenRouter (`OPENROUTER_API_KEY`) und ein deterministisches Fake-LLM.

## Grundprinzip: Push-Markierung, Pull-Prüfung

Änderungshinweise markieren Erkenntnisse nur als STALE. Ob ein Evaluator läuft, entscheidet der Vergleich der gespeicherten mit den aktuellen Eingabe-Fingerprints. Hinweise beschleunigen also nur. Die Korrektheit hängt an den Fingerprints: Fehlende, doppelte oder rein technische Hinweise führen weder zu falschen Ergebnissen noch zu unnötigen KI-Aufrufen.

Fingerprints je Abhängigkeitsart:

| Abhängigkeit | Fingerprint |
|---|---|
| `select` (Objekt, Attribut, Menge) | SHA-256 über die kanonisch sortierten Zeilen der Selektion, nur selektierte Spalten |
| `aggregate` | wie `select`, Abfrage enthält das Aggregat |
| `insight` | Cutoff-Hash des Vorgängers (Hash über `cutoff.fields` des Ergebnisses, ohne Angabe über das ganze Ergebnis) |
| `time` | aktueller Zeit-Bucket in der deklarierten Granularität (`hour`, `day`, `week`) |
| Definition | Hash über Evaluator-Spezifikation, Prompt-Text, JSON-Schema, SQL-Text, Regeln, Funktionsquelltext, Abhängigkeitsdeklarationen, `cutoff` und `version` |
| dynamisch | Hash über die vollständige Zeile des referenzierten Objekts |

Ein hinzugefügtes oder gelöschtes Objekt ändert die Zeilenmenge der Selektion und damit deren Fingerprint (AK08), auch ohne objektbezogene Abhängigkeit.

## Module

Unter `aimv/src/`. Der Kern (`core/`, `spi/`) enthält kein Fachwissen.

| Modul | Verantwortung (Komponente laut Anforderung) |
|---|---|
| `core/registry.ts` | Laden und Prüfen der Sichtdefinitionen, Auflösen von `use:` auf Erkenntnisse anderer Sichten (View Registry) |
| `core/graph.ts` | DAG, Zykluserkennung mit Pfad in der Fehlermeldung, topologische Ebenen (Dependency Engine) |
| `core/fingerprint.ts` | kanonische Serialisierung und Hashes |
| `core/store.ts` | Persistenz von Erkenntnissen, Abhängigkeiten, Zuständen, Protokoll und Metriken (Insight Store) |
| `core/invalidation.ts` | Änderungshinweise auf Kandidaten abbilden, STALE setzen, Gründe protokollieren (Invalidation Engine) |
| `core/evaluation.ts` | Fingerprint-Prüfung, Evaluator-Aufruf, Schema-Prüfung, Cutoff, Compare-and-Set (Evaluation Engine) |
| `core/scheduler.ts` | Aktualisierungsstrategien (Scheduler) |
| `core/composer.ts` | Sicht aus materialisierten Erkenntnissen zusammenstellen, Zugriffsprüfung (View Composer) |
| `core/metrics.ts` | Auswertung der Metrikdatensätze (Metrics Collector) |
| `core/access.ts` | Labels, Principals, Lese- und Weitergabeprüfung |
| `core/engine.ts` | Zusammenbau, Bibliotheks-API |
| `spi/*.ts` | `DataProvider`, `ChangeDetector`, `Evaluator`, `LlmProvider`, `Comparator`, `RefreshStrategy` |
| `providers/sqlite.ts` | Selektionen per SQL, Tabellen-Ermittlung, Zeilen-Labels (Data Provider) |
| `providers/view.ts` | andere AIMV als Datenquelle |
| `detectors/polling.ts`, `detectors/snapshot.ts`, `detectors/events.ts` | Change Detector |
| `evaluators/function.ts`, `sql.ts`, `rules.ts`, `llm.ts` | Evaluator |
| `llm/openrouter.ts`, `llm/fake.ts` | LLM Provider |
| `api/server.ts`, `api/ui/` | AIMV API, SSE, Web-UI |
| `cli/*.ts` | `seed`, `scenario`, `recompute`, `serve` |

Anwendungsfälle liegen unter `aimv/usecases/<name>/`: `view.yaml`, `prompts/*.md`, `queries/*.sql`, `schemas.ts`, `functions.ts`, `fake.ts` (Fixtures des Fake-LLM), `seed.ts`, `scenarios/*.yaml`.

## Sichtdefinition

```yaml
view: projektstatus
version: 1
description: Projektstatusbericht
modules: { schemas: schemas.ts, functions: functions.ts, fake: fake.ts }
sources:
  pm: { provider: sqlite, db: projekt.db, label_column: label }   # db relativ zum Datenverzeichnis
insights:
  fortschritt:
    evaluator: { type: sql, source: pm, query: queries/fortschritt.sql }
    deps:
      - select: { as: tickets, source: pm, query: "SELECT id, status, estimate FROM tickets" }
    refresh: { strategy: eager }
  terminrisiko:
    evaluator:
      type: llm
      provider: openrouter   # Modell und Tarif aus config/llm.yaml, hier überschreibbar
      prompt: prompts/terminrisiko.md
      schema: schemas.terminrisiko
      version: 2
    deps:
      - select: { as: milestones, source: pm, query: "SELECT id, name, due FROM milestones" }
      - select: { as: tickets, source: pm, query: "SELECT id, status, due, milestone_id FROM tickets" }
      - insight: fortschritt
      - time: { granularity: day }
    refresh: { strategy: debounced, ms: 2000 }
    cutoff: { fields: [stufe, kritische_meilensteine] }
    compare: { stufe: exact, kritische_meilensteine: set }
  management_summary:
    evaluator: { type: llm, prompt: prompts/summary.md, schema: schemas.summary }
    deps: [{ insight: gesamtrisiko }, { insight: empfehlungen }]
    refresh: { strategy: lazy }
```

Regeln der Definition:

- `deps` sind statisch. `select` deckt Objekt-, Attribut- und Mengenabhängigkeiten ab; `aggregate` ist ein `select` mit Aggregat. `as` benennt das Ergebnis für Prompt und Evaluator; ohne `as` heißt es `select<Index>`. Eine Abhängigkeit `insight` heißt wie die Vorgänger-Erkenntnis, `time` heißt `time`.
- `evaluator.type: sql` führt eine eigene Abfrage gegen `source` aus. `mode: row` (Standard) liefert die erste Zeile als Objekt, `mode: rows` liefert `{ rows: [...] }`. Die gelesenen Tabellen müssen in den `deps` stehen. Die gelesenen Tabellen ermittelt der Provider beim Laden (`EXPLAIN QUERY PLAN`) oder sie stehen explizit in `tables:`.
- Ein Evaluator darf dynamische Abhängigkeiten `refs: [{ source, table, id }]` zurückgeben. Sie werden gespeichert, im Protokoll und in der Herkunft angezeigt und führen bei Änderung des referenzierten Objekts zusätzlich zur Invalidierung. Sie ersetzen oder verengen die statischen Selektionen nie (F05).
- `cutoff.fields` legt den für Nachfolger relevanten Teil des Ergebnisses fest (F07). `compare` legt den Vergleich für den Konsistenznachweis fest: `exact`, `set`, `number: { tolerance }`. Freitextfelder werden nicht verglichen.
- `evaluator.type: composite` verkettet Evaluatoren, das Ergebnis eines Schritts ist Eingabe des nächsten (F08, z. B. SQL-Vorauswertung und LLM-Formulierung).
- Prompts sind Markdown mit Platzhaltern `{{deps.<name>}}`, `{{insights.<name>}}` und `{{now}}`. Der Prompt verlangt JSON gemäß Schema und optional `refs`.
- Beim Laden wird der Graph geprüft: unbekannte Erkenntnisse, unbekannte Quellen und Zyklen führen zu einem Fehler. Die Zyklusmeldung nennt den Pfad, z. B. `Zyklische Abhängigkeit: gesamtrisiko → empfehlungen → gesamtrisiko` (AK15).

## Persistenz

SQLite-Datei `aimv/data/store.db`, Tabellen:

| Tabelle | Inhalt |
|---|---|
| `insight` | `key`, `view`, `name`, `definition_fp`, `state`, `result` (JSON), `text`, `rationale`, `cutoff_hash`, `labels`, `evaluated_at`, `error`, `attempts`. `result` und `evaluated_at` gehören immer zur letzten erfolgreichen Auswertung; `state` sagt, ob sie aktuell ist. |
| `dependency` | `insight_key`, `kind` (`select`, `insight`, `time`, `dynamic`), `target`, `fingerprint` |
| `view_member` | `view`, `name`, `insight_key` |
| `event_log` | Zeitpunkt, `insight_key`, Ereignis (`invalidated`, `skipped`, `evaluated`, `cutoff`, `failed`, `discarded`, `restored`), Grund |
| `metric` | `run_id`, `run_kind`, `view`, `insight_key`, `outcome`, `reason`, `tokens_in`, `tokens_out`, `cost_usd`, `duration_ms`, `provider`, `model` |
| `seen_hint` | Hash bereits verarbeiteter Event-IDs (Idempotenz) |

Nach einem Neustart lädt die Engine die Definitionen, gleicht Definitions-Fingerprints ab und übernimmt alle Erkenntnisse mit unverändertem Fingerprint (AK02). Erkenntnisse im Zustand EVALUATING beim Start werden STALE.

## Identität und Wiederverwendung

Der Schlüssel einer Erkenntnis ist `<view>/<name>` der Sicht, die sie definiert. Er bleibt bei Änderungen der Definition gleich; eine Definitionsänderung wird über den Definitions-Fingerprint erkannt. Ein Schlüssel aus dem Inhalt der Definition hätte bei jeder Prompt-Änderung auch die Schlüssel aller Nachfolger geändert und den Early Cutoff ausgehebelt.

Eine Sicht übernimmt die Erkenntnis einer anderen Sicht mit `use: <view>/<name>`. Sie zeigt dann auf dieselbe materialisierte Erkenntnis, eine eigene Auswertung gibt es nicht (AK17). Die Registry lädt die referenzierte Sicht mit. Die Sicht `portfolio` nutzt so `projektstatus/gesamtrisiko` und wird ohne Evaluator-Aufruf zusammengestellt.

## Datenfluss

1. **Hinweis.** Ein Change Detector liefert `{ source, tables?, ids?, eventId? }`. Detektoren: Polling (periodisch Fingerprints aller Selektionen einer Quelle), Snapshot (Vergleich mit gespeichertem Tabellen-Hash), Events (`POST /events`). Bereits gesehene `eventId` werden verworfen. Explizite Invalidierung erfolgt für Erkenntnis, Sicht oder Definition.
2. **Invalidierung.** Ein Index (Quelle, Tabelle) → Erkenntnisse liefert die Kandidaten, dynamische Abhängigkeiten werden über (Quelle, Tabelle, ID) zugeordnet. Kandidaten und ihre transitiven Nachfolger werden STALE, der Grund wird protokolliert („Tabelle tickets geändert", „Vorgänger terminrisiko STALE", „Definition geändert").
3. **Auswertung.** Topologisch nach Ebenen, innerhalb einer Ebene parallel (Obergrenze konfigurierbar, Standard 4). Je STALE-Erkenntnis:
   1. Aktuelle Eingabe-Fingerprints berechnen. Vorgänger, die selbst STALE sind, werden vorher ausgewertet (Pull).
   2. Alle Fingerprints einschließlich Definition unverändert: Zustand VALID, kein Evaluator-Aufruf, Ereignis `skipped` mit Grund „Eingaben unverändert" (AK03, AK07).
   3. Sonst Zustand EVALUATING, Fingerprints merken, Evaluator aufrufen. Je Erkenntnis läuft höchstens eine Auswertung gleichzeitig.
   4. Ergebnis gegen das zod-Schema prüfen. LLM-Evaluatoren erhalten einen Korrekturversuch mit der Fehlermeldung; scheitert auch dieser, gilt die Auswertung als fehlgeschlagen.
   5. Cutoff-Hash berechnen. Gleich dem bisherigen: Ereignis `cutoff`, Nachfolger erhalten beim Prüfen in Schritt 2 unveränderte Fingerprints und werden übersprungen.
   6. Veröffentlichen per Compare-and-Set: Die Eingabe-Fingerprints werden erneut gelesen und mit den gemerkten verglichen, im selben synchronen Abschnitt wie das Schreiben. Nur bei Gleichheit wird das Ergebnis VALID. Sonst Ereignis `discarded`, Zustand STALE, erneut einreihen. Ein veraltetes Ergebnis überschreibt nie ein neueres und wird nie als VALID ausgewiesen (AK14, F12).
4. **Fehler.** Zustand FAILED, `result` und `evaluated_at` der letzten erfolgreichen Auswertung bleiben, `error` und `attempts` werden gesetzt (AK13). Wiederholung nach Retry-Policy (`retry: { max: 3, backoffMs: 1000 }`) oder manuell. Nachfolger bleiben STALE. Andere Zweige der Sicht werden weiter ausgewertet.

## Aktualisierungsstrategien

Je Erkenntnis in `refresh`, Standard je Sicht überschreibbar.

| Strategie | Verhalten |
|---|---|
| `eager` | Auswertung direkt nach der Invalidierung |
| `debounced` | Timer je Erkenntnis, jeder neue Hinweis setzt ihn zurück; mehrere Änderungen ergeben eine Auswertung (AK10) |
| `lazy` | Auswertung beim Lesen über API oder Composer, Vorgänger werden mitgezogen |
| `scheduled` | festes Intervall (`intervalMs`); prüft dabei Zeitabhängigkeiten, ein neuer Zeit-Bucket macht die Erkenntnis STALE (F09) |
| `manual` | nur über API oder CLI |

Vollständige Neuberechnung (AK19): alle gespeicherten Fingerprints gelten als unbekannt, Auswertung über denselben Pfad, Lauf mit `run_kind = full`. Für den Nachweis läuft sie auf einer Kopie des Stores.

## Zugriff und Weitergabe

- Quellen und Selektionen tragen Labels, fest (`labels: [...]`) oder je Zeile (`label_column`). Zeilen-Labels werden beim Fingerprinting mitgelesen.
- Das Label-Set einer Erkenntnis ist die Vereinigung der Labels aller Eingaben einschließlich der Vorgänger-Erkenntnisse.
- Principals mit ihren Labels stehen in `aimv/config/principals.yaml`, ausgewählt über den Header `X-AIMV-Principal`. Ohne Header gilt der Principal `anonymous` ohne Labels.
- Lesen erfordert alle Labels der Erkenntnis. Fehlt eines, liefern Composer und API `{ name, state: "FORBIDDEN" }` ohne Ergebnis, Begründung, Quellen und Fingerprints. Herkunftsabfragen unterliegen derselben Prüfung.
- Jeder LLM-Provider hat in `aimv/config/llm.yaml` die Angabe `allowed_labels`. Ist das Eingabe-Label-Set nicht abgedeckt, erfolgt kein Aufruf, Zustand FAILED mit Grund „Weitergabe an `<provider>` für Label `<label>` nicht erlaubt".

## Metriken

Jeder Auswertungsschritt erzeugt einen Datensatz in `metric`. Kosten: bei OpenRouter aus `usage` der Antwort, beim Fake-LLM aus einem konfigurierten Tarif mit Tokens ≈ Zeichen / 4. Auswertungen je Sicht, Erkenntnis und Lauf; Gegenüberstellung inkrementell gegen vollständig (AK20, AK21).

## Schnittstellen

Bibliotheks-API in `core/engine.ts`, HTTP-API darauf:

| Methode und Pfad | Zweck |
|---|---|
| `GET /views` | Sichten mit Zustandsübersicht |
| `GET /views/:view` | vollständige Sicht (lazy-Erkenntnisse werden ausgewertet) |
| `GET /views/:view/report.md` | Bericht als Markdown, im Anwendungsfall als Template definiert |
| `GET /views/:view/insights/:name` | einzelne Erkenntnis mit Zustand |
| `GET /views/:view/insights/:name/provenance` | statische und dynamische Abhängigkeiten, Fingerprints, Labels, Nachfolger, Protokoll (AK18) |
| `POST /views/:view/recompute` | Neuberechnung, `?full=true` für vollständig (AK19) |
| `POST /views/:view/insights/:name/recompute` | Neuberechnung einer Erkenntnis |
| `POST /events` | Domain Event / Änderungshinweis |
| `GET /metrics?view=&run=` | Metriken |
| `GET /stream` | SSE mit Zustands- und Ergebnisänderungen |
| `GET /` | Web-UI |

Web-UI: Mermaid-Graph je Sicht mit Knotenfarbe nach Zustand, Live-Aktualisierung über SSE, Detailpanel (Ergebnis, letztes gutes Ergebnis, Abhängigkeiten mit Fingerprints, Labels, Protokoll), Buttons für Neuberechnung, Kostenpanel, Principal-Auswahl.

## Anwendungsfälle

**projektstatus** (Referenz). SQLite-Tabellen `tickets`, `worklogs`, `budget`, `milestones`, `resources`, `risks`, alle mit Spalte `label`.

| Erkenntnis | Evaluator | Abhängigkeiten |
|---|---|---|
| `fortschritt` | sql | tickets |
| `budgetentwicklung` | function | worklogs, budget |
| `terminrisiko` | llm | milestones, tickets, fortschritt, time |
| `ressourcenengpaesse` | composite (sql + llm) | resources, tickets |
| `gesamtrisiko` | rules | terminrisiko, ressourcenengpaesse, budgetentwicklung |
| `empfehlungen` | llm | gesamtrisiko, terminrisiko, ressourcenengpaesse, risks |
| `management_summary` | llm | gesamtrisiko, empfehlungen, fortschritt |

**support** (zweiter Fall, AK23). SQLite-Tabelle `support_tickets`. Erkenntnisse `sla_verletzungen` (sql), `themencluster` (llm), `kundenstimmung` (llm), `wochenzusammenfassung` (llm, `time: week`, `scheduled`).

**portfolio** (AK17). Nutzt `use: projektstatus/gesamtrisiko` und `use: support/sla_verletzungen`.

## Nachweis

`npm run scenario -- <name> [--llm fake|openrouter]`:

1. Seed erzeugen, initiale Berechnung.
2. Änderungsschritte des Szenarios inkrementell anwenden; je Schritt werden die tatsächlich ausgewerteten und übersprungenen Erkenntnisse gegen die Erwartung im Szenario geprüft.
3. Vollständige Neuberechnung auf einer Kopie des Stores.
4. Ausgabe: Tabelle Aufrufe, Tokens, Kosten und Dauer inkrementell gegen vollständig (AK21); Konsistenzabgleich je Erkenntnis nach `compare` (AK22).

Szenarien für projektstatus: `ticket-verschoben` (betrifft fortschritt, terminrisiko, Cutoff-Fall), `ticket-neu` und `ticket-geloescht` (AK08), `nur-kommentar` (technische Änderung, kein Aufruf), `prompt-geaendert` (AK16), `mehrere-aenderungen` (Debounce, AK10), `llm-fehler` (AK13), `aenderung-waehrend-auswertung` (AK14).

Das Fake-LLM ruft je Prompt eine Fixture-Funktion aus `usecases/<name>/fake.ts` auf, die das Ergebnis deterministisch aus den Eingaben ableitet. Es kann für Tests Fehler und Verzögerungen injizieren.

## Tests

- Unit-Tests: Graph und Zyklen, Fingerprints, Compare-and-Set, Cutoff, Labels, Strategien (Debounce und Schedule mit Mock-Timern), Provider-Tabellenermittlung.
- `test/acceptance.test.ts`: je AK01–AK23 ein Test mit Fake-LLM. AK02 durch Schließen und Wiederöffnen des Stores. AK12 mit `eager` und `debounced` (zusätzlich `lazy`).
- OpenRouter nur manuell über `npm run scenario -- <name> --llm openrouter`, nicht in der Testsuite.

## Zuordnung der Akzeptanzkriterien

| AK | Umsetzung |
|---|---|
| AK01 | Registry + initiale Auswertung |
| AK02 | Store in SQLite, Abgleich beim Start |
| AK03 | Fingerprint-Prüfung vor Evaluator-Aufruf |
| AK04, AK05, AK06 | Tabellenindex, transitive STALE-Markierung, topologische Auswertung |
| AK07 | Cutoff-Hash |
| AK08 | Mengen-Fingerprint der Selektion |
| AK09 | Tabelle `dependency` mit `select`, `insight`, `time`, `dynamic` |
| AK10 | `debounced` |
| AK11 | sql, function, rules, llm, composite in projektstatus |
| AK12 | `eager`, `debounced`, `lazy`, `scheduled`, `manual` |
| AK13 | FAILED mit dem letzten erfolgreichen `result` |
| AK14 | Compare-and-Set über die Fingerprints |
| AK15 | Zyklusprüfung mit Pfad |
| AK16 | Definitions-Fingerprint |
| AK17 | `use:` auf denselben Schlüssel, Labels |
| AK18 | `provenance`-Endpunkt |
| AK19 | `recompute?full=true` |
| AK20 | Tabelle `metric` |
| AK21 | `scenario`-Ausgabe |
| AK22 | `compare`-Abgleich |
| AK23 | Anwendungsfall support ohne Kernänderung |
