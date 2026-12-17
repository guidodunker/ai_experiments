# AKR – Adaptive KI-Runtime: Design des MVP

Stand: 2026-12-16. Grundlage ist der Entwurf 0.1 „Adaptive KI-Runtime (AKR)“ ([adaptive-ki-runtime-entwurf-0.1.md](adaptive-ki-runtime-entwurf-0.1.md)). Abschnittsnummern (§) und AK-01 bis AK-22 beziehen sich auf diesen Entwurf.

## Umfang

Der MVP beweist den Kern: Eine Spezifikation mit natürlichsprachlichen Vor- und Nachbedingungen wird ohne anwendungsspezifischen Code ausgeführt. Die KI erzeugt Pläne in einer typisierten IR, die Runtime prüft, cacht und invalidiert sie und setzt Invarianten und Policies selbst durch.

Referenzfall ist die Bestellverwaltung `order-management` (§5.2, §9.1, §24).

Nicht enthalten: Modi Compiled und Hybrid, Datenmigrationen, TRIGGER und Event-Dispatcher, generische UI, GraphQL- und REST-API, Predictive Planning, mehrere Transaktionen je Plan, Kompensationen, Mandanten-Authentifizierung.

## Technik

- Node 22.14 mit `--experimental-strip-types`, TypeScript ohne Build-Schritt, ES-Module.
- `node:sqlite` für Zustand, Spezifikationen, Plan Store, Outbox und Audit (eine Datei, Standard `data/akr.db`).
- `zod` für Spezifikations-, Eingabe- und IR-Schemata, `yaml` für Spezifikationen.
- `node:test` für Tests.
- LLM: OpenRouter (`OPENROUTER_API_KEY`, `AKR_MODEL` aus `.env`) und ein deterministisches `FakeLlm`.

## Module

Unter `ai_adaptive_runtime/src/`. Kein Modul enthält Wissen über eine bestimmte Fachanwendung.

| Modul | Aufgabe |
|---|---|
| `spec/` | Spezifikation laden, mit zod prüfen, Element-IDs und Inhalts-Hash je Element bilden; Specification Registry mit Versionen |
| `expr/` | Ausdruckssprache: Parser, Auswerter, Liste der referenzierten Bezeichner |
| `ir/` | zod-Schema der Plan-IR, statische Analyse (Capabilities, gelesene und geschriebene Entitäten) |
| `capabilities/` | Capability Registry mit Verträgen |
| `state/` | Fachlicher Zustand, generisch in `entities(app, type, id, data JSON, version)` |
| `planner/` | Port `Llm`, `FakeLlm`, `OpenRouterLlm`, Prompt-Aufbau, Korrekturversuch |
| `validation/` | Struktur- und Szenarioprüfung, Policies, Invarianten |
| `engine/` | Deterministischer IR-Interpreter mit Schritt-Trace |
| `plans/` | Plan Store mit Status und Abhängigkeiten |
| `audit/` | Audit-Einträge, Erklärung, Statistik |
| `runtime.ts` | Execution Orchestrator `execute(app, operation, input, actor)` |
| `cli.ts` | Kommandozeile `akr` |

Anwendungsfälle liegen unter `usecases/<name>/` (Spezifikationsversionen, Seed-Daten, Fake-Fixtures).

## Spezifikationsformat

YAML. REQUIRE, EFFECT und Regeln sind natürliche Sprache und werden von der KI interpretiert. Was die Runtime selbst durchsetzt oder prüft, ist formal: Entitäten, Eingaben, Invarianten, Policies, Szenarien.

```yaml
application: OrderManagement
version: "1.0"
entities:
  Customer: { name: String, email: String }
  Product: { name: String, price: Decimal(2), stock: Integer }
  Order:
    customer: ref Customer
    positions: OrderPosition[]
    totalPrice: Decimal(2)
    status: enum [CREATED, CONFIRMED, CANCELLED]
  OrderPosition: { embedded: true, product: ref Product, quantity: Integer, unitPrice: Decimal(2) }
rules:
  Preisberechnung:
    appliesTo: [Order, OrderPosition]
    text: "Der Stückpreis ist der aktuelle Produktpreis. Ab 10 Stück gibt es 5 % Rabatt auf den Stückpreis."
operations:
  CreateOrder:
    input: { customerId: UUID, positions: "[{ productId: UUID, quantity: Integer }]" }
    require: ["Customer exists.", "At least one position exists.", "All quantities are positive.", "All products are available."]
    effect: ["Create an order.", "Calculate unit and total prices according to rule Preisberechnung.", "Reduce the product stock.", "Set order status to CONFIRMED."]
    emits: [OrderConfirmed]
invariants:
  stock-nonneg: "all(Product, p => p.stock >= 0)"
  total-sum: "all(Order, o => o.totalPrice == sum(o.positions, x => x.quantity * x.unitPrice))"
policies:
  CreateOrder: { roles: [CUSTOMER] }
scenarios:
  InsufficientStock:
    given:
      Customer: [{ id: c1, name: Kim, email: kim@example.org }]
      Product: [{ id: p1, name: Stift, price: 10, stock: 3 }]
    when: { operation: CreateOrder, as: CUSTOMER, input: { customerId: c1, positions: [{ productId: p1, quantity: 5 }] } }
    then: { rejected: true, unchanged: true }
```

Szenarien mit Erfolg prüfen das Ergebnis über Ausdrücke: `then: { expect: ["Product['p1'].stock == 0", "count(Order) == 1"] }`; das Ergebnis der Operation steht dort unter `result`. Szenarien sind formal, damit keine KI über die Korrektheit eines Plans urteilt (§12).

Optional `search: { Book: [title, text] }`: String-Felder nicht eingebetteter Entitäten, die die Capability `search` über einen Trigramm-Index durchsucht.

Element-IDs: `entity:<Name>`, `rule:<Name>`, `operation:<Name>`, `invariant:<Name>`, `policy:<Name>`, `scenario:<Name>`, `search:<Name>`. Der Hash eines Elements ist SHA-256 über seine kanonisch serialisierte Definition.

Typen: `String`, `Integer`, `Decimal(n)`, `Boolean`, `UUID` (nichtleere ID-Zeichenkette), `enum [...]`, `ref <Entität>`, `<Entität>[]` für eingebettete Listen, Suffix `?` für optionale Felder. `Decimal(n)` wird beim Schreiben auf n Nachkommastellen gerundet; `==` vergleicht Zahlen mit einer Toleranz von 1e-9.

## Ausdruckssprache

- Literale (Zahl, Zeichenkette, `true`, `false`, `null`), Listen `[a, b]`, Objekte `{ feld: ausdruck }`, Bezeichner, Feldzugriff `a.b`, Zugriff per ID `Product[id]`.
- Operatoren `+ - * /`, `== != < <= > >=`, `and`, `or`, `not`, `if c then a else b`.
- Funktionen `sum`, `count`, `all`, `any` mit Lambda `x => …` als zweitem Argument; erstes Argument ist eine Liste oder ein Entitätsname (alle Entitäten dieses Typs der Anwendung). `round(x, n)`.
- Zeichenketten: `lower`, `upper`, `trim`, `length` mit einem Argument, `contains`, `startsWith`, `endsWith` mit zwei. Alle Argumente müssen Zeichenketten sein; `null` ist ein Fehler.
- Keine weiteren Funktionen, kein Zugriff auf JavaScript.

Der Parser liefert neben dem Syntaxbaum die referenzierten Entitäten und Felder.

## Plan-IR

Ein Plan ist ein JSON-Objekt:

```json
{
  "operation": "CreateOrder",
  "implements": ["rule:Preisberechnung"],
  "steps": [
    { "load": { "entity": "Customer", "id": "input.customerId", "as": "customer" } },
    { "assert": { "cond": "customer != null", "error": "CUSTOMER_NOT_FOUND" } },
    { "let": { "name": "positions", "expr": "[]" } }
  ]
}
```

| Schritt | Wirkung |
|---|---|
| `load {entity, id, as}` | Entität lesen, `null`, wenn sie fehlt |
| `query {entity, where, as}` | Liste der Entitäten, die `where` erfüllen |
| `search {entity, term, as}` | Liste der Entitäten, deren Suchfelder `term` ohne Beachtung von Groß- und Kleinschreibung enthalten, sortiert nach `id` |
| `let {name, expr}` | neuen Namen binden |
| `set {name, expr}` | gebundenen Namen überschreiben |
| `append {name, expr}` | Element an eine gebundene Liste anhängen |
| `assert {cond, error}` | ist `cond` falsch: Ablehnung mit fachlichem Fehlercode |
| `foreach {in, as, steps}` | Iteration über eine Liste |
| `create {entity, values, as}` | Entität anlegen, ID erzeugt die Runtime |
| `update {entity, id, set}` | Felder einer Entität ändern |
| `emit {event, payload}` | Eintrag in die Outbox |
| `return {expr}` | Ergebnis der Operation |

Jeder Schritt entspricht einer Capability der Registry. Ein Plan ist parametrisiert: Er referenziert `input.*`, nie konkrete Eingabewerte. Ein Plan läuft vollständig in einer Transaktion.

## Capabilities

Die Registry enthält je Schritttyp einen Vertrag: Name, Version, Eingabeschema, `sideEffects`, `transactional`, benötigte Berechtigung. Die Strukturprüfung lässt nur Schritte zu, die registriert sind. Weitere Capabilities (z. B. MCP) gehören nicht in den MVP; die Registry ist so gebaut, dass sie ergänzt werden kann (AK-16).

## Zustand

Eine SQLite-Datei mit den Tabellen:

| Tabelle | Inhalt |
|---|---|
| `entities` | `app`, `type`, `id`, `data` (JSON), `version` |
| `search_index` | `app`, `type`, `trigram`, `id`: je Entität die Trigramme ihrer Suchfelder, klein geschrieben |
| `spec_versions` | `app`, `version`, YAML, Element-Hashes, `active` |
| `plans` | `id`, `app`, `operation`, `spec_version`, IR (JSON), `status`, Abhängigkeiten mit Hashes, Prüfbericht |
| `issues` | Specification Issues je Operation |
| `outbox` | emittierte Events |
| `audit` | Audit-Einträge |

`create` und `update` pflegen den Suchindex in derselben Transaktion. Beim Aktivieren einer Version baut die Runtime ihn für Entitäten mit geänderten Suchfeldern neu auf und entfernt ihn für Entitäten ohne Suchfelder. Eine Suche zählt die Trigramme des Begriffs im Index, holt die Kandidaten über die zwei seltensten und prüft jeden Kandidaten auf den ganzen Begriff. Begriffe unter drei Zeichen durchsuchen alle Entitäten des Typs.

Fachliche Daten liegen nur in `entities`. Löschen von `plans` verliert keine fachlichen Daten (AK-12, AK-13). Anwendungen sind über `app` getrennt (AK-18).

## Lebenszyklus der Pläne

### Plan finden

Je Anwendung und Operation gibt es höchstens einen aktiven Plan.

- `VALIDATED` für die aktive Spec-Version: Modus Cached, kein KI-Aufruf.
- Nur `PENDING_APPROVAL`: Ergebnis `AWAITING_APPROVAL`.
- Offene Issue für die Operation: Ergebnis `SPEC_ISSUE`.
- Sonst: Modus Interpretive, Planung.

### Planung und Freigabe

1. Die KI erhält Operation, die betroffenen Spec-Elemente, den Capability-Katalog und das JSON-Schema der IR. Sie antwortet mit einem Plan oder mit einer Issue (`AMBIGUOUS_SPECIFICATION`, `CONTRADICTORY_SPECIFICATION`, `INCOMPLETE_SPECIFICATION`, jeweils mit Begründung).
2. Strukturprüfung: zod-Schema; jeder Schritt ist eine registrierte Capability; alle Entitäten und Felder existieren; alle Ausdrücke sind parsebar; nur deklarierte `input.*`-Felder; `emit` nur mit Events aus `emits` der Operation; `implements` nennt nur existierende Regeln.
3. Szenarioprüfung: Jedes Szenario mit `when.operation` gleich der Operation läuft in einer frischen SQLite-Datenbank im Speicher, mit demselben Interpreter, denselben Policies und Invarianten. Das Ergebnis wird mit `then` verglichen.
4. Scheitert 2 oder 3, gibt es genau einen Korrekturversuch, der die Fehlermeldungen erhält. Höchstens zwei KI-Aufrufe je Planung. Scheitert auch der zweite Plan: Status `REJECTED`, Prüfbericht gespeichert, Ergebnis `PLANNING_FAILED`.
5. Alle Szenarien grün: `VALIDATED`, die Anfrage wird ausgeführt. Kein Szenario für die Operation: `PENDING_APPROVAL`, bis `akr approve <plan>` (Fail Closed).

Eine Issue wird gespeichert und sperrt die Operation, bis eine neue Spec-Version die Operation oder eine ihrer Regeln ändert. Die Regeln einer Operation sind die, die ihr Text (REQUIRE, EFFECT, `returns`) namentlich nennt.

### Abhängigkeiten

Die Runtime ermittelt die Abhängigkeiten deterministisch:

- `operation:<Name>` des Plans,
- `entity:<Name>` für jede gelesene oder geschriebene Entität (statische Analyse der Schritte und Ausdrücke),
- `rule:<Name>` für jede Regel in `implements`,
- `rule:<Name>` für jede Regel, deren `appliesTo` eine geschriebene Entität enthält; das fängt Regeln ab, die die KI benutzt, aber nicht deklariert (ADR-05),
- `scenario:<Name>` für jedes Szenario der Operation,
- `search:<Name>` für jede Entität, die der Plan mit `search` liest.

Zu jeder Abhängigkeit speichert der Plan den Element-Hash. Invarianten und Policies sind keine Abhängigkeiten: Die Runtime prüft sie bei jeder Ausführung gegen die aktive Version.

### Neue Spec-Version

`akr load <spec> [--replan]`:

1. Spezifikation prüfen. Entfernt oder ändert sie vorhandene Felder oder Typen, wird sie abgelehnt (keine Datenmigration im MVP). Neue Entitäten und neue optionale Felder sind erlaubt.
2. Element-Hashes mit der aktiven Version vergleichen.
3. Je Plan der aktiven Version:
   - eine Abhängigkeit außer `scenario:*` geändert: `INVALIDATED`;
   - nur Szenarien geändert: Szenarien erneut ohne KI ausführen, grün: übernehmen, sonst `INVALIDATED`;
   - nichts geändert: in die neue Version übernehmen.
4. Issues, deren Operation oder Regeln sich geändert haben, schließen.
5. Aktive Version und Planstatus in einer SQLite-Transaktion umschalten.
6. Mit `--replan`: für alle invalidierten Operationen sofort neu planen; sonst bei der nächsten Anfrage. Jede dieser Planungen steht im Audit mit dem Ergebnis `PLANNED`.

Ein übernommener Plan wird als neue Planversion mit derselben IR für die neue Spec-Version angelegt; der alte Eintrag bleibt der Version zugeordnet, unter der frühere Ausführungen liefen.

`akr invalidate <plan>` setzt einen Plan ohne Spec-Änderung auf `INVALIDATED` (AK-19).

## Ausführung

`execute(app, operation, input, actor, { dryRun })`:

1. Eingabe gegen das aus der Spec erzeugte zod-Schema prüfen.
2. Policy der Operation gegen die Rollen des Actors prüfen, bei jeder Ausführung (AK-20).
3. Plan finden oder planen.
4. `BEGIN IMMEDIATE`, aktive Spec-Version lesen, Plan interpretieren, jeden Schritt im Trace protokollieren.
5. Alle Invarianten der Anwendung auswerten.
6. Commit, bei `dryRun` oder Fehler Rollback.
7. Audit-Eintrag schreiben, auch bei Ablehnung.

Ein Plan ohne Schritt mit Nebenwirkung (`create`, `update`, `emit`, auch verschachtelt) läuft lesend: mit `BEGIN` statt `BEGIN IMMEDIATE` und ohne Invariantenprüfung, weil er nichts ändert. Er sieht einen konsistenten Stand und blockiert keine anderen Ausführungen; im Audit stehen die Invarianten auf `SKIPPED`.

Schreibzugriffe laufen über `BEGIN IMMEDIATE` seriell; jede Ausführung ist an genau eine Spec-Version gebunden (§9.2, AK-22). Unter der Schreibsperre prüft die Runtime erneut, dass Spec-Version und Plan noch aktiv sind; ein anderer Prozess kann sie zwischen Nachschlagen und Sperre geändert haben.

Ein Probelauf (`dryRun`) führt auch Pläne aus, die auf Freigabe warten, prüft Invarianten und liefert die verworfenen Änderungen zurück (AK-21).

### Ergebnisse

| Ergebnis | Ursache | Folge |
|---|---|---|
| `SUCCESS` | Plan ausgeführt, Invarianten erfüllt | Commit |
| `REJECTED` | `assert` falsch | Rollback, Fehlercode aus dem Plan |
| `INVALID_INPUT` | Eingabe passt nicht zum Schema | keine Planung |
| `FORBIDDEN` | Policy nicht erfüllt | keine Planung |
| `INVARIANT_VIOLATED` | Invariante nach Ausführung verletzt | Rollback, Plan `INVALIDATED` |
| `EXECUTION_ERROR` | Laufzeitfehler im Interpreter | Rollback |
| `AWAITING_APPROVAL` | Plan wartet auf Freigabe | – |
| `SPEC_ISSUE` | offene Issue für die Operation | – |
| `PLANNING_FAILED` | auch der Korrekturversuch ungültig | Plan `REJECTED` |
| `LLM_UNAVAILABLE` | KI nicht erreichbar, Planung nötig | gecachte Pläne laufen weiter (AK-11) |
| `COST_LIMIT` | Kostenlimit der Anwendung erreicht, Planung nötig | gecachte Pläne laufen weiter |

Das Kostenlimit in USD steht je Anwendung in der Konfiguration (`RuntimeOptions.costLimits`, in der CLI `AKR_COST_LIMITS` als JSON). Die Runtime vergleicht es vor jeder Planung mit der Summe der Kosten im Audit; eine laufende Planung kann es überschreiten.

## Audit und Kosten

Ein Audit-Eintrag enthält die Felder aus §15 (Ausführungs-ID, Anwendung, Spec-Version, Operation, Plan-ID und -Version, Modus, Anzahl KI-Aufrufe, Prüfergebnisse, Ergebnis, Dauer), dazu Actor, Schritt-Trace, Datenänderungen mit Zustand vorher und nachher, Tokens und Kosten der Planung.

`akr audit <id>` erklärt eine Ausführung ausschließlich aus diesen gespeicherten Fakten (§15). `akr stats` summiert je Anwendung und Operation: Anzahl Ausführungen je Modus, KI-Aufrufe, Tokens, Kosten (AK-15).

## OpenRouter-Adapter

`fetch` auf `https://openrouter.ai/api/v1/chat/completions`, ohne `response_format`. Ein Schritt ist ein Objekt mit dem Namen seiner Capability als Schlüssel; JSON Schema drückt das nur mit `propertyNames` aus, und die strukturierte Ausgabe von Anthropic lehnt das mit HTTP 400 ab. Das Format sichern Prompt, Prüfung der Antwort mit zod und Korrekturversuch; Code-Fences und Text um das JSON entfernt der Planer. Tokens und Kosten aus `usage`. Netzwerk- und HTTP-Fehler werden zu `LLM_UNAVAILABLE`. `.env` steht in `.gitignore`.

## CLI

| Befehl | Wirkung |
|---|---|
| `akr load <spec.yaml> [--replan]` | Spezifikation laden und aktivieren |
| `akr seed <daten.yaml>` | Testdaten importieren (auditiert, ohne Plan) |
| `akr exec <op> --as <rolle> --input <json> [--app <name>] [--dry-run]` | Operation ausführen |
| `akr plans` / `akr plan <id>` | Pläne mit Status und Abhängigkeiten / einen Plan anzeigen |
| `akr approve <id>` / `akr invalidate <id>` | Plan freigeben / invalidieren |
| `akr issues` | offene Specification Issues |
| `akr audit [<id>]` | Audit-Liste / Erklärung einer Ausführung |
| `akr stats` | Kosten und Modi je Operation |

## Anwendungsfall `order-management`

- `spec-v1.yaml`: Entitäten `Customer`, `Product`, `Order`, `OrderPosition`; Regel `Preisberechnung`; Operationen `CreateOrder`, `CancelOrder` (gibt den Bestand zurück, setzt `CANCELLED`), `CalculateOffer` (berechnet den Preis ohne Schreibzugriff), `UpdateCustomer`; Invarianten, Policies, Szenarien.
- `spec-v2.yaml`: `Preisberechnung` geändert (10 % statt 5 % Rabatt), dazu die beiden Szenarien, die Preise prüfen. Erwartet: `CreateOrder` und `CalculateOffer` werden `INVALIDATED` (§9.1), `CancelOrder` ebenfalls, weil es `Order` schreibt und die Regel `appliesTo: [Order, OrderPosition]` trägt (konservativ); `UpdateCustomer` bleibt gültig.
- `seed.yaml`: Kunden und Produkte.
- `fake.ts`: Fake-Antworten je Operation und Spec-Version.

`npm run demo` spielt mit OpenRouter durch: v1 laden, seeden, `CreateOrder` zweimal (Interpretive, dann Cached), Bestellung über Bestand (abgelehnt), v2 laden, Planstatus anzeigen, `CreateOrder` erneut (neu geplant), `akr stats`.

## Tests

`npm test` läuft deterministisch und ohne Netz.

- Unit-Tests je Modul: Ausdruckssprache, Spec-Loader und Hashes, IR-Strukturprüfung, Interpreter, Hash-Diff und Invalidierung.
- `test/acceptance.test.ts`: ein Test je Akzeptanzkriterium AK-01 bis AK-22.
- `FakeLlm` liefert registrierte Antworten je Operation, simuliert ungültigen ersten Plan, Issue, Ausfall und Kosten und zählt Aufrufe.

| AK | Nachweis im MVP |
|---|---|
| AK-12 | zweites Fake-Modell, Daten unverändert |
| AK-13 | Tabelle `plans` geleert, Pläne neu erzeugt, Daten unverändert |
| AK-18 | zwei Anwendungen in einer Datenbank, getrennt über `app` |
| AK-19 | `invalidate` setzt eine Operation auf Interpretive zurück |
| AK-21 | Szenario-Sandbox und `dryRun` |
| AK-22 | zwei Worker-Threads buchen gleichzeitig denselben Bestand, `stock >= 0` hält |

## Umsetzung

- Plan 1, Ausführungskern: Spec-Loader, Ausdruckssprache, IR mit Strukturprüfung, Zustand, Interpreter mit Invarianten und Policies, Szenarioprüfung und Freigabe, Planer mit `FakeLlm` und Korrekturversuch, Plan-Cache, Audit, CLI-Grundbefehle.
- Plan 2, Lebenszyklus: Versionierung und Invalidierung, Issues, Kostenlimit und Statistik, `dryRun`, `invalidate`, OpenRouter-Adapter mit `.env.example`, Demo, restliche Akzeptanztests.
