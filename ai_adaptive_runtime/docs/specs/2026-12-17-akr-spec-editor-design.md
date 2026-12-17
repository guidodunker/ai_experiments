# AKR Spec-Editor: Design

Stand: 2026-12-17. Baut auf dem MVP auf ([2026-12-16-akr-design.md](2026-12-16-akr-design.md), Pläne 1 und 2).

## Ziel

Ein Frontend, mit dem Spezifikationen im Dialog mit einer KI entstehen, geändert und erweitert werden: links ein Chat, rechts die aktuelle Spezifikation. Der Editor prüft jede Fassung sofort und testet Operationen auf Knopfdruck in einer Sandbox: Die KI plant die Operation, die Runtime prüft den Plan gegen die Szenarien. Specs werden als Dateien geladen und gespeichert und in einem eigenen Schritt in der Runtime aktiviert.

Nicht enthalten: Operationen gegen echte Daten ausführen, Pläne, Issues, Audit oder Statistik der Runtime anzeigen (bleibt bei der CLI), sofortiges Neuplanen nach der Aktivierung (`--replan`), Streaming der KI-Antworten, Ende-zu-Ende-Tests im Browser, mehrere Benutzer.

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Umfang | Editor mit Rückmeldung aus der Runtime: Prüfung bei jeder Änderung, Sandbox-Test je Operation |
| Änderungen der KI | vollständige neue Fassung als Vorschlag mit Diff, Übernehmen oder Verwerfen; Verlauf der übernommenen Fassungen |
| Laden und Speichern | Dateien als Entwürfe, frei speicherbar; Aktivieren in der Runtime als eigener Schritt mit Vorschau |
| Sandbox-Test | nur auf Knopfdruck; veraltete Ergebnisse werden als „ungetestet“ markiert, ohne automatischen Test |
| Technik | React-Frontend mit Vite und CodeMirror 6, eigener API-Server mit `node:http` über der Runtime als Bibliothek |
| Layout | zwei Spalten: links Chat, rechts oben Editor, rechts unten Prüfung und Operationen |

## Aufbau

```
ai_adaptive_runtime/
  src/authoring/    Logik des Editors, ohne HTTP und ohne Wissen über eine Fachanwendung
    files.ts        Spec-Dateien auflisten, lesen, schreiben (nur *.yaml unterhalb eines Wurzelordners)
    assistant.ts    Chat mit der KI: Prompt, Antwortformat, Prüfung des Vorschlags, Korrekturversuch
    sandbox.ts      Operation planen und gegen Szenarien testen, ohne Runtime-Datenbank
    activation.ts   Vorschau und Durchführung der Aktivierung in der Runtime-Datenbank
  src/server/       node:http ohne Framework: JSON-API unter /api, liefert im Betrieb web/dist aus
  web/              Vite, React, CodeMirror 6 (YAML-Hervorhebung, Diff mit @codemirror/merge)
```

`src/authoring/` nutzt die vorhandenen Bausteine `parseSpec`, `incompatibilities`, `Planner`, `migratePlans`, `SpecRegistry.check` und `Runtime.loadSpec`. Die einzige Änderung am bestehenden Kern: `IssueStore` bekommt eine Variante von `closeChanged`, die nur ermittelt und nichts schreibt.

Start: `npm run web` startet den API-Server (Port 4800) und Vite (Port 5173, leitet `/api` weiter). `npm run web:build` baut das Frontend, danach genügt der API-Server allein. `npm run web:api` startet nur den API-Server.

Konfiguration aus `.env` wie bisher: `AKR_LLM`, `OPENROUTER_API_KEY`, `AKR_MODEL` (Planer im Sandbox-Test), optional `AKR_CHAT_MODEL` (Chat, Standard `AKR_MODEL`), `AKR_SPEC_DIR` (Wurzel der Spec-Dateien, Standard `usecases`), `AKR_DB` (Runtime-Datenbank für Öffnen aus der Runtime und Aktivieren).

Sicherheit: Der Server lauscht nur auf `127.0.0.1`. Dateipfade werden gegen `AKR_SPEC_DIR` geprüft; `..`, absolute Pfade und andere Endungen als `.yaml` werden abgelehnt. Der API-Key verlässt den Server nicht.

AK-02 gilt weiter: `src/authoring/` und `src/server/` enthalten kein Wissen über die Bestellverwaltung.

## API

| Endpunkt | Wirkung |
|---|---|
| `GET /api/files` | Spec-Dateien unter `AKR_SPEC_DIR`: Pfad, Anwendung, Version (nur YAML mit `application` auf oberster Ebene) |
| `GET /api/files/content?path=…` | Inhalt und Hash einer Datei |
| `PUT /api/files/content` | `{ path, source, baseHash? }`; schreibt; weicht der Inhalt auf der Platte von `baseHash` ab: 409 |
| `GET /api/runtime/specs` | Versionen aus `spec_versions` je Anwendung, aktive gekennzeichnet |
| `GET /api/runtime/specs/source?app=…&version=…` | YAML einer gespeicherten Version |
| `POST /api/check` | `{ source }`; Ergebnis von `parseSpec`: gültig oder Fehler (YAML-Fehler mit Zeile), Operationen, Hashes je Element |
| `POST /api/chat` | `{ messages, source }`; Antwort der KI mit optionalem Vorschlag; das Prüfergebnis von `source` ermittelt der Server selbst |
| `POST /api/sandbox/test` | `{ source, operation }`; Planung mit Szenarioprüfung |
| `POST /api/activation/preview` | `{ source }`; Wirkung einer Aktivierung, schreibt nichts |
| `POST /api/activation` | `{ source }`; `Runtime.loadSpec`, Antwort ist der `LoadReport` |

Fehler kommen als `{ error }` mit passendem HTTP-Status (400 ungültige Anfrage, 404 nicht gefunden, 409 Konflikt, 502 KI nicht erreichbar).

## Chat-Assistent

Der Server ist zustandslos; den Chatverlauf hält das Frontend und schickt ihn mit, zusammen mit dem aktuellen Text des Editors (auch einem fehlerhaften Entwurf). Das Prüfergebnis dieses Texts ermittelt der Server selbst und gibt es der KI mit.

System-Prompt:

- Rolle: schreibt und ändert Spezifikationen für die AKR.
- Vollständige Beschreibung des Formats: Abschnitte, Feldtypen, Ausdruckssprache für Invarianten und Szenarien; was formal sein muss und was natürliche Sprache sein darf.
- Ein kleines Beispiel aus einem neutralen Fachgebiet (Bibliothek wie in AK-01).
- Arbeitsregeln: Jede neue Operation bekommt eine Policy und mindestens ein Szenario für Erfolg und eines für Ablehnung. Rechnet eine Regel, prüfen Szenarien konkrete Zahlen. `version` nur auf Wunsch ändern. Unklare Wünsche per Rückfrage klären, nichts erfinden.

Antwortformat: JSON `{"message": "...", "spec": "<vollständiges YAML>" | null}`. `spec: null` heißt: Antwort oder Rückfrage ohne Änderung. Kein `response_format` (siehe OpenRouter-Adapter im MVP-Design); das JSON wird auch aus Codeblöcken und umgebendem Text gelesen.

Prüfung: Jeder Vorschlag läuft durch `parseSpec`. Ist er ungültig, bekommt die KI einmal automatisch die Fehlermeldungen; höchstens zwei KI-Aufrufe je Nachricht. Bleibt er ungültig, wird er trotzdem als Diff gezeigt, mit den Fehlern; Übernehmen ist möglich, der Knopf warnt. Ist schon die Antwort kein JSON der erwarteten Form, zählt das als Fehler für den Korrekturversuch.

Antwort an das Frontend: `message`, `proposal` (`{ source, check }` oder `null`), Tokens und Kosten aller Aufrufe.

„Neu“ leert den Editor; die KI erzeugt aus einer Beschreibung eine erste Fassung.

## Prüfung und Sandbox-Test

Prüfung ohne KI: rund 400 ms nach der letzten Eingabe `POST /api/check`. YAML-Syntaxfehler werden mit Zeilennummer im Editor markiert, inhaltliche Fehler (z. B. `operation ReturnOrder: keine Policy`) stehen im unteren Bereich.

Sandbox-Test: `POST /api/sandbox/test` ruft `Planner.plan` auf: Plan von der KI, Strukturprüfung, Szenarien in einer SQLite-Datenbank im Speicher, ein Korrekturversuch. Die Runtime-Datenbank wird nicht berührt, der Plan nicht gespeichert. Antwort: Status (`VALIDATED`, `PENDING_APPROVAL` ohne Szenario, `REJECTED`, `ISSUE`), Fehler je Versuch, Szenarien mit Ergebnis und Grund, Plan, Abhängigkeiten mit Hashes, Tokens und Kosten. Eine ungültige Spec wird mit 400 abgelehnt.

„Alle testen“ ruft die Operationen im Frontend nacheinander auf; Fortschritt sichtbar, Abbruch möglich.

Markierung „ungetestet“: Jedes Testergebnis behält die Abhängigkeiten seines Plans mit Hashes. Nach jeder Prüfung vergleicht das Frontend sie mit den neuen Hashes; weicht einer ab, ist das Ergebnis veraltet. Gleiche Logik wie die Invalidierung beim Laden einer Version. Es wird nichts automatisch getestet.

„An KI geben“: Bei einem gescheiterten Test setzt der Knopf Fehler und nicht bestandene Szenarien in das Eingabefeld des Chats.

Testergebnisse gelten für die Sitzung im Browser und werden nicht gespeichert.

## Öffnen, Speichern, Aktivieren

Öffnen aus zwei Quellen: Dateien unter `AKR_SPEC_DIR` und Versionen aus der Runtime. Eine Runtime-Version öffnet sich als neuer, ungespeicherter Entwurf, da gespeicherte Versionen unveränderlich sind. Dazu „Neu“.

Speichern schreibt in die geöffnete Datei, „Speichern unter…“ fragt nach einem Pfad unter `AKR_SPEC_DIR`. Entwürfe dürfen ungültig sein. Ungespeicherte Änderungen zeigt ● am Dateinamen; beim Schließen des Tabs warnt der Browser. Konflikt: Das Frontend schickt den Hash vom Öffnen mit; hat sich die Datei inzwischen geändert, antwortet der Server mit 409, das Frontend fragt nach Überschreiben oder Neuladen.

Aktivieren ist nur möglich, wenn der Entwurf gespeichert und gültig ist; so stimmt die Datei mit dem überein, was in der Datenbank landet. Die Vorschau zeigt Anwendung, neue und bisher aktive Version, Fehler (Version existiert mit anderem Inhalt, inkompatible Änderung), je aktivem Plan „übernommen“ oder „invalidiert“ mit Grund und die Issues, die geschlossen würden. Ist die Vorschau fehlerfrei, führt „Aktivieren“ `Runtime.loadSpec` aus und zeigt den Bericht.

## Frontend

Layout: Kopfleiste mit „Neu“, „Öffnen ▾“, „Speichern“, „Speichern unter…“, „In Runtime aktivieren…“ und Dateiname mit ●. Links der Chat mit Eingabefeld; KI-Nachrichten zeigen Text, Hinweis auf einen Vorschlag, Tokens und Kosten. Rechts oben der Editor (CodeMirror mit YAML); bei offenem Vorschlag das Diff (`@codemirror/merge`), nur lesbar, mit „Übernehmen“ und „Verwerfen“, dazu „Rückgängig“ und „Wiederherstellen“ für übernommene Fassungen. Rechts unten, einklappbar: Prüfergebnis, eine Zeile je Operation mit Status, Kosten und „Testen“, aufklappbar zu Szenarien, Issue und Plan; „Alle testen“ und Summe der Testkosten.

Zustand: ein `useReducer` mit reinen Funktionen für Dokument (Pfad, Text, Hash beim Speichern, ungespeichert), Vorschlag, Verlauf der übernommenen Fassungen, Chatnachrichten, Prüfergebnis und Testergebnisse je Operation. Von Hand bearbeiten geht jederzeit, außer bei offenem Vorschlag.

Fehler: KI nicht erreichbar erscheint im Chat mit „Erneut senden“, der Verlauf bleibt. Andere API-Fehler zeigt ein Hinweisbalken oben. Ein abgebrochener Sandbox-Test steht in der Zeile der Operation.

## Tests

- `src/authoring/` mit `FakeLlm`: Assistent mit gültigem, ungültigem und korrigiertem Vorschlag und mit Rückfrage ohne Vorschlag; Pfadprüfung und Konflikt bei Dateien; Sandbox-Test; Vorschau der Aktivierung schreibt nichts.
- API: Server im Test auf freiem Port, Endpunkte mit `fetch`.
- Frontend: Reducer mit `node:test`. Keine Tests der Oberfläche im Browser.
- `npm test` bleibt deterministisch und ohne Netz.

## Umsetzung

- Plan 3, Authoring-API: `src/authoring/`, `src/server/`, Variante von `closeChanged`, Chat-Antworten für das Fake-LLM, `npm run web:api`. Danach ist alles per HTTP nutzbar.
- Plan 4, Frontend: `web/` mit Layout, Editor, Diff, Chat, unterem Bereich, Öffnen, Speichern, Aktivieren, `npm run web` und `web:build`, README.
