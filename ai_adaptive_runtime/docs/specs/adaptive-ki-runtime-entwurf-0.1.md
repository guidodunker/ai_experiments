# Adaptive KI-Runtime (AKR)
*Technische und funktionale Spezifikation – Entwurf 0.1*

## 1. Vision

Die Adaptive KI-Runtime (AKR) ist eine generische Laufzeitumgebung zur Ausführung von Fachanwendungen, die ausschließlich durch Spezifikationen beschrieben werden.

Im Gegensatz zur klassischen Softwareentwicklung wird aus einer Spezifikation nicht zunächst eine eigenständige Software entwickelt, gebaut und deployt. Stattdessen interpretiert die Runtime die Spezifikation und leitet daraus zur Laufzeit das erforderliche Anwendungsverhalten ab.

Die Runtime optimiert sich adaptiv, indem sie erfolgreich validierte Ausführungspläne wiederverwendet und wiederkehrende Abläufe in deterministisch ausführbare Artefakte überführt.

**Die Spezifikation ist die Anwendung. Code ist lediglich ein abgeleitetes, austauschbares Ausführungsartefakt.**

## 2. Ziele

- Verzicht auf dauerhaft gepflegten anwendungsspezifischen Quellcode.
- Direkte Ausführung fachlicher Spezifikationen.
- Unterstützung komplexer Geschäftsprozesse und Datenmodelle.
- Adaptive Optimierung von Laufzeit, Ressourcenverbrauch und KI-Kosten.
- Deterministische Ausführung wiederkehrender Vorgänge.
- Automatische Anpassung des Anwendungsverhaltens bei Spezifikationsänderungen.
- Nachvollziehbarkeit und Überprüfbarkeit sämtlicher Entscheidungen.
- Unabhängigkeit von konkreten KI-Modellen und KI-Anbietern.
- Betrieb mehrerer unabhängiger Fachanwendungen auf derselben Runtime.

## 3. Architekturprinzipien

| Prinzip | Beschreibung |
|---|---|
| Specification as Single Source of Truth | Die Spezifikation definiert das verbindliche Anwendungsverhalten. |
| Interpretation First | Unbekannte Abläufe werden durch KI interpretiert. |
| Deterministic Execution | Validierte Ausführungspläne werden ohne erneute KI-Interpretation ausgeführt. |
| Adaptive Optimization | Die Runtime optimiert sich anhand ihrer tatsächlichen Nutzung. |
| Safety by Design | Kritische Regeln werden außerhalb der KI durchgesetzt. |
| Disposable Code | Generierter Code ist regenerierbar und wird nicht manuell gepflegt. |
| State Separation | Anwendungszustand und Anwendungsverhalten sind voneinander getrennt. |
| Explainability | Entscheidungen müssen auf Spezifikationen und Eingangsdaten zurückführbar sein. |
| Model Independence | Das verwendete KI-Modell ist austauschbar. |
| Fail Closed | Nicht ausreichend abgesicherte Aktionen werden nicht ausgeführt. |

## 4. Systemarchitektur

```mermaid
flowchart TD
    UI[Benutzer / UI] --> EO
    API[API] --> EO
    EV[Events / Timer] --> EO
    subgraph AKR[Adaptive KI-Runtime]
        SR[Specification Registry] --> EO[Execution Orchestrator]
        CM[Context Manager] --> EO
        EO --> AI[KI-Interpreter]
        EO --> PS[Execution Plan Store]
        AI --> VP[Validation & Policy Engine]
        PS --> VP
        VP --> EE[Deterministic Execution Engine]
        AO[Adaptive Optimizer] --> PS
        EO -.-> AUD[Audit / Monitoring / Cost Control]
        EE -.-> AUD
    end
    EE --> DB[Persistenz]
    EE --> MSG[Messaging]
    EE --> TOOL[Tools / MCP]
    EE --> EXT[Externe APIs]
```

### 4.1 Komponenten

| Komponente | Verantwortung |
|---|---|
| Specification Registry | Verwaltung, Versionierung und Aktivierung von Spezifikationen |
| Context Manager | Bereitstellung des relevanten fachlichen Kontexts |
| Execution Orchestrator | Steuerung des gesamten Ausführungsprozesses |
| KI-Interpreter | Interpretation fachlicher Anforderungen und Erzeugung von Ausführungsplänen |
| Execution Plan Store | Speicherung und Wiederverwendung validierter Pläne |
| Validation Engine | Prüfung von Plänen, Vorbedingungen und Ergebnissen |
| Policy Engine | Durchsetzung von Berechtigungen, Invarianten und Sicherheitsregeln |
| Execution Engine | Deterministische Ausführung von Plänen |
| Adaptive Optimizer | Analyse und Optimierung des Ausführungsverhaltens |
| Capability Registry | Verwaltung verfügbarer Werkzeuge und Basisoperationen |
| State Manager | Verwaltung des persistenten Anwendungszustands |
| Audit Engine | Protokollierung sämtlicher relevanter Entscheidungen und Aktionen |

## 5. Anwendungsspezifikation

Eine Fachanwendung wird vollständig durch eine versionierte, deklarative Spezifikation beschrieben. Die Spezifikation kann natürliche Sprache und formal definierte Elemente kombinieren.

Die Runtime muss unterschiedliche Spezifikationsformate unterstützen. Ein Format wie ClearSpec könnte hierfür als Grundlage dienen.

### 5.1 Bestandteile einer Spezifikation

| Element | Bedeutung |
|---|---|
| APPLICATION | Identität und Zweck der Anwendung |
| ENTITY | Fachliche Entitäten und Datenmodelle |
| RELATION | Beziehungen zwischen Entitäten |
| OPERATION | Ausführbare fachliche Operationen |
| QUERY | Abfrage fachlicher Informationen |
| RULE | Geschäftsregeln |
| INVARIANT | Zwingend einzuhaltende Bedingungen |
| EVENT | Fachliche Ereignisse |
| TRIGGER | Auslöser von Operationen |
| POLICY | Berechtigungen und Einschränkungen |
| VIEW | Darstellung fachlicher Informationen |
| SCENARIO | Erwartetes Anwendungsverhalten |
| CONSTRAINT | Nichtfunktionale Anforderungen |

### 5.2 Beispiel einer Anwendungsspezifikation

```text
APPLICATION OrderManagement
VERSION 1.0

ENTITY Customer
    id: UUID
    name: String
    email: String

ENTITY Product
    id: UUID
    name: String
    price: Decimal
    stock: Integer

ENTITY Order
    id: UUID
    customer: Customer
    positions: OrderPosition[]
    totalPrice: Decimal
    status: CREATED | CONFIRMED | CANCELLED

ENTITY OrderPosition
    product: Product
    quantity: Integer
    unitPrice: Decimal

OPERATION CreateOrder
    INPUT customerId, positions

    REQUIRE
        Customer exists.
        At least one position exists.
        All quantities are positive.
        All products are available.

    EFFECT
        Create an order.
        Calculate the total price.
        Reduce the product stock.
        Set order status to CONFIRMED.

    TRANSACTION atomic

    EMIT OrderConfirmed

INVARIANT
    Product.stock >= 0

INVARIANT
    Order.totalPrice equals the sum
    of all position values.

TRIGGER OrderConfirmed
    Send confirmation to customer.

POLICY CreateOrder
    Requires role CUSTOMER.

SCENARIO InsufficientStock
    GIVEN a product with stock 3
    WHEN a customer orders 5 units
    THEN reject the order
    AND leave all data unchanged.
```

Diese Spezifikation enthält keine Implementierung der Operationen. Die Runtime muss das erforderliche Verhalten daraus ableiten.

Formal definierte Invarianten müssen durch die Runtime in überprüfbare Bedingungen überführt werden. Nicht eindeutig formalisierbare, kritische Regeln dürfen nicht automatisch für den produktiven Betrieb freigegeben werden.

## 6. Ausführungsmodell

### 6.1 Allgemeiner Ausführungsprozess

Jede Ausführung beginnt mit einem sogenannten Execution Request. Dieser kann durch einen Benutzer, einen API-Aufruf, ein Ereignis oder einen zeitgesteuerten Vorgang ausgelöst werden.

```mermaid
flowchart TD
    R[Execution Request] --> C[Kontext und Spezifikation ermitteln]
    C --> P{Gültiger Plan vorhanden?}
    P -- Ja --> V[Vorbedingungen und Policies prüfen]
    P -- Nein --> G[KI erzeugt Plan]
    G --> T[Plan validieren]
    T -- Gültig --> V
    T -- Ungültig --> E[Korrektur oder Abbruch]
    V --> X[Plan deterministisch ausführen]
    X --> I[Ergebnis und Invarianten prüfen]
    I -- Gültig --> K[Commit / Audit / Ergebnis]
    I -- Ungültig --> B[Abbruch / Rollback]
    V -- Nicht erfüllt --> B
```

### 6.2 Ausführungsmodi

Die Runtime muss mehrere Ausführungsmodi unterstützen.

| Modus | Beschreibung |
|---|---|
| Interpretive | Die KI leitet einen Plan für einen konkreten Vorgang ab. |
| Cached | Ein bereits validierter, parametrisierter Plan wird wiederverwendet. |
| Compiled | Ein Plan wird in ein optimiertes ausführbares Artefakt überführt. |
| Hybrid | Deterministische Abläufe enthalten explizit definierte KI-Operationen. |
| Simulation | Ein Vorgang wird ohne produktive Seiteneffekte ausgeführt. |
| Approval | Ein Vorgang benötigt vor seiner Ausführung eine Freigabe. |

Die Auswahl des Ausführungsmodus erfolgt anhand von Sicherheitsanforderungen, Komplexität, Wiederholungsrate, Kosten und Latenzanforderungen.

## 7. Execution Plans

Ein Execution Plan ist eine strukturierte, maschinenlesbare Beschreibung des auszuführenden Verhaltens.

Er stellt eine Zwischenschicht zwischen fachlicher Spezifikation und technischer Ausführung dar.

### 7.1 Anforderungen

Ein Execution Plan muss parametrisierbar, versionierbar, validierbar, serialisierbar, analysierbar und unabhängig von einem konkreten KI-Modell ausführbar sein.

Er muss seine fachlichen und technischen Abhängigkeiten explizit deklarieren.

### 7.2 Intermediate Representation

Die Runtime definiert eine generische Intermediate Representation (IR) für Ausführungspläne.

Diese unterstützt unter anderem Datenabfragen, Datenänderungen, Berechnungen, Bedingungen, Iterationen, Transaktionen, Ereignisse, externe Operationen und explizite KI-Aufrufe.

Beispiel eines vereinfachten Ausführungsplans:

```yaml
plan:
  id: create-order
  specification: OrderManagement
  specificationVersion: "1.0"
  operation: CreateOrder

  dependencies:
    - entity: Customer
    - entity: Product
    - entity: Order
    - invariant: Product.stock
    - policy: CreateOrder

  parameters:
    - customerId
    - positions

  execution:
    transaction:
      - assert:
          customerExists: "${customerId}"

      - foreach:
          collection: "${positions}"
          item: position
          steps:
            - assert:
                quantityPositive: "${position.quantity}"
            - inventory.reserve:
                productId: "${position.productId}"
                quantity: "${position.quantity}"

      - calculate:
          target: totalPrice
          expression: "sum(positionValues)"

      - entity.create:
          type: Order
          values:
            customer: "${customerId}"
            positions: "${positions}"
            totalPrice: "${totalPrice}"
            status: CONFIRMED

      - outbox.publish:
          event: OrderConfirmed
```

Die dargestellte Syntax ist beispielhaft. Insbesondere müssen atomare Bestandsänderungen, Preisermittlung und Transaktionsgrenzen durch die IR eindeutig definiert werden.

Die KI darf keine beliebigen, nicht kontrollierbaren Aktionen ausführen. Sämtliche Aktionen müssen auf registrierte Capabilities abgebildet werden.

## 8. Adaptive Optimierung

Die adaptive Optimierung ist das zentrale Unterscheidungsmerkmal der Runtime gegenüber einem einfachen KI-Agenten oder einer Workflow-Engine.

Die Runtime entwickelt ihre Ausführungsstrategie anhand tatsächlicher Nutzung weiter, ohne dabei eigenständig die fachliche Semantik verändern zu dürfen.

### 8.1 Lebenszyklus eines Ausführungsplans

```mermaid
flowchart TD
    U[Unbekannter Vorgang] --> I[Interpreted: KI erzeugt Plan]
    I --> V[Validated: Plan geprüft und freigegeben]
    V --> C[Cached: Wiederverwendbare Ausführung]
    C --> O[Compiled: Optional optimierte Ausführung]
```

### 8.2 Optimierungsstrategien

| Strategie | Beschreibung |
|---|---|
| Plan Caching | Wiederverwendung bereits validierter Pläne |
| Plan Generalization | Überführung konkreter Pläne in parametrisierte Pläne |
| Plan Compilation | Übersetzung in effizientere Ausführungsartefakte |
| Plan Composition | Kombination kompatibler Teilpläne |
| Query Optimization | Optimierung von Datenzugriffen |
| Context Reduction | Reduktion des an die KI übergebenen Kontexts |
| Model Routing | Auswahl eines geeigneten KI-Modells |
| Predictive Planning | Vorsorgliche Erzeugung wahrscheinlich benötigter Pläne |
| Partial Interpretation | KI-Ausführung ausschließlich für unbekannte Teilprobleme |

### 8.3 Optimierungskriterien

Die Runtime berücksichtigt Ausführungshäufigkeit, Erfolgsquote, Validierungsergebnisse, Latenz, Tokenverbrauch, Ressourcenverbrauch, Komplexität und Risikoklasse.

Eine Optimierung darf nur aktiviert werden, wenn die erforderlichen Nachweise für die Erhaltung des fachlichen Verhaltens erbracht wurden. Reine statistische Erfolgsquoten reichen hierfür nicht aus.

### 8.4 Beispiel einer adaptiven Entwicklung

Illustratives Entwicklungsszenario, keine gemessenen Werte:

| Entwicklungsstand | KI-Interpretation | Cached Plan | Compiled Plan |
|---|---:|---:|---:|
| Initialbetrieb | 100 % | 0 % | 0 % |
| Nach 100 Vorgängen | 40 % | 60 % | 0 % |
| Nach 1.000 Vorgängen | 10 % | 65 % | 25 % |
| Nach 10.000 Vorgängen | 3 % | 27 % | 70 % |

Im Idealfall nähert sich die Runtime bei stabilen, häufig wiederkehrenden Vorgängen den Ausführungskosten klassischer Software an.

## 9. Spezifikationsänderungen und Invalidierung

Änderungen an einer Spezifikation müssen ohne erneute Entwicklung und ohne anwendungsspezifisches Softwaredeployment wirksam werden können.

### 9.1 Dependency Tracking

Jeder Ausführungsplan muss seine Abhängigkeiten zu Spezifikationselementen dokumentieren.

```mermaid
flowchart LR
    PREIS[Preisberechnung: geändert] --> CREATE[CreateOrder: INVALIDATED]
    PREIS --> OFFER[CalculateOffer: INVALIDATED]
    BESTAND[Bestandsregel] --> CREATE
    KUNDE[Kundendaten] --> UPDATE[UpdateCustomer: VALID]
```

Eine Änderung der Preisberechnung invalidiert nur die davon abhängigen Pläne, sofern die Abhängigkeiten vollständig bekannt sind.

### 9.2 Änderungsverarbeitung

Bei einer Spezifikationsänderung muss die Runtime:

1. Eine neue Spezifikationsversion erzeugen.
2. Die fachlichen und strukturellen Änderungen ermitteln.
3. Direkte und transitive Abhängigkeiten identifizieren.
4. Betroffene Ausführungspläne invalidieren.
5. Nicht betroffene Pläne auf weitere Verwendbarkeit prüfen.
6. Erforderliche Datenmigrationen identifizieren.
7. Neue Pläne bei Bedarf oder vorsorglich erzeugen.
8. Die neue Version nach erfolgreicher Validierung atomar aktivieren.

Ist eine vollständige Abhängigkeitsanalyse nicht möglich, muss die Runtime konservativ alle potenziell betroffenen Pläne invalidieren.

Bereits laufende Transaktionen müssen an eine konsistente Spezifikationsversion gebunden bleiben.

## 10. Generische Capabilities

Die Runtime stellt einen erweiterbaren Katalog technischer Fähigkeiten zur Verfügung. Capabilities bilden die kontrollierte Schnittstelle zwischen KI-Interpretation und realer Systemausführung.

| Capability | Beispiele |
|---|---|
| Persistence | Create, Read, Update, Delete |
| Query | Filter, Sortierung, Aggregation, Join |
| Calculation | Arithmetik, Datumsberechnung |
| Transaction | Commit, Rollback, Isolation |
| Messaging | Publish, Subscribe |
| Scheduling | Timer, periodische Ausführung |
| Communication | E-Mail, Benachrichtigung |
| Integration | REST, GraphQL, MCP |
| Document | Erzeugung und Verarbeitung von Dokumenten |
| Presentation | Formulare, Tabellen, Dashboards |
| AI | Klassifikation, Extraktion, Generierung |
| Authorization | Rollen- und Berechtigungsprüfung |
| Validation | Schema- und Regelprüfung |

Jede Capability besitzt einen formalen Vertrag.

```yaml
capability:
  name: entity.update
  version: 1

  inputSchema:
    entityType: String
    entityId: UUID
    changes: Object

  outputSchema:
    entity: Object

  properties:
    sideEffects: true
    transactional: true
    idempotencyKeySupported: true

  authorization:
    requiredPermission: ENTITY_WRITE
```

Die Capability Registry muss dynamisch erweiterbar sein. Externe Systeme können beispielsweise über MCP eingebunden werden. MCP allein garantiert jedoch weder Transaktionssicherheit noch fachliche Korrektheit.

## 11. Daten- und Zustandsverwaltung

Der fachliche Zustand einer Anwendung muss vollständig unabhängig vom verwendeten KI-Modell und den generierten Ausführungsplänen gespeichert werden.

Die Runtime unterstützt typisierte Entitäten, Beziehungen, Indizes, Constraints, Transaktionen, Schemaevolution, Datenmigrationen, Historisierung und optimistische beziehungsweise pessimistische Sperrverfahren.

Ein Austausch des KI-Modells oder eine vollständige Löschung des Execution Plan Store darf nicht zum Verlust fachlicher Daten führen.

### 11.1 Zustandskategorien

| Zustand | Lebensdauer | Regenerierbar |
|---|---|---|
| Fachliche Daten | Dauerhaft | Nein |
| Spezifikation | Dauerhaft, versioniert | Nein |
| Execution Plans | Bis zur Invalidierung | Ja |
| Compiled Artifacts | Bis zur Invalidierung | Ja |
| KI-Kontext | Vorgangsbezogen | In der Regel |
| Optimierungsmetriken | Konfigurierbar | Teilweise |
| Audit-Daten | Gemäß Aufbewahrungsregeln | Nein |

### 11.2 Datenmigrationen

Bei Änderungen des Datenmodells muss die Runtime einen Migrationsplan ableiten können.

Destruktive oder nicht eindeutig reversible Migrationen benötigen eine explizite Freigabe. Die Runtime muss Auswirkungen vorab simulieren und dokumentieren können.

## 12. Validierung und Qualitätssicherung

Die Runtime darf die Korrektheit eines Ausführungsplans nicht allein durch eine KI-Bewertung feststellen.

### 12.1 Validierungsebenen

| Ebene | Prüfung |
|---|---|
| Specification Validation | Konsistenz, Vollständigkeit und Eindeutigkeit der Spezifikation |
| Structural Validation | Syntax, Typen und zulässige Operationen des Plans |
| Semantic Validation | Übereinstimmung mit formalisierten fachlichen Anforderungen |
| Scenario Validation | Ausführung definierter Akzeptanzszenarien in einer Sandbox |
| Runtime Validation | Prüfung konkreter Vorbedingungen, Policies und Invarianten |
| Postcondition Validation | Überprüfung des Ergebnisses vor dem Commit |

### 12.2 Specification-driven Testing

Tests werden als fachliche Szenarien innerhalb oder ergänzend zur Spezifikation definiert.

Die Runtime muss automatisiert Testdaten erzeugen, Szenarien ausführen, Grenzfälle untersuchen, Regressionstests durchführen und Gegenbeispiele für verletzte Regeln suchen können.

KI-generierte Tests können die Qualitätssicherung ergänzen, ersetzen aber keine unabhängigen fachlichen Akzeptanzkriterien.

### 12.3 Umgang mit Mehrdeutigkeiten

Erkennt die Runtime widersprüchliche, unvollständige oder mehrdeutige Anforderungen, muss sie diese als Specification Issue melden.

```yaml
issue:
  type: AMBIGUOUS_SPECIFICATION
  operation: CancelOrder
  description: >
    It is not specified whether a cancelled
    order restores the product stock.
  executionBlocked: true
  requiresClarification: true
```

Die Runtime darf fehlende kritische Geschäftsregeln nicht eigenständig erfinden.

## 13. Sicherheit und Isolation

Die KI wird als nicht vertrauenswürdige Planungskomponente betrachtet. Sie besitzt keinen unkontrollierten Zugriff auf produktive Systeme.

Die Sicherheitsarchitektur muss Mandantentrennung, Rollen und Berechtigungen, Capability-basierte Zugriffskontrolle, Sandbox-Ausführung, Schutz vor Prompt Injection, Secret Management, Ressourcenlimits und Freigabeprozesse unterstützen.

### 13.1 Trust Boundary

```mermaid
flowchart TD
    subgraph NT[Nicht vertrauenswürdig]
        AI[KI-Interpreter]
    end
    AI -- Planvorschlag --> TB[Trust Boundary: Validation / Authorization / Policy Enforcement]
    TB --> E
    subgraph T[Vertrauenswürdige Ausführung]
        E[Execution Engine] --> DB[Datenbank]
        E --> TX[Transaktion]
        E --> C[Capabilities]
    end
```

Berechtigungen müssen bei jeder konkreten Ausführung erneut geprüft werden. Die Wiederverwendung eines Plans darf niemals zur Wiederverwendung einer früheren Autorisierungsentscheidung führen.

## 14. Benutzeroberflächen und Schnittstellen

Die Runtime muss aus einer Anwendungsspezifikation generische Benutzeroberflächen und technische Schnittstellen bereitstellen können.

### 14.1 Generische UI

Die UI wird aus Entitäten, Operationen, Views, Berechtigungen und fachlichen Regeln abgeleitet.

```text
VIEW OrderOverview
    DISPLAY Order
    COLUMNS
        id
        customer.name
        totalPrice
        status

    FILTER
        status
        customer

    ACTIONS
        CreateOrder
        CancelOrder

    SORT
        createdAt DESC
```

Hieraus kann die Runtime eine Bestellübersicht mit Filtern, Sortierung und verfügbaren Aktionen bereitstellen, ohne dass ein individuelles Frontend entwickelt werden muss.

### 14.2 API

Die Runtime muss technische Schnittstellen aus der Spezifikation ableiten können. Hierzu gehören typisierte GraphQL Queries und Mutations, generische REST-Schnittstellen sowie ereignisbasierte Schnittstellen.

Darüber hinaus kann eine natürlichsprachliche Schnittstelle bereitgestellt werden.

Alle Schnittstellen müssen dieselben fachlichen Regeln und Sicherheitsmechanismen verwenden.

## 15. Audit und Explainability

Jede Ausführung muss nachvollziehbar sein.

Ein Audit-Eintrag enthält mindestens:

```yaml
execution:
  id: exec-12345
  application: OrderManagement
  specificationVersion: "1.0"
  operation: CreateOrder

  planId: plan-4711
  planVersion: 3
  executionMode: CACHED

  aiInvocations: 0

  validation:
    preconditions: PASSED
    policies: PASSED
    invariants: PASSED
    postconditions: PASSED

  result: SUCCESS
  durationMs: 42
```

Die Runtime muss erklären können, warum eine Aktion ausgeführt oder abgelehnt wurde, welche Spezifikationselemente relevant waren, welcher Plan verwendet wurde und welche Datenänderungen entstanden sind.

Die Erklärung basiert auf protokollierten Fakten, Regeln und Ausführungsschritten, nicht auf einer nachträglich erfundenen KI-Begründung.

## 16. Fehlerbehandlung und Resilienz

| Fehler | Verhalten der Runtime |
|---|---|
| KI nicht erreichbar | Bereits validierte Pläne weiterhin ausführen |
| KI liefert ungültigen Plan | Begrenzter Korrekturversuch oder Abbruch |
| Spezifikation widersprüchlich | Betroffene Operation blockieren |
| Plan veraltet | Plan invalidieren und neu erzeugen |
| Berechtigung fehlt | Ausführung verweigern |
| Invariante verletzt | Transaktion abbrechen |
| Externer Dienst nicht erreichbar | Definierte Retry- oder Fehlerstrategie |
| Kostenlimit erreicht | KI-Aufruf verweigern oder freigegebene Alternative verwenden |
| Datenmigration fehlgeschlagen | Aktivierung der neuen Version verhindern |
| Compiled Artifact fehlerhaft | Artefakt deaktivieren und auf validierten Plan zurückfallen |

Für externe Seiteneffekte müssen Idempotenz, Outbox-Verfahren und gegebenenfalls Kompensationsoperationen unterstützt werden. Ein Datenbank-Rollback kann bereits erfolgte externe Aktionen nicht automatisch rückgängig machen.

## 17. Nichtfunktionale Anforderungen

| Kategorie | Anforderung |
|---|---|
| Skalierbarkeit | Horizontale Skalierung der Runtime |
| Verfügbarkeit | Weiterbetrieb deterministischer Pläne bei KI-Ausfall |
| Performance | Konfigurierbare Latenzbudgets je Operation |
| Wirtschaftlichkeit | Messbare und begrenzbare KI-Kosten |
| Portabilität | Unabhängigkeit von KI-Anbietern |
| Reproduzierbarkeit | Wiederholbare deterministische Ausführung |
| Wartbarkeit | Keine manuelle Pflege generierter Artefakte |
| Observability | Metriken, Logs und Distributed Tracing |
| Datenschutz | Minimierung der an KI-Modelle übertragenen Daten |
| Erweiterbarkeit | Austauschbare Interpreter, Validatoren und Capabilities |
| Recovery | Wiederherstellung aus Spezifikation und persistentem Zustand |

Konkrete SLA-, Performance- und Kostengrenzen müssen pro Anwendung definiert werden.

## 18. Kostenmodell

Die Runtime muss ihre eigenen Ausführungskosten erfassen und optimieren.

Die durchschnittlichen Kosten einer Operation ergeben sich vereinfacht aus:

```text
K_avg = K_base + (K_planning + K_validation) / N
```

Dabei bezeichnet N die Anzahl der mit einem Plan ausgeführten Vorgänge innerhalb seiner Gültigkeitsdauer.

### Kostenbeispiel

Die interaktive Berechnung aus dem ursprünglichen Entwurf wird hier durch ein statisches Beispiel mit den ursprünglichen Standardwerten und den allgemeinen Formeln ersetzt.

| Parameter | Beispielwert |
|---|---:|
| KI-Planungskosten je Plan | 0,05 € |
| Planvalidierung je Plan | 0,01 € |
| Deterministische Ausführung je Vorgang | 0,0001 € |
| Anzahl der Vorgänge | 10.000 |
| Benötigte Plangenerierungen | 10 |

Für R Vorgänge und P Plangenerierungen:

```text
K_direkt = R * (K_planning + K_validation + K_base)
K_adaptiv = P * (K_planning + K_validation) + R * K_base
Einsparung = (1 - K_adaptiv / K_direkt) * 100 %
```

| Variante | Gesamtkosten |
|---|---:|
| KI-Interpretation bei jedem Vorgang | 601,00 € |
| Adaptive Runtime | 1,60 € |
| Rechnerische Kosteneinsparung | 99,73 % |

Vereinfachtes Modell mit frei gewählten Beispielwerten. Infrastrukturkosten, laufende Prüfungen, Fehlversuche und zusätzliche fachliche KI-Aufrufe sind nicht gesondert berücksichtigt.

## 19. Akzeptanzkriterien

| ID | Akzeptanzkriterium |
|---|---|
| AK-01 | Eine neue Fachanwendung kann ausschließlich durch Bereitstellung einer Spezifikation eingerichtet werden. |
| AK-02 | Eine fachliche Operation kann ohne manuell entwickelten anwendungsspezifischen Code ausgeführt werden. |
| AK-03 | Die Runtime erzeugt für eine unbekannte Operation einen strukturierten Ausführungsplan. |
| AK-04 | Ein ungültiger Ausführungsplan kann keine produktiven Daten verändern. |
| AK-05 | Ein wiederverwendbarer Plan kann ohne erneuten KI-Aufruf ausgeführt werden. |
| AK-06 | Unterschiedliche Eingabewerte können mit demselben parametrisierten Plan verarbeitet werden. |
| AK-07 | Eine Spezifikationsänderung invalidiert alle betroffenen Pläne. |
| AK-08 | Nach Aktivierung einer neuen Spezifikation werden keine inkompatiblen Pläne mehr ausgeführt. |
| AK-09 | Fachliche Invarianten werden unabhängig von KI-Entscheidungen durchgesetzt. |
| AK-10 | Fehlerhafte Transaktionen hinterlassen keine inkonsistenten Daten. |
| AK-11 | Ein Ausfall des KI-Modells verhindert nicht die Ausführung bereits validierter, KI-unabhängiger Pläne. |
| AK-12 | Ein KI-Modell kann ohne Verlust fachlicher Daten ausgetauscht werden. |
| AK-13 | Generierte Ausführungsartefakte können vollständig gelöscht und neu erzeugt werden. |
| AK-14 | Jede Ausführung ist auf eine Spezifikations- und Planversion zurückführbar. |
| AK-15 | KI-Kosten und Ausführungskosten sind pro Anwendung und Operation messbar. |
| AK-16 | Neue Capabilities können über definierte Verträge integriert werden. |
| AK-17 | Mehrdeutige kritische Spezifikationen werden erkannt und zur Klärung gemeldet. |
| AK-18 | Mehrere Fachanwendungen können isoliert auf derselben Runtime betrieben werden. |
| AK-19 | Eine Optimierung kann zurückgenommen werden, ohne die Spezifikation zu verändern. |
| AK-20 | Berechtigungen werden unabhängig vom Ausführungsmodus durchgesetzt. |
| AK-21 | Ausführungspläne können vor ihrer Aktivierung ohne produktive Seiteneffekte getestet werden. |
| AK-22 | Parallel ausgeführte Operationen können keine definierten Konsistenzbedingungen verletzen. |

## 20. MVP – Minimum Viable Product

Der MVP soll zunächst nachweisen, dass das grundlegende Paradigma technisch tragfähig ist. Er soll ausdrücklich noch keine universelle Anwendungsplattform darstellen.

### 20.1 Funktionsumfang

| Bestandteil | MVP |
|---|---|
| Deklarative Spezifikationssprache | Ja |
| Entitäten und Beziehungen | Ja |
| Generische Persistenz | Ja |
| Fachliche Operationen | Ja |
| KI-basierte Plangenerierung | Ja |
| Intermediate Representation | Ja |
| Deterministische Planausführung | Ja |
| Plan Caching | Ja |
| Formale Invarianten | Ja |
| Spezifikationsversionierung | Ja |
| Planinvalidierung | Ja |
| Audit Logging | Ja |
| Generische GraphQL API | Ja |
| Dynamische Benutzeroberflächen | Später |
| Automatische Plankompilierung | Später |
| Automatische Datenmigrationen | Später |
| Verteilte Transaktionen | Später |
| Predictive Planning | Später |

### 20.2 Technologievorschlag

Für eine erste Implementierung bietet sich folgender Stack an:

| Bereich | Technologie |
|---|---|
| Runtime | Java / Spring Boot |
| Modularisierung | Spring Modulith |
| Persistenz | PostgreSQL |
| Spezifikation | YAML und natürliche Sprache |
| Execution Plan IR | Typisiertes JSON-Modell |
| KI-Integration | Spring AI oder eigener Model Adapter |
| Externe Capabilities | MCP |
| API | Spring GraphQL |
| Plan Store | PostgreSQL |
| Optionaler Cache | Redis |
| Observability | OpenTelemetry |
| Formale Regeln | CEL oder vergleichbare Expression Language |

Die Runtime sollte zunächst als modularer Monolith implementiert werden. Eine Verteilung auf Microservices würde die initiale Komplexität erhöhen, ohne zur Überprüfung der Kernidee wesentlich beizutragen.

## 21. Entwicklungsphasen

| Phase | Inhalt | Ergebnis |
|---|---|---|
| 1 – Specification Runtime | Spezifikation laden, Datenmodelle bereitstellen, generische Operationen ausführen. | Deklarativ definierte Fachanwendung |
| 2 – AI Planning | KI interpretiert Operationen und erzeugt strukturierte Ausführungspläne. | Keine individuelle Implementierung der Geschäftsoperationen |
| 3 – Adaptive Execution | Pläne parametrisieren, speichern und wiederverwenden. | Wiederkehrende Vorgänge ohne KI-Aufruf |
| 4 – Specification Evolution | Abhängigkeiten analysieren, Pläne invalidieren und Versionen aktivieren. | Anwendungsänderungen durch Spezifikationsänderungen |
| 5 – Runtime Optimization | Pläne optimieren, komponieren und gegebenenfalls kompilieren. | Adaptive Annäherung an klassische Softwareperformance |
| 6 – Universal Application Platform | UI-Generierung, externe Integrationen, Mandantenfähigkeit und komplexe Workflows. | Generische Plattform für unterschiedliche Fachanwendungen |

## 22. Offene Architekturentscheidungen und Forschungsfragen

Die folgenden Punkte stellen bewusst noch keine abschließend gelösten Anforderungen dar.

| ID | Fragestellung |
|---|---|
| ADR-01 | Wie formal muss eine Spezifikation sein? |
| ADR-02 | Wie wird die Intermediate Representation gestaltet? |
| ADR-03 | Wie lässt sich die semantische Korrektheit eines Plans nachweisen? |
| ADR-04 | Wie werden konkrete Pläne sicher generalisiert? |
| ADR-05 | Wie werden implizite fachliche Abhängigkeiten erkannt? |
| ADR-06 | Wie werden widersprüchliche Spezifikationen behandelt? |
| ADR-07 | Wann darf ein Plan automatisch produktiv aktiviert werden? |
| ADR-08 | Wie werden Ausführungspläne kompiliert und isoliert? |
| ADR-09 | Wie werden langfristig laufende Geschäftsprozesse modelliert? |
| ADR-10 | Wie wird die Äquivalenz optimierter Pläne nachgewiesen? |
| ADR-11 | Wie werden Datenmodelle physisch abgebildet? |
| ADR-12 | Wie werden fachliche und technische KI-Operationen unterschieden? |
| ADR-13 | Wie werden Änderungen externer Capability-Verträge behandelt? |

Die größte ungelöste Herausforderung ist der Nachweis, dass ein KI-generierter Ausführungsplan tatsächlich der fachlichen Bedeutung einer natürlichsprachlichen Spezifikation entspricht. Für beliebige natürlichsprachliche Anforderungen ist ein solcher Nachweis nicht generell automatisierbar.

Die Runtime muss deshalb formale Regeln, Tests, kontrollierte Ausführung und gegebenenfalls menschliche Freigaben kombinieren.

## 23. Einordnung des Paradigmas

Die Adaptive KI-Runtime kombiniert Eigenschaften verschiedener etablierter Konzepte:

| Konzept | Übernommene Eigenschaft |
|---|---|
| Interpreter | Direkte Ausführung einer Beschreibung |
| JIT-Compiler | Bedarfsorientierte Optimierung |
| Query Planner | Ableitung effizienter Ausführungspläne |
| Materialized View | Wiederverwendung und gezielte Invalidierung |
| Rule Engine | Deklarative Geschäftsregeln |
| Workflow Engine | Kontrollierte Prozessausführung |
| KI-Agent | Interpretation und Planung |
| Model-driven Architecture | Modell als Grundlage der Anwendung |
| Design by Contract | Vorbedingungen, Nachbedingungen und Invarianten |

Der wesentliche Unterschied liegt in der Kombination dieser Konzepte zu einer Runtime, die fachliches Anwendungsverhalten bedarfsgerecht erzeugt, überprüft, speichert und optimiert.

Die konkrete IR, die Validierungsstrategie und der vorgeschlagene Technologie-Stack sind Entwurfsentscheidungen dieser Spezifikation und noch nicht durch einen Prototyp verifiziert.

## 24. Zusammenfassung

Die Adaptive KI-Runtime vollzieht den Übergang von **Spec-driven Development zu Spec-driven Execution**.

```mermaid
flowchart LR
    subgraph Klassisch[Klassische Softwareentwicklung]
        S[Spezifikation] --> D[Entwicklung] --> P[Deployment] --> A[Ausführung]
    end
    subgraph Adaptiv[Adaptive KI-Runtime]
        S2[Spezifikation] --> R[Interpretieren / Ausführen / Optimieren]
    end
```

Softwareentwicklung im bisherigen Sinne findet nur noch auf Ebene der generischen Runtime und ihrer Capabilities statt. Die Entwicklung einer konkreten Fachanwendung beschränkt sich im angestrebten Zielbild auf die Spezifikation ihres gewünschten Verhaltens.

**Nicht die Anwendung wird programmiert, sondern eine universelle Maschine, die Anwendungen aus ihren Spezifikationen heraus realisiert.**

Ein kleiner Bestellverwaltungs-Prototyp mit KI-basierter Plangenerierung, Plan Caching und selektiver Invalidierung eignet sich, um die Idee praktisch zu überprüfen. Dabei wäre zunächst keine Codegenerierung erforderlich – ein Interpreter für die Intermediate Representation würde genügen.
