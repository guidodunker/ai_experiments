# AIMV – AI-powered Materialized View Engine

Materialisiert KI-gestützte Erkenntnisse über beliebigen Datenquellen und berechnet bei Datenänderungen nur die betroffenen Erkenntnisse neu.

Design: [docs/specs/2026-12-11-aimv-design.md](docs/specs/2026-12-11-aimv-design.md)

## Prinzip

Änderungshinweise markieren Erkenntnisse als STALE. Ob ein Evaluator läuft, entscheidet der Vergleich der gespeicherten mit den aktuellen Eingabe-Fingerprints. Bleibt der für Nachfolger relevante Teil eines Ergebnisses (`cutoff.fields`) gleich, endet die Neuberechnung an dieser Stelle.

## Voraussetzungen

Node 22.14 oder neuer.

```bash
npm install
npm test
npm run typecheck
```

## Bibliothek

```ts
import { Engine } from './src/core/engine.ts';
import { FakeLlm } from './src/llm/fake.ts';
import { fixtures } from './usecases/projektstatus/fake.ts';

const fake = new FakeLlm();
fake.register(fixtures);
const engine = await Engine.open({
  views: ['usecases/projektstatus/view.yaml'],
  storePath: 'data/store.db',
  dataDir: 'data',
  llm: { fake },
});
await engine.refresh();
engine.notifyChange({ source: 'projektstatus.pm', tables: ['tickets'], ids: ['T-3'] });
await engine.refresh();
console.log(engine.getView('projektstatus'));
```

`data/projekt.db` legt `seedProjekt` aus `usecases/projektstatus/seed.ts` an.

## Aufbau

| Verzeichnis | Inhalt |
|---|---|
| `src/core/` | Engine-Kern ohne Fachwissen |
| `src/spi/` | Schnittstellen der Erweiterungspunkte |
| `src/providers/`, `src/evaluators/`, `src/llm/` | Implementierungen der Erweiterungspunkte |
| `usecases/<name>/` | Anwendungsfälle: Sicht, Prompts, Schemata, Funktionen, Fake-Fixtures, Seed |
| `test/acceptance.test.ts` | ein Test je Akzeptanzkriterium |

## Stand

Plan 1 (Kern und Projektstatus) umgesetzt: AK01–AK09, AK11, AK13–AK16, AK19, AK20. Offen: Aktualisierungsstrategien, Detektoren, Zugriffsrechte und Herkunft (Plan 2), Nachweis, zweiter Anwendungsfall und OpenRouter (Plan 3), HTTP-API und Web-UI (Plan 4).
