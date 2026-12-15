# AIMV Plan 1: Kern und Projektstatus – Implementierungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Engine-Kern der AIMV als Bibliothek mit dem Referenzfall Projektstatusbericht, der AK01–AK09, AK11, AK13–AK16, AK19 und AK20 mit Fake-LLM nachweist.

**Architecture:** Push-Markierung, Pull-Prüfung (Spec `aimv/docs/specs/2026-12-11-aimv-design.md`). Änderungshinweise setzen Erkenntnisse auf STALE; vor jedem Evaluator-Aufruf entscheidet der Vergleich gespeicherter und aktueller Eingabe-Fingerprints. Auswertung topologisch nach Ebenen, Early Cutoff über den Hash der `cutoff.fields`, Veröffentlichung nur nach erneutem Fingerprint-Vergleich im selben synchronen Abschnitt.

**Tech Stack:** Node 22.14 (`--experimental-strip-types`), TypeScript 7 nur zur Typprüfung, `node:sqlite`, `node:test`, `zod` 4.6.7, `yaml` 2.6.1.

**Folgepläne:** Plan 2 Strategien, Detektoren, Zugriff und Herkunft (AK10, AK12, AK17, AK18); Plan 3 Nachweis, Anwendungsfall `support`, OpenRouter (AK21–AK23); Plan 4 HTTP-API, SSE und Web-UI.

---

## Konventionen

- Alle Befehle laufen im Verzeichnis `C:\workspace\tests\ai_experiments\aimv`.
- Branch `feature/aimv` im Repo `ai_experiments`. Commit-Messages: `AIMV: <kurz, deutsch>`, eine Zeile, keine Trailer.
- Relative Importe enden auf `.ts`; reine Typ-Importe mit `import type`. Keine Parameter-Properties, kein `enum`, kein `namespace` (`erasableSyntaxOnly`).
- Kommentare nur für das *Warum*. Code-Sprache Englisch, Fehlermeldungen und Protokolltexte Deutsch.
- Einzelne Testdatei: `npm run test:one -- test/core/graph.test.ts`. Alle Tests: `npm test`. Typprüfung: `npm run typecheck`.

## Dateistruktur

| Datei | Verantwortung |
|---|---|
| `package.json`, `tsconfig.json`, `.gitignore` | Projektgerüst |
| `src/spi/types.ts` | Schnittstellen der Erweiterungspunkte und gemeinsame Typen |
| `src/core/fingerprint.ts` | kanonisches JSON, Hashes, `pick`, `toJson` |
| `src/core/graph.ts` | DAG, Zykluserkennung, Ebenen, Vorgänger/Nachfolger |
| `src/core/store.ts` | Insight Store auf SQLite |
| `src/core/inputs.ts` | Eingaben einer Erkenntnis sammeln, Fingerprints vergleichen, Zeit-Buckets |
| `src/core/registry.ts` | Sichtdefinitionen laden, prüfen, auflösen |
| `src/core/invalidation.ts` | Kandidaten zu Änderungshinweisen, STALE-Markierung |
| `src/core/evaluation.ts` | Auswertungslauf mit Skip, Cutoff, Compare-and-Set |
| `src/core/concurrency.ts` | `mapLimit` |
| `src/core/metrics.ts` | Zusammenfassung von Metrikdatensätzen |
| `src/core/engine.ts` | Zusammenbau und Bibliotheks-API |
| `src/providers/sqlite.ts`, `src/providers/index.ts` | SQLite-Provider |
| `src/evaluators/{function,sql,rules,composite,llm,index}.ts` | Evaluatoren |
| `src/llm/fake.ts` | deterministisches Fake-LLM |
| `usecases/projektstatus/*` | Referenzfall: `view.yaml`, `seed.ts`, `schemas.ts`, `functions.ts`, `fake.ts`, `queries/`, `prompts/` |
| `test/helpers/{tmp,projekt}.ts` | Testhilfen |
| `test/**/*.test.ts` | Unit- und Akzeptanztests |

---

### Task 1: Projektgerüst und Fingerprints

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`
- Create: `src/spi/types.ts` (vorerst nur `Json`)
- Create: `src/core/fingerprint.ts`
- Create: `test/helpers/tmp.ts`
- Test: `test/core/fingerprint.test.ts`

- [ ] **Step 1: Gerüst anlegen**

`package.json`:

```json
{
  "name": "aimv",
  "version": "0.1.0",
  "private": true,
  "description": "AI-powered Materialized View Engine",
  "type": "module",
  "scripts": {
    "test": "node --experimental-strip-types --disable-warning=ExperimentalWarning --test --test-concurrency=1 \"test/**/*.test.ts\"",
    "test:one": "node --experimental-strip-types --disable-warning=ExperimentalWarning --test",
    "typecheck": "tsc"
  },
  "devDependencies": {
    "@types/node": "^22.13.0",
    "typescript": "7.0.2"
  },
  "dependencies": {
    "yaml": "2.6.1",
    "zod": "4.6.7"
  }
}
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*.ts", "test/**/*.ts", "usecases/**/*.ts"]
}
```

`.gitignore`:

```
node_modules/
data/
.env
.env.*
!.env.example
.idea/
```

`src/spi/types.ts`:

```ts
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
```

`test/helpers/tmp.ts`:

```ts
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { TestContext } from 'node:test';

export const AIMV_ROOT = resolve(import.meta.dirname, '../..');

// Unter aimv/data statt im System-Temp, damit kopierte Anwendungsfälle `zod` aus aimv/node_modules auflösen.
export function tmpDir(t: TestContext): string {
  const base = join(AIMV_ROOT, 'data', 'test-tmp');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, 'run-'));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Unter Windows kann eine SQLite-Datei beim Aufräumen noch gesperrt sein; data/ ist ignoriert.
    }
  });
  return dir;
}
```

- [ ] **Step 2: Abhängigkeiten installieren**

Run: `npm install`
Expected: `added … packages`, keine Fehler.

- [ ] **Step 3: Failing test schreiben**

`test/core/fingerprint.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalJson, fingerprint, pick, rowsFingerprint, toJson } from '../../src/core/fingerprint.ts';

test('canonicalJson sortiert Schlüssel rekursiv', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } }), '{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}');
});

test('canonicalJson macht undefined zu null', () => {
  assert.equal(canonicalJson({ a: undefined }), '{"a":null}');
});

test('fingerprint ist stabil gegenüber Schlüsselreihenfolge', () => {
  assert.equal(fingerprint({ a: 1, b: 2 }), fingerprint({ b: 2, a: 1 }));
  assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }));
});

test('rowsFingerprint ist unabhängig von der Zeilenreihenfolge und erkennt neue Zeilen', () => {
  const rows = [{ id: 'T-1', status: 'offen' }, { id: 'T-2', status: 'erledigt' }];
  assert.equal(rowsFingerprint(rows), rowsFingerprint([...rows].reverse()));
  assert.notEqual(rowsFingerprint(rows), rowsFingerprint([...rows, { id: 'T-3', status: 'offen' }]));
});

test('pick wählt Felder eines Objekts, ohne Felder bleibt der Wert ganz', () => {
  assert.deepEqual(pick({ a: 1, b: 2, c: 3 }, ['a', 'c']), { a: 1, c: 3 });
  assert.deepEqual(pick({ a: 1 }, undefined), { a: 1 });
  assert.equal(pick(5, ['a']), 5);
});

test('toJson macht Werte zu reinem JSON', () => {
  assert.deepEqual(toJson({ b: 1, a: undefined }), { a: null, b: 1 });
});
```

- [ ] **Step 4: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/core/fingerprint.test.ts`
Expected: FAIL mit `Cannot find module …/src/core/fingerprint.ts`.

- [ ] **Step 5: Implementieren**

`src/core/fingerprint.ts`:

```ts
import { createHash } from 'node:crypto';
import type { Json } from '../spi/types.ts';

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalize(value));
}

function normalize(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString('base64');
  if (Array.isArray(value)) return value.map(normalize);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = normalize((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function fingerprint(value: unknown): string {
  return sha256(canonicalJson(value));
}

export function rowsFingerprint(rows: readonly unknown[]): string {
  return fingerprint(rows.map(canonicalJson).sort());
}

export function toJson(value: unknown): Json {
  return JSON.parse(canonicalJson(value)) as Json;
}

export function pick(value: unknown, fields: readonly string[] | undefined): unknown {
  if (!fields || value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const field of fields) out[field] = (value as Record<string, unknown>)[field];
  return out;
}
```

- [ ] **Step 6: Test und Typprüfung**

Run: `npm run test:one -- test/core/fingerprint.test.ts`
Expected: PASS, 6 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json tsconfig.json .gitignore src test
git commit -m "AIMV: Projektgerüst und Fingerprints"
```

---

### Task 2: Schnittstellen und Abhängigkeitsgraph

**Files:**
- Modify: `src/spi/types.ts` (vollständig ersetzen)
- Create: `src/core/graph.ts`
- Test: `test/core/graph.test.ts`

- [ ] **Step 1: Schnittstellen schreiben**

`src/spi/types.ts` vollständig:

```ts
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type InsightState = 'VALID' | 'STALE' | 'EVALUATING' | 'FAILED';
export type Granularity = 'hour' | 'day' | 'week';
export type Row = Record<string, unknown>;

export interface DataProvider {
  readonly identity: string;
  select(query: string): Row[];
  tablesOf(query: string): string[];
  rowById(table: string, id: string | number): Row | undefined;
  close?(): void;
}

export interface ChangeHint {
  /** `<view>.<alias>` einer Quelle oder die Identität eines Providers. */
  source: string;
  tables?: string[];
  ids?: (string | number)[];
  eventId?: string;
}

export interface DynamicRef {
  source: string;
  table: string;
  id: string | number;
}

export interface Usage {
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface EvalInput {
  deps: Record<string, Json>;
  insights: Record<string, Json>;
  now: Date;
}

export interface EvalOutput {
  result: Json;
  text?: string;
  rationale?: string;
  refs?: DynamicRef[];
  usage?: Usage[];
}

export interface Evaluator {
  evaluate(input: EvalInput): Promise<EvalOutput>;
}

/** Fehlgeschlagene Auswertung, die bereits KI-Kosten verursacht hat. */
export class EvaluationError extends Error {
  readonly usage: Usage[];

  constructor(message: string, usage: Usage[]) {
    super(message);
    this.usage = usage;
  }
}

export interface LlmRequest {
  promptId: string;
  prompt: string;
  model?: string;
  input: EvalInput;
}

export interface LlmResponse {
  text: string;
  usage: Usage;
}

export interface LlmProvider {
  readonly name: string;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export interface EvaluatorSpec {
  type: string;
  version?: number;
  [key: string]: unknown;
}

export type ViewModules = Record<string, Record<string, unknown>>;

export interface BuiltEvaluator {
  evaluator: Evaluator;
  /** Alles, was das Verhalten bestimmt und nicht in der Spezifikation selbst steht, etwa Prompt-Text oder Funktionsquelltext. */
  material: Json;
}

export interface EvaluatorContext {
  view: string;
  viewDir: string;
  modules: ViewModules;
  sources: Record<string, DataProvider>;
  llm: Record<string, LlmProvider>;
  defaultLlm: string;
  build(spec: EvaluatorSpec): BuiltEvaluator;
}

export type EvaluatorFactory = (spec: EvaluatorSpec, context: EvaluatorContext) => BuiltEvaluator;

export interface ProviderContext {
  dataDir: string;
}

export type ProviderFactory = (config: Record<string, unknown>, context: ProviderContext) => DataProvider;
```

- [ ] **Step 2: Failing test schreiben**

`test/core/graph.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CycleError, InsightGraph } from '../../src/core/graph.ts';

const nodes = [
  { key: 'v/fortschritt', deps: [] },
  { key: 'v/termin', deps: ['v/fortschritt'] },
  { key: 'v/budget', deps: [] },
  { key: 'v/gesamt', deps: ['v/termin', 'v/budget'] },
  { key: 'v/summary', deps: ['v/gesamt', 'v/fortschritt'] },
];

test('Ebenen folgen der Abhängigkeitsreihenfolge', () => {
  const graph = new InsightGraph(nodes);
  assert.deepEqual(graph.levels, [['v/fortschritt', 'v/budget'], ['v/termin'], ['v/gesamt'], ['v/summary']]);
});

test('Nachfolger und Vorgänger transitiv', () => {
  const graph = new InsightGraph(nodes);
  assert.deepEqual([...graph.descendants(['v/termin'])].sort(), ['v/gesamt', 'v/summary']);
  assert.deepEqual([...graph.ancestors(['v/gesamt'])].sort(), ['v/budget', 'v/fortschritt', 'v/termin']);
  assert.deepEqual(graph.dependentsOf('v/fortschritt').sort(), ['v/summary', 'v/termin']);
});

test('Zyklus wird mit Pfad abgewiesen', () => {
  assert.throws(
    () => new InsightGraph([{ key: 'v/a', deps: ['v/b'] }, { key: 'v/b', deps: ['v/a'] }]),
    (error: unknown) => error instanceof CycleError && error.message === 'Zyklische Abhängigkeit: v/a → v/b → v/a',
  );
});

test('Selbstbezug ist ein Zyklus', () => {
  assert.throws(() => new InsightGraph([{ key: 'v/a', deps: ['v/a'] }]), /Zyklische Abhängigkeit: v\/a → v\/a/);
});

test('Unbekannte Abhängigkeit wird abgewiesen', () => {
  assert.throws(() => new InsightGraph([{ key: 'v/a', deps: ['v/x'] }]), /v\/a hängt von unbekannter Erkenntnis v\/x ab/);
});
```

- [ ] **Step 3: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/core/graph.test.ts`
Expected: FAIL mit `Cannot find module …/src/core/graph.ts`.

- [ ] **Step 4: Implementieren**

`src/core/graph.ts`:

```ts
export interface GraphNode {
  key: string;
  deps: readonly string[];
}

export class CycleError extends Error {
  readonly path: string[];

  constructor(path: string[]) {
    super(`Zyklische Abhängigkeit: ${path.join(' → ')}`);
    this.path = path;
  }
}

export class InsightGraph {
  readonly #deps = new Map<string, string[]>();
  readonly #dependents = new Map<string, string[]>();
  readonly levels: string[][];

  constructor(nodes: readonly GraphNode[]) {
    for (const node of nodes) {
      this.#deps.set(node.key, [...node.deps]);
      this.#dependents.set(node.key, []);
    }
    for (const node of nodes) {
      for (const dep of node.deps) {
        const dependents = this.#dependents.get(dep);
        if (!dependents) throw new Error(`${node.key} hängt von unbekannter Erkenntnis ${dep} ab`);
        dependents.push(node.key);
      }
    }
    this.#rejectCycles();
    this.levels = this.#computeLevels();
  }

  get keys(): string[] {
    return [...this.#deps.keys()];
  }

  has(key: string): boolean {
    return this.#deps.has(key);
  }

  depsOf(key: string): string[] {
    return this.#deps.get(key) ?? [];
  }

  dependentsOf(key: string): string[] {
    return this.#dependents.get(key) ?? [];
  }

  descendants(keys: Iterable<string>): Set<string> {
    return this.#walk(keys, (key) => this.dependentsOf(key));
  }

  ancestors(keys: Iterable<string>): Set<string> {
    return this.#walk(keys, (key) => this.depsOf(key));
  }

  #walk(start: Iterable<string>, next: (key: string) => string[]): Set<string> {
    const seen = new Set<string>();
    const queue = [...start];
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      for (const neighbour of next(key)) {
        if (!seen.has(neighbour)) {
          seen.add(neighbour);
          queue.push(neighbour);
        }
      }
    }
    return seen;
  }

  #rejectCycles(): void {
    const state = new Map<string, 'active' | 'done'>();
    const stack: string[] = [];
    const visit = (key: string): void => {
      state.set(key, 'active');
      stack.push(key);
      for (const dep of this.depsOf(key)) {
        const depState = state.get(dep);
        if (depState === 'active') throw new CycleError([...stack.slice(stack.indexOf(dep)), dep]);
        if (depState === undefined) visit(dep);
      }
      stack.pop();
      state.set(key, 'done');
    };
    for (const key of this.#deps.keys()) if (!state.has(key)) visit(key);
  }

  #computeLevels(): string[][] {
    const level = new Map<string, number>();
    const levelOf = (key: string): number => {
      const known = level.get(key);
      if (known !== undefined) return known;
      const value = Math.max(-1, ...this.depsOf(key).map(levelOf)) + 1;
      level.set(key, value);
      return value;
    };
    const levels: string[][] = [];
    for (const key of this.#deps.keys()) (levels[levelOf(key)] ??= []).push(key);
    return levels;
  }
}
```

- [ ] **Step 5: Test und Typprüfung**

Run: `npm run test:one -- test/core/graph.test.ts`
Expected: PASS, 5 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add src test
git commit -m "AIMV: Schnittstellen und Abhängigkeitsgraph"
```

---

### Task 3: SQLite-Provider

**Files:**
- Create: `src/providers/sqlite.ts`, `src/providers/index.ts`
- Test: `test/providers/sqlite.test.ts`

- [ ] **Step 1: Failing test schreiben**

`test/providers/sqlite.test.ts`:

```ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { SqliteProvider } from '../../src/providers/sqlite.ts';
import { tmpDir } from '../helpers/tmp.ts';

function setup(t: Parameters<typeof tmpDir>[0]): SqliteProvider {
  const file = join(tmpDir(t), 'daten.db');
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE tickets (id TEXT PRIMARY KEY, status TEXT, milestone_id TEXT, comment TEXT);
    CREATE TABLE milestones (id TEXT PRIMARY KEY, due TEXT);
    INSERT INTO tickets VALUES ('T-1', 'offen', 'M1', NULL), ('T-2', 'erledigt', 'M1', 'ok');
    INSERT INTO milestones VALUES ('M1', '2026-12-18');
  `);
  db.close();
  const provider = new SqliteProvider(file);
  t.after(() => provider.close());
  return provider;
}

test('select liefert Zeilen', (t) => {
  const provider = setup(t);
  const rows = provider.select('SELECT id, status FROM tickets ORDER BY id').map((row) => ({ ...row }));
  assert.deepEqual(rows, [{ id: 'T-1', status: 'offen' }, { id: 'T-2', status: 'erledigt' }]);
});

test('tablesOf findet gelesene Tabellen, nicht gleichnamige Spaltenteile', (t) => {
  const provider = setup(t);
  assert.deepEqual(provider.tablesOf('SELECT id, milestone_id FROM tickets'), ['tickets']);
  assert.deepEqual(
    provider.tablesOf('SELECT t.id FROM tickets t JOIN milestones m ON m.id = t.milestone_id'),
    ['milestones', 'tickets'],
  );
});

test('rowById liefert die ganze Zeile oder undefined', (t) => {
  const provider = setup(t);
  assert.deepEqual({ ...provider.rowById('tickets', 'T-2') }, { id: 'T-2', status: 'erledigt', milestone_id: 'M1', comment: 'ok' });
  assert.equal(provider.rowById('tickets', 'T-9'), undefined);
  assert.throws(() => provider.rowById('gibtsnicht', 'x'), /Unbekannte Tabelle gibtsnicht/);
});

test('identity enthält den absoluten Dateipfad', (t) => {
  const provider = setup(t);
  assert.match(provider.identity, /^sqlite:.*daten\.db$/);
});
```

- [ ] **Step 2: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/providers/sqlite.test.ts`
Expected: FAIL mit `Cannot find module …/src/providers/sqlite.ts`.

- [ ] **Step 3: Implementieren**

`src/providers/sqlite.ts`:

```ts
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DataProvider, ProviderFactory, Row } from '../spi/types.ts';

export class SqliteProvider implements DataProvider {
  readonly identity: string;
  readonly #db: DatabaseSync;
  #closed = false;

  constructor(file: string) {
    const absolute = resolve(file);
    this.#db = new DatabaseSync(absolute);
    this.identity = `sqlite:${absolute}`;
  }

  select(query: string): Row[] {
    return this.#db.prepare(query).all() as Row[];
  }

  // Überschätzt eher: Jeder Bezeichner, der wie eine Tabelle heißt, zählt. Das kostet höchstens eine Fingerprint-Prüfung.
  tablesOf(query: string): string[] {
    const words = new Set(query.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? []);
    return this.#tableNames().filter((table) => words.has(table.toLowerCase())).sort();
  }

  rowById(table: string, id: string | number): Row | undefined {
    if (!this.#tableNames().includes(table)) throw new Error(`Unbekannte Tabelle ${table}`);
    return this.#db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(id) as Row | undefined;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#db.close();
  }

  #tableNames(): string[] {
    const rows = this.#db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").all() as { name: string }[];
    return rows.map((row) => row.name);
  }
}

export const sqliteProviderFactory: ProviderFactory = (config, context) => {
  if (typeof config.db !== 'string') throw new Error('sqlite-Quelle braucht "db"');
  return new SqliteProvider(resolve(context.dataDir, config.db));
};
```

`src/providers/index.ts`:

```ts
import type { ProviderFactory } from '../spi/types.ts';
import { sqliteProviderFactory } from './sqlite.ts';

export const defaultProviderFactories: Record<string, ProviderFactory> = {
  sqlite: sqliteProviderFactory,
};
```

- [ ] **Step 4: Test und Typprüfung**

Run: `npm run test:one -- test/providers/sqlite.test.ts`
Expected: PASS, 4 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "AIMV: SQLite-Provider"
```

---

### Task 4: Insight Store

**Files:**
- Create: `src/core/store.ts`
- Test: `test/core/store.test.ts`

- [ ] **Step 1: Failing test schreiben**

`test/core/store.test.ts`:

```ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { InsightStore, type MetricRecord, type Publication } from '../../src/core/store.ts';
import { tmpDir } from '../helpers/tmp.ts';

const publication: Publication = {
  definitionFp: 'fp1',
  result: { stufe: 'mittel' },
  text: null,
  rationale: 'weil',
  cutoffHash: 'c1',
  labels: [],
  evaluatedAt: '2026-12-11T09:00:00.000Z',
};

function metric(runId: string, outcome: MetricRecord['outcome']): MetricRecord {
  return {
    at: '2026-12-11T09:00:00.000Z', runId, runKind: 'incremental', view: 'v', insightKey: 'v/a', outcome, reason: 'r',
    llmCalls: 1, tokensIn: 10, tokensOut: 5, costUsd: 0.001, durationMs: 3, provider: 'fake', model: 'fake',
  };
}

test('ensure legt eine STALE-Erkenntnis ohne Ergebnis an und ist idempotent', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  const created = store.ensure('v/a', 'v', 'a', 'fp1');
  assert.equal(created.state, 'STALE');
  assert.equal(created.evaluatedAt, null);
  store.setState('v/a', 'VALID');
  assert.equal(store.ensure('v/a', 'v', 'a', 'fp2').state, 'VALID');
  assert.equal(store.get('v/a')?.definitionFp, 'fp1');
});

test('publish setzt VALID und ersetzt die Abhängigkeiten', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  store.ensure('v/a', 'v', 'a', 'fp1');
  store.publish('v/a', publication, [{ kind: 'select', target: 'tickets', fingerprint: 'f1' }]);
  store.publish('v/a', publication, [{ kind: 'time', target: 'time', fingerprint: '2026-12-11' }]);
  const record = store.get('v/a');
  assert.equal(record?.state, 'VALID');
  assert.deepEqual(record?.result, { stufe: 'mittel' });
  assert.equal(record?.cutoffHash, 'c1');
  assert.deepEqual(store.deps('v/a'), [{ kind: 'time', target: 'time', fingerprint: '2026-12-11' }]);
});

test('fail behält das letzte Ergebnis und zählt Versuche', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  store.ensure('v/a', 'v', 'a', 'fp1');
  store.publish('v/a', publication, []);
  store.fail('v/a', 'kaputt');
  store.fail('v/a', 'wieder kaputt');
  const record = store.get('v/a');
  assert.equal(record?.state, 'FAILED');
  assert.deepEqual(record?.result, { stufe: 'mittel' });
  assert.equal(record?.error, 'wieder kaputt');
  assert.equal(record?.attempts, 2);
});

test('Daten überstehen Schließen und Öffnen', (t) => {
  const file = join(tmpDir(t), 'store.db');
  const first = new InsightStore(file);
  first.ensure('v/a', 'v', 'a', 'fp1');
  first.publish('v/a', publication, []);
  first.close();
  const second = new InsightStore(file);
  t.after(() => second.close());
  assert.deepEqual(second.get('v/a')?.result, { stufe: 'mittel' });
});

test('dynamische Abhängigkeiten exakt oder per Präfix finden', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  store.ensure('v/a', 'v', 'a', 'fp1');
  store.publish('v/a', publication, [
    { kind: 'dynamic', target: 'src|tickets|T-1', fingerprint: 'x' },
    { kind: 'dynamic', target: 'src|tickets|T-10', fingerprint: 'y' },
  ]);
  assert.deepEqual(store.keysByDynamicTarget('src|tickets|T-1', 'exact'), [{ key: 'v/a', target: 'src|tickets|T-1' }]);
  assert.equal(store.keysByDynamicTarget('src|tickets|', 'prefix').length, 2);
});

test('markHintSeen erkennt Wiederholungen', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  assert.equal(store.markHintSeen('e1', '2026-12-11T09:00:00.000Z'), true);
  assert.equal(store.markHintSeen('e1', '2026-12-11T09:00:01.000Z'), false);
});

test('Protokoll, Mitglieder und Metriken', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  store.log('v/a', 'invalidated', 'Änderung an tickets', '2026-12-11T09:00:00.000Z');
  assert.deepEqual(store.logOf('v/a').map((entry) => entry.reason), ['Änderung an tickets']);
  store.setViewMembers('v', [{ name: 'a', key: 'v/a' }]);
  assert.deepEqual(store.viewMembers('v'), [{ name: 'a', key: 'v/a' }]);
  store.addMetric(metric('r1', 'evaluated'));
  store.addMetric(metric('r2', 'skipped'));
  assert.deepEqual(store.metrics({ runId: 'r1' }).map((m) => m.outcome), ['evaluated']);
  assert.equal(store.metrics({ view: 'v' }).length, 2);
});
```

- [ ] **Step 2: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/core/store.test.ts`
Expected: FAIL mit `Cannot find module …/src/core/store.ts`.

- [ ] **Step 3: Implementieren**

`src/core/store.ts`:

```ts
import { DatabaseSync } from 'node:sqlite';
import type { InsightState, Json } from '../spi/types.ts';

export type DepKind = 'select' | 'insight' | 'time' | 'dynamic';
export type Outcome = 'evaluated' | 'cutoff' | 'skipped' | 'failed' | 'discarded' | 'blocked';
export type RunKind = 'incremental' | 'full';

export interface DepRecord {
  kind: DepKind;
  target: string;
  fingerprint: string;
}

export interface InsightRecord {
  key: string;
  view: string;
  name: string;
  definitionFp: string;
  state: InsightState;
  result: Json | null;
  text: string | null;
  rationale: string | null;
  cutoffHash: string | null;
  labels: string[];
  evaluatedAt: string | null;
  error: string | null;
  attempts: number;
}

export interface Publication {
  definitionFp: string;
  result: Json;
  text: string | null;
  rationale: string | null;
  cutoffHash: string;
  labels: string[];
  evaluatedAt: string;
}

export interface LogEntry {
  at: string;
  insightKey: string;
  event: string;
  reason: string;
}

export interface MetricRecord {
  at: string;
  runId: string;
  runKind: RunKind;
  view: string;
  insightKey: string;
  outcome: Outcome;
  reason: string;
  llmCalls: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  durationMs: number;
  provider: string | null;
  model: string | null;
}

export interface MetricFilter {
  runId?: string;
  view?: string;
  insightKey?: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS insight (
  key TEXT PRIMARY KEY,
  view TEXT NOT NULL,
  name TEXT NOT NULL,
  definition_fp TEXT NOT NULL,
  state TEXT NOT NULL,
  result TEXT,
  text TEXT,
  rationale TEXT,
  cutoff_hash TEXT,
  labels TEXT NOT NULL DEFAULT '[]',
  evaluated_at TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS dependency (
  insight_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (insight_key, kind, target)
);
CREATE INDEX IF NOT EXISTS dependency_target ON dependency (target);
CREATE TABLE IF NOT EXISTS view_member (
  view TEXT NOT NULL,
  name TEXT NOT NULL,
  insight_key TEXT NOT NULL,
  PRIMARY KEY (view, name)
);
CREATE TABLE IF NOT EXISTS event_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  insight_key TEXT NOT NULL,
  event TEXT NOT NULL,
  reason TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS metric (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  run_id TEXT NOT NULL,
  run_kind TEXT NOT NULL,
  view TEXT NOT NULL,
  insight_key TEXT NOT NULL,
  outcome TEXT NOT NULL,
  reason TEXT NOT NULL,
  llm_calls INTEGER NOT NULL,
  tokens_in INTEGER NOT NULL,
  tokens_out INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  duration_ms REAL NOT NULL,
  provider TEXT,
  model TEXT
);
CREATE TABLE IF NOT EXISTS seen_hint (
  event_id TEXT PRIMARY KEY,
  at TEXT NOT NULL
);
`;

type DbRow = Record<string, unknown>;

export class InsightStore {
  readonly #db: DatabaseSync;
  #closed = false;

  constructor(file: string) {
    this.#db = new DatabaseSync(file);
    this.#db.exec(SCHEMA);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#db.close();
  }

  get(key: string): InsightRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM insight WHERE key = ?').get(key) as DbRow | undefined;
    return row ? toInsight(row) : undefined;
  }

  all(): InsightRecord[] {
    return (this.#db.prepare('SELECT * FROM insight ORDER BY key').all() as DbRow[]).map(toInsight);
  }

  ensure(key: string, view: string, name: string, definitionFp: string): InsightRecord {
    this.#db
      .prepare("INSERT OR IGNORE INTO insight (key, view, name, definition_fp, state) VALUES (?, ?, ?, ?, 'STALE')")
      .run(key, view, name, definitionFp);
    const record = this.get(key);
    if (!record) throw new Error(`Erkenntnis ${key} konnte nicht angelegt werden`);
    return record;
  }

  setState(key: string, state: InsightState): void {
    this.#db.prepare('UPDATE insight SET state = ? WHERE key = ?').run(state, key);
  }

  publish(key: string, publication: Publication, deps: readonly DepRecord[]): void {
    this.#transaction(() => {
      this.#db
        .prepare(
          `UPDATE insight SET definition_fp = ?, state = 'VALID', result = ?, text = ?, rationale = ?, cutoff_hash = ?,
             labels = ?, evaluated_at = ?, error = NULL, attempts = 0 WHERE key = ?`,
        )
        .run(
          publication.definitionFp,
          JSON.stringify(publication.result),
          publication.text,
          publication.rationale,
          publication.cutoffHash,
          JSON.stringify(publication.labels),
          publication.evaluatedAt,
          key,
        );
      this.#db.prepare('DELETE FROM dependency WHERE insight_key = ?').run(key);
      const insert = this.#db.prepare('INSERT INTO dependency (insight_key, kind, target, fingerprint) VALUES (?, ?, ?, ?)');
      for (const dep of deps) insert.run(key, dep.kind, dep.target, dep.fingerprint);
    });
  }

  fail(key: string, error: string): void {
    this.#db.prepare("UPDATE insight SET state = 'FAILED', error = ?, attempts = attempts + 1 WHERE key = ?").run(error, key);
  }

  deps(key: string): DepRecord[] {
    const rows = this.#db
      .prepare('SELECT kind, target, fingerprint FROM dependency WHERE insight_key = ? ORDER BY kind, target')
      .all(key) as DbRow[];
    return rows.map((row) => ({ kind: String(row.kind) as DepKind, target: String(row.target), fingerprint: String(row.fingerprint) }));
  }

  keysByDynamicTarget(target: string, mode: 'exact' | 'prefix'): { key: string; target: string }[] {
    const rows = (
      mode === 'exact'
        ? this.#db.prepare("SELECT insight_key, target FROM dependency WHERE kind = 'dynamic' AND target = ?").all(target)
        : this.#db
            .prepare("SELECT insight_key, target FROM dependency WHERE kind = 'dynamic' AND substr(target, 1, ?) = ?")
            .all(target.length, target)
    ) as DbRow[];
    return rows.map((row) => ({ key: String(row.insight_key), target: String(row.target) }));
  }

  markHintSeen(eventId: string, at: string): boolean {
    const result = this.#db.prepare('INSERT OR IGNORE INTO seen_hint (event_id, at) VALUES (?, ?)').run(eventId, at);
    return Number(result.changes) === 1;
  }

  log(key: string, event: string, reason: string, at: string): void {
    this.#db.prepare('INSERT INTO event_log (at, insight_key, event, reason) VALUES (?, ?, ?, ?)').run(at, key, event, reason);
  }

  logOf(key: string): LogEntry[] {
    const rows = this.#db.prepare('SELECT at, insight_key, event, reason FROM event_log WHERE insight_key = ? ORDER BY id').all(key) as DbRow[];
    return rows.map((row) => ({ at: String(row.at), insightKey: String(row.insight_key), event: String(row.event), reason: String(row.reason) }));
  }

  addMetric(metric: MetricRecord): void {
    this.#db
      .prepare(
        `INSERT INTO metric (at, run_id, run_kind, view, insight_key, outcome, reason, llm_calls, tokens_in, tokens_out,
           cost_usd, duration_ms, provider, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        metric.at, metric.runId, metric.runKind, metric.view, metric.insightKey, metric.outcome, metric.reason,
        metric.llmCalls, metric.tokensIn, metric.tokensOut, metric.costUsd, metric.durationMs, metric.provider, metric.model,
      );
  }

  metrics(filter: MetricFilter = {}): MetricRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter.runId !== undefined) { clauses.push('run_id = ?'); params.push(filter.runId); }
    if (filter.view !== undefined) { clauses.push('view = ?'); params.push(filter.view); }
    if (filter.insightKey !== undefined) { clauses.push('insight_key = ?'); params.push(filter.insightKey); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.#db.prepare(`SELECT * FROM metric ${where} ORDER BY id`).all(...params) as DbRow[];
    return rows.map((row) => ({
      at: String(row.at),
      runId: String(row.run_id),
      runKind: String(row.run_kind) as RunKind,
      view: String(row.view),
      insightKey: String(row.insight_key),
      outcome: String(row.outcome) as Outcome,
      reason: String(row.reason),
      llmCalls: Number(row.llm_calls),
      tokensIn: Number(row.tokens_in),
      tokensOut: Number(row.tokens_out),
      costUsd: Number(row.cost_usd),
      durationMs: Number(row.duration_ms),
      provider: nullableString(row.provider),
      model: nullableString(row.model),
    }));
  }

  setViewMembers(view: string, members: readonly { name: string; key: string }[]): void {
    this.#transaction(() => {
      this.#db.prepare('DELETE FROM view_member WHERE view = ?').run(view);
      const insert = this.#db.prepare('INSERT INTO view_member (view, name, insight_key) VALUES (?, ?, ?)');
      for (const member of members) insert.run(view, member.name, member.key);
    });
  }

  viewMembers(view: string): { name: string; key: string }[] {
    const rows = this.#db.prepare('SELECT name, insight_key FROM view_member WHERE view = ? ORDER BY name').all(view) as DbRow[];
    return rows.map((row) => ({ name: String(row.name), key: String(row.insight_key) }));
  }

  #transaction(work: () => void): void {
    this.#db.exec('BEGIN');
    try {
      work();
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function toInsight(row: DbRow): InsightRecord {
  return {
    key: String(row.key),
    view: String(row.view),
    name: String(row.name),
    definitionFp: String(row.definition_fp),
    state: String(row.state) as InsightState,
    result: row.result === null ? null : (JSON.parse(String(row.result)) as Json),
    text: nullableString(row.text),
    rationale: nullableString(row.rationale),
    cutoffHash: nullableString(row.cutoff_hash),
    labels: JSON.parse(String(row.labels)) as string[],
    evaluatedAt: nullableString(row.evaluated_at),
    error: nullableString(row.error),
    attempts: Number(row.attempts),
  };
}
```

- [ ] **Step 4: Test und Typprüfung**

Run: `npm run test:one -- test/core/store.test.ts`
Expected: PASS, 7 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "AIMV: Insight Store"
```

---

### Task 5: Evaluatoren function, sql, rules, composite

**Files:**
- Create: `src/evaluators/function.ts`, `src/evaluators/sql.ts`, `src/evaluators/rules.ts`, `src/evaluators/composite.ts`
- Create: `test/helpers/evaluator.ts`
- Test: `test/evaluators/basic.test.ts`

- [ ] **Step 1: Testhilfe schreiben**

`test/helpers/evaluator.ts`:

```ts
import type { EvalInput, EvaluatorContext, EvaluatorFactory, Json } from '../../src/spi/types.ts';

export const NOW = new Date('2026-12-11T09:00:00Z');

export function input(deps: Record<string, Json> = {}, insights: Record<string, Json> = {}): EvalInput {
  return { deps, insights, now: NOW };
}

export function context(factories: Record<string, EvaluatorFactory>, overrides: Partial<EvaluatorContext> = {}): EvaluatorContext {
  const ctx: EvaluatorContext = {
    view: 'test',
    viewDir: '.',
    modules: {},
    sources: {},
    llm: {},
    defaultLlm: 'fake',
    build(spec) {
      const factory = factories[spec.type];
      if (!factory) throw new Error(`unbekannter Evaluator-Typ ${spec.type}`);
      return factory(spec, ctx);
    },
    ...overrides,
  };
  return ctx;
}
```

- [ ] **Step 2: Failing test schreiben**

`test/evaluators/basic.test.ts`:

```ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { compositeEvaluator } from '../../src/evaluators/composite.ts';
import { functionEvaluator } from '../../src/evaluators/function.ts';
import { rulesEvaluator } from '../../src/evaluators/rules.ts';
import { sqlEvaluator } from '../../src/evaluators/sql.ts';
import { SqliteProvider } from '../../src/providers/sqlite.ts';
import type { EvalInput } from '../../src/spi/types.ts';
import { context, input } from '../helpers/evaluator.ts';
import { tmpDir } from '../helpers/tmp.ts';

const factories = { function: functionEvaluator, sql: sqlEvaluator, rules: rulesEvaluator, composite: compositeEvaluator };

function provider(t: Parameters<typeof tmpDir>[0]): SqliteProvider {
  const file = join(tmpDir(t), 'daten.db');
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE tickets (id TEXT, estimate REAL); INSERT INTO tickets VALUES ('T-1', 3), ('T-2', 5);");
  db.close();
  const p = new SqliteProvider(file);
  t.after(() => p.close());
  return p;
}

test('function ruft die Funktion aus dem Modul auf und nimmt ihren Quelltext ins Material', async () => {
  const verdoppeln = (i: EvalInput) => ({ wert: (i.deps.zahl as number) * 2 });
  const ctx = context(factories, { modules: { functions: { verdoppeln } } });
  const built = ctx.build({ type: 'function', name: 'verdoppeln' });
  assert.deepEqual((await built.evaluator.evaluate(input({ zahl: 21 }))).result, { wert: 42 });
  assert.match(JSON.stringify(built.material), /\* 2/);
});

test('function ohne passende Funktion wird abgewiesen', () => {
  const ctx = context(factories, { modules: { functions: {} } });
  assert.throws(() => ctx.build({ type: 'function', name: 'fehlt' }), /Funktion fehlt nicht im functions-Modul/);
});

test('sql liefert die erste Zeile oder alle Zeilen', async (t) => {
  const ctx = context(factories, { sources: { pm: provider(t) } });
  const row = ctx.build({ type: 'sql', source: 'pm', query: 'SELECT SUM(estimate) AS summe FROM tickets' });
  assert.deepEqual((await row.evaluator.evaluate(input())).result, { summe: 8 });
  const rows = ctx.build({ type: 'sql', source: 'pm', mode: 'rows', query: 'SELECT id FROM tickets ORDER BY id' });
  assert.deepEqual((await rows.evaluator.evaluate(input())).result, { rows: [{ id: 'T-1' }, { id: 'T-2' }] });
});

test('rules nimmt die erste passende Regel, sonst default', async () => {
  const ctx = context(factories);
  const built = ctx.build({
    type: 'rules',
    rules: [
      { match: 'any', if: [{ path: 'insights.termin.stufe', op: 'eq', value: 'hoch' }, { path: 'deps.anteil', op: 'gte', value: 1 }], then: { stufe: 'hoch' } },
      { if: [{ path: 'insights.termin.stufe', op: 'in', value: ['mittel'] }], then: { stufe: 'mittel' } },
    ],
    default: { stufe: 'niedrig' },
  });
  const evaluate = async (stufe: string, anteil: number) =>
    (await built.evaluator.evaluate(input({ anteil }, { termin: { stufe } }))).result;
  assert.deepEqual(await evaluate('hoch', 0.1), { stufe: 'hoch' });
  assert.deepEqual(await evaluate('niedrig', 1.2), { stufe: 'hoch' });
  assert.deepEqual(await evaluate('mittel', 0.1), { stufe: 'mittel' });
  assert.deepEqual(await evaluate('niedrig', 0.1), { stufe: 'niedrig' });
});

test('rules mit ungültiger Definition wird abgewiesen', () => {
  const ctx = context(factories);
  assert.throws(() => ctx.build({ type: 'rules', rules: [{ if: [{ path: 'a', op: 'like', value: 1 }], then: 1 }] }), /rules-Evaluator ungültig/);
});

test('composite reicht das Ergebnis als deps.prev weiter', async (t) => {
  const ctx = context(factories, {
    sources: { pm: provider(t) },
    modules: { functions: { zaehlen: (i: EvalInput) => ({ anzahl: ((i.deps.prev as { rows: unknown[] }).rows).length }) } },
  });
  const built = ctx.build({
    type: 'composite',
    steps: [{ type: 'sql', source: 'pm', mode: 'rows', query: 'SELECT id FROM tickets' }, { type: 'function', name: 'zaehlen' }],
  });
  assert.deepEqual((await built.evaluator.evaluate(input())).result, { anzahl: 2 });
});
```

- [ ] **Step 3: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/evaluators/basic.test.ts`
Expected: FAIL mit `Cannot find module …/src/evaluators/composite.ts`.

- [ ] **Step 4: Implementieren**

`src/evaluators/function.ts`:

```ts
import { toJson } from '../core/fingerprint.ts';
import type { EvalInput, EvaluatorFactory } from '../spi/types.ts';

type InsightFunction = (input: EvalInput) => unknown;

export const functionEvaluator: EvaluatorFactory = (spec, context) => {
  const name = String(spec.name);
  const candidate = context.modules.functions?.[name];
  if (typeof candidate !== 'function') throw new Error(`Funktion ${name} nicht im functions-Modul`);
  const fn = candidate as InsightFunction;
  return {
    material: { source: fn.toString() },
    evaluator: {
      async evaluate(input) {
        return { result: toJson(await fn(input)) };
      },
    },
  };
};
```

`src/evaluators/sql.ts`:

```ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { toJson } from '../core/fingerprint.ts';
import type { EvaluatorFactory, Json } from '../spi/types.ts';

export const sqlEvaluator: EvaluatorFactory = (spec, context) => {
  const sourceName = String(spec.source);
  const provider = context.sources[sourceName];
  if (!provider) throw new Error(`sql-Evaluator: unbekannte Quelle ${sourceName}`);
  const queryRef = String(spec.query);
  const query = queryRef.trim().toLowerCase().endsWith('.sql') ? readFileSync(resolve(context.viewDir, queryRef), 'utf8') : queryRef;
  const mode = spec.mode === 'rows' ? 'rows' : 'row';
  return {
    material: { query, mode },
    evaluator: {
      async evaluate() {
        const rows = toJson(provider.select(query)) as Json[];
        return { result: mode === 'rows' ? { rows } : (rows[0] ?? null) };
      },
    },
  };
};
```

`src/evaluators/rules.ts`:

```ts
import { z } from 'zod';
import { canonicalJson, toJson } from '../core/fingerprint.ts';
import type { EvaluatorFactory } from '../spi/types.ts';

const conditionSchema = z.object({
  path: z.string(),
  op: z.enum(['eq', 'ne', 'in', 'gt', 'gte', 'lt', 'lte']),
  value: z.unknown(),
});

const rulesSpecSchema = z.object({
  rules: z.array(
    z.object({
      match: z.enum(['all', 'any']).default('all'),
      if: z.array(conditionSchema).min(1),
      then: z.unknown(),
    }),
  ),
  default: z.unknown(),
});

type Condition = z.infer<typeof conditionSchema>;

export const rulesEvaluator: EvaluatorFactory = (spec) => {
  const parsed = rulesSpecSchema.safeParse(spec);
  if (!parsed.success) throw new Error(`rules-Evaluator ungültig: ${z.prettifyError(parsed.error)}`);
  const { rules, default: fallback } = parsed.data;
  return {
    material: toJson({ rules, default: fallback }),
    evaluator: {
      async evaluate(input) {
        const scope = { deps: input.deps, insights: input.insights };
        for (const rule of rules) {
          const results = rule.if.map((condition) => holds(condition, lookup(scope, condition.path)));
          if (rule.match === 'all' ? results.every(Boolean) : results.some(Boolean)) return { result: toJson(rule.then) };
        }
        return { result: toJson(fallback) };
      },
    },
  };
};

function lookup(scope: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((value, key) => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), scope);
}

function holds(condition: Condition, actual: unknown): boolean {
  const { op, value } = condition;
  switch (op) {
    case 'eq':
      return canonicalJson(actual) === canonicalJson(value);
    case 'ne':
      return canonicalJson(actual) !== canonicalJson(value);
    case 'in':
      return Array.isArray(value) && value.some((candidate) => canonicalJson(candidate) === canonicalJson(actual));
    case 'gt':
      return typeof actual === 'number' && typeof value === 'number' && actual > value;
    case 'gte':
      return typeof actual === 'number' && typeof value === 'number' && actual >= value;
    case 'lt':
      return typeof actual === 'number' && typeof value === 'number' && actual < value;
    case 'lte':
      return typeof actual === 'number' && typeof value === 'number' && actual <= value;
  }
}
```

`src/evaluators/composite.ts`:

```ts
import type { DynamicRef, EvalInput, EvalOutput, EvaluatorFactory, EvaluatorSpec, Usage } from '../spi/types.ts';

export const compositeEvaluator: EvaluatorFactory = (spec, context) => {
  if (!Array.isArray(spec.steps) || spec.steps.length === 0) throw new Error('composite-Evaluator braucht "steps"');
  const steps = (spec.steps as EvaluatorSpec[]).map((step) => context.build(step));
  return {
    material: steps.map((step) => step.material),
    evaluator: {
      async evaluate(input) {
        let current: EvalInput = input;
        let output: EvalOutput = { result: null };
        const usage: Usage[] = [];
        const refs: DynamicRef[] = [];
        for (const step of steps) {
          output = await step.evaluator.evaluate(current);
          usage.push(...(output.usage ?? []));
          refs.push(...(output.refs ?? []));
          current = { ...current, deps: { ...current.deps, prev: output.result } };
        }
        return { ...output, usage, refs };
      },
    },
  };
};
```

- [ ] **Step 5: Test und Typprüfung**

Run: `npm run test:one -- test/evaluators/basic.test.ts`
Expected: PASS, 6 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add src test
git commit -m "AIMV: Evaluatoren function, sql, rules, composite"
```

---

### Task 6: Fake-LLM und LLM-Evaluator

**Files:**
- Create: `src/llm/fake.ts`, `src/evaluators/llm.ts`, `src/evaluators/index.ts`
- Test: `test/evaluators/llm.test.ts`

- [ ] **Step 1: Failing test schreiben**

`test/evaluators/llm.test.ts`:

```ts
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';
import { llmEvaluator, renderPrompt } from '../../src/evaluators/llm.ts';
import { FakeLlm } from '../../src/llm/fake.ts';
import { EvaluationError } from '../../src/spi/types.ts';
import { context, input } from '../helpers/evaluator.ts';
import { tmpDir } from '../helpers/tmp.ts';

const schemas = { risiko: z.object({ stufe: z.enum(['niedrig', 'hoch']) }) };

function setup(t: Parameters<typeof tmpDir>[0]) {
  const dir = tmpDir(t);
  writeFileSync(join(dir, 'risiko.md'), 'Tickets: {{deps.tickets}}\nFortschritt: {{insights.fortschritt}}\nStand: {{now}}');
  const fake = new FakeLlm();
  fake.register({
    risiko: (i) => ({
      result: { stufe: (i.deps.tickets as unknown[]).length > 1 ? 'hoch' : 'niedrig' },
      rationale: 'gezählt',
      refs: [{ source: 'pm', table: 'tickets', id: 'T-1' }],
    }),
  });
  const ctx = context({ llm: llmEvaluator }, { viewDir: dir, modules: { schemas }, llm: { fake } });
  const built = ctx.build({ type: 'llm', prompt: 'risiko.md', schema: 'risiko' });
  return { fake, built };
}

test('renderPrompt ersetzt Platzhalter und weist unbekannte ab', () => {
  const rendered = renderPrompt('{{deps.a}} {{ insights.b }} {{now}}', input({ a: [1] }, { b: 'x' }));
  assert.equal(rendered, '[\n  1\n] "x" 2026-12-11T09:00:00.000Z');
  assert.throws(() => renderPrompt('{{deps.fehlt}}', input()), /Platzhalter \{\{deps.fehlt\}\} unbekannt/);
});

test('LLM-Auswertung liefert geprüftes Ergebnis, Begründung, Referenzen und Verbrauch', async (t) => {
  const { fake, built } = setup(t);
  const output = await built.evaluator.evaluate(input({ tickets: [{ id: 'T-1' }, { id: 'T-2' }] }, { fortschritt: { prozent: 10 } }));
  assert.deepEqual(output.result, { stufe: 'hoch' });
  assert.equal(output.rationale, 'gezählt');
  assert.deepEqual(output.refs, [{ source: 'pm', table: 'tickets', id: 'T-1' }]);
  assert.equal(output.usage?.length, 1);
  assert.ok((output.usage?.[0]?.costUsd ?? 0) > 0);
  assert.match(fake.requests[0]?.prompt ?? '', /Schema von "result"/);
});

test('eine ungültige Antwort wird einmal mit Fehlerhinweis wiederholt', async (t) => {
  const { fake, built } = setup(t);
  fake.answerRawNext('risiko', '{"result": {"stufe": "unklar"}}');
  const output = await built.evaluator.evaluate(input({ tickets: [] }, { fortschritt: null }));
  assert.deepEqual(output.result, { stufe: 'niedrig' });
  assert.equal(output.usage?.length, 2);
  assert.match(fake.requests[1]?.prompt ?? '', /Deine letzte Antwort war ungültig/);
});

test('zwei ungültige Antworten ergeben einen EvaluationError mit Verbrauch', async (t) => {
  const { fake, built } = setup(t);
  fake.answerRawNext('risiko', 'kein json', '{"result": {}}');
  await assert.rejects(
    built.evaluator.evaluate(input({ tickets: [] }, { fortschritt: null })),
    (error: unknown) => error instanceof EvaluationError && error.usage.length === 2 && /verletzt Schema risiko/.test(error.message),
  );
});

test('Ausfall des Anbieters wird durchgereicht', async (t) => {
  const { fake, built } = setup(t);
  fake.failNext('risiko');
  await assert.rejects(built.evaluator.evaluate(input({ tickets: [] }, { fortschritt: null })), /simulierter Fehler für risiko/);
});

test('hold hält die Antwort bis zur Freigabe zurück', async (t) => {
  const { fake, built } = setup(t);
  const hold = fake.hold('risiko');
  let done = false;
  const pending = built.evaluator.evaluate(input({ tickets: [] }, { fortschritt: null })).then(() => { done = true; });
  await hold.started;
  assert.equal(done, false);
  hold.release();
  await pending;
  assert.equal(done, true);
});
```

- [ ] **Step 2: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/evaluators/llm.test.ts`
Expected: FAIL mit `Cannot find module …/src/evaluators/llm.ts`.

- [ ] **Step 3: Implementieren**

`src/llm/fake.ts`:

```ts
import type { DynamicRef, EvalInput, Json, LlmProvider, LlmRequest, LlmResponse } from '../spi/types.ts';

export interface FakeAnswer {
  result: Json;
  text?: string;
  rationale?: string;
  refs?: DynamicRef[];
}

export type FakeFixture = (input: EvalInput) => FakeAnswer;

export interface Tariff {
  inPerMTok: number;
  outPerMTok: number;
}

export interface Hold {
  started: Promise<void>;
  release(): void;
}

export class FakeLlm implements LlmProvider {
  readonly name = 'fake';
  readonly requests: LlmRequest[] = [];
  readonly #tariff: Tariff;
  readonly #fixtures = new Map<string, FakeFixture>();
  readonly #failures = new Map<string, number>();
  readonly #rawAnswers = new Map<string, string[]>();
  readonly #holds = new Map<string, { started: () => void; released: Promise<void> }>();

  constructor(tariff: Tariff = { inPerMTok: 3, outPerMTok: 15 }) {
    this.#tariff = tariff;
  }

  register(fixtures: Record<string, FakeFixture>): void {
    for (const [promptId, fixture] of Object.entries(fixtures)) this.#fixtures.set(promptId, fixture);
  }

  failNext(promptId: string, times = 1): void {
    this.#failures.set(promptId, (this.#failures.get(promptId) ?? 0) + times);
  }

  answerRawNext(promptId: string, ...texts: string[]): void {
    this.#rawAnswers.set(promptId, [...(this.#rawAnswers.get(promptId) ?? []), ...texts]);
  }

  hold(promptId: string): Hold {
    let signalStarted!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { signalStarted = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    this.#holds.set(promptId, { started: signalStarted, released });
    return { started, release };
  }

  callsFor(promptId: string): number {
    return this.requests.filter((request) => request.promptId === promptId).length;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    const hold = this.#holds.get(request.promptId);
    if (hold) {
      this.#holds.delete(request.promptId);
      hold.started();
      await hold.released;
    }
    const failures = this.#failures.get(request.promptId) ?? 0;
    if (failures > 0) {
      this.#failures.set(request.promptId, failures - 1);
      throw new Error(`Fake-LLM: simulierter Fehler für ${request.promptId}`);
    }
    const text = this.#rawAnswers.get(request.promptId)?.shift() ?? JSON.stringify(this.#fixture(request.promptId)(request.input));
    const tokensIn = Math.ceil(request.prompt.length / 4);
    const tokensOut = Math.ceil(text.length / 4);
    const costUsd = (tokensIn * this.#tariff.inPerMTok + tokensOut * this.#tariff.outPerMTok) / 1_000_000;
    return { text, usage: { provider: this.name, model: request.model ?? 'fake', tokensIn, tokensOut, costUsd } };
  }

  #fixture(promptId: string): FakeFixture {
    const fixture = this.#fixtures.get(promptId);
    if (!fixture) throw new Error(`Fake-LLM: keine Fixture für Prompt ${promptId}`);
    return fixture;
  }
}
```

`src/evaluators/llm.ts`:

```ts
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { z } from 'zod';
import { toJson } from '../core/fingerprint.ts';
import { EvaluationError, type EvalInput, type EvalOutput, type EvaluatorFactory, type Usage } from '../spi/types.ts';

const envelopeSchema = z.object({
  result: z.unknown(),
  text: z.string().optional(),
  rationale: z.string().optional(),
  refs: z.array(z.object({ source: z.string(), table: z.string(), id: z.union([z.string(), z.number()]) })).optional(),
});

type Answer = Omit<EvalOutput, 'usage'>;

export function renderPrompt(template: string, input: EvalInput): string {
  return template.replace(/\{\{\s*([a-z]+)(?:\.([\w-]+))?\s*\}\}/g, (match: string, scope: string, name: string | undefined) => {
    if (scope === 'now' && name === undefined) return input.now.toISOString();
    const values = scope === 'deps' ? input.deps : scope === 'insights' ? input.insights : undefined;
    if (!values || name === undefined || !(name in values)) throw new Error(`Platzhalter ${match.replace(/\s+/g, '')} unbekannt`);
    return JSON.stringify(values[name], null, 2);
  });
}

function answerInstruction(jsonSchema: unknown): string {
  return [
    'Antworte ausschließlich mit einem JSON-Objekt, ohne Text davor oder danach:',
    '{"result": <Ergebnis gemäß Schema>, "text": "<optionale Kurzfassung>", "rationale": "<Begründung>", "refs": [{"source": "<Quelle>", "table": "<Tabelle>", "id": "<ID>"}]}',
    '"refs" nennt die Datenobjekte, auf die sich das Ergebnis stützt.',
    'Schema von "result":',
    JSON.stringify(jsonSchema, null, 2),
  ].join('\n');
}

function parseAnswer(text: string, schema: z.ZodType): { ok: true; answer: Answer } | { ok: false; error: string } {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return { ok: false, error: 'kein JSON-Objekt gefunden' };
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    return { ok: false, error: `kein gültiges JSON: ${(error as Error).message}` };
  }
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) return { ok: false, error: z.prettifyError(envelope.error) };
  const result = schema.safeParse(envelope.data.result);
  if (!result.success) return { ok: false, error: z.prettifyError(result.error) };
  return {
    ok: true,
    answer: { result: toJson(result.data), text: envelope.data.text, rationale: envelope.data.rationale, refs: envelope.data.refs },
  };
}

export const llmEvaluator: EvaluatorFactory = (spec, context) => {
  const promptFile = resolve(context.viewDir, String(spec.prompt));
  const template = readFileSync(promptFile, 'utf8');
  const promptId = basename(promptFile, '.md');
  const schemaName = String(spec.schema);
  const schema = context.modules.schemas?.[schemaName];
  if (!(schema instanceof z.ZodType)) throw new Error(`Schema ${schemaName} nicht im schemas-Modul`);
  const providerName = typeof spec.provider === 'string' ? spec.provider : context.defaultLlm;
  const provider = context.llm[providerName];
  if (!provider) throw new Error(`LLM-Anbieter ${providerName} nicht konfiguriert`);
  const model = typeof spec.model === 'string' ? spec.model : undefined;
  const jsonSchema = toJson(z.toJSONSchema(schema));
  return {
    material: { template, schema: jsonSchema, provider: providerName, model: model ?? null },
    evaluator: {
      async evaluate(input) {
        const base = `${renderPrompt(template, input)}\n\n${answerInstruction(jsonSchema)}`;
        const usage: Usage[] = [];
        let prompt = base;
        for (let attempt = 1; ; attempt++) {
          const response = await provider.complete({ promptId, prompt, model, input });
          usage.push(response.usage);
          const parsed = parseAnswer(response.text, schema);
          if (parsed.ok) return { ...parsed.answer, usage };
          if (attempt === 2) throw new EvaluationError(`Antwort verletzt Schema ${schemaName}: ${parsed.error}`, usage);
          prompt = `${base}\n\nDeine letzte Antwort war ungültig: ${parsed.error}\nAntworte erneut, nur mit gültigem JSON.`;
        }
      },
    },
  };
};
```

`src/evaluators/index.ts`:

```ts
import type { EvaluatorFactory } from '../spi/types.ts';
import { compositeEvaluator } from './composite.ts';
import { functionEvaluator } from './function.ts';
import { llmEvaluator } from './llm.ts';
import { rulesEvaluator } from './rules.ts';
import { sqlEvaluator } from './sql.ts';

export const defaultEvaluatorFactories: Record<string, EvaluatorFactory> = {
  function: functionEvaluator,
  sql: sqlEvaluator,
  rules: rulesEvaluator,
  composite: compositeEvaluator,
  llm: llmEvaluator,
};
```

- [ ] **Step 4: Test und Typprüfung**

Run: `npm run test:one -- test/evaluators/llm.test.ts`
Expected: PASS, 6 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "AIMV: Fake-LLM und LLM-Evaluator"
```

---

### Task 7: View Registry

**Files:**
- Create: `src/core/registry.ts`
- Test: `test/core/registry.test.ts`

- [ ] **Step 1: Failing test schreiben**

`test/core/registry.test.ts`:

```ts
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { Registry, type RegistryOptions } from '../../src/core/registry.ts';
import { defaultEvaluatorFactories } from '../../src/evaluators/index.ts';
import { defaultProviderFactories } from '../../src/providers/index.ts';
import { tmpDir } from '../helpers/tmp.ts';

const BASE_VIEW = `
view: basis
modules: { functions: functions.ts }
sources:
  pm: { provider: sqlite, db: daten.db }
insights:
  summe:
    evaluator: { type: sql, source: pm, query: "SELECT SUM(estimate) AS summe FROM tickets" }
    deps:
      - select: { as: tickets, source: pm, query: "SELECT id, estimate FROM tickets" }
    cutoff: { fields: [summe] }
  doppelt:
    evaluator: { type: function, name: doppelt }
    deps:
      - insight: summe
      - time: { granularity: day }
`;

function setup(t: TestContext): { dir: string; options: RegistryOptions; write(name: string, yaml: string): string } {
  const dir = tmpDir(t);
  const db = new DatabaseSync(join(dir, 'daten.db'));
  db.exec("CREATE TABLE tickets (id TEXT PRIMARY KEY, estimate REAL); INSERT INTO tickets VALUES ('T-1', 3);");
  db.close();
  writeFileSync(join(dir, 'functions.ts'), 'export function doppelt(input) { return input.insights.summe.summe * 2; }\n');
  const options: RegistryOptions = {
    dataDir: dir,
    llm: {},
    defaultLlm: 'fake',
    providerFactories: defaultProviderFactories,
    evaluatorFactories: defaultEvaluatorFactories,
  };
  return {
    dir,
    options,
    write(name, yaml) {
      const file = join(dir, name);
      writeFileSync(file, yaml);
      return file;
    },
  };
}

test('lädt eine Sicht und löst Abhängigkeiten, Tabellen und Schlüssel auf', async (t) => {
  const { options, write } = setup(t);
  const registry = await Registry.load([write('basis.yaml', BASE_VIEW)], options);
  t.after(() => registry.close());
  const doppelt = registry.insight('basis/doppelt');
  assert.deepEqual(doppelt.deps.map((d) => `${d.kind}:${d.name}`), ['insight:summe', 'time:time']);
  const summe = registry.insight('basis/summe');
  const select = summe.deps[0];
  assert.equal(select?.kind, 'select');
  assert.deepEqual(select?.kind === 'select' ? select.tables : [], ['tickets']);
  assert.deepEqual(registry.graph.levels, [['basis/summe'], ['basis/doppelt']]);
  assert.equal(registry.keyOf('basis', 'doppelt'), 'basis/doppelt');
  assert.match(summe.definitionFp, /^[0-9a-f]{64}$/);
});

test('Definitions-Fingerprint ändert sich mit der Abfrage', async (t) => {
  const { options, write } = setup(t);
  const first = await Registry.load([write('a.yaml', BASE_VIEW)], options);
  const second = await Registry.load([write('b.yaml', BASE_VIEW.replace('SUM(estimate)', 'TOTAL(estimate)'))], options);
  t.after(() => { first.close(); second.close(); });
  assert.notEqual(first.insight('basis/summe').definitionFp, second.insight('basis/summe').definitionFp);
  assert.equal(first.insight('basis/doppelt').definitionFp, second.insight('basis/doppelt').definitionFp);
});

test('Zyklus wird mit Pfad abgewiesen', async (t) => {
  const { options, write } = setup(t);
  const file = write('zyklus.yaml', `
view: zyklus
insights:
  a:
    evaluator: { type: rules, rules: [], default: 1 }
    deps: [{ insight: b }]
  b:
    evaluator: { type: rules, rules: [], default: 2 }
    deps: [{ insight: a }]
`);
  await assert.rejects(Registry.load([file], options), /Zyklische Abhängigkeit: zyklus\/a → zyklus\/b → zyklus\/a/);
});

test('unbekannte Erkenntnis und unbekannte Quelle werden benannt', async (t) => {
  const { options, write } = setup(t);
  await assert.rejects(
    Registry.load([write('x.yaml', 'view: x\ninsights:\n  a:\n    evaluator: { type: rules, rules: [], default: 1 }\n    deps: [{ insight: fehlt }]\n')], options),
    /Sicht x, Erkenntnis a: hängt von unbekannter Erkenntnis fehlt ab/,
  );
  await assert.rejects(
    Registry.load([write('y.yaml', 'view: y\ninsights:\n  a:\n    evaluator: { type: rules, rules: [], default: 1 }\n    deps: [{ select: { source: nix, query: "SELECT 1" } }]\n')], options),
    /Sicht y, Erkenntnis a: unbekannte Quelle nix/,
  );
});

test('ungültige Sichtdefinition wird mit Datei abgewiesen', async (t) => {
  const { options, write } = setup(t);
  await assert.rejects(Registry.load([write('kaputt.yaml', 'view: Kaputt\ninsights: {}\n')], options), /Sichtdefinition .*kaputt\.yaml ungültig/);
});

test('use verweist auf die Erkenntnis einer anderen Sicht', async (t) => {
  const { options, write } = setup(t);
  const basis = write('basis.yaml', BASE_VIEW);
  const portfolio = write('portfolio.yaml', `
view: portfolio
insights:
  summe: { use: basis/summe }
  doppelt_summe:
    evaluator: { type: rules, rules: [], default: 0 }
    deps: [{ insight: summe }]
`);
  const registry = await Registry.load([basis, portfolio], options);
  t.after(() => registry.close());
  assert.equal(registry.keyOf('portfolio', 'summe'), 'basis/summe');
  assert.deepEqual(registry.graph.depsOf('portfolio/doppelt_summe'), ['basis/summe']);
  assert.equal(registry.insights.has('portfolio/summe'), false);
});
```

- [ ] **Step 2: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/core/registry.test.ts`
Expected: FAIL mit `Cannot find module …/src/core/registry.ts`.

- [ ] **Step 3: Implementieren**

`src/core/registry.ts`:

```ts
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { z } from 'zod';
import type {
  DataProvider,
  Evaluator,
  EvaluatorContext,
  EvaluatorFactory,
  Granularity,
  LlmProvider,
  ProviderFactory,
  ViewModules,
} from '../spi/types.ts';
import { fingerprint } from './fingerprint.ts';
import { InsightGraph } from './graph.ts';

const selectDepSchema = z
  .object({
    select: z
      .object({ as: z.string().optional(), source: z.string(), query: z.string(), tables: z.array(z.string()).optional() })
      .strict(),
  })
  .strict();
const insightDepSchema = z.object({ insight: z.string() }).strict();
const timeDepSchema = z.object({ time: z.object({ granularity: z.enum(['hour', 'day', 'week']) }).strict() }).strict();

const insightSchema = z
  .object({
    evaluator: z.looseObject({ type: z.string(), version: z.number().int().optional() }),
    deps: z.array(z.union([selectDepSchema, insightDepSchema, timeDepSchema])).default([]),
    cutoff: z.object({ fields: z.array(z.string()) }).optional(),
    compare: z.record(z.string(), z.unknown()).optional(),
    refresh: z.looseObject({ strategy: z.string() }).optional(),
  })
  .strict();

const useSchema = z.object({ use: z.string().regex(/^[^/]+\/[^/]+$/) }).strict();

const viewSchema = z
  .object({
    view: z.string().regex(/^[a-z][a-z0-9_-]*$/),
    version: z.number().int().default(1),
    description: z.string().default(''),
    modules: z.record(z.string(), z.string()).default({}),
    sources: z.record(z.string(), z.looseObject({ provider: z.string() })).default({}),
    insights: z.record(z.string(), z.union([useSchema, insightSchema])),
  })
  .strict();

type ViewSpec = z.infer<typeof viewSchema>;
type InsightSpec = z.infer<typeof insightSchema>;

export type ResolvedDep =
  | { kind: 'select'; name: string; source: string; provider: DataProvider; query: string; tables: string[] }
  | { kind: 'insight'; name: string; key: string }
  | { kind: 'time'; name: 'time'; granularity: Granularity };

export interface InsightDefinition {
  key: string;
  view: string;
  name: string;
  evaluatorType: string;
  evaluator: Evaluator;
  deps: ResolvedDep[];
  cutoffFields: string[] | undefined;
  compare: Record<string, unknown> | undefined;
  refresh: { strategy: string; [key: string]: unknown };
  definitionFp: string;
}

export interface ViewMember {
  name: string;
  key: string;
}

export interface ViewDefinition {
  name: string;
  file: string;
  dir: string;
  version: number;
  description: string;
  modules: ViewModules;
  sources: Record<string, DataProvider>;
  members: ViewMember[];
}

export interface RegistryOptions {
  dataDir: string;
  llm: Record<string, LlmProvider>;
  defaultLlm: string;
  providerFactories: Record<string, ProviderFactory>;
  evaluatorFactories: Record<string, EvaluatorFactory>;
}

export class Registry {
  readonly views: Map<string, ViewDefinition>;
  readonly insights: Map<string, InsightDefinition>;
  readonly graph: InsightGraph;

  constructor(views: Map<string, ViewDefinition>, insights: Map<string, InsightDefinition>, graph: InsightGraph) {
    this.views = views;
    this.insights = insights;
    this.graph = graph;
  }

  static async load(files: readonly string[], options: RegistryOptions): Promise<Registry> {
    const loaded: { spec: ViewSpec; view: ViewDefinition }[] = [];
    const views = new Map<string, ViewDefinition>();
    for (const file of files) {
      const absolute = resolve(file);
      const spec = parseView(absolute);
      if (views.has(spec.view)) throw new Error(`Sicht ${spec.view} doppelt definiert`);
      const view = await buildView(absolute, spec, options);
      views.set(spec.view, view);
      loaded.push({ spec, view });
    }

    const insights = new Map<string, InsightDefinition>();
    for (const { spec, view } of loaded) {
      for (const [name, raw] of Object.entries(spec.insights)) {
        if ('use' in raw) continue;
        const definition = buildInsight(view, name, raw, options);
        insights.set(definition.key, definition);
      }
    }
    for (const view of views.values()) {
      for (const member of view.members) {
        if (!insights.has(member.key)) throw new Error(`Sicht ${view.name}: ${member.name} verweist auf unbekannte Erkenntnis ${member.key}`);
      }
    }

    const graph = new InsightGraph(
      [...insights.values()].map((definition) => ({
        key: definition.key,
        deps: definition.deps.flatMap((dep) => (dep.kind === 'insight' ? [dep.key] : [])),
      })),
    );
    return new Registry(views, insights, graph);
  }

  view(name: string): ViewDefinition {
    const view = this.views.get(name);
    if (!view) throw new Error(`Unbekannte Sicht ${name}`);
    return view;
  }

  insight(key: string): InsightDefinition {
    const definition = this.insights.get(key);
    if (!definition) throw new Error(`Unbekannte Erkenntnis ${key}`);
    return definition;
  }

  keyOf(view: string, name: string): string {
    const member = this.view(view).members.find((candidate) => candidate.name === name);
    if (!member) throw new Error(`Sicht ${view} hat keine Erkenntnis ${name}`);
    return member.key;
  }

  providerByIdentity(identity: string): DataProvider | undefined {
    for (const view of this.views.values()) {
      for (const provider of Object.values(view.sources)) if (provider.identity === identity) return provider;
    }
    return undefined;
  }

  close(): void {
    for (const view of this.views.values()) for (const provider of Object.values(view.sources)) provider.close?.();
  }
}

function parseView(file: string): ViewSpec {
  const parsed = viewSchema.safeParse(parse(readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`Sichtdefinition ${file} ungültig:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

async function buildView(file: string, spec: ViewSpec, options: RegistryOptions): Promise<ViewDefinition> {
  const dir = dirname(file);
  const modules: ViewModules = {};
  for (const [name, relative] of Object.entries(spec.modules)) {
    modules[name] = (await import(pathToFileURL(resolve(dir, relative)).href)) as Record<string, unknown>;
  }
  const sources: Record<string, DataProvider> = {};
  for (const [alias, config] of Object.entries(spec.sources)) {
    const factory = options.providerFactories[config.provider];
    if (!factory) throw new Error(`Sicht ${spec.view}: unbekannter Provider ${config.provider} für Quelle ${alias}`);
    sources[alias] = factory(config, { dataDir: options.dataDir });
  }
  const members = Object.entries(spec.insights).map(([name, raw]) => ({
    name,
    key: 'use' in raw ? raw.use : `${spec.view}/${name}`,
  }));
  return { name: spec.view, file, dir, version: spec.version, description: spec.description, modules, sources, members };
}

function buildInsight(view: ViewDefinition, name: string, spec: InsightSpec, options: RegistryOptions): InsightDefinition {
  const where = `Sicht ${view.name}, Erkenntnis ${name}`;
  const deps: ResolvedDep[] = spec.deps.map((dep, index): ResolvedDep => {
    if ('select' in dep) {
      const provider = view.sources[dep.select.source];
      if (!provider) throw new Error(`${where}: unbekannte Quelle ${dep.select.source}`);
      return {
        kind: 'select',
        name: dep.select.as ?? `select${index}`,
        source: dep.select.source,
        provider,
        query: dep.select.query,
        tables: dep.select.tables ?? provider.tablesOf(dep.select.query),
      };
    }
    if ('insight' in dep) {
      const member = view.members.find((candidate) => candidate.name === dep.insight);
      if (!member) throw new Error(`${where}: hängt von unbekannter Erkenntnis ${dep.insight} ab`);
      return { kind: 'insight', name: dep.insight, key: member.key };
    }
    return { kind: 'time', name: 'time', granularity: dep.time.granularity };
  });
  const names = deps.map((dep) => dep.name);
  const duplicate = names.find((depName, index) => names.indexOf(depName) !== index);
  if (duplicate !== undefined) throw new Error(`${where}: Abhängigkeitsname ${duplicate} doppelt`);

  const context: EvaluatorContext = {
    view: view.name,
    viewDir: view.dir,
    modules: view.modules,
    sources: view.sources,
    llm: options.llm,
    defaultLlm: options.defaultLlm,
    build(evaluatorSpec) {
      const factory = options.evaluatorFactories[evaluatorSpec.type];
      if (!factory) throw new Error(`${where}: unbekannter Evaluator-Typ ${evaluatorSpec.type}`);
      try {
        return factory(evaluatorSpec, context);
      } catch (error) {
        const message = (error as Error).message;
        throw new Error(message.startsWith(where) ? message : `${where}: ${message}`);
      }
    },
  };
  const built = context.build(spec.evaluator);
  return {
    key: `${view.name}/${name}`,
    view: view.name,
    name,
    evaluatorType: spec.evaluator.type,
    evaluator: built.evaluator,
    deps,
    cutoffFields: spec.cutoff?.fields,
    compare: spec.compare,
    refresh: spec.refresh ?? { strategy: 'eager' },
    definitionFp: fingerprint({ evaluator: spec.evaluator, material: built.material, deps: spec.deps, cutoff: spec.cutoff ?? null }),
  };
}
```

- [ ] **Step 4: Test und Typprüfung**

Run: `npm run test:one -- test/core/registry.test.ts`
Expected: PASS, 6 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "AIMV: View Registry"
```

---

### Task 8: Eingaben, Metriken, Nebenläufigkeit

**Files:**
- Create: `src/core/inputs.ts`, `src/core/metrics.ts`, `src/core/concurrency.ts`
- Test: `test/core/inputs.test.ts`

- [ ] **Step 1: Failing test schreiben**

`test/core/inputs.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapLimit } from '../../src/core/concurrency.ts';
import { changedTargets, dynamicTarget, sameFingerprints, timeBucket } from '../../src/core/inputs.ts';
import { summarize } from '../../src/core/metrics.ts';
import type { DepRecord, MetricRecord } from '../../src/core/store.ts';

test('timeBucket nach Stunde, Tag und ISO-Woche', () => {
  const now = new Date('2026-12-11T09:30:00Z');
  assert.equal(timeBucket(now, 'hour'), '2026-12-11T09');
  assert.equal(timeBucket(now, 'day'), '2026-12-11');
  assert.equal(timeBucket(now, 'week'), '2026-W50');
  assert.equal(timeBucket(new Date('2027-01-01T12:00:00Z'), 'week'), '2026-W53');
});

test('changedTargets nennt geänderte, neue und entfallene Abhängigkeiten', () => {
  const before: DepRecord[] = [
    { kind: 'select', target: 'tickets', fingerprint: 'a' },
    { kind: 'insight', target: 'v/x', fingerprint: 'b' },
    { kind: 'time', target: 'time', fingerprint: '2026-12-11' },
  ];
  const after: DepRecord[] = [
    { kind: 'select', target: 'tickets', fingerprint: 'a2' },
    { kind: 'time', target: 'time', fingerprint: '2026-12-11' },
    { kind: 'select', target: 'risks', fingerprint: 'c' },
  ];
  assert.deepEqual(changedTargets(before, after), ['risks', 'tickets', 'v/x']);
  assert.equal(sameFingerprints(before, [...before].reverse()), true);
  assert.equal(sameFingerprints(before, after), false);
});

test('dynamicTarget setzt Identität, Tabelle und ID zusammen', () => {
  assert.equal(dynamicTarget('sqlite:C:\\x.db', 'tickets', 'T-1'), 'sqlite:C:\\x.db|tickets|T-1');
});

test('summarize zählt Auswertungen, Aufrufe und Kosten', () => {
  const base: Omit<MetricRecord, 'outcome' | 'llmCalls' | 'costUsd'> = {
    at: '', runId: 'r', runKind: 'incremental', view: 'v', insightKey: 'v/a', reason: '',
    tokensIn: 10, tokensOut: 5, durationMs: 2, provider: null, model: null,
  };
  const summary = summarize([
    { ...base, outcome: 'evaluated', llmCalls: 1, costUsd: 0.5 },
    { ...base, outcome: 'cutoff', llmCalls: 2, costUsd: 0.25 },
    { ...base, outcome: 'skipped', llmCalls: 0, costUsd: 0 },
  ]);
  assert.equal(summary.evaluations, 2);
  assert.equal(summary.llmCalls, 3);
  assert.equal(summary.costUsd, 0.75);
  assert.equal(summary.tokensIn, 30);
  assert.deepEqual(summary.byOutcome, { evaluated: 1, cutoff: 1, skipped: 1 });
});

test('mapLimit begrenzt die Parallelität', async () => {
  let running = 0;
  let peak = 0;
  await mapLimit([1, 2, 3, 4, 5], 2, async () => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
  });
  assert.equal(peak, 2);
});
```

- [ ] **Step 2: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/core/inputs.test.ts`
Expected: FAIL mit `Cannot find module …/src/core/concurrency.ts`.

- [ ] **Step 3: Implementieren**

`src/core/inputs.ts`:

```ts
import type { EvalInput, Granularity, Json, Row } from '../spi/types.ts';
import { fingerprint, rowsFingerprint, toJson } from './fingerprint.ts';
import type { InsightDefinition } from './registry.ts';
import type { DepRecord, InsightStore } from './store.ts';

export interface CollectedInputs {
  input: EvalInput;
  fps: DepRecord[];
}

export function collectInputs(definition: InsightDefinition, store: InsightStore, now: Date): CollectedInputs {
  const deps: Record<string, Json> = {};
  const insights: Record<string, Json> = {};
  const fps: DepRecord[] = [];
  for (const dep of definition.deps) {
    if (dep.kind === 'select') {
      const rows = toJson(dep.provider.select(dep.query)) as Json[];
      deps[dep.name] = rows;
      fps.push({ kind: 'select', target: dep.name, fingerprint: rowsFingerprint(rows) });
    } else if (dep.kind === 'insight') {
      const upstream = store.get(dep.key);
      insights[dep.name] = upstream?.result ?? null;
      fps.push({ kind: 'insight', target: dep.key, fingerprint: upstream?.cutoffHash ?? 'none' });
    } else {
      const bucket = timeBucket(now, dep.granularity);
      deps.time = bucket;
      fps.push({ kind: 'time', target: 'time', fingerprint: bucket });
    }
  }
  return { input: { deps, insights, now }, fps };
}

export function timeBucket(now: Date, granularity: Granularity): string {
  if (granularity === 'hour') return now.toISOString().slice(0, 13);
  if (granularity === 'day') return now.toISOString().slice(0, 10);
  const thursday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function depKey(dep: DepRecord): string {
  return `${dep.kind}|${dep.target}`;
}

export function changedTargets(previous: readonly DepRecord[], current: readonly DepRecord[]): string[] {
  const before = new Map(previous.map((dep) => [depKey(dep), dep.fingerprint]));
  const now = new Set(current.map(depKey));
  const changed = new Set<string>();
  for (const dep of current) if (before.get(depKey(dep)) !== dep.fingerprint) changed.add(dep.target);
  for (const dep of previous) if (!now.has(depKey(dep))) changed.add(dep.target);
  return [...changed].sort();
}

export function sameFingerprints(a: readonly DepRecord[], b: readonly DepRecord[]): boolean {
  return changedTargets(a, b).length === 0;
}

export function dynamicTarget(identity: string, table: string, id: string | number): string {
  return `${identity}|${table}|${id}`;
}

export function rowFingerprint(row: Row | undefined): string {
  return row ? fingerprint(toJson(row)) : 'missing';
}
```

`src/core/metrics.ts`:

```ts
import type { MetricRecord, Outcome } from './store.ts';

export interface MetricSummary {
  /** Erkenntnisse, für die ein Evaluator lief. */
  evaluations: number;
  llmCalls: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  /** Summe der Einzeldauern; bei paralleler Auswertung größer als die Wanduhrzeit. */
  durationMs: number;
  byOutcome: Partial<Record<Outcome, number>>;
}

const EVALUATOR_RAN: readonly Outcome[] = ['evaluated', 'cutoff', 'failed', 'discarded'];

export function summarize(records: readonly MetricRecord[]): MetricSummary {
  const summary: MetricSummary = { evaluations: 0, llmCalls: 0, tokensIn: 0, tokensOut: 0, costUsd: 0, durationMs: 0, byOutcome: {} };
  for (const record of records) {
    if (EVALUATOR_RAN.includes(record.outcome)) summary.evaluations++;
    summary.llmCalls += record.llmCalls;
    summary.tokensIn += record.tokensIn;
    summary.tokensOut += record.tokensOut;
    summary.costUsd += record.costUsd;
    summary.durationMs += record.durationMs;
    summary.byOutcome[record.outcome] = (summary.byOutcome[record.outcome] ?? 0) + 1;
  }
  return summary;
}
```

`src/core/concurrency.ts`:

```ts
export async function mapLimit<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++] as T;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
```

- [ ] **Step 4: Test und Typprüfung**

Run: `npm run test:one -- test/core/inputs.test.ts`
Expected: PASS, 5 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "AIMV: Eingaben, Metriken, Nebenläufigkeit"
```

---

### Task 9: Anwendungsfall Projektstatus

**Files:**
- Create: `usecases/projektstatus/view.yaml`, `seed.ts`, `schemas.ts`, `functions.ts`, `fake.ts`
- Create: `usecases/projektstatus/queries/fortschritt.sql`
- Create: `usecases/projektstatus/prompts/terminrisiko.md`, `ressourcen.md`, `empfehlungen.md`, `summary.md`
- Test: `test/usecases/projektstatus.test.ts`

- [ ] **Step 1: Failing test schreiben**

`test/usecases/projektstatus.test.ts`:

```ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { toJson } from '../../src/core/fingerprint.ts';
import type { Json } from '../../src/spi/types.ts';
import { fixtures } from '../../usecases/projektstatus/fake.ts';
import { budgetentwicklung } from '../../usecases/projektstatus/functions.ts';
import { seedProjekt } from '../../usecases/projektstatus/seed.ts';
import { input } from '../helpers/evaluator.ts';
import { tmpDir } from '../helpers/tmp.ts';

function query(t: Parameters<typeof tmpDir>[0], sql: string): Json[] {
  const file = join(tmpDir(t), 'projekt.db');
  seedProjekt(file);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  return toJson(db.prepare(sql).all()) as Json[];
}

test('Seed legt sieben Tickets mit Label an', (t) => {
  const rows = query(t, 'SELECT id, label FROM tickets ORDER BY id');
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[0], { id: 'T-1', label: 'projekt:alpha' });
});

test('budgetentwicklung berechnet Verbrauch und Ampel', (t) => {
  const worklogs = query(t, 'SELECT id, ticket_id, hours FROM worklogs');
  const budget = [{ total_eur: 60000, rate_eur: 100 }];
  assert.deepEqual(budgetentwicklung(input({ worklogs, budget })), { stunden: 76, verbraucht_eur: 7600, anteil: 0.127, ampel: 'gruen' });
});

test('Fixture terminrisiko erkennt verspätete Tickets und nennt sie als refs', () => {
  const answer = fixtures.terminrisiko?.(
    input({
      milestones: [{ id: 'M1', name: 'Konzept', due: '2026-12-18' }],
      tickets: [
        { id: 'T-3', status: 'in_arbeit', due: '2026-12-20', milestone_id: 'M1' },
        { id: 'T-2', status: 'erledigt', due: '2026-12-30', milestone_id: 'M1' },
      ],
    }),
  );
  assert.deepEqual(answer?.result, { stufe: 'mittel', kritische_meilensteine: ['M1'], begruendung: 'Kritisch: M1' });
  assert.deepEqual(answer?.refs, [{ source: 'pm', table: 'tickets', id: 'T-3' }]);
});

test('Fixture ressourcen markiert Auslastung über vier Wochen', () => {
  const answer = fixtures.ressourcen?.(
    input({ prev: { rows: [{ person: 'anna', capacity_h_week: 20, offene_stunden: 56 }, { person: 'carla', capacity_h_week: 10, offene_stunden: 104 }] } }),
  );
  assert.deepEqual(answer?.result, {
    stufe: 'mittel',
    personen: ['carla'],
    auslastung: [{ person: 'anna', wochen: 2.8 }, { person: 'carla', wochen: 10.4 }],
  });
});
```

- [ ] **Step 2: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/usecases/projektstatus.test.ts`
Expected: FAIL mit `Cannot find module …/usecases/projektstatus/fake.ts`.

- [ ] **Step 3: Daten und Funktionen schreiben**

`usecases/projektstatus/seed.ts`:

```ts
import { DatabaseSync } from 'node:sqlite';

export function seedProjekt(file: string): void {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE tickets (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL, estimate REAL NOT NULL,
      milestone_id TEXT NOT NULL, assignee TEXT NOT NULL, due TEXT NOT NULL, comment TEXT,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE worklogs (
      id INTEGER PRIMARY KEY, ticket_id TEXT NOT NULL, person TEXT NOT NULL, hours REAL NOT NULL, day TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE budget (
      id TEXT PRIMARY KEY, total_eur REAL NOT NULL, rate_eur REAL NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE milestones (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, due TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE resources (
      id TEXT PRIMARY KEY, person TEXT NOT NULL, capacity_h_week REAL NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE risks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, probability TEXT NOT NULL, impact TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );

    INSERT INTO milestones (id, name, due) VALUES
      ('M1', 'Konzept abgeschlossen', '2026-12-18'),
      ('M2', 'Beta', '2027-01-29'),
      ('M3', 'Go-Live', '2027-03-31');

    INSERT INTO tickets (id, title, status, estimate, milestone_id, assignee, due) VALUES
      ('T-1', 'Anforderungen erheben', 'erledigt', 3, 'M1', 'anna', '2026-12-04'),
      ('T-2', 'Architekturentwurf', 'erledigt', 5, 'M1', 'ben', '2026-12-10'),
      ('T-3', 'Datenmodell', 'in_arbeit', 3, 'M1', 'ben', '2026-12-16'),
      ('T-4', 'API-Prototyp', 'offen', 8, 'M2', 'carla', '2027-01-15'),
      ('T-5', 'UI-Prototyp', 'offen', 5, 'M2', 'anna', '2027-01-22'),
      ('T-6', 'Lasttest', 'offen', 5, 'M3', 'carla', '2027-03-10'),
      ('T-7', 'Schulung', 'offen', 2, 'M3', 'anna', '2027-03-20');

    INSERT INTO worklogs (ticket_id, person, hours, day) VALUES
      ('T-1', 'anna', 24, '2026-12-03'),
      ('T-2', 'ben', 40, '2026-12-09'),
      ('T-3', 'ben', 12, '2026-12-10');

    INSERT INTO budget (id, total_eur, rate_eur) VALUES ('B1', 60000, 100);

    INSERT INTO resources (id, person, capacity_h_week) VALUES
      ('R-anna', 'anna', 20),
      ('R-ben', 'ben', 40),
      ('R-carla', 'carla', 10);

    INSERT INTO risks (id, title, probability, impact) VALUES
      ('RI-1', 'Schlüsselperson fällt aus', 'mittel', 'hoch'),
      ('RI-2', 'Lizenzkosten steigen', 'niedrig', 'mittel');
  `);
  db.close();
}
```

`usecases/projektstatus/functions.ts`:

```ts
import type { EvalInput, Json } from '../../src/spi/types.ts';

interface Worklog {
  hours: number;
}

interface Budget {
  total_eur: number;
  rate_eur: number;
}

export function budgetentwicklung(input: EvalInput): Json {
  const worklogs = input.deps.worklogs as unknown as Worklog[];
  const budget = (input.deps.budget as unknown as Budget[])[0];
  if (!budget) throw new Error('Kein Budget hinterlegt');
  const stunden = worklogs.reduce((sum, worklog) => sum + worklog.hours, 0);
  const verbraucht_eur = stunden * budget.rate_eur;
  const anteil = Math.round((verbraucht_eur / budget.total_eur) * 1000) / 1000;
  const ampel = anteil < 0.8 ? 'gruen' : anteil < 1 ? 'gelb' : 'rot';
  return { stunden, verbraucht_eur, anteil, ampel };
}
```

`usecases/projektstatus/schemas.ts`:

```ts
import { z } from 'zod';

const stufe = z.enum(['niedrig', 'mittel', 'hoch']);
const thema = z.enum(['termin', 'ressourcen', 'budget', 'risiko']);

export const terminrisiko = z.object({
  stufe,
  kritische_meilensteine: z.array(z.string()),
  begruendung: z.string(),
});

export const ressourcen = z.object({
  stufe,
  personen: z.array(z.string()),
  auslastung: z.array(z.object({ person: z.string(), wochen: z.number() })),
});

export const empfehlungen = z.object({
  themen: z.array(thema),
  empfehlungen: z.array(z.object({ thema, prioritaet: stufe, text: z.string() })),
});

export const summary = z.object({
  ampel: z.enum(['gruen', 'gelb', 'rot']),
  text: z.string(),
});
```

`usecases/projektstatus/fake.ts`:

```ts
import type { FakeFixture } from '../../src/llm/fake.ts';

interface Milestone {
  id: string;
  due: string;
}

interface Ticket {
  id: string;
  status: string;
  due: string;
  milestone_id: string;
}

interface Load {
  person: string;
  capacity_h_week: number;
  offene_stunden: number;
}

interface Risk {
  title: string;
  probability: string;
  impact: string;
}

function stufeFor(count: number): 'niedrig' | 'mittel' | 'hoch' {
  return count === 0 ? 'niedrig' : count === 1 ? 'mittel' : 'hoch';
}

// Bildet die Regeln der Prompts deterministisch nach, damit Tests und Nachweis reproduzierbar sind.
export const fixtures: Record<string, FakeFixture> = {
  terminrisiko(input) {
    const milestones = input.deps.milestones as unknown as Milestone[];
    const tickets = input.deps.tickets as unknown as Ticket[];
    const today = input.now.toISOString().slice(0, 10);
    const causes = new Map<string, string[]>();
    for (const milestone of milestones) {
      const late = tickets.filter(
        (ticket) => ticket.milestone_id === milestone.id && ticket.status !== 'erledigt' && (ticket.due > milestone.due || milestone.due < today),
      );
      if (late.length > 0) causes.set(milestone.id, late.map((ticket) => ticket.id));
    }
    const kritische = [...causes.keys()].sort();
    return {
      result: {
        stufe: stufeFor(kritische.length),
        kritische_meilensteine: kritische,
        begruendung: kritische.length === 0 ? 'Alle Meilensteine im Plan.' : `Kritisch: ${kritische.join(', ')}`,
      },
      refs: [...causes.values()].flat().sort().map((id) => ({ source: 'pm', table: 'tickets', id })),
    };
  },

  ressourcen(input) {
    const rows = (input.deps.prev as unknown as { rows: Load[] }).rows;
    const auslastung = rows.map((row) => ({ person: row.person, wochen: Math.round((row.offene_stunden / row.capacity_h_week) * 10) / 10 }));
    const personen = auslastung.filter((entry) => entry.wochen > 4).map((entry) => entry.person).sort();
    return { result: { stufe: stufeFor(personen.length), personen, auslastung } };
  },

  empfehlungen(input) {
    const gesamt = input.insights.gesamtrisiko as unknown as { stufe: string };
    const termin = input.insights.terminrisiko as unknown as { stufe: string; kritische_meilensteine: string[] };
    const ressourcen = input.insights.ressourcenengpaesse as unknown as { stufe: string; personen: string[] };
    const risks = input.deps.risks as unknown as Risk[];
    const prioritaet = gesamt.stufe === 'hoch' ? 'hoch' : 'mittel';
    const empfehlungen: { thema: string; prioritaet: string; text: string }[] = [];
    if (termin.stufe !== 'niedrig') {
      empfehlungen.push({ thema: 'termin', prioritaet, text: `Meilensteine ${termin.kritische_meilensteine.join(', ')} neu planen` });
    }
    if (ressourcen.stufe !== 'niedrig') {
      empfehlungen.push({ thema: 'ressourcen', prioritaet, text: `Entlastung für ${ressourcen.personen.join(', ')} schaffen` });
    }
    for (const risk of risks) {
      if (risk.impact === 'hoch' && risk.probability !== 'niedrig') {
        empfehlungen.push({ thema: 'risiko', prioritaet, text: `Maßnahme zu „${risk.title}" festlegen` });
      }
    }
    const themen = [...new Set(empfehlungen.map((entry) => entry.thema))].sort();
    return { result: { themen, empfehlungen } };
  },

  summary(input) {
    const gesamt = input.insights.gesamtrisiko as unknown as { stufe: string };
    const fortschritt = input.insights.fortschritt as unknown as { prozent: number };
    const empfehlungen = input.insights.empfehlungen as unknown as { themen: string[] };
    const ampel = gesamt.stufe === 'hoch' ? 'rot' : gesamt.stufe === 'mittel' ? 'gelb' : 'gruen';
    return {
      result: {
        ampel,
        text: `Fortschritt ${fortschritt.prozent} %, Gesamtrisiko ${gesamt.stufe}. Handlungsfelder: ${empfehlungen.themen.join(', ') || 'keine'}.`,
      },
    };
  },
};
```

- [ ] **Step 4: Sicht, Abfrage und Prompts schreiben**

`usecases/projektstatus/queries/fortschritt.sql`:

```sql
SELECT COUNT(*) AS gesamt,
       SUM(CASE WHEN status = 'erledigt' THEN 1 ELSE 0 END) AS erledigt,
       ROUND(100.0 * SUM(CASE WHEN status = 'erledigt' THEN estimate ELSE 0 END) / SUM(estimate), 1) AS prozent
FROM tickets
```

`usecases/projektstatus/prompts/terminrisiko.md`:

```markdown
Du bewertest das Terminrisiko eines Softwareprojekts zum Stichtag {{now}}.

Meilensteine:
{{deps.milestones}}

Tickets mit Status, Fälligkeit und Meilenstein:
{{deps.tickets}}

Projektfortschritt:
{{insights.fortschritt}}

Ein Meilenstein ist kritisch, wenn ein nicht erledigtes Ticket erst nach dem Meilenstein fällig ist oder wenn der Meilenstein überschritten ist und noch nicht erledigte Tickets hat.
Stufe: "niedrig" ohne kritischen Meilenstein, "mittel" bei einem, "hoch" ab zwei.
Liste in "kritische_meilensteine" die IDs der kritischen Meilensteine aufsteigend sortiert.
Nenne in "refs" die Tickets, die einen Meilenstein kritisch machen, mit "source": "pm" und "table": "tickets".
```

`usecases/projektstatus/prompts/ressourcen.md`:

```markdown
Du bewertest Ressourcenengpässe eines Softwareprojekts.

Offene Stunden und Wochenkapazität je Person:
{{deps.prev}}

Auslastung in Wochen = offene_stunden / capacity_h_week, auf eine Nachkommastelle gerundet.
Eine Person ist ein Engpass, wenn ihre Auslastung über 4 Wochen liegt.
Liste die Engpass-Personen in "personen" alphabetisch sortiert und alle Personen mit ihrer Auslastung in "auslastung".
Stufe: "niedrig" ohne Engpass, "mittel" bei einem, "hoch" ab zwei.
```

`usecases/projektstatus/prompts/empfehlungen.md`:

```markdown
Du leitest Handlungsempfehlungen für ein Softwareprojekt ab.

Gesamtrisiko:
{{insights.gesamtrisiko}}

Terminrisiko:
{{insights.terminrisiko}}

Ressourcenengpässe:
{{insights.ressourcenengpaesse}}

Dokumentierte Risiken:
{{deps.risks}}

Empfiehl je Handlungsfeld eine Maßnahme:
- "termin", wenn das Terminrisiko nicht "niedrig" ist,
- "ressourcen", wenn die Ressourcenengpässe nicht "niedrig" sind,
- "risiko" für jedes dokumentierte Risiko mit Auswirkung "hoch" und Wahrscheinlichkeit nicht "niedrig".
Priorität "hoch", wenn das Gesamtrisiko "hoch" ist, sonst "mittel".
"themen" enthält die vorkommenden Handlungsfelder alphabetisch sortiert und ohne Wiederholung.
```

`usecases/projektstatus/prompts/summary.md`:

```markdown
Du schreibst die Management Summary eines Projektstatusberichts in zwei bis drei Sätzen.

Gesamtrisiko:
{{insights.gesamtrisiko}}

Handlungsempfehlungen:
{{insights.empfehlungen}}

Fortschritt:
{{insights.fortschritt}}

Ampel: "rot" bei Gesamtrisiko "hoch", "gelb" bei "mittel", sonst "gruen".
Der Text nennt Fortschritt in Prozent, das Gesamtrisiko und die Handlungsfelder.
```

`usecases/projektstatus/view.yaml`:

```yaml
view: projektstatus
version: 1
description: Projektstatusbericht über Tickets, Aufwände, Budget, Meilensteine, Ressourcen und Risiken
modules:
  schemas: schemas.ts
  functions: functions.ts
  fake: fake.ts
sources:
  pm: { provider: sqlite, db: projekt.db }
insights:
  fortschritt:
    evaluator: { type: sql, source: pm, query: queries/fortschritt.sql }
    deps:
      - select: { as: tickets, source: pm, query: "SELECT id, status, estimate FROM tickets" }
    cutoff: { fields: [prozent] }
    compare: { prozent: { number: { tolerance: 0 } } }

  budgetentwicklung:
    evaluator: { type: function, name: budgetentwicklung }
    deps:
      - select: { as: worklogs, source: pm, query: "SELECT id, ticket_id, hours FROM worklogs" }
      - select: { as: budget, source: pm, query: "SELECT total_eur, rate_eur FROM budget" }
    cutoff: { fields: [ampel] }
    compare: { ampel: exact }

  terminrisiko:
    evaluator: { type: llm, prompt: prompts/terminrisiko.md, schema: terminrisiko }
    deps:
      - select: { as: milestones, source: pm, query: "SELECT id, name, due FROM milestones" }
      - select: { as: tickets, source: pm, query: "SELECT id, status, due, milestone_id FROM tickets" }
      - insight: fortschritt
      - time: { granularity: day }
    cutoff: { fields: [stufe, kritische_meilensteine] }
    compare: { stufe: exact, kritische_meilensteine: set }

  ressourcenengpaesse:
    evaluator:
      type: composite
      steps:
        - type: sql
          source: pm
          mode: rows
          query: >-
            SELECT r.person, r.capacity_h_week, COALESCE(SUM(t.estimate), 0) * 8 AS offene_stunden
            FROM resources r LEFT JOIN tickets t ON t.assignee = r.person AND t.status <> 'erledigt'
            GROUP BY r.person, r.capacity_h_week ORDER BY r.person
        - { type: llm, prompt: prompts/ressourcen.md, schema: ressourcen }
    deps:
      - select: { as: resources, source: pm, query: "SELECT person, capacity_h_week FROM resources" }
      - select: { as: tickets, source: pm, query: "SELECT id, status, estimate, assignee FROM tickets" }
    cutoff: { fields: [stufe, personen] }
    compare: { stufe: exact, personen: set }

  gesamtrisiko:
    evaluator:
      type: rules
      rules:
        - match: any
          if:
            - { path: insights.terminrisiko.stufe, op: eq, value: hoch }
            - { path: insights.ressourcenengpaesse.stufe, op: eq, value: hoch }
            - { path: insights.budgetentwicklung.ampel, op: eq, value: rot }
          then: { stufe: hoch }
        - match: any
          if:
            - { path: insights.terminrisiko.stufe, op: eq, value: mittel }
            - { path: insights.ressourcenengpaesse.stufe, op: eq, value: mittel }
            - { path: insights.budgetentwicklung.ampel, op: eq, value: gelb }
          then: { stufe: mittel }
      default: { stufe: niedrig }
    deps:
      - insight: terminrisiko
      - insight: ressourcenengpaesse
      - insight: budgetentwicklung
    compare: { stufe: exact }

  empfehlungen:
    evaluator: { type: llm, prompt: prompts/empfehlungen.md, schema: empfehlungen }
    deps:
      - insight: gesamtrisiko
      - insight: terminrisiko
      - insight: ressourcenengpaesse
      - select: { as: risks, source: pm, query: "SELECT id, title, probability, impact FROM risks" }
    cutoff: { fields: [themen] }
    compare: { themen: set }

  management_summary:
    evaluator: { type: llm, prompt: prompts/summary.md, schema: summary }
    deps:
      - insight: gesamtrisiko
      - insight: empfehlungen
      - insight: fortschritt
    cutoff: { fields: [ampel] }
    compare: { ampel: exact }
```

- [ ] **Step 5: Test und Typprüfung**

Run: `npm run test:one -- test/usecases/projektstatus.test.ts`
Expected: PASS, 4 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add usecases test
git commit -m "AIMV: Anwendungsfall Projektstatus"
```

---

### Task 10: Invalidierung, Auswertung, Engine (AK01–AK03)

**Files:**
- Create: `src/core/invalidation.ts`, `src/core/evaluation.ts`, `src/core/engine.ts`
- Create: `test/helpers/projekt.ts`
- Test: `test/acceptance.test.ts`

- [ ] **Step 1: Testhilfe schreiben**

`test/helpers/projekt.ts`:

```ts
import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import { Engine } from '../../src/core/engine.ts';
import { FakeLlm } from '../../src/llm/fake.ts';
import { fixtures } from '../../usecases/projektstatus/fake.ts';
import { seedProjekt } from '../../usecases/projektstatus/seed.ts';
import { AIMV_ROOT, tmpDir } from './tmp.ts';

export const PROJEKT_VIEW = join(AIMV_ROOT, 'usecases', 'projektstatus', 'view.yaml');
export const STICHTAG = new Date('2026-12-11T09:00:00Z');
export const PM = 'projektstatus.pm';

export interface Projekt {
  engine: Engine;
  fake: FakeLlm;
  dir: string;
  exec(sql: string, ...params: (string | number | null)[]): void;
  reopen(): Promise<Engine>;
  setNow(now: Date): void;
}

export async function openProjekt(t: TestContext, options: { dir?: string; view?: string } = {}): Promise<Projekt> {
  const dir = options.dir ?? tmpDir(t);
  const dataFile = join(dir, 'projekt.db');
  if (!existsSync(dataFile)) seedProjekt(dataFile);
  let now = STICHTAG;
  const fake = new FakeLlm();
  fake.register(fixtures);
  const open = () =>
    Engine.open({
      views: [options.view ?? PROJEKT_VIEW],
      storePath: join(dir, 'store.db'),
      dataDir: dir,
      llm: { fake },
      defaultLlm: 'fake',
      clock: () => now,
    });
  const db = new DatabaseSync(dataFile);
  const projekt: Projekt = {
    engine: await open(),
    fake,
    dir,
    exec(sql, ...params) {
      db.prepare(sql).run(...params);
    },
    async reopen() {
      projekt.engine.close();
      projekt.engine = await open();
      return projekt.engine;
    },
    setNow(value) {
      now = value;
    },
  };
  t.after(() => {
    projekt.engine.close();
    db.close();
  });
  return projekt;
}

/** Kopiert einen Anwendungsfall, damit ein Test seine Definition ändern kann. */
export function copyUsecase(t: TestContext, name: string): { dir: string; view: string } {
  const dir = tmpDir(t);
  cpSync(join(AIMV_ROOT, 'usecases', name), join(dir, name), { recursive: true });
  return { dir, view: join(dir, name, 'view.yaml') };
}
```

- [ ] **Step 2: Failing test schreiben**

`test/acceptance.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openProjekt, PM } from './helpers/projekt.ts';

const ALLE = ['fortschritt', 'budgetentwicklung', 'terminrisiko', 'ressourcenengpaesse', 'gesamtrisiko', 'empfehlungen', 'management_summary'];

function result(projekt: { engine: { getInsight(view: string, name: string): { result: unknown } } }, name: string): unknown {
  return projekt.engine.getInsight('projektstatus', name).result;
}

test('AK01: Sicht wird deklarativ definiert und initial vollständig berechnet', async (t) => {
  const projekt = await openProjekt(t);
  const run = await projekt.engine.refresh();
  const view = projekt.engine.getView('projektstatus');
  assert.deepEqual(view.insights.map((insight) => insight.name), ALLE);
  assert.ok(view.insights.every((insight) => insight.state === 'VALID' && insight.current));
  assert.equal(run.evaluations, 7);
  assert.equal(run.llmCalls, 4);
  assert.deepEqual(result(projekt, 'fortschritt'), { gesamt: 7, erledigt: 2, prozent: 25.8 });
  assert.deepEqual(result(projekt, 'budgetentwicklung'), { stunden: 76, verbraucht_eur: 7600, anteil: 0.127, ampel: 'gruen' });
  assert.deepEqual(result(projekt, 'terminrisiko'), { stufe: 'niedrig', kritische_meilensteine: [], begruendung: 'Alle Meilensteine im Plan.' });
  assert.deepEqual((result(projekt, 'ressourcenengpaesse') as { personen: string[] }).personen, ['carla']);
  assert.deepEqual(result(projekt, 'gesamtrisiko'), { stufe: 'mittel' });
  assert.deepEqual((result(projekt, 'empfehlungen') as { themen: string[] }).themen, ['ressourcen', 'risiko']);
  assert.equal((result(projekt, 'management_summary') as { ampel: string }).ampel, 'gelb');
});

test('AK02: Erkenntnisse überstehen einen Neustart', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  const before = projekt.engine.getView('projektstatus');
  await projekt.reopen();
  const after = projekt.engine.getView('projektstatus');
  assert.deepEqual(after, before);
  const run = await projekt.engine.refresh();
  assert.equal(run.evaluations, 0);
  assert.equal(run.llmCalls, 0);
});

test('AK03: unveränderte relevante Eingaben lösen keinen KI-Aufruf aus', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();

  const nothing = await projekt.engine.refresh();
  assert.deepEqual(nothing.outcomes, {});

  projekt.exec("UPDATE tickets SET comment = 'Rückfrage beim Fachbereich' WHERE id = 'T-4'");
  const marked = projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-4'] });
  assert.ok(marked.includes('projektstatus/terminrisiko'));
  const run = await projekt.engine.refresh();
  assert.equal(run.llmCalls, 0);
  assert.equal(run.evaluations, 0);
  assert.ok(Object.values(run.outcomes).every((outcome) => outcome === 'skipped'));
  assert.match(projekt.engine.log('projektstatus', 'terminrisiko').at(-1)?.reason ?? '', /Eingaben unverändert/);
});

test('Robustheit: ein mehrfach zugestelltes Ereignis wird nur einmal verarbeitet', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  assert.ok(projekt.engine.notifyChange({ source: PM, tables: ['tickets'], eventId: 'evt-1' }).length > 0);
  assert.deepEqual(projekt.engine.notifyChange({ source: PM, tables: ['tickets'], eventId: 'evt-1' }), []);
});
```

- [ ] **Step 3: Test ausführen, er schlägt fehl**

Run: `npm run test:one -- test/acceptance.test.ts`
Expected: FAIL mit `Cannot find module …/src/core/engine.ts`.

- [ ] **Step 4: Invalidierung implementieren**

`src/core/invalidation.ts`:

```ts
import { dynamicTarget } from './inputs.ts';
import type { Registry } from './registry.ts';
import type { InsightStore } from './store.ts';

export interface ResolvedHint {
  identity: string;
  tables?: string[];
  ids?: string[];
}

export class Invalidation {
  readonly #registry: Registry;
  readonly #store: InsightStore;
  readonly #clock: () => Date;

  constructor(registry: Registry, store: InsightStore, clock: () => Date) {
    this.#registry = registry;
    this.#store = store;
    this.#clock = clock;
  }

  candidates(hint: ResolvedHint): Map<string, string> {
    const reasons = new Map<string, string>();
    const hintTables = hint.tables;
    for (const definition of this.#registry.insights.values()) {
      for (const dep of definition.deps) {
        if (dep.kind !== 'select' || dep.provider.identity !== hint.identity || reasons.has(definition.key)) continue;
        if (dep.tables.length === 0) {
          reasons.set(definition.key, `Änderung an Quelle ${dep.source} (Tabellen der Abfrage unbekannt)`);
          continue;
        }
        const hit = hintTables ? dep.tables.filter((table) => hintTables.includes(table)) : dep.tables;
        if (hit.length > 0) reasons.set(definition.key, `Änderung an ${hit.join(', ')}`);
      }
    }
    for (const match of this.#dynamicMatches(hint)) {
      if (!reasons.has(match.key)) reasons.set(match.key, `dynamische Abhängigkeit ${match.target.split('|').slice(1).join(':')} geändert`);
    }
    return reasons;
  }

  /** Markiert die Erkenntnisse und alle transitiven Nachfolger als STALE. */
  invalidate(reasons: ReadonlyMap<string, string>): string[] {
    const marked = new Map(reasons);
    const origin = [...reasons.keys()].join(', ');
    for (const key of this.#registry.graph.descendants(reasons.keys())) {
      if (!marked.has(key)) marked.set(key, `Vorgänger nicht aktuell (${origin})`);
    }
    for (const [key, reason] of marked) this.#mark(key, reason);
    return [...marked.keys()];
  }

  markDependents(key: string): void {
    for (const dependent of this.#registry.graph.dependentsOf(key)) {
      if (this.#store.get(dependent)?.state === 'VALID') this.#mark(dependent, `Vorgänger ${key} geändert`);
    }
  }

  #dynamicMatches(hint: ResolvedHint): { key: string; target: string }[] {
    if (!hint.tables) return this.#store.keysByDynamicTarget(`${hint.identity}|`, 'prefix');
    return hint.tables.flatMap((table) =>
      hint.ids
        ? hint.ids.flatMap((id) => this.#store.keysByDynamicTarget(dynamicTarget(hint.identity, table, id), 'exact'))
        : this.#store.keysByDynamicTarget(`${hint.identity}|${table}|`, 'prefix'),
    );
  }

  // FAILED bleibt sichtbar, bis eine Auswertung gelingt; eine Auswertung steht ohnehin an.
  #mark(key: string, reason: string): void {
    if (this.#store.get(key)?.state !== 'FAILED') this.#store.setState(key, 'STALE');
    this.#store.log(key, 'invalidated', reason, this.#clock().toISOString());
  }
}
```

- [ ] **Step 5: Auswertung implementieren**

`src/core/evaluation.ts`:

```ts
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { EvaluationError, type EvalOutput, type Usage } from '../spi/types.ts';
import { mapLimit } from './concurrency.ts';
import { fingerprint, pick } from './fingerprint.ts';
import { changedTargets, collectInputs, dynamicTarget, rowFingerprint, sameFingerprints } from './inputs.ts';
import type { Invalidation } from './invalidation.ts';
import { summarize, type MetricSummary } from './metrics.ts';
import type { InsightDefinition, Registry } from './registry.ts';
import type { DepRecord, InsightRecord, InsightStore, Outcome, RunKind } from './store.ts';

export interface RunOptions {
  /** Alle Erkenntnisse ohne Fingerprint-Vergleich neu berechnen. */
  full?: boolean;
  /** Nur diese Erkenntnisse und ihre nicht aktuellen Vorgänger. */
  keys?: string[];
  /** Diese Erkenntnisse ohne Fingerprint-Vergleich neu berechnen. */
  force?: string[];
}

export interface RunSummary extends MetricSummary {
  runId: string;
  runKind: RunKind;
  outcomes: Record<string, Outcome>;
}

// Verworfene Ergebnisse werden in weiteren Runden neu berechnet; die Grenze verhindert Endlosschleifen bei Dauerlast.
const MAX_ROUNDS = 3;

export class EvaluationEngine {
  readonly #registry: Registry;
  readonly #store: InsightStore;
  readonly #invalidation: Invalidation;
  readonly #clock: () => Date;
  readonly #concurrency: number;
  readonly #inflight = new Map<string, Promise<Outcome>>();

  constructor(registry: Registry, store: InsightStore, invalidation: Invalidation, clock: () => Date, concurrency: number) {
    this.#registry = registry;
    this.#store = store;
    this.#invalidation = invalidation;
    this.#clock = clock;
    this.#concurrency = concurrency;
  }

  async run(options: RunOptions = {}): Promise<RunSummary> {
    const runId = randomUUID();
    const runKind: RunKind = options.full ? 'full' : 'incremental';
    const graph = this.#registry.graph;
    const scope = options.keys ? new Set([...options.keys, ...graph.ancestors(options.keys)]) : new Set(graph.keys);
    const forced = new Set(options.full ? scope : (options.force ?? []));
    const outcomes: Record<string, Outcome> = {};
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const discarded: string[] = [];
      for (const level of graph.levels) {
        const todo = level.filter((key) => scope.has(key) && (forced.has(key) || this.#needsWork(key)));
        await mapLimit(todo, this.#concurrency, async (key) => {
          const outcome = await this.#evaluateOnce(key, runId, runKind, forced.has(key));
          outcomes[key] = outcome;
          if (outcome === 'discarded') discarded.push(key);
          else forced.delete(key);
        });
      }
      if (discarded.length === 0) break;
    }
    return { runId, runKind, outcomes, ...summarize(this.#store.metrics({ runId })) };
  }

  #needsWork(key: string): boolean {
    const record = this.#store.get(key);
    return !record || record.state !== 'VALID';
  }

  #evaluateOnce(key: string, runId: string, runKind: RunKind, force: boolean): Promise<Outcome> {
    const running = this.#inflight.get(key);
    if (running) return running;
    const promise = this.#evaluate(key, runId, runKind, force).finally(() => this.#inflight.delete(key));
    this.#inflight.set(key, promise);
    return promise;
  }

  async #evaluate(key: string, runId: string, runKind: RunKind, force: boolean): Promise<Outcome> {
    const definition = this.#registry.insight(key);
    const started = performance.now();
    const finish = (outcome: Outcome, reason: string, usage: readonly Usage[] = []): Outcome => {
      const at = this.#clock().toISOString();
      this.#store.log(key, outcome, reason, at);
      this.#store.addMetric({
        at,
        runId,
        runKind,
        view: definition.view,
        insightKey: key,
        outcome,
        reason,
        llmCalls: usage.length,
        tokensIn: total(usage, 'tokensIn'),
        tokensOut: total(usage, 'tokensOut'),
        costUsd: total(usage, 'costUsd'),
        durationMs: performance.now() - started,
        provider: usage[0]?.provider ?? null,
        model: usage[0]?.model ?? null,
      });
      return outcome;
    };

    const blocker = definition.deps.find((dep) => dep.kind === 'insight' && this.#store.get(dep.key)?.state !== 'VALID');
    if (blocker?.kind === 'insight') return finish('blocked', `Vorgänger ${blocker.key} ist nicht aktuell`);

    const record = this.#store.get(key);
    if (!record) throw new Error(`Erkenntnis ${key} fehlt im Store`);
    const before = collectInputs(definition, this.#store, this.#clock());
    const reason = this.#reasonToEvaluate(definition, record, before.fps, force);
    if (reason === undefined) {
      this.#store.setState(key, 'VALID');
      return finish('skipped', 'Eingaben unverändert');
    }

    this.#store.setState(key, 'EVALUATING');
    let output: EvalOutput;
    try {
      output = await definition.evaluator.evaluate(before.input);
    } catch (error) {
      this.#store.fail(key, message(error));
      return finish('failed', `${reason}; Fehler: ${message(error)}`, error instanceof EvaluationError ? error.usage : []);
    }
    const usage = output.usage ?? [];

    // Ab hier synchron bis zum Schreiben: Kein anderer Lauf kann zwischen Prüfung und Veröffentlichung Eingaben ändern.
    const after = collectInputs(definition, this.#store, this.#clock());
    if (!sameFingerprints(before.fps, after.fps)) {
      this.#store.setState(key, 'STALE');
      return finish('discarded', `Eingaben während der Auswertung geändert: ${changedTargets(before.fps, after.fps).join(', ')}`, usage);
    }
    const cutoffHash = fingerprint(pick(output.result, definition.cutoffFields));
    this.#store.publish(
      key,
      {
        definitionFp: definition.definitionFp,
        result: output.result,
        text: output.text ?? null,
        rationale: output.rationale ?? null,
        cutoffHash,
        labels: [],
        evaluatedAt: before.input.now.toISOString(),
      },
      [...before.fps, ...this.#dynamicDeps(definition, output)],
    );
    if (cutoffHash === record.cutoffHash) return finish('cutoff', `${reason}; relevantes Ergebnis unverändert`, usage);
    this.#invalidation.markDependents(key);
    return finish('evaluated', reason, usage);
  }

  #reasonToEvaluate(definition: InsightDefinition, record: InsightRecord, current: readonly DepRecord[], force: boolean): string | undefined {
    if (force) return 'Neuberechnung angefordert';
    if (record.evaluatedAt === null) return 'erste Auswertung';
    if (record.definitionFp !== definition.definitionFp) return 'Definition geändert';
    const stored = this.#store.deps(record.key);
    const changed = changedTargets(stored.filter((dep) => dep.kind !== 'dynamic'), current);
    const dynamicChanged = stored
      .filter((dep) => dep.kind === 'dynamic' && this.#currentDynamicFingerprint(dep.target) !== dep.fingerprint)
      .map((dep) => `dynamisch ${dep.target.split('|').slice(1).join(':')}`);
    const all = [...changed, ...dynamicChanged];
    return all.length > 0 ? `Eingaben geändert: ${all.join(', ')}` : undefined;
  }

  #currentDynamicFingerprint(target: string): string {
    const [identity, table, id] = target.split('|');
    if (identity === undefined || table === undefined || id === undefined) return 'missing';
    const provider = this.#registry.providerByIdentity(identity);
    if (!provider) return 'missing';
    try {
      return rowFingerprint(provider.rowById(table, id));
    } catch {
      return 'missing';
    }
  }

  // Dynamische Abhängigkeiten ergänzen die statischen nur; Referenzen auf unbekannte Quellen oder Tabellen werden ignoriert.
  #dynamicDeps(definition: InsightDefinition, output: EvalOutput): DepRecord[] {
    const sources = this.#registry.view(definition.view).sources;
    const deps = new Map<string, DepRecord>();
    for (const ref of output.refs ?? []) {
      const provider = sources[ref.source];
      if (!provider) continue;
      try {
        const target = dynamicTarget(provider.identity, ref.table, ref.id);
        deps.set(target, { kind: 'dynamic', target, fingerprint: rowFingerprint(provider.rowById(ref.table, ref.id)) });
      } catch {
        continue;
      }
    }
    return [...deps.values()];
  }
}

function total(usage: readonly Usage[], field: 'tokensIn' | 'tokensOut' | 'costUsd'): number {
  return usage.reduce((sum, entry) => sum + entry[field], 0);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
```

- [ ] **Step 6: Engine implementieren**

`src/core/engine.ts`:

```ts
import { defaultEvaluatorFactories } from '../evaluators/index.ts';
import { defaultProviderFactories } from '../providers/index.ts';
import type { ChangeHint, EvaluatorFactory, InsightState, Json, LlmProvider, ProviderFactory } from '../spi/types.ts';
import { EvaluationEngine, type RunOptions, type RunSummary } from './evaluation.ts';
import { timeBucket } from './inputs.ts';
import { Invalidation } from './invalidation.ts';
import { summarize, type MetricSummary } from './metrics.ts';
import { Registry } from './registry.ts';
import { InsightStore, type DepRecord, type InsightRecord, type LogEntry, type MetricFilter, type MetricRecord } from './store.ts';

export interface EngineOptions {
  views: string[];
  storePath: string;
  dataDir: string;
  llm?: Record<string, LlmProvider>;
  defaultLlm?: string;
  clock?: () => Date;
  concurrency?: number;
  providerFactories?: Record<string, ProviderFactory>;
  evaluatorFactories?: Record<string, EvaluatorFactory>;
}

export interface InsightView {
  key: string;
  view: string;
  name: string;
  state: InsightState;
  /** Nur VALID gilt als aktuell; bei FAILED und STALE ist `result` das letzte erfolgreiche Ergebnis. */
  current: boolean;
  result: Json | null;
  text: string | null;
  rationale: string | null;
  evaluatedAt: string | null;
  error: string | null;
}

export interface ViewResult {
  view: string;
  description: string;
  insights: InsightView[];
}

export class Engine {
  readonly registry: Registry;
  readonly #store: InsightStore;
  readonly #invalidation: Invalidation;
  readonly #evaluation: EvaluationEngine;
  readonly #clock: () => Date;
  #closed = false;

  constructor(registry: Registry, store: InsightStore, clock: () => Date, concurrency: number) {
    this.registry = registry;
    this.#store = store;
    this.#clock = clock;
    this.#invalidation = new Invalidation(registry, store, clock);
    this.#evaluation = new EvaluationEngine(registry, store, this.#invalidation, clock, concurrency);
  }

  static async open(options: EngineOptions): Promise<Engine> {
    const registry = await Registry.load(options.views, {
      dataDir: options.dataDir,
      llm: options.llm ?? {},
      defaultLlm: options.defaultLlm ?? 'fake',
      providerFactories: { ...defaultProviderFactories, ...options.providerFactories },
      evaluatorFactories: { ...defaultEvaluatorFactories, ...options.evaluatorFactories },
    });
    const engine = new Engine(registry, new InsightStore(options.storePath), options.clock ?? (() => new Date()), options.concurrency ?? 4);
    engine.#reconcile();
    return engine;
  }

  refresh(options?: RunOptions): Promise<RunSummary> {
    return this.#evaluation.run(options);
  }

  recompute(view: string, name: string): Promise<RunSummary> {
    const key = this.registry.keyOf(view, name);
    return this.#evaluation.run({ keys: [key], force: [key] });
  }

  notifyChange(hint: ChangeHint): string[] {
    if (hint.eventId !== undefined && !this.#store.markHintSeen(hint.eventId, this.#clock().toISOString())) return [];
    const identity = this.#resolveSource(hint.source);
    const candidates = this.#invalidation.candidates({ identity, tables: hint.tables, ids: hint.ids?.map(String) });
    return candidates.size > 0 ? this.#invalidation.invalidate(candidates) : [];
  }

  invalidate(view: string, name: string, reason = 'explizit angefordert'): string[] {
    return this.#invalidation.invalidate(new Map([[this.registry.keyOf(view, name), reason]]));
  }

  checkTime(): string[] {
    const now = this.#clock();
    const changed = new Map<string, string>();
    for (const definition of this.registry.insights.values()) {
      const time = definition.deps.find((dep) => dep.kind === 'time');
      if (time?.kind !== 'time') continue;
      const stored = this.#store.deps(definition.key).find((dep) => dep.kind === 'time');
      const bucket = timeBucket(now, time.granularity);
      if (stored && stored.fingerprint !== bucket) changed.set(definition.key, `Zeitraum ${stored.fingerprint} → ${bucket}`);
    }
    return changed.size > 0 ? this.#invalidation.invalidate(changed) : [];
  }

  getInsight(view: string, name: string): InsightView {
    const key = this.registry.keyOf(view, name);
    const record = this.#store.get(key);
    if (!record) throw new Error(`Erkenntnis ${key} fehlt im Store`);
    return toInsightView(view, name, record);
  }

  getView(view: string): ViewResult {
    const definition = this.registry.view(view);
    return {
      view,
      description: definition.description,
      insights: definition.members.map((member) => this.getInsight(view, member.name)),
    };
  }

  dependencies(view: string, name: string): DepRecord[] {
    return this.#store.deps(this.registry.keyOf(view, name));
  }

  log(view: string, name: string): LogEntry[] {
    return this.#store.logOf(this.registry.keyOf(view, name));
  }

  metrics(filter: MetricFilter = {}): MetricSummary {
    return summarize(this.#store.metrics(filter));
  }

  metricRecords(filter: MetricFilter = {}): MetricRecord[] {
    return this.#store.metrics(filter);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#store.close();
    this.registry.close();
  }

  #reconcile(): void {
    const changed = new Map<string, string>();
    for (const definition of this.registry.insights.values()) {
      const record = this.#store.ensure(definition.key, definition.view, definition.name, definition.definitionFp);
      if (record.state === 'EVALUATING') changed.set(definition.key, 'Neustart während der Auswertung');
      else if (record.evaluatedAt !== null && record.definitionFp !== definition.definitionFp) changed.set(definition.key, 'Definition geändert');
    }
    for (const view of this.registry.views.values()) this.#store.setViewMembers(view.name, view.members);
    if (changed.size > 0) this.#invalidation.invalidate(changed);
  }

  #resolveSource(source: string): string {
    if (this.registry.providerByIdentity(source)) return source;
    const dot = source.indexOf('.');
    if (dot > 0) {
      const provider = this.registry.views.get(source.slice(0, dot))?.sources[source.slice(dot + 1)];
      if (provider) return provider.identity;
    }
    throw new Error(`Unbekannte Quelle ${source}`);
  }
}

function toInsightView(view: string, name: string, record: InsightRecord): InsightView {
  return {
    key: record.key,
    view,
    name,
    state: record.state,
    current: record.state === 'VALID',
    result: record.result,
    text: record.text,
    rationale: record.rationale,
    evaluatedAt: record.evaluatedAt,
    error: record.error,
  };
}
```

- [ ] **Step 7: Test und Typprüfung**

Run: `npm run test:one -- test/acceptance.test.ts`
Expected: PASS, 4 Tests.

Falls AK01 bei `llmCalls` 4 scheitert: `fake.requests.map(r => r.promptId)` ausgeben; erwartet sind genau `terminrisiko`, `ressourcen`, `empfehlungen`, `summary`.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 8: Commit**

```bash
git add src test
git commit -m "AIMV: Invalidierung, Auswertung und Engine"
```

---

### Task 11: Akzeptanztests AK04–AK09

**Files:**
- Modify: `test/acceptance.test.ts` (Tests anhängen)

Die Szenarien bauen auf den Seed-Daten auf (Stichtag 2026-12-11). Erwartete Werte sind in den Kommentaren der Tests nicht wiederholt; sie folgen aus `usecases/projektstatus/fake.ts` und `functions.ts`.

- [ ] **Step 1: Tests anhängen**

Am Ende von `test/acceptance.test.ts` anfügen:

```ts
test('AK04: eine Änderung an genau einer Erkenntnis berechnet unabhängige nicht neu', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("UPDATE worklogs SET hours = 16 WHERE ticket_id = 'T-3'");
  projekt.engine.notifyChange({ source: PM, tables: ['worklogs'] });
  const run = await projekt.engine.refresh();
  assert.deepEqual(run.outcomes, {
    'projektstatus/budgetentwicklung': 'cutoff',
    'projektstatus/gesamtrisiko': 'skipped',
    'projektstatus/empfehlungen': 'skipped',
    'projektstatus/management_summary': 'skipped',
  });
  assert.equal(run.llmCalls, 0);
  assert.equal((result(projekt, 'budgetentwicklung') as { stunden: number }).stunden, 80);
});

test('AK05 und AK07: eine Änderung invalidiert mehrere Erkenntnisse, unveränderte Ergebnisse stoppen die Propagierung', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("UPDATE tickets SET status = 'erledigt' WHERE id = 'T-3'");
  const marked = projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-3'] });
  for (const name of ['fortschritt', 'terminrisiko', 'ressourcenengpaesse']) assert.ok(marked.includes(`projektstatus/${name}`), name);
  const run = await projekt.engine.refresh();
  assert.deepEqual(run.outcomes, {
    'projektstatus/fortschritt': 'evaluated',
    'projektstatus/terminrisiko': 'cutoff',
    'projektstatus/ressourcenengpaesse': 'cutoff',
    'projektstatus/gesamtrisiko': 'skipped',
    'projektstatus/empfehlungen': 'skipped',
    'projektstatus/management_summary': 'cutoff',
  });
  assert.equal(run.llmCalls, 3);
  assert.equal((result(projekt, 'fortschritt') as { prozent: number }).prozent, 35.5);
});

test('AK06: transitive Abhängigkeiten werden bis zur Management Summary berücksichtigt', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("UPDATE tickets SET due = '2027-02-15' WHERE id = 'T-5'");
  projekt.exec("UPDATE tickets SET due = '2026-12-20' WHERE id = 'T-3'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-3', 'T-5'] });
  const run = await projekt.engine.refresh();
  assert.equal(run.outcomes['projektstatus/terminrisiko'], 'evaluated');
  assert.equal(run.outcomes['projektstatus/gesamtrisiko'], 'evaluated');
  assert.equal(run.outcomes['projektstatus/empfehlungen'], 'evaluated');
  assert.equal(run.outcomes['projektstatus/management_summary'], 'evaluated');
  assert.equal(run.outcomes['projektstatus/fortschritt'], 'skipped');
  assert.equal(run.outcomes['projektstatus/ressourcenengpaesse'], 'skipped');
  assert.deepEqual((result(projekt, 'terminrisiko') as { kritische_meilensteine: string[] }).kritische_meilensteine, ['M1', 'M2']);
  assert.deepEqual(result(projekt, 'gesamtrisiko'), { stufe: 'hoch' });
  assert.equal((result(projekt, 'management_summary') as { ampel: string }).ampel, 'rot');
});

test('AK08: neue und gelöschte Datenobjekte werden ohne objektbezogene Abhängigkeit erkannt', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  assert.equal(projekt.engine.dependencies('projektstatus', 'terminrisiko').some((dep) => dep.target.endsWith('|T-8')), false);

  projekt.exec(
    "INSERT INTO tickets (id, title, status, estimate, milestone_id, assignee, due) VALUES ('T-8', 'Migration', 'offen', 2, 'M1', 'ben', '2026-12-30')",
  );
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-8'] });
  const added = await projekt.engine.refresh();
  assert.equal(added.outcomes['projektstatus/terminrisiko'], 'evaluated');
  assert.deepEqual((result(projekt, 'terminrisiko') as { kritische_meilensteine: string[] }).kritische_meilensteine, ['M1']);

  projekt.exec("DELETE FROM tickets WHERE id = 'T-8'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-8'] });
  const removed = await projekt.engine.refresh();
  assert.equal(removed.outcomes['projektstatus/terminrisiko'], 'evaluated');
  assert.deepEqual((result(projekt, 'terminrisiko') as { kritische_meilensteine: string[] }).kritische_meilensteine, []);
});

test('AK08: ein Hinweis ohne Tabellen prüft alle Selektionen der Quelle', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("INSERT INTO risks (id, title, probability, impact) VALUES ('RI-3', 'Rechenzentrum fällt aus', 'hoch', 'hoch')");
  projekt.engine.notifyChange({ source: PM });
  const run = await projekt.engine.refresh();
  assert.equal(run.outcomes['projektstatus/empfehlungen'], 'cutoff');
  assert.equal(run.llmCalls, 1);
});

test('AK09: statische und dynamische Abhängigkeiten werden gespeichert und berücksichtigt', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec(
    "INSERT INTO tickets (id, title, status, estimate, milestone_id, assignee, due) VALUES ('T-8', 'Migration', 'offen', 2, 'M1', 'ben', '2026-12-30')",
  );
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-8'] });
  await projekt.engine.refresh();

  const deps = projekt.engine.dependencies('projektstatus', 'terminrisiko');
  assert.deepEqual(deps.filter((dep) => dep.kind !== 'dynamic').map((dep) => `${dep.kind}:${dep.target}`).sort(), [
    'insight:projektstatus/fortschritt',
    'select:milestones',
    'select:tickets',
    'time:time',
  ]);
  assert.ok(deps.some((dep) => dep.kind === 'dynamic' && dep.target.endsWith('|tickets|T-8')));

  projekt.exec("UPDATE tickets SET comment = 'blockiert' WHERE id = 'T-8'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-8'] });
  const dynamic = await projekt.engine.refresh();
  assert.equal(dynamic.outcomes['projektstatus/terminrisiko'], 'cutoff');
  assert.equal(dynamic.outcomes['projektstatus/fortschritt'], 'skipped');
  assert.equal(dynamic.outcomes['projektstatus/ressourcenengpaesse'], 'skipped');
  assert.match(projekt.engine.log('projektstatus', 'terminrisiko').at(-1)?.reason ?? '', /dynamisch tickets:T-8/);

  projekt.exec("UPDATE tickets SET comment = 'egal' WHERE id = 'T-7'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-7'] });
  const unrelated = await projekt.engine.refresh();
  assert.equal(unrelated.outcomes['projektstatus/terminrisiko'], 'skipped');
});
```

- [ ] **Step 2: Tests ausführen**

Run: `npm run test:one -- test/acceptance.test.ts`
Expected: PASS, 10 Tests. Die neuen Tests prüfen Verhalten aus Task 10. Schlägt einer fehl, liegt die Ursache in `src/core/evaluation.ts` oder `src/core/invalidation.ts`, nicht in den erwarteten Werten: diese folgen deterministisch aus Seed und Fixtures. `projekt.engine.log(...)` der betroffenen Erkenntnis zeigt Grund und Ausgang jeder Entscheidung.

- [ ] **Step 3: Commit**

```bash
git add test
git commit -m "AIMV: Akzeptanztests AK04 bis AK09"
```

---

### Task 12: Akzeptanztests AK11, AK13–AK16, AK19, AK20 und Zeitabhängigkeit

**Files:**
- Modify: `test/acceptance.test.ts` (Import ergänzen, Tests anhängen)

- [ ] **Step 1: Import ergänzen**

In `test/acceptance.test.ts` die Importe ersetzen durch:

```ts
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Engine } from '../src/core/engine.ts';
import { copyUsecase, openProjekt, PM } from './helpers/projekt.ts';
import { tmpDir } from './helpers/tmp.ts';
```

- [ ] **Step 2: Tests anhängen**

```ts
test('AK11: deterministische und KI-basierte Evaluatoren in einer Sicht', async (t) => {
  const projekt = await openProjekt(t);
  const types = [...projekt.engine.registry.insights.values()].map((definition) => definition.evaluatorType).sort();
  assert.deepEqual(types, ['composite', 'function', 'llm', 'llm', 'llm', 'rules', 'sql']);
  await projekt.engine.refresh();
  assert.ok(projekt.engine.getView('projektstatus').insights.every((insight) => insight.current));
});

test('AK13: fehlgeschlagene KI-Auswertung behält das letzte Ergebnis als nicht aktuell', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  const previous = result(projekt, 'terminrisiko');

  projekt.exec("UPDATE tickets SET status = 'erledigt' WHERE id = 'T-3'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'] });
  projekt.fake.failNext('terminrisiko');
  const failed = await projekt.engine.refresh();
  const termin = projekt.engine.getInsight('projektstatus', 'terminrisiko');
  assert.equal(failed.outcomes['projektstatus/terminrisiko'], 'failed');
  assert.equal(termin.state, 'FAILED');
  assert.equal(termin.current, false);
  assert.deepEqual(termin.result, previous);
  assert.match(termin.error ?? '', /simulierter Fehler/);
  assert.equal(failed.outcomes['projektstatus/gesamtrisiko'], 'blocked');
  assert.equal(projekt.engine.getInsight('projektstatus', 'gesamtrisiko').current, false);
  assert.equal(projekt.engine.getInsight('projektstatus', 'ressourcenengpaesse').state, 'VALID');

  const retried = await projekt.engine.refresh();
  assert.equal(retried.outcomes['projektstatus/terminrisiko'], 'cutoff');
  assert.ok(projekt.engine.getView('projektstatus').insights.every((insight) => insight.current));
});

test('AK13: Schemaverletzung nach Korrekturversuch ergibt FAILED mit erfasstem Verbrauch', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  const previous = result(projekt, 'management_summary');
  projekt.fake.answerRawNext('summary', '{"result": {"ampel": "blau", "text": "x"}}', 'keine Antwort');
  const run = await projekt.engine.recompute('projektstatus', 'management_summary');
  assert.equal(run.outcomes['projektstatus/management_summary'], 'failed');
  assert.equal(run.llmCalls, 2);
  const summary = projekt.engine.getInsight('projektstatus', 'management_summary');
  assert.equal(summary.state, 'FAILED');
  assert.deepEqual(summary.result, previous);
});

test('AK14: Änderung während der Auswertung führt nicht zu einem fälschlich aktuellen Ergebnis', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("UPDATE tickets SET status = 'erledigt' WHERE id = 'T-3'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'] });

  const hold = projekt.fake.hold('terminrisiko');
  const running = projekt.engine.refresh();
  await hold.started;
  projekt.exec("UPDATE tickets SET due = '2027-02-15' WHERE id = 'T-5'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'] });
  hold.release();
  const run = await running;

  const termin = projekt.engine.metricRecords({ runId: run.runId, insightKey: 'projektstatus/terminrisiko' }).map((m) => m.outcome);
  assert.deepEqual(termin, ['discarded', 'evaluated']);
  const insight = projekt.engine.getInsight('projektstatus', 'terminrisiko');
  assert.equal(insight.current, true);
  assert.deepEqual((insight.result as { kritische_meilensteine: string[] }).kritische_meilensteine, ['M2']);
});

test('AK15: zyklische Abhängigkeiten werden verständlich abgewiesen', async (t) => {
  const dir = tmpDir(t);
  const view = join(dir, 'zyklus.yaml');
  writeFileSync(
    view,
    [
      'view: zyklus',
      'insights:',
      '  gesamtrisiko:',
      '    evaluator: { type: rules, rules: [], default: 1 }',
      '    deps: [{ insight: empfehlungen }]',
      '  empfehlungen:',
      '    evaluator: { type: rules, rules: [], default: 2 }',
      '    deps: [{ insight: gesamtrisiko }]',
      '',
    ].join('\n'),
  );
  await assert.rejects(
    Engine.open({ views: [view], storePath: join(dir, 'store.db'), dataDir: dir }),
    /Zyklische Abhängigkeit: zyklus\/gesamtrisiko → zyklus\/empfehlungen → zyklus\/gesamtrisiko/,
  );
});

test('AK16: geänderte Erkenntnisdefinition invalidiert gezielt', async (t) => {
  const copy = copyUsecase(t, 'projektstatus');
  const projekt = await openProjekt(t, copy);
  await projekt.engine.refresh();
  appendFileSync(join(copy.dir, 'projektstatus', 'prompts', 'empfehlungen.md'), '\nFormuliere jede Empfehlung als Imperativ.\n');
  await projekt.reopen();

  const states = Object.fromEntries(projekt.engine.getView('projektstatus').insights.map((insight) => [insight.name, insight.state]));
  assert.deepEqual(states, {
    fortschritt: 'VALID',
    budgetentwicklung: 'VALID',
    terminrisiko: 'VALID',
    ressourcenengpaesse: 'VALID',
    gesamtrisiko: 'VALID',
    empfehlungen: 'STALE',
    management_summary: 'STALE',
  });
  const run = await projekt.engine.refresh();
  assert.deepEqual(run.outcomes, { 'projektstatus/empfehlungen': 'cutoff', 'projektstatus/management_summary': 'skipped' });
  assert.equal(run.llmCalls, 1);
  assert.match(projekt.engine.log('projektstatus', 'empfehlungen').at(-1)?.reason ?? '', /Definition geändert/);
});

test('AK19: vollständige Neuberechnung kann explizit ausgelöst werden', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  const run = await projekt.engine.refresh({ full: true });
  assert.equal(run.runKind, 'full');
  assert.equal(run.evaluations, 7);
  assert.equal(run.llmCalls, 4);
  assert.ok(Object.values(run.outcomes).every((outcome) => outcome === 'cutoff'));
});

test('AK20: KI-Aufrufe, Tokens, Laufzeiten und Kosten werden erfasst', async (t) => {
  const projekt = await openProjekt(t);
  const run = await projekt.engine.refresh();
  assert.equal(run.llmCalls, 4);
  assert.ok(run.tokensIn > 0 && run.tokensOut > 0);
  assert.ok(run.costUsd > 0);
  assert.ok(run.durationMs >= 0);
  const termin = projekt.engine.metricRecords({ runId: run.runId, insightKey: 'projektstatus/terminrisiko' });
  assert.equal(termin.length, 1);
  assert.equal(termin[0]?.provider, 'fake');
  assert.equal(termin[0]?.llmCalls, 1);
  const fortschritt = projekt.engine.metricRecords({ runId: run.runId, insightKey: 'projektstatus/fortschritt' });
  assert.equal(fortschritt[0]?.llmCalls, 0);
  assert.equal(projekt.engine.metrics({ view: 'projektstatus' }).llmCalls, 4);
});

test('F09: zeitabhängige Erkenntnisse werden ohne Datenänderung aktualisiert', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.setNow(new Date('2026-12-19T09:00:00Z'));
  const marked = projekt.engine.checkTime();
  assert.ok(marked.includes('projektstatus/terminrisiko'));
  assert.match(projekt.engine.log('projektstatus', 'terminrisiko').at(-1)?.reason ?? '', /Zeitraum 2026-12-11 → 2026-12-19/);
  const run = await projekt.engine.refresh();
  assert.equal(run.outcomes['projektstatus/terminrisiko'], 'evaluated');
  assert.deepEqual((result(projekt, 'terminrisiko') as { kritische_meilensteine: string[] }).kritische_meilensteine, ['M1']);
});
```

- [ ] **Step 3: Tests ausführen**

Run: `npm run test:one -- test/acceptance.test.ts`
Expected: PASS, 19 Tests.

Hinweise zur Fehlersuche:
- AK14 zeigt `['evaluated']` statt `['discarded', 'evaluated']`: Der zweite `notifyChange` kommt nicht vor `hold.release()` an oder der Abgleich in `#evaluate` liest die Eingaben vor dem Warten. `collectInputs` für `after` muss nach `await definition.evaluator.evaluate(...)` stehen.
- AK16 zeigt `gesamtrisiko` als STALE: Nachfolger werden in die falsche Richtung bestimmt; `invalidate` nutzt `graph.descendants`.

- [ ] **Step 4: Commit**

```bash
git add test
git commit -m "AIMV: Akzeptanztests AK11, AK13 bis AK16, AK19, AK20 und Zeitabhängigkeit"
```

---

### Task 13: README und Gesamtprüfung

**Files:**
- Create: `README.md`

- [ ] **Step 1: README schreiben**

`README.md`:

````markdown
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
````

- [ ] **Step 2: Gesamtprüfung**

Run: `npm test`
Expected: alle Testdateien PASS (fingerprint 6, graph 5, sqlite 4, store 7, basic 6, llm 6, registry 6, inputs 5, projektstatus 4, acceptance 19).

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "AIMV: README zu Plan 1"
```
