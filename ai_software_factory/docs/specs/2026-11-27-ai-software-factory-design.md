# ai_software_factory – Design

Stand: 2026-11-27

## Ziel

Eine Fabrik, die eine Anforderung über einen festen Lebenszyklus bis zur
abgenommenen, lokal laufenden Software bringt:

Anforderung → Refinement-Loop → ready for dev → Implementierung → Deployment → QS

Untersucht wird der Prozess selbst: Rollen, Übergaben, Qualitätstore,
Rückkopplung und Kosten. Das erzeugte Produkt ist Mittel zum Zweck.

## Rahmen

| Punkt | Entscheidung |
|---|---|
| Rolle des Menschen | Stellt Anforderungen und beantwortet Rückfragen aus dem Refinement. Sonst keine Freigaben. |
| Produkt | Wächst von Anforderung zu Anforderung. Das erste Ticket erzeugt es aus `product-template/`. |
| Stack des Produkts | TypeScript: Node/Fastify, React/Vite, SQLite, Vitest, Playwright |
| Deployment | Lokal: Build von `main`, Prozessstart auf festem Port, Health-Check |
| Ticketsystem | GitHub Issues und Pull Requests in einem eigenen Produkt-Repo, konfiguriert über `FACTORY_REPO=owner/name`. Das Repo legt der Mensch an. |
| Auslösung | Manuell: `npm run tick` führt genau einen Durchlauf aus. Kein Dauerprozess. |
| Orchestrierung | Deterministischer Dispatcher. Das Status-Label in GitHub ist die einzige Wahrheit. |
| Agenten | Claude Agent SDK `query()`, eine Rolle pro Schritt, strukturierte JSON-Ausgabe |
| Herkunft | Eigenständiges Projekt. Übernommen und angepasst aus `ai_bugfix_agent`: Session-Wrapper mit Policy-Hook, Backend-Auswahl, GitHub-REST-Client, Worktree-Handling, Lock-Datei. |

## Zustände und Übergänge

Ein Issue im Produkt-Repo trägt genau ein Label `status:*`. Ein `tick`
verarbeitet jedes offene Issue um höchstens einen Schritt.

```
 (Mensch legt Issue an)
        │
        ▼
   neu ──► refinement ──► refinement-review ──┬──► ready-for-dev
              ▲   │                           │
              │   └──► wartet-auf-antwort ◄───┘ (Fragen an Mensch)
              │              │
              └──────────────┘ (Mensch hat geantwortet)

 ready-for-dev ──► implementierung ──► code-review ──┬──► merged ──► deployed ──► qs ──┬──► erledigt (Issue zu)
                         ▲                 │         │                  │              │
                         └─────────────────┘         │                  │              ├──► qs-blockiert ──► (Bugs erledigt) ──► qs
                       (Änderungswünsche)            │                  │              │
                                                     │   (Start/Health  │              └──► Bug-Issue: ready-for-dev
                                                     │    schlägt fehl) │                   oder refinement
                         implementierung ◄───────────┴──────────────────┘
```

Zusätzlicher Endzustand: `eskaliert`. Er wird mit einem Kommentar gesetzt, der
den Grund nennt. Der Mensch setzt ihn zurück, indem er ein anderes Status-Label
vergibt.

Ein Issue ohne Status-Label gilt als `neu`.

Regeln:

- Rückfragen an den Menschen stellen nur Refiner und Refinement-Reviewer.
  Implementierung, Code-Review und QS fragen nicht. Sie eskalieren.
- `wartet-auf-antwort` → `refinement`, sobald nach der letzten Frage der Fabrik
  ein Kommentar eines Menschen vorliegt. Kommentare der Fabrik tragen einen
  Marker und zählen nicht.
- Höchstens ein Ticket ist in Arbeit (`implementierung`, `code-review`, `merged`,
  `deployed`, `qs`, und `qs-blockiert`, sobald kein offenes Bug-Issue es mehr
  blockiert). Ein `ready-for-dev`-Ticket startet nur, wenn keines in Arbeit ist:
  Bug-Issues zuerst, sonst das älteste.
- Das Ready-Urteil trägt den Stand von `main` im Marker (`base=<sha>`). Weicht
  `main` beim Start davon ab, geht das Ticket zurück in `refinement-review`
  (`ready-for-dev → refinement-review`).
- Refinement-Review, Code-Review und fehlgeschlagene Implementierungsläufe sind
  auf je 3 Runden begrenzt. Danach `eskaliert`.
- Rundenzähler stehen als Marker im Kommentar der Fabrik:
  `<!-- factory:kind=<art> role=<rolle> run=<id> -->`. Die Runde ergibt sich aus
  der Zahl der Kommentare gleicher Art und Rolle.
- Bug-Issues tragen `typ:bug` und im Text `blockiert #<n>`. In `qs-blockiert`
  prüft der Tick, ob alle Bug-Issues, die das Ticket blockieren, geschlossen
  sind, und setzt dann `qs`.
- Eine Regression in einem früheren Ticket führt zu einem Bug-Issue, das das
  frühere Ticket verlinkt. Das aktuelle Ticket geht trotzdem auf
  `qs-blockiert`.
- Die QS legt Bug-Issues mit `blockiert #<n>`, `Basis: factory/qs-<n>` (wenn sie
  Tests geschrieben hat) und Spezifikation an. `bug` und `regression` tragen einen
  `ready`-Marker mit `base` und gehen ohne Refinement in die Umsetzung.
- Zusätzliche Übergänge: `merged → eskaliert` nach 3 gescheiterten Deployments,
  `deployed → merged` und `qs → merged`, wenn die App nicht läuft und nicht neu
  startet.

## Bausteine

```
ai_software_factory/
  src/
    tick.ts              Einstieg: Lock, Issues laden, Handler je Status, Ergebnis nach GitHub, runs.jsonl
    lifecycle.ts         Übergangstabelle: Status → Handler, erlaubte Folgestatus
    github/              REST-Client, Issue-/Label-/Kommentar-/PR-Operationen, Marker lesen und schreiben
    workspace/           Produkt-Klon, git-Worktree pro Ticket, Aufräumen
    agents/
      session.ts         Agent-SDK-Wrapper: Prompt, Tool-Allowlist, JSON-Schema-Ausgabe, Budget, Policy-Hook
      backend.ts         Abrechnung über OpenRouter oder Claude-Login
      prompts/           refiner.md, refinement-reviewer.md, implementer.md, code-reviewer.md, qs.md
    steps/               je Status ein Handler
      refinement.ts  refinement-review.ts  waiting.ts  implementation.ts
      code-review.ts  deploy.ts  qs.ts  qs-blocked.ts
    deploy/              Build, Prozess stoppen und starten (PID-Datei), Health-Check
    runlog.ts            eine Zeile je Agentenlauf in runs.jsonl
  definition-of-ready.md
  product-template/
  test/
```

Abgrenzung:

- `lifecycle.ts` kennt weder Agenten noch GitHub.
- Ein Step-Handler bekommt Issue und Kontext und liefert ein Ergebnis: neuer
  Status, Kommentare, Beschreibungsänderung, PR-Aktionen, neue Issues. Erst
  `tick.ts` schreibt nach GitHub.
- Agenten verändern GitHub nie. Sie liefern JSON, der Handler übersetzt es.
- `git push`, PR-Anlage und Merge führt der Handler aus, nicht der Agent.

## Rollen

| Rolle | Läuft bei | Sieht | Darf | Liefert |
|---|---|---|---|---|
| Refiner | `neu`, `refinement` | Issue-Text, Kommentare, Produkt-Code lesend, letzter Reviewer-Befund | lesen | `spec`, `acceptanceCriteria[]`, `questions[]` |
| Refinement-Reviewer | `refinement-review` | Spec, Akzeptanzkriterien, `definition-of-ready.md`, Produkt-Code lesend | lesen | `verdict: ready \| revise \| ask`, `findings[]`, `questions[]` |
| Implementierer | `ready-for-dev`, `implementierung` | Spec, Akzeptanzkriterien, Prüffehler und Review-Wünsche im Verlauf, Worktree | lesen, schreiben im Worktree, `npm test`, `npm run typecheck`, `npm run build`, `npm ci`, `npm install` | `summary`, `testsRun` |
| Code-Reviewer | `code-review` | PR-Diff, Spec, Akzeptanzkriterien, Testergebnis | lesen | `verdict: approve \| changes`, `comments[]` mit Datei und Zeile |
| QS | `qs` | Spec, Akzeptanzkriterien, URL der laufenden Instanz, `e2e/` | `e2e/` schreiben, Playwright ausführen | `passed`, `failures[]` mit `classification: bug \| unclear \| regression` und `relatedIssue` |

Folgestatus je Ergebnis:

- Refiner: `questions[]` nicht leer → `wartet-auf-antwort`, sonst
  `refinement-review`.
- Refinement-Reviewer: `ready` → `ready-for-dev`, `revise` → `refinement`,
  `ask` → `wartet-auf-antwort`.
- Implementierer: Der Handler prüft (Install, Typecheck, Build, Tests). Grün →
  Commit, Push, PR anlegen oder weiterverwenden, `code-review`. Rot oder keine
  Änderung → bleibt `implementierung`, Runde zählt.
- Code-Reviewer: Der Handler prüft vorher erneut; rot → `implementierung`.
  `approve` → Squash-Merge, `merged`. `changes` → Kommentar in PR und Issue,
  `implementierung`.
- `merged` → Deploy-Handler (kein Agent): Erfolg → `deployed`, Fehlschlag →
  `implementierung` mit Log-Auszug.
- `deployed` → `qs`.
- QS: `passed` → E2E-PR mergen, `erledigt`, Issue schließen. Bei Fehlschlägen
  → `qs-blockiert`, je Fehlschlag ein Bug-Issue: `bug` → `ready-for-dev`,
  `unclear` → `refinement`, `regression` → `ready-for-dev` mit Link auf das
  frühere Ticket, `flaky` (instabiler Test eines früheren Tickets) → `ready-for-dev`,
  der Bugfix korrigiert den Test. Meldet die QS grün, ist der Lauf der Fabrik aber
  rot, bleibt das Ticket in `qs`; die nächste Runde sieht die Ausgabe der Fabrik.
  Nach 3 QS-Runden `eskaliert`.

## Datenfluss eines Ticks

1. Lock-Datei setzen. Läuft schon ein Tick, abbrechen.
2. Offene Issues des Produkt-Repos mit Kommentaren laden.
3. Je Issue: Handler zum Status bestimmen, Kontext zusammenstellen, Rolle
   aufrufen.
4. JSON-Ausgabe mit zod validieren. Ungültig → ein Retry, dann `eskaliert`.
5. Folgestatus bestimmen. `lifecycle.ts` prüft den Übergang.
6. Nach GitHub schreiben: zuerst Inhalte (Kommentar, Beschreibung, PR,
   Bug-Issues), zuletzt das Status-Label.
7. Eine Zeile je Agentenlauf in `runs.jsonl`: Zeit, Issue, Status, Rolle,
   Dauer, Kosten, Tokens, Ergebnis.

Die Spezifikation steht in der Issue-Beschreibung unter dem Abschnitt
`## Spezifikation (Fabrik)`. Der Text des Menschen darüber bleibt unverändert.

Die QS committet neue E2E-Tests auf einen eigenen Branch und PR, ohne
Code-Review. Sind alle Tests grün, wird er gemergt. Bei Fehlschlägen bleibt er
offen, und das Bug-Issue verweist auf diesen Branch. Der Implementierer des
Bugfixes arbeitet auf dessen Basis, sodass Bugfix und Tests zusammen gemergt
werden. Die E2E-Suite auf `main` ist damit immer grün.

## Fehler, Grenzen, Kosten

Limits je Rolle konfigurierbar: `maxTurns`, `maxBudgetUsd`. Zusätzlich ein
Tick-Budget: Ist es überschritten, endet der Tick nach dem laufenden Schritt,
die übrigen Issues bleiben unverändert.

| Fehler | Reaktion |
|---|---|
| Budget oder Turns eines Agentenlaufs überschritten | Status bleibt, Kommentar „abgebrochen: Budget“. Beim zweiten Mal in Folge `eskaliert`. |
| Ungültige JSON-Ausgabe | ein Retry, dann `eskaliert` |
| Build oder Tests nach Implementierung rot | kein PR, Status bleibt `implementierung`, Runde zählt |
| Deploy: Build, Start oder Health-Check schlägt fehl | vorherige Version läuft weiter, Ticket auf `implementierung` mit Log-Auszug |
| GitHub-API-Fehler | Retry mit Backoff, danach Abbruch für dieses Issue ohne Statuswechsel |
| Unerlaubter Übergang | Programmfehler: Tick bricht ab, für dieses Issue wird nichts geschrieben |

Konsistenz:

- Ein Tick zur Zeit, gesichert über eine Lock-Datei.
- Status-Label wird zuletzt geschrieben. Ein abgebrochener Tick wird beim
  nächsten Tick wiederholt. Ein Kommentar aus dem abgebrochenen Tick bleibt
  stehen und zählt bei Rundenzählern mit.
- Die alte Instanz wird erst nach erfolgreichem Health-Check der neuen ersetzt:
  Release je Stand unter `work/deploy/releases/`, Probestart auf
  `FACTORY_APP_PORT + 1`, danach Stopp der alten und Start der neuen Instanz auf
  dem festen Port. Scheitert dieser Start, startet die alte Version wieder.
  Gestoppt wird nur, wenn der Port antwortet, weil die gespeicherte PID nach einem
  Neustart einem fremden Prozess gehören kann.
- Der Worktree eines Tickets wird nach dem Merge entfernt, samt entferntem Branch.
  Ein späterer Fix beginnt bei `main`. Jede QS-Runde beginnt mit einem frischen
  `factory/qs-<n>` ab `main`; das Löschen des alten Branches schließt den offenen
  QS-PR.
- Bricht ein Tick zwischen Status-Label und Schließen ab, schließt der nächste
  Tick das `erledigt`-Issue.

Sicherheit:

- Agenten laufen mit Tool-Allowlist je Rolle und PreToolUse-Policy-Hook.
- Kein `git push` durch Agenten, kein Schreiben außerhalb des Worktrees, kein
  Netzwerk außer der lokalen App-URL für die QS.
- Der GitHub-Token liegt nur beim Handler.

## Tests

Automatisch, mit `node:test`, ohne echte Agenten und ohne echtes GitHub:

- `lifecycle.ts`: alle erlaubten und verbotenen Übergänge, tabellarisch.
- Step-Handler mit gefälschtem Agenten und GitHub-Store im Speicher: jeder
  Ausgang je Handler, Rundenlimits.
- `tick`: mehrere Issues in verschiedenen Zuständen. Jedes kommt genau einen
  Schritt weiter, das Status-Label wird zuletzt geschrieben, ein abgebrochener
  Tick ist wiederholbar.
- `deploy/` gegen ein Mini-Produkt: Start, Health-Check, Ersetzen, Beibehalten
  der alten Version bei Fehlschlag.

Manueller Nachweis Ende zu Ende, als Demo-Skript im README:

1. Leeres Produkt-Repo anlegen, `FACTORY_REPO` setzen.
2. Issue „Notiz-App: Notizen anlegen, auflisten, löschen“. Ticken,
   mindestens eine Rückfrage beantworten, ticken bis `erledigt`. Die App läuft
   lokal, `e2e/` enthält Tests.
3. Issue „Notizen mit Tags“. Die E2E-Tests aus Schritt 2 laufen in der QS mit.
4. Fehler provozieren (widersprüchliche Anforderung oder manuell eingebauter
   Bug auf `main`). QS legt ein Bug-Issue an, das Ticket geht auf
   `qs-blockiert`.
5. `runs.jsonl` auswerten: Kosten und Dauer je Rolle und Ticket.

## Nicht im Umfang

- Zerlegung großer Anforderungen in Unter-Issues
- Dauerprozess oder Polling
- Eigene Web-Oberfläche über die lesende Workflow-Ansicht hinaus (siehe docs/specs/2026-12-04-workflow-graph-design.md)
- Parallele Bearbeitung mehrerer Tickets innerhalb eines Ticks
- Metriken-Dashboard
