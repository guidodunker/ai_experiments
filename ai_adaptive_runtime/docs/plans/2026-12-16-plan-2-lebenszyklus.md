# AKR Plan 2: Lebenszyklus – Implementierungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lebenszyklus der Adaptiven KI-Runtime: neue Spezifikationsversionen mit Kompatibilitätsprüfung und Invalidierung der Pläne, Specification Issues, Probelauf, manuelle Invalidierung, Kostenlimit und Statistik, OpenRouter-Adapter, Demo; Nachweis von AK-07, AK-08, AK-15, AK-17–AK-19, AK-21 und AK-22.

**Architecture:** Design `ai_adaptive_runtime/docs/specs/2026-12-16-akr-design.md`, Abschnitte „Lebenszyklus der Pläne“, „Ausführung“, „Audit und Kosten“, „OpenRouter-Adapter“. Eine neue Version wird erst geprüft (`SpecRegistry.check`), dann entscheidet `migratePlans` je aktivem Plan über Übernahme oder Invalidierung, und `Runtime.loadSpec` aktiviert Version, Planstatus und geschlossene Issues in einer Transaktion. Die KI darf statt eines Plans eine Issue melden; sie sperrt die Operation bis zu einer Version, die Operation oder genannte Regeln ändert. `executePlan` bekommt Probelauf und einen Wächter, der nach `BEGIN IMMEDIATE` prüft, ob Spec-Version und Plan noch aktiv sind.

**Tech Stack:** wie Plan 1: Node 22.14 (`--experimental-strip-types`), TypeScript 7 nur zur Typprüfung, `node:sqlite`, `node:test`, `node:worker_threads`, `zod` 4.6.7, `yaml` 2.6.1, `fetch` für OpenRouter.

**Vorgänger:** Plan 1 (`2026-12-16-plan-1-ausfuehrungskern.md`), umgesetzt bis `6bfcfb2`, 74 Tests grün.

---

## Konventionen

- Alle Befehle laufen im Verzeichnis `C:\workspace\tests\ai_experiments\ai_adaptive_runtime`.
- Branch `main` im Repo `ai_experiments` (ausdrücklicher Wunsch, kein Feature-Branch). Commit-Messages: `AKR: <kurz, deutsch>`, eine Zeile, keine Trailer. Kein Push.
- Relative Importe enden auf `.ts`; reine Typ-Importe mit `import type`. Keine Parameter-Properties, kein `enum`, kein `namespace` (`erasableSyntaxOnly`).
- Code-Bezeichner Englisch, Fehlermeldungen und Ausgaben Deutsch. Kommentare nur für das *Warum*.
- `src/` enthält kein Wissen über die Bestellverwaltung: Die Wörter `OrderManagement`, `CreateOrder`, `Product`, `Customer` kommen dort nicht vor (AK-02 prüft das).
- „Ersetzen“ heißt: genau den angegebenen Text durch den neuen ersetzen. „Anhängen“ heißt: ans Dateiende.
- Einzelne Testdatei: `npm run test:one -- test/plans/migration.test.ts`. Alle Tests: `npm test`. Typprüfung: `npm run typecheck`.

## Dateistruktur

| Datei | Verantwortung |
|---|---|
| `src/spec/compat.ts` | Inkompatible Änderungen zwischen zwei Versionen |
| `src/spec/registry.ts` | `check` (prüfen ohne Speichern), `activate` (in der Transaktion des Aufrufers), `activeVersion` |
| `src/plans/migration.ts` | Entscheidung je Plan: übernehmen oder invalidieren |
| `src/plans/issues.ts` | Specification Issues speichern, finden, schließen |
| `src/plans/dependencies.ts` | zusätzlich Abhängigkeiten einer Issue |
| `src/plans/store.ts` | zusätzlich aktive Pläne einer Version |
| `src/ir/plan.ts` | zusätzlich Issue-Schema und Antwortschema des Planers |
| `src/engine/execute.ts` | Probelauf und Wächter |
| `src/audit/audit.ts` | Probelauf im Audit, Kosten, Statistik |
| `src/planner/planner.ts`, `prompt.ts`, `llm.ts`, `fake.ts` | Issue als Antwort, Variante je Spec-Version |
| `src/planner/openrouter.ts`, `select.ts` | OpenRouter-Adapter, Auswahl des LLM aus der Umgebung |
| `src/runtime.ts` | Lebenszyklus: `loadSpec` mit Migration, `replan`, `invalidate`, `dryRun`, Kostenlimit |
| `src/cli.ts` | `load --replan`, `exec --dry-run`, `invalidate`, `issues`, `stats`, OpenRouter |
| `usecases/order-management/spec-v2.yaml`, `fake.ts`, `demo.ts` | Version 2.0, Fake-Antworten für 2.0, Demo |
| `.env.example`, `README.md`, Design | Konfiguration und Dokumentation |
| `test/acceptance-lifecycle.test.ts`, `test/helpers/order-worker.ts` | Akzeptanztests Plan 2, Worker für AK-22 |

---

### Task 1: Kompatibilitätsprüfung und Aktivierung in fremder Transaktion

**Files:**
- Create: `src/spec/compat.ts`
- Modify: `src/spec/registry.ts`
- Test: `test/spec/compat.test.ts`, `test/spec/registry.test.ts`

- [ ] **Step 1: Failing Tests schreiben**

`test/spec/compat.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { incompatibilities } from '../../src/spec/compat.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const v1 = parseSpec(SPEC_V1);
const next = (from: string, to: string) => parseSpec(SPEC_V1.replace('version: "1.0"', 'version: "1.1"').replace(from, to));

test('neue Entitäten, neue optionale Felder und neue Enum-Werte sind kompatibel', () => {
  assert.deepEqual(incompatibilities(v1, next('  Order:', '  Coupon:\n    code: String\n  Order:')), []);
  assert.deepEqual(incompatibilities(v1, next('    stock: Integer', '    stock: Integer\n    color: String?')), []);
  assert.deepEqual(incompatibilities(v1, next('enum [CREATED, CONFIRMED, CANCELLED]', 'enum [CREATED, CONFIRMED, CANCELLED, SHIPPED]')), []);
  assert.deepEqual(incompatibilities(v1, next('    email: String', '    email: String?')), []);
});

test('entfernte Felder, geänderte Typen und neue Pflichtfelder sind inkompatibel', () => {
  assert.deepEqual(incompatibilities(v1, next('    stock: Integer', '')), ['Product.stock entfernt']);
  assert.deepEqual(incompatibilities(v1, next('    stock: Integer', '    stock: Decimal(2)')), ['Product.stock: Integer → Decimal(2)']);
  assert.deepEqual(incompatibilities(v1, next('    stock: Integer', '    stock: Integer\n    color: String')), ['Product.color ist neu und nicht optional']);
  assert.deepEqual(incompatibilities(v1, next('enum [CREATED, CONFIRMED, CANCELLED]', 'enum [CREATED, CONFIRMED]')), [
    'Order.status: enum [CREATED, CONFIRMED, CANCELLED] → enum [CREATED, CONFIRMED]',
  ]);
});
```

`'  Order:'`, `'    stock: Integer'` und `'    email: String'` treffen beim ersten Vorkommen die Entitätsdefinitionen; `replace` ersetzt nur das erste.

An `test/spec/registry.test.ts` anhängen:

```ts
test('eine inkompatible Version wird abgelehnt und nicht aktiviert', () => {
  const specs = new SpecRegistry(openDatabase(':memory:'));
  specs.load(SPEC_V1);
  assert.throws(
    () => specs.load(SPEC_V1.replace('version: "1.0"', 'version: "1.1"').replace('    stock: Integer', '')),
    /OrderManagement 1\.1 ist nicht kompatibel zu 1\.0[\s\S]*Product\.stock entfernt/,
  );
  assert.equal(specs.activeVersion('OrderManagement'), '1.0');
});

test('check speichert nichts, activate läuft in der Transaktion des Aufrufers', () => {
  const db = openDatabase(':memory:');
  const specs = new SpecRegistry(db);
  const spec = specs.check(SPEC_V1);
  assert.equal(specs.activeVersion('OrderManagement'), undefined);
  inTransaction(db, () => specs.activate(spec));
  assert.equal(specs.activeVersion('OrderManagement'), '1.0');
  assert.throws(() => inTransaction(db, () => {
    specs.activate(specs.check(SPEC_V1.replace('version: "1.0"', 'version: "1.1"')));
    throw new Error('Abbruch');
  }), /Abbruch/);
  assert.equal(specs.activeVersion('OrderManagement'), '1.0');
});
```

In `test/spec/registry.test.ts` den Import ersetzen:

```ts
import { openDatabase } from '../../src/state/db.ts';
```

durch:

```ts
import { inTransaction, openDatabase } from '../../src/state/db.ts';
```

- [ ] **Step 2: Tests laufen lassen**

Run: `npm run test:one -- test/spec/compat.test.ts`
Expected: FAIL, `Cannot find module …/src/spec/compat.ts`.

- [ ] **Step 3: Implementieren**

`src/spec/compat.ts`:

```ts
import { describeType } from './fieldtypes.ts';
import type { FieldDef, FieldType, Spec } from './types.ts';

/** Unterschiede, die gespeicherte Daten ungültig machen würden; der MVP migriert keine Daten. */
export function incompatibilities(previous: Spec, next: Spec): string[] {
  const problems: string[] = [];
  for (const [name, entity] of Object.entries(previous.entities)) {
    const successor = next.entities[name];
    if (!successor) {
      problems.push(`Entität ${name} entfernt`);
      continue;
    }
    if (successor.embedded !== entity.embedded) problems.push(`Entität ${name}: embedded geändert`);
    for (const [field, before] of Object.entries(entity.fields)) {
      const after = successor.fields[field];
      if (!after) problems.push(`${name}.${field} entfernt`);
      else if (!compatibleType(before.type, after.type) || (before.optional && !after.optional)) {
        problems.push(`${name}.${field}: ${describe(before)} → ${describe(after)}`);
      }
    }
    for (const [field, def] of Object.entries(successor.fields)) {
      if (!(field in entity.fields) && !def.optional) problems.push(`${name}.${field} ist neu und nicht optional`);
    }
  }
  return problems;
}

function compatibleType(before: FieldType, after: FieldType): boolean {
  if (before.kind === 'enum' && after.kind === 'enum') return before.values.every((value) => after.values.includes(value));
  return describeType(before) === describeType(after);
}

function describe(def: FieldDef): string {
  return `${describeType(def.type)}${def.optional ? '?' : ''}`;
}
```

`src/spec/registry.ts` ersetzen durch:

```ts
import type { DatabaseSync } from 'node:sqlite';
import { SpecError } from '../errors.ts';
import { inTransaction } from '../state/db.ts';
import { incompatibilities } from './compat.ts';
import { parseSpec } from './load.ts';
import type { Spec } from './types.ts';

export class SpecRegistry {
  readonly #db: DatabaseSync;
  readonly #cache = new Map<string, Spec>();

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  load(source: string): Spec {
    const spec = this.check(source);
    inTransaction(this.#db, () => this.activate(spec));
    return spec;
  }

  /** Parst die Spezifikation und prüft sie gegen gespeicherte und aktive Versionen, ohne etwas zu speichern. */
  check(source: string): Spec {
    const spec = parseSpec(source);
    const stored = this.#source(spec.application, spec.version);
    if (stored !== undefined && stored !== source) {
      throw new SpecError(`${spec.application} ${spec.version} ist bereits mit anderem Inhalt geladen; neue Version vergeben`);
    }
    const active = this.active(spec.application);
    if (active && active.version !== spec.version) {
      const problems = incompatibilities(active, spec);
      if (problems.length > 0) {
        throw new SpecError(
          `${spec.application} ${spec.version} ist nicht kompatibel zu ${active.version}, Daten werden nicht migriert:\n- ${problems.join('\n- ')}`,
        );
      }
    }
    return spec;
  }

  /** Speichert die Version, falls neu, und aktiviert sie; läuft in der Transaktion des Aufrufers. */
  activate(spec: Spec): void {
    if (this.#source(spec.application, spec.version) === undefined) {
      this.#db
        .prepare('INSERT INTO spec_versions (app, version, source, hashes, active, loaded_at) VALUES (?, ?, ?, ?, 0, ?)')
        .run(spec.application, spec.version, spec.source, JSON.stringify(spec.hashes), new Date().toISOString());
    }
    this.#db.prepare('UPDATE spec_versions SET active = (version = ?) WHERE app = ?').run(spec.version, spec.application);
    this.#cache.set(`${spec.application}@${spec.version}`, spec);
  }

  active(app: string): Spec | undefined {
    const row = this.#db
      .prepare('SELECT version, source FROM spec_versions WHERE app = ? AND active = 1')
      .get(app) as unknown as { version: string; source: string } | undefined;
    if (!row) return undefined;
    const key = `${app}@${row.version}`;
    let spec = this.#cache.get(key);
    if (!spec) {
      spec = parseSpec(row.source);
      this.#cache.set(key, spec);
    }
    return spec;
  }

  activeVersion(app: string): string | undefined {
    const row = this.#db.prepare('SELECT version FROM spec_versions WHERE app = ? AND active = 1').get(app) as unknown as
      | { version: string }
      | undefined;
    return row?.version;
  }

  applications(): string[] {
    const rows = this.#db.prepare('SELECT DISTINCT app FROM spec_versions ORDER BY app').all() as unknown as { app: string }[];
    return rows.map((row) => row.app);
  }

  #source(app: string, version: string): string | undefined {
    const row = this.#db.prepare('SELECT source FROM spec_versions WHERE app = ? AND version = ?').get(app, version) as unknown as
      | { source: string }
      | undefined;
    return row?.source;
  }
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/spec/compat.test.ts`
Expected: PASS, 2 Tests.

Run: `npm run test:one -- test/spec/registry.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/spec/compat.ts src/spec/registry.ts test/spec/compat.test.ts test/spec/registry.test.ts
git commit -m "AKR: Kompatibilitätsprüfung neuer Spezifikationsversionen"
```

---

### Task 2: Spezifikation 2.0 und Migration der Pläne

**Files:**
- Create: `usecases/order-management/spec-v2.yaml`, `src/plans/migration.ts`
- Modify: `src/plans/store.ts`, `test/helpers/spec.ts`
- Test: `test/plans/migration.test.ts`, `test/plans/plans.test.ts`

- [ ] **Step 1: Spezifikation 2.0 anlegen**

`usecases/order-management/spec-v2.yaml` ist eine Kopie von `spec-v1.yaml` mit genau diesen vier Ersetzungen:

| Zeile in `spec-v1.yaml` | Zeile in `spec-v2.yaml` |
|---|---|
| `version: "1.0"` | `version: "2.0"` |
| `      Ab 10 Stück einer Position gibt es 5 % Rabatt auf den Stückpreis, kaufmännisch auf 2 Stellen gerundet.` | `      Ab 10 Stück einer Position gibt es 10 % Rabatt auf den Stückpreis, kaufmännisch auf 2 Stellen gerundet.` |
| `        - "all(Order, o => o.status == 'CONFIRMED' and o.totalPrice == 104.98)"` | `        - "all(Order, o => o.status == 'CONFIRMED' and o.totalPrice == 99.98)"` |
| `        - "result.totalPrice == 114"` | `        - "result.totalPrice == 108"` |

Die Szenarien mit Preisen ändern sich mit, sonst bestünde kein Plan mit 10 % Rabatt die Szenarioprüfung. Der Test in Step 2 prüft, dass sich genau diese drei Elemente ändern.

`test/helpers/spec.ts` ersetzen durch:

```ts
import { readFileSync } from 'node:fs';
import { PlanSchema, type Plan } from '../../src/ir/plan.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';

export const SPEC_V1 = readFileSync(new URL('../../usecases/order-management/spec-v1.yaml', import.meta.url), 'utf8');
export const SPEC_V2 = readFileSync(new URL('../../usecases/order-management/spec-v2.yaml', import.meta.url), 'utf8');

export function planOf(operation: string): Plan {
  return PlanSchema.parse((fixtures[`plan:${operation}`] as { plan: unknown }).plan);
}
```

- [ ] **Step 2: Failing Tests schreiben**

`test/plans/migration.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { computeDependencies } from '../../src/plans/dependencies.ts';
import { migratePlans } from '../../src/plans/migration.ts';
import type { PlanStatus, StoredPlan } from '../../src/plans/store.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { validateStructure } from '../../src/validation/structure.ts';
import { planOf, SPEC_V1, SPEC_V2 } from '../helpers/spec.ts';

const registry = builtinCapabilities();
const v1 = parseSpec(SPEC_V1);
const v2 = parseSpec(SPEC_V2);
const bump = (from = 'application:', to = from) => parseSpec(SPEC_V1.replace('version: "1.0"', 'version: "1.1"').replace(from, to));

function storedPlan(operation: string, status: PlanStatus = 'VALIDATED'): StoredPlan {
  const plan = planOf(operation);
  return {
    id: `plan-${operation}`,
    app: v1.application,
    operation,
    specVersion: v1.version,
    version: 1,
    plan,
    status,
    dependencies: computeDependencies(v1, plan, validateStructure(plan, v1, operation, registry)),
    report: {},
    model: 'fake',
    createdAt: '2026-12-16T00:00:00.000Z',
  };
}

test('spec-v2 ändert nur Preisberechnung und die Szenarien mit Preisen', () => {
  const changed = Object.keys(v1.hashes).filter((id) => v2.hashes[id] !== v1.hashes[id]);
  assert.deepEqual(changed.sort(), ['rule:Preisberechnung', 'scenario:OfferWithDiscount', 'scenario:OrderWithDiscount']);
  assert.deepEqual(Object.keys(v2.hashes).sort(), Object.keys(v1.hashes).sort());
  assert.equal(v2.version, '2.0');
});

test('v2 invalidiert alle Pläne, die von Preisberechnung abhängen', () => {
  const decisions = migratePlans(
    v2,
    [storedPlan('CreateOrder'), storedPlan('CalculateOffer'), storedPlan('CancelOrder'), storedPlan('UpdateCustomer', 'PENDING_APPROVAL')],
    registry,
  );
  assert.deepEqual(decisions.map((decision) => [decision.plan.operation, decision.action, decision.reason]), [
    ['CreateOrder', 'INVALIDATE', 'geändert: rule:Preisberechnung'],
    ['CalculateOffer', 'INVALIDATE', 'geändert: rule:Preisberechnung'],
    ['CancelOrder', 'INVALIDATE', 'geändert: rule:Preisberechnung'],
    ['UpdateCustomer', 'CARRY', 'unverändert'],
  ]);
  const carried = decisions[3]!;
  assert.equal(carried.action === 'CARRY' ? carried.status : undefined, 'PENDING_APPROVAL');
});

test('ohne geänderte Abhängigkeit wird ein Plan unverändert übernommen', () => {
  const stored = storedPlan('CreateOrder');
  const [decision] = migratePlans(bump(), [stored], registry);
  assert.deepEqual(decision, { action: 'CARRY', plan: stored, status: 'VALIDATED', dependencies: stored.dependencies, reason: 'unverändert' });
});

test('geänderte Szenarien laufen ohne KI erneut', () => {
  const [passing] = migratePlans(bump('"result.totalPrice == 114"', '"result.totalPrice > 100"'), [storedPlan('CalculateOffer')], registry);
  assert.deepEqual([passing?.action, passing?.reason], ['CARRY', 'Szenarien erneut bestanden: OfferWithDiscount']);
  const [failing] = migratePlans(bump('"result.totalPrice == 114"', '"result.totalPrice == 1"'), [storedPlan('CalculateOffer')], registry);
  assert.deepEqual([failing?.action, failing?.reason], ['INVALIDATE', 'Szenarien: OfferWithDiscount: nicht erfüllt: result.totalPrice == 1']);
});

test('ein neues Szenario macht einen wartenden Plan gültig', () => {
  const scenario = [
    '  RenameCustomer:',
    '    given:',
    '      Customer: [{ id: c1, name: Kim, email: kim@example.org }]',
    "    when: { operation: UpdateCustomer, as: ADMIN, input: { customerId: c1, name: 'Kim B.' } }",
    `    then: { expect: ["Customer['c1'].name == 'Kim B.'"] }`,
  ].join('\n');
  const next = parseSpec(`${SPEC_V1.replace('version: "1.0"', 'version: "1.1"').trimEnd()}\n${scenario}\n`);
  const [decision] = migratePlans(next, [storedPlan('UpdateCustomer', 'PENDING_APPROVAL')], registry);
  assert.deepEqual(
    [decision?.action, decision?.action === 'CARRY' ? decision.status : undefined, decision?.reason],
    ['CARRY', 'VALIDATED', 'Szenarien erneut bestanden: RenameCustomer'],
  );
});

test('eine neue Regel für eine geschriebene Entität invalidiert den Plan', () => {
  const next = bump('  Preisberechnung:', '  Lagerregel:\n    appliesTo: [Product]\n    text: Der Bestand wird nie negativ.\n  Preisberechnung:');
  const decisions = migratePlans(next, [storedPlan('CreateOrder'), storedPlan('UpdateCustomer')], registry);
  assert.deepEqual(decisions.map((decision) => [decision.action, decision.reason]), [
    ['INVALIDATE', 'neu: rule:Lagerregel'],
    ['CARRY', 'unverändert'],
  ]);
});
```

An `test/plans/plans.test.ts` anhängen:

```ts
test('Plan Store: je Operation der aktuelle aktive Plan einer Version', () => {
  const store = new PlanStore(openDatabase(':memory:'));
  const base: NewPlan = {
    app: 'OrderManagement', operation: 'CreateOrder', specVersion: '1.0', plan: planOf('CreateOrder'),
    status: 'VALIDATED', dependencies: {}, report: {}, model: 'fake',
  };
  store.create(base);
  const newer = store.create(base);
  const pending = store.create({ ...base, operation: 'UpdateCustomer', plan: planOf('UpdateCustomer'), status: 'PENDING_APPROVAL' });
  store.create({ ...base, operation: 'CancelOrder', status: 'INVALIDATED' });
  store.create({ ...base, specVersion: '2.0' });
  assert.deepEqual(store.active('OrderManagement', '1.0').map((plan) => plan.id), [newer.id, pending.id]);
});
```

- [ ] **Step 3: Tests laufen lassen**

Run: `npm run test:one -- test/plans/migration.test.ts`
Expected: FAIL, `Cannot find module …/src/plans/migration.ts`.

- [ ] **Step 4: Implementieren**

In `src/plans/store.ts` ersetzen:

```ts
  get(id: string): StoredPlan | undefined {
```

durch:

```ts
  /** Je Operation der aktuelle Plan einer Spezifikationsversion mit Status VALIDATED oder PENDING_APPROVAL. */
  active(app: string, specVersion: string): StoredPlan[] {
    const rows = this.#db
      .prepare(
        "SELECT * FROM plans WHERE app = ? AND spec_version = ? AND status IN ('VALIDATED', 'PENDING_APPROVAL') ORDER BY operation, version DESC",
      )
      .all(app, specVersion) as unknown as PlanRow[];
    const seen = new Set<string>();
    return rows.filter((row) => !seen.has(row.operation) && seen.add(row.operation)).map(toStoredPlan);
  }

  get(id: string): StoredPlan | undefined {
```

`src/plans/migration.ts`:

```ts
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { Spec } from '../spec/types.ts';
import { runScenarios } from '../validation/scenarios.ts';
import { validateStructure } from '../validation/structure.ts';
import { computeDependencies } from './dependencies.ts';
import type { StoredPlan } from './store.ts';

export type PlanDecision =
  | { action: 'CARRY'; plan: StoredPlan; status: 'VALIDATED' | 'PENDING_APPROVAL'; dependencies: Record<string, string>; reason: string }
  | { action: 'INVALIDATE'; plan: StoredPlan; reason: string };

/**
 * Entscheidet je Plan der bisher aktiven Version, ob er in `next` weiterläuft. Geänderte Szenarien laufen ohne KI
 * erneut; jede andere geänderte oder neu hinzugekommene Abhängigkeit invalidiert den Plan.
 */
export function migratePlans(next: Spec, plans: StoredPlan[], registry: CapabilityRegistry): PlanDecision[] {
  return plans.map((stored) => decide(next, stored, registry));
}

function decide(next: Spec, stored: StoredPlan, registry: CapabilityRegistry): PlanDecision {
  const invalidate = (reason: string): PlanDecision => ({ action: 'INVALIDATE', plan: stored, reason });
  if (!stored.plan) return invalidate('Plan ohne Inhalt');
  const changed = Object.keys(stored.dependencies).filter((id) => next.hashes[id] !== stored.dependencies[id]);
  const changedCore = changed.filter((id) => !id.startsWith('scenario:'));
  if (changedCore.length > 0) return invalidate(`geändert: ${changedCore.join(', ')}`);

  const structure = validateStructure(stored.plan, next, stored.operation, registry);
  if (structure.errors.length > 0) return invalidate(`Strukturprüfung: ${structure.errors.join('; ')}`);
  const dependencies = computeDependencies(next, stored.plan, structure);
  const added = Object.keys(dependencies).filter((id) => !(id in stored.dependencies));
  const addedCore = added.filter((id) => !id.startsWith('scenario:'));
  if (addedCore.length > 0) return invalidate(`neu: ${addedCore.join(', ')}`);

  const carry = (status: 'VALIDATED' | 'PENDING_APPROVAL', reason: string): PlanDecision => ({
    action: 'CARRY',
    plan: stored,
    status,
    dependencies,
    reason,
  });
  if (changed.length === 0 && added.length === 0) {
    return carry(stored.status === 'PENDING_APPROVAL' ? 'PENDING_APPROVAL' : 'VALIDATED', 'unverändert');
  }
  const reports = runScenarios(next, stored.operation, stored.plan, registry);
  const failed = reports.filter((report) => !report.passed);
  if (failed.length > 0) return invalidate(`Szenarien: ${failed.map((report) => `${report.name}: ${report.detail}`).join('; ')}`);
  if (reports.length === 0) return carry('PENDING_APPROVAL', 'keine Szenarien mehr, Freigabe nötig');
  return carry('VALIDATED', `Szenarien erneut bestanden: ${reports.map((report) => report.name).join(', ')}`);
}
```

Ein entferntes Szenario steht in `changed`, weil `next.hashes` dafür keinen Eintrag hat.

- [ ] **Step 5: Tests und Typprüfung**

Run: `npm run test:one -- test/plans/migration.test.ts`
Expected: PASS, 6 Tests.

Run: `npm run test:one -- test/plans/plans.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add usecases/order-management/spec-v2.yaml src/plans/migration.ts src/plans/store.ts test/helpers/spec.ts test/plans/migration.test.ts test/plans/plans.test.ts
git commit -m "AKR: Spezifikation 2.0 und Migration der Pläne"
```

---

### Task 3: Specification Issues speichern

**Files:**
- Create: `src/plans/issues.ts`
- Modify: `src/ir/plan.ts`, `src/state/db.ts`, `src/plans/dependencies.ts`
- Test: `test/plans/issues.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/plans/issues.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnswerSchema } from '../../src/ir/plan.ts';
import { issueDependencies } from '../../src/plans/dependencies.ts';
import { describeIssue, IssueStore } from '../../src/plans/issues.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { openDatabase } from '../../src/state/db.ts';
import { SPEC_V1, SPEC_V2 } from '../helpers/spec.ts';

const v1 = parseSpec(SPEC_V1);
const v2 = parseSpec(SPEC_V2);

test('der Planer darf statt eines Plans eine Issue melden', () => {
  assert.equal(AnswerSchema.safeParse({ issue: { type: 'AMBIGUOUS_SPECIFICATION', reason: 'unklar' } }).success, true);
  assert.equal(AnswerSchema.safeParse({ issue: { type: 'UNKLAR', reason: 'x' } }).success, false);
  assert.equal(AnswerSchema.safeParse({ issue: { type: 'AMBIGUOUS_SPECIFICATION', reason: '' } }).success, false);
  assert.equal(AnswerSchema.safeParse({ plan: { operation: 'X', steps: [{ return: { expr: '1' } }] } }).success, true);
});

test('Abhängigkeiten einer Issue: Operation und namentlich genannte Regeln', () => {
  assert.deepEqual(Object.keys(issueDependencies(v1, 'CalculateOffer')), ['operation:CalculateOffer', 'rule:Preisberechnung']);
  assert.deepEqual(Object.keys(issueDependencies(v1, 'UpdateCustomer')), ['operation:UpdateCustomer']);
  assert.equal(issueDependencies(v1, 'CalculateOffer')['rule:Preisberechnung'], v1.hashes['rule:Preisberechnung']);
});

test('Issue Store: anlegen, offene finden, bei geänderter Regel schließen', () => {
  const store = new IssueStore(openDatabase(':memory:'));
  const base = { app: 'OrderManagement', specVersion: '1.0', type: 'AMBIGUOUS_SPECIFICATION', reason: 'Rabatt je Position oder je Bestellung?' } as const;
  const offer = store.create({ ...base, operation: 'CalculateOffer', dependencies: issueDependencies(v1, 'CalculateOffer') });
  const customer = store.create({ ...base, operation: 'UpdateCustomer', dependencies: issueDependencies(v1, 'UpdateCustomer') });
  assert.match(offer.id, /^issue-[0-9a-f]{8}$/);
  assert.equal(describeIssue(offer), `AMBIGUOUS_SPECIFICATION (${offer.id}): Rabatt je Position oder je Bestellung?`);
  assert.equal(store.open('OrderManagement', 'CalculateOffer')?.id, offer.id);
  assert.equal(store.open('OrderManagement', 'CreateOrder'), undefined);
  assert.deepEqual(store.closeChanged(v1), []);
  assert.deepEqual(store.closeChanged(v2).map((issue) => [issue.id, issue.status]), [[offer.id, 'CLOSED']]);
  assert.equal(store.open('OrderManagement', 'CalculateOffer'), undefined);
  assert.deepEqual(store.list('OrderManagement', 'OPEN').map((issue) => issue.id), [customer.id]);
  assert.equal(store.list().length, 2);
  assert.equal(store.list('Other').length, 0);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/plans/issues.test.ts`
Expected: FAIL, `Cannot find module …/src/plans/issues.ts`.

- [ ] **Step 3: Implementieren**

In `src/ir/plan.ts` ersetzen:

```ts
export const PlannerAnswerSchema = z.strictObject({ plan: PlanSchema });
```

durch:

```ts
export const PlannerAnswerSchema = z.strictObject({ plan: PlanSchema });

export const ISSUE_TYPES = ['AMBIGUOUS_SPECIFICATION', 'CONTRADICTORY_SPECIFICATION', 'INCOMPLETE_SPECIFICATION'] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export const IssueSchema = z.strictObject({ type: z.enum(ISSUE_TYPES), reason: z.string().min(1) });
export type SpecIssue = z.infer<typeof IssueSchema>;

export const IssueAnswerSchema = z.strictObject({ issue: IssueSchema });

/** Antwort des Planers: ein Plan oder eine begründete Specification Issue. */
export const AnswerSchema = z.union([PlannerAnswerSchema, IssueAnswerSchema]);
```

In `src/state/db.ts` ersetzen:

```ts
CREATE TABLE IF NOT EXISTS outbox (
```

durch:

```ts
CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY, app TEXT NOT NULL, operation TEXT NOT NULL, spec_version TEXT NOT NULL, type TEXT NOT NULL,
  reason TEXT NOT NULL, dependencies TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, closed_at TEXT
);
CREATE TABLE IF NOT EXISTS outbox (
```

An `src/plans/dependencies.ts` anhängen:

```ts

/** Eine Specification Issue hängt an ihrer Operation und an den Regeln, die der Text der Operation namentlich nennt. */
export function issueDependencies(spec: Spec, operation: string): Record<string, string> {
  const def = spec.operations[operation];
  const text = def ? [...def.require, ...def.effect, def.returns ?? ''].join('\n') : '';
  const ids = [`operation:${operation}`];
  for (const rule of Object.keys(spec.rules)) if (new RegExp(`\\b${rule}\\b`).test(text)) ids.push(`rule:${rule}`);
  const result: Record<string, string> = {};
  for (const id of ids.sort()) result[id] = spec.hashes[id] ?? '';
  return result;
}
```

Regelnamen sind PascalCase aus `[A-Za-z0-9]` (Schema der Spezifikation), deshalb ist das Einsetzen in den regulären Ausdruck unkritisch.

`src/plans/issues.ts`:

```ts
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { IssueType } from '../ir/plan.ts';
import type { Spec } from '../spec/types.ts';

export type IssueStatus = 'OPEN' | 'CLOSED';

export interface StoredIssue {
  id: string;
  app: string;
  operation: string;
  specVersion: string;
  type: IssueType;
  reason: string;
  dependencies: Record<string, string>;
  status: IssueStatus;
  createdAt: string;
  closedAt: string | null;
}

export type NewIssue = Pick<StoredIssue, 'app' | 'operation' | 'specVersion' | 'type' | 'reason' | 'dependencies'>;

interface IssueRow {
  id: string;
  app: string;
  operation: string;
  spec_version: string;
  type: string;
  reason: string;
  dependencies: string;
  status: string;
  created_at: string;
  closed_at: string | null;
}

function toStoredIssue(row: IssueRow): StoredIssue {
  return {
    id: row.id,
    app: row.app,
    operation: row.operation,
    specVersion: row.spec_version,
    type: row.type as IssueType,
    reason: row.reason,
    dependencies: JSON.parse(row.dependencies) as Record<string, string>,
    status: row.status as IssueStatus,
    createdAt: row.created_at,
    closedAt: row.closed_at,
  };
}

export class IssueStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  create(input: NewIssue): StoredIssue {
    const issue: StoredIssue = { ...input, id: `issue-${randomUUID().slice(0, 8)}`, status: 'OPEN', createdAt: new Date().toISOString(), closedAt: null };
    this.#db
      .prepare('INSERT INTO issues (id, app, operation, spec_version, type, reason, dependencies, status, created_at, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(issue.id, issue.app, issue.operation, issue.specVersion, issue.type, issue.reason, JSON.stringify(issue.dependencies), issue.status, issue.createdAt, issue.closedAt);
    return issue;
  }

  open(app: string, operation: string): StoredIssue | undefined {
    const row = this.#db
      .prepare("SELECT * FROM issues WHERE app = ? AND operation = ? AND status = 'OPEN' ORDER BY rowid DESC LIMIT 1")
      .get(app, operation) as unknown as IssueRow | undefined;
    return row && toStoredIssue(row);
  }

  list(app?: string, status?: IssueStatus): StoredIssue[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (app !== undefined) {
      conditions.push('app = ?');
      params.push(app);
    }
    if (status !== undefined) {
      conditions.push('status = ?');
      params.push(status);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.#db.prepare(`SELECT * FROM issues ${where} ORDER BY rowid`).all(...params) as unknown as IssueRow[];
    return rows.map(toStoredIssue);
  }

  /** Schließt die offenen Issues der Anwendung, deren Operation oder Regeln sich in `next` geändert haben. */
  closeChanged(next: Spec): StoredIssue[] {
    const closedAt = new Date().toISOString();
    const changed = this.list(next.application, 'OPEN').filter((issue) =>
      Object.entries(issue.dependencies).some(([id, hash]) => next.hashes[id] !== hash),
    );
    const update = this.#db.prepare("UPDATE issues SET status = 'CLOSED', closed_at = ? WHERE id = ?");
    for (const issue of changed) update.run(closedAt, issue.id);
    return changed.map((issue) => ({ ...issue, status: 'CLOSED' as const, closedAt }));
  }
}

export function describeIssue(issue: StoredIssue): string {
  return `${issue.type} (${issue.id}): ${issue.reason}`;
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/plans/issues.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/plans/issues.ts src/ir/plan.ts src/state/db.ts src/plans/dependencies.ts test/plans/issues.test.ts
git commit -m "AKR: Specification Issues speichern und schließen"
```

---

### Task 4: Probelauf und Wächter in der Ausführung

**Files:**
- Modify: `src/engine/execute.ts`
- Test: `test/engine/execute.test.ts`

- [ ] **Step 1: Failing Tests schreiben**

In `test/engine/execute.test.ts` ersetzen:

```ts
import { describeOutcome, executePlan, precheck, type Outcome } from '../../src/engine/execute.ts';
```

durch:

```ts
import { describeOutcome, executePlan, precheck, type Outcome, type PlanRunOptions } from '../../src/engine/execute.ts';
```

und ersetzen:

```ts
function exec(ctx: Setup, operation: string, input: Json, actor: Actor = customer, plan: Plan = planOf(operation)): Outcome {
  const pre = precheck(ctx.spec, operation, input, actor);
  return pre.ok ? executePlan(ctx.db, ctx.spec, plan, pre.input, ctx.registry, 'exec-test') : pre.outcome;
}
```

durch:

```ts
function exec(ctx: Setup, operation: string, input: Json, actor: Actor = customer, plan: Plan = planOf(operation), options: PlanRunOptions = {}): Outcome {
  const pre = precheck(ctx.spec, operation, input, actor);
  return pre.ok ? executePlan(ctx.db, ctx.spec, plan, pre.input, ctx.registry, 'exec-test', options) : pre.outcome;
}
```

An `test/engine/execute.test.ts` anhängen:

```ts
test('ein Probelauf prüft alles und verwirft die Änderungen', () => {
  const ctx = setup();
  const before = ctx.entities.snapshot();
  const outcome = exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 10 }] }, customer, planOf('CreateOrder'), { dryRun: true });
  assert.equal(outcome.status, 'SUCCESS', describeOutcome(outcome));
  assert.equal((outcome.value as { totalPrice: number }).totalPrice, 95);
  assert.deepEqual(outcome.changes.map((change) => change.type), ['Product', 'Order']);
  assert.equal(ctx.entities.snapshot(), before);
  assert.equal(ctx.db.prepare('SELECT count(*) AS n FROM outbox').get()?.n, 0);
});

test('ein Einwand des Wächters bricht vor dem ersten Schritt ab', () => {
  const ctx = setup();
  const before = ctx.entities.snapshot();
  const input = { customerId: 'c1', positions: [{ productId: 'p1', quantity: 1 }] };
  const blocked = exec(ctx, 'CreateOrder', input, customer, planOf('CreateOrder'), { guard: () => 'Spezifikation gewechselt' });
  assert.deepEqual([blocked.status, blocked.message, blocked.trace], ['EXECUTION_ERROR', 'Spezifikation gewechselt', []]);
  assert.equal(ctx.entities.snapshot(), before);
  assert.equal(exec(ctx, 'CreateOrder', input, customer, planOf('CreateOrder'), { guard: () => undefined }).status, 'SUCCESS');
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/engine/execute.test.ts`
Expected: FAIL, der Probelauf ändert Daten (`snapshot` weicht ab) und der Wächter wird ignoriert.

- [ ] **Step 3: Implementieren**

In `src/engine/execute.ts` ersetzen:

```ts
  /** Nur bei SUCCESS gefüllt; nach einem Rollback gibt es keine Änderungen. */
  changes: Change[];
```

durch:

```ts
  /** Nur bei SUCCESS gefüllt; beim Probelauf die geprüften und verworfenen Änderungen. */
  changes: Change[];
```

ersetzen:

```ts
export type Precheck = { ok: true; input: Record<string, Json> } | { ok: false; outcome: Outcome };
```

durch:

```ts
export type Precheck = { ok: true; input: Record<string, Json> } | { ok: false; outcome: Outcome };

export interface PlanRunOptions {
  /** Plan ausführen und Invarianten prüfen, dann alle Änderungen verwerfen. */
  dryRun?: boolean;
  /**
   * Läuft nach BEGIN IMMEDIATE, also unter der Schreibsperre: Zwischen dem Nachschlagen des Plans und der Sperre kann
   * ein anderer Prozess eine neue Version aktivieren oder den Plan invalidieren. Eine Meldung bricht vor dem ersten Schritt ab.
   */
  guard?: () => string | undefined;
}
```

ersetzen:

```ts
  executionId: string,
): Outcome {
```

durch:

```ts
  executionId: string,
  options: PlanRunOptions = {},
): Outcome {
```

ersetzen:

```ts
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = interpreter.run(plan, input);
    const violated = violatedInvariants(spec, entities);
    if (violated.length > 0) {
      db.exec('ROLLBACK');
      return outcome('INVARIANT_VIOLATED', { violated });
    }
```

durch:

```ts
  db.exec('BEGIN IMMEDIATE');
  try {
    const blocked = options.guard?.();
    if (blocked !== undefined) {
      db.exec('ROLLBACK');
      return outcome('EXECUTION_ERROR', { message: blocked });
    }
    const value = interpreter.run(plan, input);
    const violated = violatedInvariants(spec, entities);
    if (violated.length > 0) {
      db.exec('ROLLBACK');
      return outcome('INVARIANT_VIOLATED', { violated });
    }
    if (options.dryRun) {
      db.exec('ROLLBACK');
      return outcome('SUCCESS', { value });
    }
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/engine/execute.test.ts`
Expected: PASS, 9 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/engine/execute.ts test/engine/execute.test.ts
git commit -m "AKR: Probelauf und Wächter in der transaktionalen Ausführung"
```

---

### Task 5: Audit mit Probelauf, Kosten und Statistik

**Files:**
- Modify: `src/audit/audit.ts`
- Test: `test/audit/audit.test.ts`

- [ ] **Step 1: Failing Tests schreiben**

An `test/audit/audit.test.ts` anhängen:

```ts
test('ein Probelauf wird in der Erklärung genannt', () => {
  assert.match(explain({ ...entry, dryRun: true }), /Modus CACHED, KI-Aufrufe 0\nProbelauf: Änderungen geprüft und verworfen\nPrüfungen/);
  assert.doesNotMatch(explain(entry), /Probelauf/);
});

test('Kosten und Statistik je Anwendung und Operation', () => {
  const audit = new AuditLog(openDatabase(':memory:'));
  const run = (id: string, application: string, operation: string, executionMode: AuditEntry['executionMode'], costUsd: number, durationMs: number): AuditEntry => {
    const planned = executionMode === 'INTERPRETIVE';
    return { ...entry, id, application, operation, executionMode, aiInvocations: planned ? 1 : 0, tokensIn: planned ? 100 : 0, tokensOut: planned ? 40 : 0, costUsd, durationMs };
  };
  audit.write(run('e1', 'Shop', 'Reserve', 'INTERPRETIVE', 0.25, 30));
  audit.write(run('e2', 'Shop', 'Reserve', 'CACHED', 0, 5));
  audit.write(run('e3', 'Shop', 'Cancel', 'INTERPRETIVE', 0.5, 20));
  audit.write(run('e4', 'Other', 'Reserve', 'INTERPRETIVE', 1, 10));
  assert.equal(audit.spentUsd('Shop'), 0.75);
  assert.equal(audit.spentUsd('Leer'), 0);
  assert.deepEqual(audit.stats('Shop'), [
    { app: 'Shop', operation: 'Cancel', executions: 1, interpretive: 1, cached: 0, aiInvocations: 1, tokensIn: 100, tokensOut: 40, costUsd: 0.5, durationMs: 20 },
    { app: 'Shop', operation: 'Reserve', executions: 2, interpretive: 1, cached: 1, aiInvocations: 1, tokensIn: 100, tokensOut: 40, costUsd: 0.25, durationMs: 35 },
  ]);
  assert.deepEqual(audit.stats().map((row) => row.app), ['Other', 'Shop', 'Shop']);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/audit/audit.test.ts`
Expected: FAIL, `audit.spentUsd is not a function` und keine Zeile `Probelauf`.

- [ ] **Step 3: Implementieren**

`src/audit/audit.ts` ersetzen durch:

```ts
import type { DatabaseSync } from 'node:sqlite';
import type { OutcomeStatus } from '../engine/execute.ts';
import type { TraceEntry } from '../engine/interpreter.ts';
import { canonical, isRecord, type Json } from '../json.ts';
import type { Change } from '../state/entities.ts';
import type { Actor } from '../validation/runtime-checks.ts';

export type ExecutionMode = 'INTERPRETIVE' | 'CACHED' | 'NONE';
export type ResultStatus =
  | OutcomeStatus
  | 'AWAITING_APPROVAL'
  | 'PLANNING_FAILED'
  | 'LLM_UNAVAILABLE'
  | 'SPEC_ISSUE'
  | 'COST_LIMIT'
  | 'PLANNED';
export type CheckResult = 'PASSED' | 'FAILED' | 'SKIPPED';

export interface AuditEntry {
  id: string;
  application: string;
  specVersion: string;
  operation: string;
  actor: Actor;
  planId: string | null;
  planVersion: number | null;
  executionMode: ExecutionMode;
  /** Probelauf: Änderungen wurden geprüft und verworfen. */
  dryRun?: boolean;
  aiInvocations: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  validation: { input: CheckResult; policy: CheckResult; invariants: CheckResult };
  result: ResultStatus;
  value?: Json;
  error?: string;
  message?: string;
  violated?: string[];
  trace: TraceEntry[];
  changes: Change[];
  durationMs: number;
  createdAt: string;
}

export interface OperationStats {
  app: string;
  operation: string;
  executions: number;
  interpretive: number;
  cached: number;
  aiInvocations: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  durationMs: number;
}

const STATS_SELECT = `SELECT app, operation, count(*) AS executions,
  sum(json_extract(entry, '$.executionMode') = 'INTERPRETIVE') AS interpretive,
  sum(json_extract(entry, '$.executionMode') = 'CACHED') AS cached,
  sum(json_extract(entry, '$.aiInvocations')) AS aiInvocations,
  sum(json_extract(entry, '$.tokensIn')) AS tokensIn,
  sum(json_extract(entry, '$.tokensOut')) AS tokensOut,
  sum(json_extract(entry, '$.costUsd')) AS costUsd,
  sum(json_extract(entry, '$.durationMs')) AS durationMs
FROM audit`;

export class AuditLog {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  write(entry: AuditEntry): void {
    this.#db
      .prepare('INSERT INTO audit (id, app, operation, result, created_at, entry) VALUES (?, ?, ?, ?, ?, ?)')
      .run(entry.id, entry.application, entry.operation, entry.result, entry.createdAt, JSON.stringify(entry));
  }

  get(id: string): AuditEntry | undefined {
    const row = this.#db.prepare('SELECT entry FROM audit WHERE id = ?').get(id) as unknown as { entry: string } | undefined;
    return row ? (JSON.parse(row.entry) as AuditEntry) : undefined;
  }

  list(app?: string, limit = 50): AuditEntry[] {
    const rows =
      app === undefined
        ? this.#db.prepare('SELECT entry FROM audit ORDER BY rowid DESC LIMIT ?').all(limit)
        : this.#db.prepare('SELECT entry FROM audit WHERE app = ? ORDER BY rowid DESC LIMIT ?').all(app, limit);
    return (rows as unknown as { entry: string }[]).map((row) => JSON.parse(row.entry) as AuditEntry);
  }

  /** Summe der KI-Kosten aller Ausführungen und Planungen einer Anwendung. */
  spentUsd(app: string): number {
    const row = this.#db
      .prepare("SELECT coalesce(sum(json_extract(entry, '$.costUsd')), 0) AS spent FROM audit WHERE app = ?")
      .get(app) as unknown as { spent: number };
    return row.spent;
  }

  stats(app?: string): OperationStats[] {
    const rows =
      app === undefined
        ? this.#db.prepare(`${STATS_SELECT} GROUP BY app, operation ORDER BY app, operation`).all()
        : this.#db.prepare(`${STATS_SELECT} WHERE app = ? GROUP BY app, operation ORDER BY app, operation`).all(app);
    return rows.map((row) => ({ ...row }) as unknown as OperationStats);
  }
}

export function explain(entry: AuditEntry): string {
  const detail = entry.error ?? entry.message ?? entry.violated?.join(', ');
  const lines = [
    `Ausführung ${entry.id} am ${entry.createdAt}`,
    `Anwendung ${entry.application} ${entry.specVersion}, Operation ${entry.operation}`,
    `Actor ${entry.actor.id} mit Rollen ${entry.actor.roles.join(', ') || '–'}`,
    entry.planId
      ? `Plan ${entry.planId} Version ${entry.planVersion}, Modus ${entry.executionMode}, KI-Aufrufe ${entry.aiInvocations}`
      : `Kein Plan, Modus ${entry.executionMode}, KI-Aufrufe ${entry.aiInvocations}`,
  ];
  if (entry.dryRun) lines.push('Probelauf: Änderungen geprüft und verworfen');
  lines.push(
    `Prüfungen: Eingabe ${entry.validation.input}, Policy ${entry.validation.policy}, Invarianten ${entry.validation.invariants}`,
    `Ergebnis: ${entry.result}${detail ? ` (${detail})` : ''}`,
  );
  if (entry.trace.length > 0) lines.push(`Schritte: ${entry.trace.map((step) => `${step.path} ${step.step}`).join(', ')}`);
  if (entry.changes.length === 0) {
    lines.push('Änderungen: keine');
  } else {
    lines.push('Änderungen:');
    for (const change of entry.changes) lines.push(`  ${describeChange(change)}`);
  }
  return lines.join('\n');
}

function describeChange(change: Change): string {
  if (change.before === null) return `${change.type} ${change.id} angelegt`;
  const before = isRecord(change.before) ? change.before : {};
  const after = isRecord(change.after) ? change.after : {};
  const fields = Object.keys(after)
    .filter((field) => canonical(before[field]) !== canonical(after[field]))
    .map((field) => `${field} ${JSON.stringify(before[field] ?? null)} → ${JSON.stringify(after[field])}`);
  return `${change.type} ${change.id} geändert: ${fields.join(', ') || 'ohne Feldänderung'}`;
}
```

`node:sqlite` liefert Zeilen ohne Prototyp; `{ ...row }` macht daraus gewöhnliche Objekte, sonst scheitert `deepStrictEqual`.

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/audit/audit.test.ts`
Expected: PASS, 4 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/audit/audit.ts test/audit/audit.test.ts
git commit -m "AKR: Audit mit Probelauf, Kosten und Statistik"
```

---

### Task 6: Planer meldet Issues, Runtime sperrt die Operation

**Files:**
- Modify: `src/planner/planner.ts`, `src/planner/prompt.ts`, `src/runtime.ts`
- Create: `test/acceptance-lifecycle.test.ts`
- Test: `test/planner/planner.test.ts`

- [ ] **Step 1: Failing Tests schreiben**

An `test/planner/planner.test.ts` anhängen:

```ts
test('eine Issue der KI ersetzt den Plan, ohne Korrekturversuch', async () => {
  const issue = { type: 'AMBIGUOUS_SPECIFICATION', reason: 'Rabatt je Position oder je Bestellung?' };
  const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', { issue });
  const result = await planner(llm).plan(spec, 'CalculateOffer');
  assert.equal(result.status, 'ISSUE');
  assert.deepEqual(result.issue, issue);
  assert.equal(result.plan, null);
  assert.equal(llm.calls('plan:CalculateOffer'), 1);
});

test('eine ungültige Issue führt zum Korrekturversuch', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', { issue: { type: 'UNKLAR', reason: 'x' } });
  const result = await planner(llm).plan(spec, 'CalculateOffer');
  assert.equal(result.status, 'VALIDATED');
  assert.equal(llm.calls('plan:CalculateOffer'), 2);
  assert.match(result.report.attempts[0]?.errors[0] ?? '', /issue\.type/);
});

test('der Prompt erlaubt eine Issue statt eines Plans', () => {
  assert.match(buildPlanningRequest(spec, 'CalculateOffer', builtinCapabilities()).system, /\{"issue": \{"type": "AMBIGUOUS_SPECIFICATION"/);
});
```

`test/acceptance-lifecycle.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeLlm } from '../src/planner/fake.ts';
import { fixtures } from '../usecases/order-management/fake.ts';
import { APP, customer, orderRuntime } from './helpers/runtime.ts';

const order = (productId: string, quantity: number) => ({ customerId: 'c1', positions: [{ productId, quantity }] });
const offer = (quantity: number) => ({ positions: [{ productId: 'p1', quantity }] });
const AMBIGUOUS = { issue: { type: 'AMBIGUOUS_SPECIFICATION', reason: 'Unklar, ob der Rabatt je Position oder je Bestellung gilt.' } };

test('AK-17 mehrdeutige Spezifikationen werden erkannt und gemeldet', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', AMBIGUOUS);
  const { runtime } = orderRuntime({ llm });
  const first = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.equal(first.status, 'SPEC_ISSUE');
  assert.match(first.message ?? '', /^AMBIGUOUS_SPECIFICATION \(issue-[0-9a-f]{8}\): Unklar, ob der Rabatt/);
  assert.equal(runtime.audit.get(first.executionId)?.aiInvocations, 1);
  const second = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.deepEqual([second.status, second.mode], ['SPEC_ISSUE', 'NONE']);
  assert.equal(llm.calls('plan:CalculateOffer'), 1);
  const [issue] = runtime.issues.list(APP, 'OPEN');
  assert.deepEqual([issue?.operation, Object.keys(issue?.dependencies ?? {})], ['CalculateOffer', ['operation:CalculateOffer', 'rule:Preisberechnung']]);
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).status, 'SUCCESS');
});
```

- [ ] **Step 2: Tests laufen lassen**

Run: `npm run test:one -- test/planner/planner.test.ts`
Expected: FAIL, die Issue gilt als ungültige Antwort (`status` ist `VALIDATED` nach Korrekturversuch statt `ISSUE`).

Run: `npm run test:one -- test/acceptance-lifecycle.test.ts`
Expected: FAIL, `status` ist `SUCCESS` statt `SPEC_ISSUE`.

- [ ] **Step 3: Planer und Prompt anpassen**

In `src/planner/planner.ts` ersetzen:

```ts
import { PlannerAnswerSchema, type Plan } from '../ir/plan.ts';
```

durch:

```ts
import { IssueAnswerSchema, PlannerAnswerSchema, type Plan, type SpecIssue } from '../ir/plan.ts';
import { isRecord } from '../json.ts';
```

ersetzen:

```ts
export interface PlanningResult {
  status: 'VALIDATED' | 'PENDING_APPROVAL' | 'REJECTED';
  plan: Plan | null;
  dependencies: Record<string, string>;
  report: PlanningReport;
  usage: LlmUsage[];
}

interface CheckedAnswer {
  plan?: Plan;
```

durch:

```ts
export interface PlanningResult {
  status: 'VALIDATED' | 'PENDING_APPROVAL' | 'REJECTED' | 'ISSUE';
  plan: Plan | null;
  dependencies: Record<string, string>;
  report: PlanningReport;
  usage: LlmUsage[];
  /** Nur bei ISSUE: die begründete Meldung der KI statt eines Plans. */
  issue?: SpecIssue;
}

interface CheckedAnswer {
  plan?: Plan;
  issue?: SpecIssue;
```

ersetzen:

```ts
      report.attempts.push({ errors: checked.errors, scenarios: checked.scenarios });
```

durch:

```ts
      report.attempts.push({ errors: checked.errors, scenarios: checked.scenarios });
      if (checked.issue) return { status: 'ISSUE', plan: null, dependencies: {}, report, usage, issue: checked.issue };
```

ersetzen:

```ts
    const parsed = PlannerAnswerSchema.safeParse(data);
```

durch:

```ts
    if (isRecord(data) && 'issue' in data) {
      const answer = IssueAnswerSchema.safeParse(data);
      return answer.success ? { issue: answer.data.issue, errors: [], scenarios: [] } : { errors: [z.prettifyError(answer.error)], scenarios: [] };
    }
    const parsed = PlannerAnswerSchema.safeParse(data);
```

Die Antwort wird nach ihrem Schlüssel getrennt geprüft statt mit `AnswerSchema`: Die Fehlermeldung einer Union nennt nicht, was am Plan falsch ist, und genau diese Meldung bekommt die KI im Korrekturversuch.

In `src/planner/prompt.ts` ersetzen:

```ts
  '{"plan": {"operation": "<Name>", "implements": ["rule:<Name>"], "steps": [ ... ]}}.',
```

durch:

```ts
  '{"plan": {"operation": "<Name>", "implements": ["rule:<Name>"], "steps": [ ... ]}}.',
  'Ist die Spezifikation für diese Operation mehrdeutig, widersprüchlich oder unvollständig, erzeuge keinen Plan, sondern antworte mit',
  '{"issue": {"type": "AMBIGUOUS_SPECIFICATION" | "CONTRADICTORY_SPECIFICATION" | "INCOMPLETE_SPECIFICATION", "reason": "<Begründung>"}}.',
```

- [ ] **Step 4: Runtime anpassen**

`src/runtime.ts` ersetzen durch:

```ts
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { DatabaseSync } from 'node:sqlite';
import { AuditLog, type AuditEntry, type ExecutionMode, type ResultStatus } from './audit/audit.ts';
import { builtinCapabilities, type CapabilityRegistry } from './capabilities/registry.ts';
import { executePlan, precheck } from './engine/execute.ts';
import type { Json } from './json.ts';
import { LlmUnavailableError, type Llm, type LlmUsage } from './planner/llm.ts';
import { Planner, type PlanningResult } from './planner/planner.ts';
import { issueDependencies } from './plans/dependencies.ts';
import { describeIssue, IssueStore } from './plans/issues.ts';
import { PlanStore, type StoredPlan } from './plans/store.ts';
import { SpecRegistry } from './spec/registry.ts';
import type { Spec } from './spec/types.ts';
import { inTransaction, openDatabase } from './state/db.ts';
import { EntityStore } from './state/entities.ts';
import type { Actor } from './validation/runtime-checks.ts';
import { seedEntities } from './validation/scenarios.ts';

export interface RuntimeOptions {
  dbPath: string;
  llm: Llm;
  registry?: CapabilityRegistry;
}

export interface ExecutionResult {
  executionId: string;
  status: ResultStatus;
  mode: ExecutionMode;
  planId: string | null;
  value?: Json;
  error?: string;
  message?: string;
  violated?: string[];
}

type ResultDetails = Pick<ExecutionResult, 'value' | 'error' | 'message' | 'violated'>;
type Obtained = { plan: StoredPlan } | { result: ResultStatus; message: string };

export class Runtime {
  readonly db: DatabaseSync;
  readonly specs: SpecRegistry;
  readonly plans: PlanStore;
  readonly issues: IssueStore;
  readonly audit: AuditLog;
  readonly registry: CapabilityRegistry;
  readonly #planner: Planner;

  constructor(options: RuntimeOptions) {
    this.db = openDatabase(options.dbPath);
    this.specs = new SpecRegistry(this.db);
    this.plans = new PlanStore(this.db);
    this.issues = new IssueStore(this.db);
    this.audit = new AuditLog(this.db);
    this.registry = options.registry ?? builtinCapabilities();
    this.#planner = new Planner(options.llm, this.registry);
  }

  loadSpec(source: string): Spec {
    return this.specs.load(source);
  }

  seed(app: string, data: Record<string, Record<string, Json>[]>, actor: Actor = { id: 'seed', roles: [] }): void {
    const started = performance.now();
    const spec = this.#spec(app);
    const entities = new EntityStore(this.db, app, spec);
    inTransaction(this.db, () => seedEntities(entities, data));
    const entry = this.#entry(spec, 'seed', actor);
    entry.changes = entities.changes;
    entry.durationMs = Math.round(performance.now() - started);
    this.audit.write(entry);
  }

  approve(planId: string): StoredPlan {
    const stored = this.plans.get(planId);
    if (!stored || stored.status !== 'PENDING_APPROVAL') throw new Error(`Plan ${planId} wartet nicht auf Freigabe`);
    this.plans.setStatus(planId, 'VALIDATED');
    return { ...stored, status: 'VALIDATED' };
  }

  async execute(app: string, operation: string, input: unknown, actor: Actor): Promise<ExecutionResult> {
    const started = performance.now();
    const spec = this.#spec(app);
    const entry = this.#entry(spec, operation, actor);
    const finish = (result: ResultStatus, details: ResultDetails = {}): ExecutionResult => this.#finish(entry, started, result, details);

    const pre = precheck(spec, operation, input, actor);
    if (!pre.ok) {
      entry.validation.input = pre.outcome.status === 'INVALID_INPUT' ? 'FAILED' : 'PASSED';
      entry.validation.policy = pre.outcome.status === 'FORBIDDEN' ? 'FAILED' : 'SKIPPED';
      return finish(pre.outcome.status, { message: pre.outcome.message });
    }
    entry.validation.input = 'PASSED';
    entry.validation.policy = 'PASSED';

    let stored = this.plans.current(app, operation, spec.version);
    if (stored) {
      entry.executionMode = 'CACHED';
    } else {
      const obtained = await this.#obtainPlan(spec, operation, entry);
      if ('result' in obtained) return finish(obtained.result, { message: obtained.message });
      stored = obtained.plan;
    }
    entry.planId = stored.id;
    entry.planVersion = stored.version;
    if (stored.status === 'PENDING_APPROVAL') {
      return finish('AWAITING_APPROVAL', { message: `Plan ${stored.id} wartet auf Freigabe (akr approve ${stored.id})` });
    }
    if (!stored.plan) throw new Error(`Plan ${stored.id} hat keinen Inhalt`);

    const outcome = executePlan(this.db, spec, stored.plan, pre.input, this.registry, entry.id);
    if (outcome.status === 'INVARIANT_VIOLATED') this.plans.setStatus(stored.id, 'INVALIDATED');
    entry.validation.invariants = outcome.status === 'SUCCESS' ? 'PASSED' : outcome.status === 'INVARIANT_VIOLATED' ? 'FAILED' : 'SKIPPED';
    entry.trace = outcome.trace;
    entry.changes = outcome.changes;
    return finish(outcome.status, { value: outcome.value, error: outcome.error, message: outcome.message, violated: outcome.violated });
  }

  close(): void {
    this.db.close();
  }

  async #obtainPlan(spec: Spec, operation: string, entry: AuditEntry): Promise<Obtained> {
    const app = spec.application;
    const open = this.issues.open(app, operation);
    if (open) return { result: 'SPEC_ISSUE', message: describeIssue(open) };
    entry.executionMode = 'INTERPRETIVE';
    let planning: PlanningResult;
    try {
      planning = await this.#planner.plan(spec, operation);
    } catch (error) {
      if (error instanceof LlmUnavailableError) return { result: 'LLM_UNAVAILABLE', message: error.message };
      throw error;
    }
    recordUsage(entry, planning.usage);
    const { status, issue } = planning;
    if (issue) {
      const created = this.issues.create({
        app,
        operation,
        specVersion: spec.version,
        type: issue.type,
        reason: issue.reason,
        dependencies: issueDependencies(spec, operation),
      });
      return { result: 'SPEC_ISSUE', message: describeIssue(created) };
    }
    if (status === 'ISSUE') throw new Error(`Planer meldet für ${operation} eine Issue ohne Inhalt`);
    const stored = this.plans.create({
      app,
      operation,
      specVersion: spec.version,
      plan: planning.plan,
      status,
      dependencies: planning.dependencies,
      report: planning.report,
      model: planning.usage.at(-1)?.model ?? 'unbekannt',
    });
    entry.planId = stored.id;
    entry.planVersion = stored.version;
    if (stored.status === 'REJECTED') {
      return { result: 'PLANNING_FAILED', message: planning.report.attempts.at(-1)?.errors.join('; ') ?? '' };
    }
    return { plan: stored };
  }

  #finish(entry: AuditEntry, started: number, result: ResultStatus, details: ResultDetails = {}): ExecutionResult {
    Object.assign(entry, details, { result, durationMs: Math.round(performance.now() - started) });
    this.audit.write(entry);
    return { executionId: entry.id, status: result, mode: entry.executionMode, planId: entry.planId, ...details };
  }

  #spec(app: string): Spec {
    const spec = this.specs.active(app);
    if (!spec) throw new Error(`Anwendung ${app} ist nicht geladen`);
    return spec;
  }

  #entry(spec: Spec, operation: string, actor: Actor): AuditEntry {
    return {
      id: `exec-${randomUUID()}`,
      application: spec.application,
      specVersion: spec.version,
      operation,
      actor,
      planId: null,
      planVersion: null,
      executionMode: 'NONE',
      aiInvocations: 0,
      tokensIn: 0,
      tokensOut: 0,
      costUsd: 0,
      validation: { input: 'SKIPPED', policy: 'SKIPPED', invariants: 'SKIPPED' },
      result: 'SUCCESS',
      trace: [],
      changes: [],
      durationMs: 0,
      createdAt: new Date().toISOString(),
    };
  }
}

function recordUsage(entry: AuditEntry, usage: LlmUsage[]): void {
  entry.aiInvocations = usage.length;
  entry.tokensIn = usage.reduce((sum, item) => sum + item.tokensIn, 0);
  entry.tokensOut = usage.reduce((sum, item) => sum + item.tokensOut, 0);
  entry.costUsd = usage.reduce((sum, item) => sum + item.costUsd, 0);
}
```

`status` ist eine Konstante aus der Destrukturierung; nach `status === 'ISSUE'` schließt TypeScript den Fall aus, und `plans.create` bekommt einen gültigen `PlanStatus`.

- [ ] **Step 5: Tests und Typprüfung**

Run: `npm run test:one -- test/planner/planner.test.ts`
Expected: PASS, 11 Tests.

Run: `npm run test:one -- test/acceptance-lifecycle.test.ts`
Expected: PASS, 1 Test.

Run: `npm test`
Expected: PASS, alle Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add src/planner/planner.ts src/planner/prompt.ts src/runtime.ts test/planner/planner.test.ts test/acceptance-lifecycle.test.ts
git commit -m "AKR: Specification Issues sperren die Operation"
```

---

### Task 7: Runtime-Lebenszyklus: neue Version, replan, invalidate, Probelauf, Kostenlimit

**Files:**
- Modify: `src/planner/llm.ts`, `src/planner/fake.ts`, `src/planner/prompt.ts`, `usecases/order-management/fake.ts`, `src/runtime.ts`, `src/cli.ts`
- Test: `test/planner/planner.test.ts`, `test/acceptance-lifecycle.test.ts`

- [ ] **Step 1: Failing Tests schreiben**

An `test/planner/planner.test.ts` anhängen:

```ts
test('FakeLlm bevorzugt Antworten für die Spezifikationsversion', async () => {
  const llm = new FakeLlm().register({ 'plan:X': 'allgemein', 'plan:X@2.0': 'für 2.0' });
  assert.equal((await llm.complete({ purpose: 'plan:X', variant: '2.0', system: '', prompt: '' })).text, 'für 2.0');
  assert.equal((await llm.complete({ purpose: 'plan:X', variant: '1.0', system: '', prompt: '' })).text, 'allgemein');
  assert.equal(buildPlanningRequest(spec, 'CreateOrder', builtinCapabilities()).variant, '1.0');
});
```

In `test/acceptance-lifecycle.test.ts` ersetzen:

```ts
import { test } from 'node:test';
import { FakeLlm } from '../src/planner/fake.ts';
import { fixtures } from '../usecases/order-management/fake.ts';
import { APP, customer, orderRuntime } from './helpers/runtime.ts';
```

durch:

```ts
import { test } from 'node:test';
import { explain } from '../src/audit/audit.ts';
import { FakeLlm } from '../src/planner/fake.ts';
import { Runtime } from '../src/runtime.ts';
import { fixtures } from '../usecases/order-management/fake.ts';
import { admin, APP, customer, entities, orderRuntime, stock } from './helpers/runtime.ts';
import { SPEC_V2 } from './helpers/spec.ts';
```

An `test/acceptance-lifecycle.test.ts` anhängen:

```ts
const totalPrice = (value: unknown): number => (value as { totalPrice: number }).totalPrice;

test('AK-07 eine Spezifikationsänderung invalidiert alle betroffenen Pläne', async () => {
  const { runtime } = orderRuntime();
  const created = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
  await runtime.execute(APP, 'CalculateOffer', offer(1), customer);
  await runtime.execute(APP, 'CancelOrder', { orderId: (created.value as { orderId: string }).orderId }, customer);
  const pending = await runtime.execute(APP, 'UpdateCustomer', { customerId: 'c1', name: 'Kim B.' }, admin);
  runtime.approve(pending.planId!);

  const report = runtime.loadSpec(SPEC_V2);
  assert.equal(report.previousVersion, '1.0');
  assert.deepEqual(report.plans.map((plan) => [plan.operation, plan.action, plan.status]), [
    ['CalculateOffer', 'INVALIDATE', 'INVALIDATED'],
    ['CancelOrder', 'INVALIDATE', 'INVALIDATED'],
    ['CreateOrder', 'INVALIDATE', 'INVALIDATED'],
    ['UpdateCustomer', 'CARRY', 'VALIDATED'],
  ]);
  assert.ok(report.plans.filter((plan) => plan.action === 'INVALIDATE').every((plan) => plan.reason === 'geändert: rule:Preisberechnung'));
  assert.equal(runtime.plans.get(created.planId!)?.status, 'INVALIDATED');
  const carried = report.plans.find((plan) => plan.operation === 'UpdateCustomer')!;
  assert.equal(runtime.plans.get(carried.newPlanId!)?.specVersion, '2.0');
});

test('AK-08 nach Aktivierung laufen keine inkompatiblen Pläne mehr', async () => {
  const { runtime, llm } = orderRuntime();
  const before = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.equal(totalPrice(before.value), 114);
  runtime.loadSpec(SPEC_V2);
  const after = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.deepEqual([after.status, after.mode, totalPrice(after.value)], ['SUCCESS', 'INTERPRETIVE', 108]);
  assert.notEqual(after.planId, before.planId);
  assert.equal(runtime.audit.get(after.executionId)?.specVersion, '2.0');
  assert.equal(llm.calls('plan:CalculateOffer'), 2);
  assert.throws(() => runtime.loadSpec(SPEC_V2.replace('version: "2.0"', 'version: "3.0"').replace('    stock: Integer', '')), /nicht kompatibel zu 2\.0/);
  assert.equal(runtime.specs.activeVersion(APP), '2.0');
});

test('AK-15 KI- und Ausführungskosten sind je Anwendung und Operation messbar', async () => {
  const { runtime } = orderRuntime();
  const first = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
  await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
  await runtime.execute(APP, 'CalculateOffer', offer(1), customer);
  const cost = runtime.audit.get(first.executionId)!.costUsd;
  assert.ok(cost > 0);
  const stats = runtime.audit.stats(APP);
  assert.deepEqual(stats.map((row) => row.operation), ['CalculateOffer', 'CreateOrder', 'seed']);
  const createOrder = stats.find((row) => row.operation === 'CreateOrder')!;
  assert.deepEqual([createOrder.executions, createOrder.interpretive, createOrder.cached, createOrder.aiInvocations, createOrder.costUsd], [2, 1, 1, 1, cost]);
  assert.ok(createOrder.tokensIn > 0 && createOrder.durationMs >= 0);
});

test('AK-15 ein Kostenlimit stoppt neue Planungen, gecachte Pläne laufen weiter', async () => {
  const { runtime, llm } = orderRuntime({ runtime: (dbPath, fake) => new Runtime({ dbPath, llm: fake, costLimits: { [APP]: 0.000001 } }) });
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).status, 'SUCCESS');
  const blocked = await runtime.execute(APP, 'CalculateOffer', offer(1), customer);
  assert.equal(blocked.status, 'COST_LIMIT');
  assert.match(blocked.message ?? '', /^Kostenlimit von 0\.000001 USD für OrderManagement erreicht/);
  assert.equal(llm.calls('plan:CalculateOffer'), 0);
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).mode, 'CACHED');
});

test('AK-17 eine neue Spezifikationsversion schließt die Issue und gibt die Operation frei', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', AMBIGUOUS);
  const { runtime } = orderRuntime({ llm });
  const blocked = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  const report = runtime.loadSpec(SPEC_V2);
  assert.equal(report.closedIssues.length, 1);
  assert.equal(runtime.issues.list(APP)[0]?.status, 'CLOSED');
  const result = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.deepEqual([blocked.status, result.status, totalPrice(result.value)], ['SPEC_ISSUE', 'SUCCESS', 108]);
});

test('AK-19 eine Optimierung lässt sich ohne Spezifikationsänderung zurücknehmen', async () => {
  const { runtime, llm } = orderRuntime();
  const first = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).mode, 'CACHED');
  assert.equal(runtime.invalidate(first.planId!).status, 'INVALIDATED');
  const after = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
  assert.deepEqual([after.status, after.mode], ['SUCCESS', 'INTERPRETIVE']);
  assert.notEqual(after.planId, first.planId);
  assert.equal(llm.calls('plan:CreateOrder'), 2);
  assert.equal(runtime.specs.activeVersion(APP), '1.0');
  assert.throws(() => runtime.invalidate(first.planId!), /ist nicht aktiv/);
});

test('AK-21 Pläne lassen sich vor der Freigabe ohne Seiteneffekte testen', async () => {
  const { runtime } = orderRuntime();
  const input = { customerId: 'c1', email: 'kim@neu.example.org' };
  const pending = await runtime.execute(APP, 'UpdateCustomer', input, admin);
  assert.equal(pending.status, 'AWAITING_APPROVAL');
  const before = entities(runtime).snapshot();
  const dry = await runtime.execute(APP, 'UpdateCustomer', input, admin, { dryRun: true });
  assert.deepEqual([dry.status, dry.dryRun, dry.planId], ['SUCCESS', true, pending.planId]);
  assert.deepEqual(dry.value, { id: 'c1', name: 'Kim Berger', email: 'kim@neu.example.org' });
  assert.deepEqual(dry.changes?.map((change) => [change.type, change.id]), [['Customer', 'c1']]);
  assert.equal(entities(runtime).snapshot(), before);
  assert.equal(runtime.plans.get(pending.planId!)?.status, 'PENDING_APPROVAL');
  assert.match(explain(runtime.audit.get(dry.executionId)!), /Probelauf: Änderungen geprüft und verworfen/);

  const dryOrder = await runtime.execute(APP, 'CreateOrder', order('p1', 5), customer, { dryRun: true });
  assert.deepEqual([dryOrder.status, totalPrice(dryOrder.value)], ['SUCCESS', 50]);
  assert.equal(stock(runtime, 'p1'), 100);
  assert.deepEqual(entities(runtime).all('Order'), []);
  assert.equal((runtime.db.prepare('SELECT count(*) AS n FROM outbox').get() as unknown as { n: number }).n, 0);
});

test('load mit replan plant invalidierte Operationen sofort neu', async () => {
  const { runtime, llm } = orderRuntime();
  await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  const report = runtime.loadSpec(SPEC_V2);
  const replanned = await runtime.replan(APP, report.plans.filter((plan) => plan.action === 'INVALIDATE').map((plan) => plan.operation));
  assert.deepEqual(replanned.map(({ operation, result }) => [operation, result.status, result.mode]), [['CalculateOffer', 'PLANNED', 'INTERPRETIVE']]);
  const next = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.deepEqual([next.mode, next.planId, totalPrice(next.value)], ['CACHED', replanned[0]?.result.planId, 108]);
  assert.equal(llm.calls('plan:CalculateOffer'), 2);
});
```

- [ ] **Step 2: Tests laufen lassen**

Run: `npm run test:one -- test/acceptance-lifecycle.test.ts`
Expected: FAIL, `runtime.invalidate is not a function` und `report.plans` ist `undefined`.

- [ ] **Step 3: Variante je Spezifikationsversion**

In `src/planner/llm.ts` ersetzen:

```ts
  purpose: string;
  system: string;
```

durch:

```ts
  purpose: string;
  /** Spezifikationsversion; das Fake-LLM bevorzugt Antworten unter `<purpose>@<variant>`. */
  variant?: string;
  system: string;
```

In `src/planner/fake.ts` ersetzen:

```ts
    const answer = queued && queued.length > 0 ? queued.shift() : this.#fixtures.get(request.purpose);
```

durch:

```ts
    const answer = queued && queued.length > 0 ? queued.shift() : this.#fixture(request);
```

und ersetzen:

```ts
    return { text, usage: { model: this.name, tokensIn, tokensOut, costUsd: (tokensIn * 3 + tokensOut * 15) / 1_000_000 } };
  }
```

durch:

```ts
    return { text, usage: { model: this.name, tokensIn, tokensOut, costUsd: (tokensIn * 3 + tokensOut * 15) / 1_000_000 } };
  }

  #fixture(request: LlmRequest): Json | undefined {
    const specific = request.variant === undefined ? undefined : this.#fixtures.get(`${request.purpose}@${request.variant}`);
    return specific ?? this.#fixtures.get(request.purpose);
  }
```

In `src/planner/prompt.ts` ersetzen:

```ts
  return { purpose: `plan:${operationName}`, system: SYSTEM, prompt: sections.join('\n\n') };
```

durch:

```ts
  return { purpose: `plan:${operationName}`, variant: spec.version, system: SYSTEM, prompt: sections.join('\n\n') };
```

In `usecases/order-management/fake.ts` ersetzen:

```ts
  'plan:UpdateCustomer': { plan: updateCustomerPlan },
};
```

durch:

```ts
  'plan:UpdateCustomer': { plan: updateCustomerPlan },
  'plan:CreateOrder@2.0': { plan: createOrderPlan({ discount: '0.9' }) },
  'plan:CalculateOffer@2.0': { plan: calculateOfferPlan('0.9') },
};
```

- [ ] **Step 4: Runtime vervollständigen**

`src/runtime.ts` ersetzen durch:

```ts
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { DatabaseSync } from 'node:sqlite';
import { AuditLog, type AuditEntry, type ExecutionMode, type ResultStatus } from './audit/audit.ts';
import { builtinCapabilities, type CapabilityRegistry } from './capabilities/registry.ts';
import { executePlan, precheck } from './engine/execute.ts';
import type { Json } from './json.ts';
import { LlmUnavailableError, type Llm, type LlmUsage } from './planner/llm.ts';
import { Planner, type PlanningResult } from './planner/planner.ts';
import { issueDependencies } from './plans/dependencies.ts';
import { describeIssue, IssueStore } from './plans/issues.ts';
import { migratePlans, type PlanDecision } from './plans/migration.ts';
import { PlanStore, type PlanStatus, type StoredPlan } from './plans/store.ts';
import { SpecRegistry } from './spec/registry.ts';
import type { Spec } from './spec/types.ts';
import { inTransaction, openDatabase } from './state/db.ts';
import { EntityStore, type Change } from './state/entities.ts';
import type { Actor } from './validation/runtime-checks.ts';
import { seedEntities } from './validation/scenarios.ts';

export interface RuntimeOptions {
  dbPath: string;
  llm: Llm;
  registry?: CapabilityRegistry;
  /** Höchstbetrag der KI-Kosten in USD je Anwendung; ist er erreicht, wird nicht mehr geplant. */
  costLimits?: Record<string, number>;
}

export interface ExecuteOptions {
  /** Ausführen und prüfen, aber nichts speichern; läuft auch mit Plänen, die auf Freigabe warten. */
  dryRun?: boolean;
}

export interface ExecutionResult {
  executionId: string;
  status: ResultStatus;
  mode: ExecutionMode;
  planId: string | null;
  dryRun: boolean;
  value?: Json;
  error?: string;
  message?: string;
  violated?: string[];
  /** Nur beim Probelauf: die geprüften und verworfenen Änderungen. */
  changes?: Change[];
}

export interface PlanTransition {
  operation: string;
  planId: string;
  action: PlanDecision['action'];
  status: PlanStatus;
  newPlanId?: string;
  reason: string;
}

export interface LoadReport {
  spec: Spec;
  previousVersion: string | null;
  plans: PlanTransition[];
  closedIssues: string[];
}

type ResultDetails = Pick<ExecutionResult, 'value' | 'error' | 'message' | 'violated' | 'changes'>;
type Obtained = { plan: StoredPlan } | { result: ResultStatus; message: string };

export class Runtime {
  readonly db: DatabaseSync;
  readonly specs: SpecRegistry;
  readonly plans: PlanStore;
  readonly issues: IssueStore;
  readonly audit: AuditLog;
  readonly registry: CapabilityRegistry;
  readonly #planner: Planner;
  readonly #costLimits: Record<string, number>;

  constructor(options: RuntimeOptions) {
    this.db = openDatabase(options.dbPath);
    this.specs = new SpecRegistry(this.db);
    this.plans = new PlanStore(this.db);
    this.issues = new IssueStore(this.db);
    this.audit = new AuditLog(this.db);
    this.registry = options.registry ?? builtinCapabilities();
    this.#planner = new Planner(options.llm, this.registry);
    this.#costLimits = options.costLimits ?? {};
  }

  /**
   * Aktiviert eine Spezifikationsversion. Pläne der bisher aktiven Version werden übernommen oder invalidiert und Issues
   * mit geänderter Operation oder Regel geschlossen, in derselben Transaktion wie die Aktivierung.
   */
  loadSpec(source: string): LoadReport {
    const spec = this.specs.check(source);
    const previous = this.specs.active(spec.application);
    const switching = previous !== undefined && previous.version !== spec.version;
    const decisions = previous && switching ? migratePlans(spec, this.plans.active(spec.application, previous.version), this.registry) : [];
    const report: LoadReport = { spec, previousVersion: previous?.version ?? null, plans: [], closedIssues: [] };
    inTransaction(this.db, () => {
      this.specs.activate(spec);
      report.plans = decisions.map((decision) => this.#applyDecision(spec, decision));
      if (switching) report.closedIssues = this.issues.closeChanged(spec).map((issue) => issue.id);
    });
    return report;
  }

  seed(app: string, data: Record<string, Record<string, Json>[]>, actor: Actor = { id: 'seed', roles: [] }): void {
    const started = performance.now();
    const spec = this.#spec(app);
    const entities = new EntityStore(this.db, app, spec);
    inTransaction(this.db, () => seedEntities(entities, data));
    const entry = this.#entry(spec, 'seed', actor);
    entry.changes = entities.changes;
    entry.durationMs = Math.round(performance.now() - started);
    this.audit.write(entry);
  }

  approve(planId: string): StoredPlan {
    const stored = this.plans.get(planId);
    if (!stored || stored.status !== 'PENDING_APPROVAL') throw new Error(`Plan ${planId} wartet nicht auf Freigabe`);
    this.plans.setStatus(planId, 'VALIDATED');
    return { ...stored, status: 'VALIDATED' };
  }

  invalidate(planId: string): StoredPlan {
    const stored = this.plans.get(planId);
    if (!stored || (stored.status !== 'VALIDATED' && stored.status !== 'PENDING_APPROVAL')) throw new Error(`Plan ${planId} ist nicht aktiv`);
    this.plans.setStatus(planId, 'INVALIDATED');
    return { ...stored, status: 'INVALIDATED' };
  }

  /** Plant Operationen ohne aktiven Plan sofort statt bei ihrer nächsten Ausführung. */
  async replan(app: string, operations: string[], actor: Actor = { id: 'replan', roles: [] }): Promise<{ operation: string; result: ExecutionResult }[]> {
    const spec = this.#spec(app);
    const results: { operation: string; result: ExecutionResult }[] = [];
    for (const operation of operations) {
      if (this.plans.current(app, operation, spec.version)) continue;
      const started = performance.now();
      const entry = this.#entry(spec, operation, actor);
      const obtained = await this.#obtainPlan(spec, operation, entry);
      const result =
        'result' in obtained ? this.#finish(entry, started, obtained.result, { message: obtained.message }) : this.#finish(entry, started, 'PLANNED');
      results.push({ operation, result });
    }
    return results;
  }

  async execute(app: string, operation: string, input: unknown, actor: Actor, options: ExecuteOptions = {}): Promise<ExecutionResult> {
    const started = performance.now();
    const dryRun = options.dryRun === true;
    const spec = this.#spec(app);
    const entry = this.#entry(spec, operation, actor);
    entry.dryRun = dryRun;
    const finish = (result: ResultStatus, details: ResultDetails = {}): ExecutionResult => this.#finish(entry, started, result, details);

    const pre = precheck(spec, operation, input, actor);
    if (!pre.ok) {
      entry.validation.input = pre.outcome.status === 'INVALID_INPUT' ? 'FAILED' : 'PASSED';
      entry.validation.policy = pre.outcome.status === 'FORBIDDEN' ? 'FAILED' : 'SKIPPED';
      return finish(pre.outcome.status, { message: pre.outcome.message });
    }
    entry.validation.input = 'PASSED';
    entry.validation.policy = 'PASSED';

    let stored = this.plans.current(app, operation, spec.version);
    if (stored) {
      entry.executionMode = 'CACHED';
    } else {
      const obtained = await this.#obtainPlan(spec, operation, entry);
      if ('result' in obtained) return finish(obtained.result, { message: obtained.message });
      stored = obtained.plan;
    }
    entry.planId = stored.id;
    entry.planVersion = stored.version;
    if (stored.status === 'PENDING_APPROVAL' && !dryRun) {
      return finish('AWAITING_APPROVAL', { message: `Plan ${stored.id} wartet auf Freigabe (akr approve ${stored.id})` });
    }
    if (!stored.plan) throw new Error(`Plan ${stored.id} hat keinen Inhalt`);

    const planId = stored.id;
    const runnable = new Set<PlanStatus>(dryRun ? ['VALIDATED', 'PENDING_APPROVAL'] : ['VALIDATED']);
    const guard = (): string | undefined => {
      const active = this.specs.activeVersion(app);
      if (active !== spec.version) return `${app} ${spec.version} ist nicht mehr aktiv (aktiv: ${active ?? 'keine'})`;
      const status = this.plans.get(planId)?.status;
      return status !== undefined && runnable.has(status) ? undefined : `Plan ${planId} ist nicht mehr ausführbar (${status ?? 'gelöscht'})`;
    };
    const outcome = executePlan(this.db, spec, stored.plan, pre.input, this.registry, entry.id, { dryRun, guard });
    if (outcome.status === 'INVARIANT_VIOLATED') this.plans.setStatus(stored.id, 'INVALIDATED');
    entry.validation.invariants = outcome.status === 'SUCCESS' ? 'PASSED' : outcome.status === 'INVARIANT_VIOLATED' ? 'FAILED' : 'SKIPPED';
    entry.trace = outcome.trace;
    entry.changes = outcome.changes;
    return finish(outcome.status, {
      value: outcome.value,
      error: outcome.error,
      message: outcome.message,
      violated: outcome.violated,
      ...(dryRun ? { changes: outcome.changes } : {}),
    });
  }

  close(): void {
    this.db.close();
  }

  async #obtainPlan(spec: Spec, operation: string, entry: AuditEntry): Promise<Obtained> {
    const app = spec.application;
    const open = this.issues.open(app, operation);
    if (open) return { result: 'SPEC_ISSUE', message: describeIssue(open) };
    const limit = this.#costLimits[app];
    if (limit !== undefined) {
      const spent = this.audit.spentUsd(app);
      if (spent >= limit) return { result: 'COST_LIMIT', message: `Kostenlimit von ${limit} USD für ${app} erreicht (verbraucht ${spent.toFixed(6)} USD)` };
    }
    entry.executionMode = 'INTERPRETIVE';
    let planning: PlanningResult;
    try {
      planning = await this.#planner.plan(spec, operation);
    } catch (error) {
      if (error instanceof LlmUnavailableError) return { result: 'LLM_UNAVAILABLE', message: error.message };
      throw error;
    }
    recordUsage(entry, planning.usage);
    const { status, issue } = planning;
    if (issue) {
      const created = this.issues.create({
        app,
        operation,
        specVersion: spec.version,
        type: issue.type,
        reason: issue.reason,
        dependencies: issueDependencies(spec, operation),
      });
      return { result: 'SPEC_ISSUE', message: describeIssue(created) };
    }
    if (status === 'ISSUE') throw new Error(`Planer meldet für ${operation} eine Issue ohne Inhalt`);
    const stored = this.plans.create({
      app,
      operation,
      specVersion: spec.version,
      plan: planning.plan,
      status,
      dependencies: planning.dependencies,
      report: planning.report,
      model: planning.usage.at(-1)?.model ?? 'unbekannt',
    });
    entry.planId = stored.id;
    entry.planVersion = stored.version;
    if (stored.status === 'REJECTED') {
      return { result: 'PLANNING_FAILED', message: planning.report.attempts.at(-1)?.errors.join('; ') ?? '' };
    }
    return { plan: stored };
  }

  #applyDecision(spec: Spec, decision: PlanDecision): PlanTransition {
    const { plan } = decision;
    if (decision.action === 'INVALIDATE') {
      this.plans.setStatus(plan.id, 'INVALIDATED');
      return { operation: plan.operation, planId: plan.id, action: 'INVALIDATE', status: 'INVALIDATED', reason: decision.reason };
    }
    const carried = this.plans.create({
      app: plan.app,
      operation: plan.operation,
      specVersion: spec.version,
      plan: plan.plan,
      status: decision.status,
      dependencies: decision.dependencies,
      report: { carriedFrom: plan.id, reason: decision.reason },
      model: plan.model,
    });
    return { operation: plan.operation, planId: plan.id, action: 'CARRY', status: carried.status, newPlanId: carried.id, reason: decision.reason };
  }

  #finish(entry: AuditEntry, started: number, result: ResultStatus, details: ResultDetails = {}): ExecutionResult {
    Object.assign(entry, details, { result, durationMs: Math.round(performance.now() - started) });
    this.audit.write(entry);
    return { executionId: entry.id, status: result, mode: entry.executionMode, planId: entry.planId, dryRun: entry.dryRun === true, ...details };
  }

  #spec(app: string): Spec {
    const spec = this.specs.active(app);
    if (!spec) throw new Error(`Anwendung ${app} ist nicht geladen`);
    return spec;
  }

  #entry(spec: Spec, operation: string, actor: Actor): AuditEntry {
    return {
      id: `exec-${randomUUID()}`,
      application: spec.application,
      specVersion: spec.version,
      operation,
      actor,
      planId: null,
      planVersion: null,
      executionMode: 'NONE',
      aiInvocations: 0,
      tokensIn: 0,
      tokensOut: 0,
      costUsd: 0,
      validation: { input: 'SKIPPED', policy: 'SKIPPED', invariants: 'SKIPPED' },
      result: 'SUCCESS',
      trace: [],
      changes: [],
      durationMs: 0,
      createdAt: new Date().toISOString(),
    };
  }
}

function recordUsage(entry: AuditEntry, usage: LlmUsage[]): void {
  entry.aiInvocations = usage.length;
  entry.tokensIn = usage.reduce((sum, item) => sum + item.tokensIn, 0);
  entry.tokensOut = usage.reduce((sum, item) => sum + item.tokensOut, 0);
  entry.costUsd = usage.reduce((sum, item) => sum + item.costUsd, 0);
}
```

Ein übernommener Plan wird als neue Planversion mit derselben IR angelegt; der alte Eintrag bleibt der Version zugeordnet, unter der frühere Ausführungen liefen (AK-14).

In `src/cli.ts` ersetzen (`loadSpec` liefert jetzt einen `LoadReport`; Task 10 schreibt den Befehl vollständig):

```ts
        const spec = runtime.loadSpec(readFileSync(required(target, 'Datei'), 'utf8'));
```

durch:

```ts
        const { spec } = runtime.loadSpec(readFileSync(required(target, 'Datei'), 'utf8'));
```

- [ ] **Step 5: Tests und Typprüfung**

Run: `npm run test:one -- test/acceptance-lifecycle.test.ts`
Expected: PASS, 9 Tests.

Run: `npm test`
Expected: PASS, alle Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add src/planner/llm.ts src/planner/fake.ts src/planner/prompt.ts usecases/order-management/fake.ts src/runtime.ts src/cli.ts test/planner/planner.test.ts test/acceptance-lifecycle.test.ts
git commit -m "AKR: Lebenszyklus mit neuer Version, replan, invalidate, Probelauf und Kostenlimit"
```

---

### Task 8: Mehrere Anwendungen und parallele Ausführung

**Files:**
- Create: `test/helpers/order-worker.ts`
- Test: `test/acceptance-lifecycle.test.ts`

Kein Produktionscode: Die Tests weisen nach, was Plan 1 und Task 7 schon leisten (Trennung über `app`, `BEGIN IMMEDIATE`, Wächter).

- [ ] **Step 1: Worker anlegen**

`test/helpers/order-worker.ts`:

```ts
import { parentPort, workerData } from 'node:worker_threads';
import { FakeLlm } from '../../src/planner/fake.ts';
import { Runtime } from '../../src/runtime.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';
import { APP, customer } from './runtime.ts';

const { dbPath, orders } = workerData as { dbPath: string; orders: number };
const runtime = new Runtime({ dbPath, llm: new FakeLlm().register(fixtures) });
const results: string[] = [];
for (let i = 0; i < orders; i++) {
  const result = await runtime.execute(APP, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p2', quantity: 1 }] }, customer);
  results.push(result.error ?? result.status);
}
runtime.close();
parentPort!.postMessage(results);
```

- [ ] **Step 2: Tests schreiben**

In `test/acceptance-lifecycle.test.ts` ersetzen:

```ts
import { test } from 'node:test';
```

durch:

```ts
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import type { Json } from '../src/json.ts';
```

An `test/acceptance-lifecycle.test.ts` anhängen:

```ts
const WAREHOUSE_SPEC = [
  'application: Warehouse',
  'version: "1"',
  'entities:',
  '  Product:',
  '    name: String',
  '    stock: Integer',
  'operations:',
  '  Restock:',
  '    input:',
  '      productId: UUID',
  '      quantity: Integer',
  '    require:',
  '      - The product exists.',
  '    effect:',
  '      - Increase the stock of the product by the quantity.',
  'policies:',
  '  Restock: { roles: [CLERK] }',
  'scenarios:',
  '  RestockAddsStock:',
  '    given:',
  '      Product: [{ id: w1, name: Palette, stock: 1 }]',
  '    when: { operation: Restock, as: CLERK, input: { productId: w1, quantity: 5 } }',
  `    then: { expect: ["Product['w1'].stock == 6"] }`,
].join('\n');

const RESTOCK: Json = {
  operation: 'Restock',
  steps: [
    { load: { entity: 'Product', id: 'input.productId', as: 'product' } },
    { assert: { cond: 'product != null', error: 'PRODUCT_NOT_FOUND' } },
    { update: { entity: 'Product', id: 'product.id', set: { stock: 'product.stock + input.quantity' } } },
  ],
};

test('AK-18 mehrere Fachanwendungen laufen isoliert auf derselben Runtime', async () => {
  const llm = new FakeLlm().register(fixtures).register({ 'plan:Restock': { plan: RESTOCK } });
  const { runtime } = orderRuntime({ llm });
  runtime.loadSpec(WAREHOUSE_SPEC);
  runtime.seed('Warehouse', { Product: [{ id: 'p1', name: 'Palette', stock: 1 }] });
  const clerk = { id: 'lou', roles: ['CLERK'] };

  assert.equal((await runtime.execute('Warehouse', 'Restock', { productId: 'p1', quantity: 5 }, clerk)).status, 'SUCCESS');
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer)).status, 'SUCCESS');
  assert.equal((entities(runtime, 'Warehouse').get('Product', 'p1') as { stock: number }).stock, 6);
  assert.equal(stock(runtime, 'p1'), 98);

  assert.equal((await runtime.execute('Warehouse', 'Restock', { productId: 'p1', quantity: 5 }, customer)).status, 'FORBIDDEN');
  assert.equal((await runtime.execute(APP, 'Restock', { productId: 'p1', quantity: 5 }, clerk)).status, 'INVALID_INPUT');
  assert.deepEqual(runtime.specs.applications(), ['OrderManagement', 'Warehouse']);
  assert.deepEqual(runtime.plans.list('Warehouse').map((plan) => plan.operation), ['Restock']);
  assert.deepEqual(runtime.audit.stats('Warehouse').map((row) => row.operation), ['Restock', 'seed']);
});

test('AK-22 parallele Ausführungen verletzen keine Konsistenzbedingungen', async () => {
  const { runtime, dbPath } = orderRuntime();
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p2', 10), customer)).status, 'SUCCESS');
  const run = (): Promise<string[]> =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./helpers/order-worker.ts', import.meta.url), { workerData: { dbPath, orders: 8 } });
      worker.once('message', resolve);
      worker.once('error', reject);
    });
  const results = (await Promise.all([run(), run()])).flat();
  assert.equal(results.filter((result) => result === 'SUCCESS').length, 10);
  assert.equal(results.filter((result) => result === 'INSUFFICIENT_STOCK').length, 6);
  assert.equal(stock(runtime, 'p2'), 0);
  assert.equal(entities(runtime).all('Order').length, 11);
});
```

Die erste Bestellung im Haupt-Thread legt den Plan an; danach buchen zwei Worker mit eigener Verbindung je achtmal ein Stück von `p2` (Bestand 10). Worker erben `--experimental-strip-types` aus `process.execArgv`.

- [ ] **Step 3: Tests laufen lassen**

Run: `npm run test:one -- test/acceptance-lifecycle.test.ts`
Expected: PASS, 11 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

Scheitert AK-22 mit `database is locked`, ist das ein Befund (Sperre wird nicht abgewartet), kein Anlass, den Test abzuschwächen: Ursache mit superpowers:systematic-debugging klären.

- [ ] **Step 4: Commit**

```bash
git add test/helpers/order-worker.ts test/acceptance-lifecycle.test.ts
git commit -m "AKR: Akzeptanztests für mehrere Anwendungen und parallele Ausführung"
```

---

### Task 9: OpenRouter-Adapter und Auswahl des LLM

**Files:**
- Create: `src/planner/openrouter.ts`, `src/planner/select.ts`, `.env.example`
- Test: `test/planner/openrouter.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/planner/openrouter.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LlmUnavailableError, type LlmRequest } from '../../src/planner/llm.ts';
import { OpenRouterLlm } from '../../src/planner/openrouter.ts';
import { DEFAULT_MODEL, llmFromEnv } from '../../src/planner/select.ts';

const request: LlmRequest = { purpose: 'plan:X', system: 'System', prompt: 'Prompt' };
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('OpenRouter: Anfrage mit Antwortschema, Antwort mit Tokens und Kosten', async () => {
  const sent: { url: string; init: RequestInit | undefined }[] = [];
  const llm = new OpenRouterLlm({
    apiKey: 'sk-test',
    model: 'anthropic/test',
    fetch: async (input, init) => {
      sent.push({ url: String(input), init });
      return json({ model: 'anthropic/test-1', choices: [{ message: { content: '{"plan":{}}' } }], usage: { prompt_tokens: 120, completion_tokens: 30, cost: 0.0021 } });
    },
  });
  assert.deepEqual(await llm.complete(request), { text: '{"plan":{}}', usage: { model: 'anthropic/test-1', tokensIn: 120, tokensOut: 30, costUsd: 0.0021 } });
  assert.equal(llm.name, 'openrouter:anthropic/test');
  assert.equal(sent[0]?.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal((sent[0]?.init?.headers as Record<string, string>).authorization, 'Bearer sk-test');
  const body = JSON.parse(String(sent[0]?.init?.body)) as {
    model: string;
    messages: { role: string; content: string }[];
    response_format: { type: string; json_schema: { schema: unknown } };
  };
  assert.equal(body.model, 'anthropic/test');
  assert.deepEqual(body.messages, [{ role: 'system', content: 'System' }, { role: 'user', content: 'Prompt' }]);
  assert.equal(body.response_format.type, 'json_schema');
  const schema = JSON.stringify(body.response_format.json_schema.schema);
  assert.ok(schema.includes('"steps"') && schema.includes('AMBIGUOUS_SPECIFICATION'), schema);
});

test('OpenRouter: Netz-, HTTP- und Formatfehler machen das LLM unerreichbar', async () => {
  const withFetch = (fetch: typeof globalThis.fetch) => new OpenRouterLlm({ apiKey: 'k', model: 'm', fetch });
  await assert.rejects(
    withFetch(async () => {
      throw new TypeError('fetch failed');
    }).complete(request),
    (error: unknown) => error instanceof LlmUnavailableError && /nicht erreichbar: fetch failed/.test(error.message),
  );
  await assert.rejects(withFetch(async () => new Response('rate limited', { status: 429 })).complete(request), /HTTP 429: rate limited/);
  await assert.rejects(withFetch(async () => json({ choices: [{ message: { content: null } }] })).complete(request), /ohne Inhalt/);
  await assert.rejects(withFetch(async () => json({ error: 'x' })).complete(request), /Antwort unerwartet/);
});

test('llmFromEnv wählt Fake oder OpenRouter', async () => {
  assert.equal((await llmFromEnv({})).name, 'fake');
  assert.equal((await llmFromEnv({ AKR_LLM: 'openrouter', OPENROUTER_API_KEY: 'k' })).name, `openrouter:${DEFAULT_MODEL}`);
  assert.equal((await llmFromEnv({ AKR_LLM: 'openrouter', OPENROUTER_API_KEY: 'k', AKR_MODEL: 'x/y' })).name, 'openrouter:x/y');
  await assert.rejects(llmFromEnv({ AKR_LLM: 'openrouter' }), /OPENROUTER_API_KEY fehlt/);
  await assert.rejects(llmFromEnv({ AKR_LLM: 'gpt' }), /AKR_LLM=gpt wird nicht unterstützt/);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/planner/openrouter.test.ts`
Expected: FAIL, `Cannot find module …/src/planner/openrouter.ts`.

- [ ] **Step 3: Implementieren**

`src/planner/openrouter.ts`:

```ts
import { z } from 'zod';
import { AnswerSchema } from '../ir/plan.ts';
import { LlmUnavailableError, type Llm, type LlmRequest, type LlmResponse } from './llm.ts';

export interface OpenRouterOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

const ANSWER_JSON_SCHEMA = z.toJSONSchema(AnswerSchema, { io: 'input' });

const CompletionSchema = z.object({
  model: z.string().optional(),
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable().optional() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number(), cost: z.number().optional() }).optional(),
});

export class OpenRouterLlm implements Llm {
  readonly name: string;
  readonly #apiKey: string;
  readonly #model: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #timeoutMs: number;

  constructor(options: OpenRouterOptions) {
    this.name = `openrouter:${options.model}`;
    this.#apiKey = options.apiKey;
    this.#model = options.model;
    this.#baseUrl = options.baseUrl ?? 'https://openrouter.ai/api/v1';
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#timeoutMs = options.timeoutMs ?? 120_000;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const fetcher = this.#fetch;
    let response: Response;
    try {
      response = await fetcher(`${this.#baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.#apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.#model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          response_format: { type: 'json_schema', json_schema: { name: 'planner_answer', strict: false, schema: ANSWER_JSON_SCHEMA } },
          usage: { include: true },
        }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      throw new LlmUnavailableError(`OpenRouter nicht erreichbar: ${(error as Error).message}`);
    }
    if (!response.ok) {
      throw new LlmUnavailableError(`OpenRouter antwortet mit HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new LlmUnavailableError('OpenRouter-Antwort ist kein JSON');
    }
    const parsed = CompletionSchema.safeParse(body);
    if (!parsed.success) throw new LlmUnavailableError(`OpenRouter-Antwort unerwartet:\n${z.prettifyError(parsed.error)}`);
    const content = parsed.data.choices[0]?.message.content;
    if (!content) throw new LlmUnavailableError('OpenRouter-Antwort ohne Inhalt');
    const usage = parsed.data.usage;
    return {
      text: content,
      usage: {
        model: parsed.data.model ?? this.#model,
        tokensIn: usage?.prompt_tokens ?? 0,
        tokensOut: usage?.completion_tokens ?? 0,
        costUsd: usage?.cost ?? 0,
      },
    };
  }
}
```

`strict: false`, weil `steps` ein Objekt mit beliebigem Capability-Schlüssel ist; ein striktes Schema würde jeden Schritt ablehnen.

`src/planner/select.ts`:

```ts
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Json } from '../json.ts';
import { FakeLlm } from './fake.ts';
import type { Llm } from './llm.ts';
import { OpenRouterLlm } from './openrouter.ts';

export const DEFAULT_MODEL = '~anthropic/claude-sonnet-latest';

/** Wählt das LLM nach AKR_LLM: `fake` (Standard) oder `openrouter`. */
export async function llmFromEnv(env: Record<string, string | undefined>): Promise<Llm> {
  const kind = env.AKR_LLM?.trim() || 'fake';
  if (kind === 'openrouter') {
    const apiKey = env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) throw new Error('OPENROUTER_API_KEY fehlt (siehe .env.example)');
    return new OpenRouterLlm({ apiKey, model: env.AKR_MODEL?.trim() || DEFAULT_MODEL });
  }
  if (kind === 'fake') {
    const modulePath = resolve(env.AKR_FAKE_FIXTURES ?? 'usecases/order-management/fake.ts');
    const module = (await import(pathToFileURL(modulePath).href)) as { fixtures: Record<string, Json> };
    return new FakeLlm().register(module.fixtures);
  }
  throw new Error(`AKR_LLM=${kind} wird nicht unterstützt (fake, openrouter)`);
}
```

`.env.example`:

```
# Key von https://openrouter.ai/keys
OPENROUTER_API_KEY=
# fake (Standard, Antworten aus AKR_FAKE_FIXTURES) oder openrouter
AKR_LLM=openrouter
# Optional, Default: ~anthropic/claude-sonnet-latest
# AKR_MODEL=
# Optional, Default: data/akr.db
# AKR_DB=
# Optional: Kostenlimit in USD je Anwendung als JSON, z. B. {"OrderManagement": 0.5}
# AKR_COST_LIMITS=
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/planner/openrouter.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/planner/openrouter.ts src/planner/select.ts .env.example test/planner/openrouter.test.ts
git commit -m "AKR: OpenRouter-Adapter und Auswahl des LLM aus der Umgebung"
```

---

### Task 10: Kommandozeile für den Lebenszyklus

**Files:**
- Modify: `src/cli.ts`
- Test: `test/cli.test.ts`

- [ ] **Step 1: Failing Test schreiben**

An `test/cli.test.ts` anhängen:

```ts
test('akr: neue Version mit replan, Probelauf, invalidate, issues und stats', () => {
  const db = tempDbPath();
  akr(db, 'load', 'usecases/order-management/spec-v1.yaml');
  akr(db, 'seed', 'usecases/order-management/seed.yaml');
  const offer = ['exec', 'CalculateOffer', '--as', 'CUSTOMER', '--input', '{"positions":[{"productId":"p1","quantity":12}]}'];
  const first = JSON.parse(akr(db, ...offer).out) as { planId: string; value: { totalPrice: number } };
  assert.equal(first.value.totalPrice, 114);

  const load = akr(db, 'load', 'usecases/order-management/spec-v2.yaml', '--replan');
  assert.equal(load.code, 0, load.err);
  assert.match(load.out, /^OrderManagement 2\.0 aktiv$/m);
  assert.match(load.out, new RegExp(`^CalculateOffer\\t${first.planId}\\tinvalidiert\\tgeändert: rule:Preisberechnung$`, 'm'));
  const replanned = /^CalculateOffer\tneu geplant\tPLANNED\t(plan-[0-9a-f]{8})$/m.exec(load.out);
  assert.ok(replanned, load.out);
  const planId = replanned[1]!;

  const second = JSON.parse(akr(db, ...offer).out) as { mode: string; planId: string; value: { totalPrice: number } };
  assert.deepEqual([second.mode, second.planId, second.value.totalPrice], ['CACHED', planId, 108]);

  const dry = akr(db, 'exec', 'CreateOrder', '--as', 'CUSTOMER', '--dry-run', '--input', '{"customerId":"c1","positions":[{"productId":"p1","quantity":2}]}');
  const dryResult = JSON.parse(dry.out) as { status: string; dryRun: boolean; changes: unknown[] };
  assert.deepEqual([dry.code, dryResult.status, dryResult.dryRun, dryResult.changes.length], [0, 'SUCCESS', true, 2]);

  assert.deepEqual(akr(db, 'invalidate', planId), { code: 0, out: `${planId} invalidiert\n`, err: '' });
  assert.match(akr(db, 'plans').out, new RegExp(`^${planId}\\tOrderManagement\\tCalculateOffer\\tv2\\t2\\.0\\tINVALIDATED$`, 'm'));
  assert.equal(akr(db, 'issues').out, '');
  const stats = akr(db, 'stats').out;
  assert.match(stats, /^Anwendung\tOperation\tAusführungen\tInterpretive\tCached\tKI-Aufrufe/);
  assert.match(stats, /^OrderManagement\tCalculateOffer\t3\t2\t1\t2\t/m);
});
```

`CalculateOffer` hat drei Audit-Einträge: die Ausführung unter 1.0 (geplant), die Planung durch `--replan` und die Ausführung unter 2.0 aus dem Cache.

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/cli.test.ts`
Expected: FAIL, `Unknown option '--replan'`.

- [ ] **Step 3: Implementieren**

`src/cli.ts` ersetzen durch:

```ts
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { z } from 'zod';
import { explain } from './audit/audit.ts';
import type { Json } from './json.ts';
import { llmFromEnv } from './planner/select.ts';
import { Runtime } from './runtime.ts';

const HELP = `akr – Adaptive KI-Runtime

  akr load <spec.yaml> [--replan]
  akr seed <daten.yaml> [--app <name>]
  akr exec <operation> --as <rolle[,rolle]> [--input <json>] [--user <id>] [--app <name>] [--dry-run]
  akr plans [--app <name>]
  akr plan <plan-id>
  akr approve <plan-id>
  akr invalidate <plan-id>
  akr issues [--app <name>] [--all]
  akr audit [<ausführungs-id>] [--app <name>]
  akr stats [--app <name>]

Umgebung, auch aus .env: AKR_DB (Standard data/akr.db), AKR_LLM (fake oder openrouter, Standard fake),
OPENROUTER_API_KEY, AKR_MODEL, AKR_FAKE_FIXTURES (Modul mit export fixtures), AKR_COST_LIMITS (JSON, USD je Anwendung)`;

const CostLimitsSchema = z.record(z.string(), z.number().nonnegative());

function costLimits(raw: string | undefined): Record<string, number> {
  if (!raw?.trim()) return {};
  const parsed = CostLimitsSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error(`AKR_COST_LIMITS ungültig, erwartet z. B. {"MeineAnwendung": 0.5}:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} fehlt`);
  return value;
}

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      app: { type: 'string' },
      as: { type: 'string' },
      input: { type: 'string' },
      user: { type: 'string' },
      'dry-run': { type: 'boolean' },
      replan: { type: 'boolean' },
      all: { type: 'boolean' },
    },
  });
  const [command, target] = positionals;
  if (!command || command === 'help') {
    console.log(HELP);
    return command ? 0 : 1;
  }
  if (existsSync('.env')) process.loadEnvFile('.env');
  const runtime = new Runtime({
    dbPath: process.env.AKR_DB ?? 'data/akr.db',
    llm: await llmFromEnv(process.env),
    costLimits: costLimits(process.env.AKR_COST_LIMITS),
  });
  try {
    const app = (): string => {
      if (values.app) return values.app;
      const apps = runtime.specs.applications();
      if (apps.length === 1) return apps[0]!;
      throw new Error(apps.length === 0 ? 'Keine Anwendung geladen' : `Mehrere Anwendungen geladen, --app angeben: ${apps.join(', ')}`);
    };
    switch (command) {
      case 'load': {
        const report = runtime.loadSpec(readFileSync(required(target, 'Datei'), 'utf8'));
        console.log(`${report.spec.application} ${report.spec.version} aktiv`);
        for (const plan of report.plans) {
          const outcome = plan.action === 'CARRY' ? `übernommen als ${plan.newPlanId} (${plan.status})` : 'invalidiert';
          console.log([plan.operation, plan.planId, outcome, plan.reason].join('\t'));
        }
        for (const issue of report.closedIssues) console.log(`Issue ${issue} geschlossen`);
        if (values.replan) {
          const operations = report.plans.filter((plan) => plan.action === 'INVALIDATE').map((plan) => plan.operation);
          for (const { operation, result } of await runtime.replan(report.spec.application, operations)) {
            console.log([operation, 'neu geplant', result.status, result.planId ?? '–'].join('\t'));
          }
        }
        return 0;
      }
      case 'seed': {
        const data = parse(readFileSync(required(target, 'Datei'), 'utf8')) as Record<string, Record<string, Json>[]>;
        runtime.seed(app(), data);
        console.log('Daten importiert');
        return 0;
      }
      case 'exec': {
        const application = app();
        const roles = required(values.as, '--as').split(',').map((role) => role.trim()).filter((role) => role.length > 0);
        const input: unknown = JSON.parse(values.input ?? '{}');
        const result = await runtime.execute(application, required(target, 'Operation'), input, { id: values.user ?? 'cli', roles }, {
          dryRun: values['dry-run'] === true,
        });
        console.log(JSON.stringify(result, null, 2));
        return result.status === 'SUCCESS' ? 0 : 2;
      }
      case 'plans': {
        for (const plan of runtime.plans.list(values.app)) {
          console.log([plan.id, plan.app, plan.operation, `v${plan.version}`, plan.specVersion, plan.status].join('\t'));
        }
        return 0;
      }
      case 'plan': {
        const plan = runtime.plans.get(required(target, 'Plan-ID'));
        if (!plan) throw new Error(`Plan ${target} unbekannt`);
        console.log(JSON.stringify(plan, null, 2));
        return 0;
      }
      case 'approve': {
        console.log(`${runtime.approve(required(target, 'Plan-ID')).id} freigegeben`);
        return 0;
      }
      case 'invalidate': {
        console.log(`${runtime.invalidate(required(target, 'Plan-ID')).id} invalidiert`);
        return 0;
      }
      case 'issues': {
        for (const issue of runtime.issues.list(values.app, values.all ? undefined : 'OPEN')) {
          console.log([issue.id, issue.app, issue.operation, issue.specVersion, issue.status, issue.type, issue.reason].join('\t'));
        }
        return 0;
      }
      case 'audit': {
        if (target) {
          const entry = runtime.audit.get(target);
          if (!entry) throw new Error(`Ausführung ${target} unbekannt`);
          console.log(explain(entry));
          return 0;
        }
        for (const entry of runtime.audit.list(values.app)) {
          console.log([entry.createdAt, entry.id, entry.application, entry.operation, entry.executionMode, entry.result].join('\t'));
        }
        return 0;
      }
      case 'stats': {
        console.log(['Anwendung', 'Operation', 'Ausführungen', 'Interpretive', 'Cached', 'KI-Aufrufe', 'Tokens ein', 'Tokens aus', 'Kosten USD', 'Dauer ms'].join('\t'));
        for (const row of runtime.audit.stats(values.app)) {
          console.log(
            [row.app, row.operation, row.executions, row.interpretive, row.cached, row.aiInvocations, row.tokensIn, row.tokensOut, row.costUsd.toFixed(6), row.durationMs].join('\t'),
          );
        }
        return 0;
      }
      default:
        console.error(`Unbekannter Befehl ${command}\n\n${HELP}`);
        return 1;
    }
  } finally {
    runtime.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error((error as Error).message);
      process.exitCode = 1;
    },
  );
}
```

`process.loadEnvFile` überschreibt keine gesetzten Variablen; die Tests setzen `AKR_LLM=fake` und `AKR_DB` selbst und bleiben damit unabhängig von einer lokalen `.env`.

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/cli.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/cli.ts test/cli.test.ts
git commit -m "AKR: Kommandozeile für Versionen, Probelauf, Issues und Statistik"
```

---

### Task 11: Demo und Dokumentation

**Files:**
- Create: `usecases/order-management/demo.ts`, `test/demo.test.ts`
- Modify: `package.json`, `README.md`, `docs/specs/2026-12-16-akr-design.md`

- [ ] **Step 1: Failing Test schreiben**

`test/demo.test.ts`:

```ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

test('die Demo läuft mit dem Fake-LLM durch', () => {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'usecases/order-management/demo.ts'], {
    cwd: root,
    env: { ...process.env, AKR_LLM: 'fake' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout;
  assert.match(out, /^Bestellung über 12 Stück: SUCCESS, INTERPRETIVE, plan-[0-9a-f]{8} → \{"orderId":"[0-9a-f-]{36}","totalPrice":114\}$/m);
  assert.match(out, /^Bestellung über 12 Stück: SUCCESS, CACHED, plan-[0-9a-f]{8} → \{"orderId":"[0-9a-f-]{36}","totalPrice":114\}$/m);
  assert.match(out, /^Bestellung über 500 Stück: REJECTED, CACHED, plan-[0-9a-f]{8} → INSUFFICIENT_STOCK$/m);
  assert.match(out, /^OrderManagement 2\.0 geladen\n {2}CreateOrder plan-[0-9a-f]{8}: invalidiert, geändert: rule:Preisberechnung$/m);
  assert.match(out, /^Bestellung über 12 Stück: SUCCESS, INTERPRETIVE, plan-[0-9a-f]{8} → \{"orderId":"[0-9a-f-]{36}","totalPrice":108\}$/m);
  assert.match(out, /^ {2}CreateOrder: 4 Ausführungen \(2 interpretiv, 2 gecacht\), 2 KI-Aufrufe, \d+ Tokens, \d+\.\d{4} USD$/m);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/demo.test.ts`
Expected: FAIL, Exit-Code 1 mit `Cannot find module …/usecases/order-management/demo.ts`.

- [ ] **Step 3: Demo schreiben**

`usecases/order-management/demo.ts`:

```ts
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { Json } from '../../src/json.ts';
import { llmFromEnv } from '../../src/planner/select.ts';
import { Runtime, type ExecutionResult } from '../../src/runtime.ts';

const APP = 'OrderManagement';
const customer = { id: 'kim', roles: ['CUSTOMER'] };
const read = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8');
const order = (quantity: number) => ({ customerId: 'c1', positions: [{ productId: 'p1', quantity }] });

function show(title: string, result: ExecutionResult): void {
  const detail = result.value !== undefined ? JSON.stringify(result.value) : (result.error ?? result.message ?? '');
  console.log(`${title}: ${result.status}, ${result.mode}${result.planId ? `, ${result.planId}` : ''}${detail ? ` → ${detail}` : ''}`);
}

if (existsSync('.env')) process.loadEnvFile('.env');
const llm = await llmFromEnv({ ...process.env, AKR_LLM: process.env.AKR_LLM ?? 'openrouter' });
const dbPath = join(mkdtempSync(join(tmpdir(), 'akr-demo-')), 'akr.db');
const runtime = new Runtime({ dbPath, llm });
console.log(`LLM ${llm.name}, Datenbank ${dbPath}\n`);

const v1 = runtime.loadSpec(read('./spec-v1.yaml'));
console.log(`${v1.spec.application} ${v1.spec.version} geladen`);
runtime.seed(APP, parse(read('./seed.yaml')) as Record<string, Record<string, Json>[]>);
show('Bestellung über 12 Stück', await runtime.execute(APP, 'CreateOrder', order(12), customer));
show('Bestellung über 12 Stück', await runtime.execute(APP, 'CreateOrder', order(12), customer));
show('Bestellung über 500 Stück', await runtime.execute(APP, 'CreateOrder', order(500), customer));

const v2 = runtime.loadSpec(read('./spec-v2.yaml'));
console.log(`\n${v2.spec.application} ${v2.spec.version} geladen`);
for (const plan of v2.plans) {
  console.log(`  ${plan.operation} ${plan.planId}: ${plan.action === 'CARRY' ? 'übernommen' : 'invalidiert'}, ${plan.reason}`);
}
show('Bestellung über 12 Stück', await runtime.execute(APP, 'CreateOrder', order(12), customer));

console.log('\nStatistik');
for (const row of runtime.audit.stats(APP)) {
  console.log(
    `  ${row.operation}: ${row.executions} Ausführungen (${row.interpretive} interpretiv, ${row.cached} gecacht), ${row.aiInvocations} KI-Aufrufe, ${row.tokensIn + row.tokensOut} Tokens, ${row.costUsd.toFixed(4)} USD`,
  );
}
runtime.close();
```

In `package.json` ersetzen:

```json
    "akr": "node --experimental-strip-types --disable-warning=ExperimentalWarning src/cli.ts"
```

durch:

```json
    "akr": "node --experimental-strip-types --disable-warning=ExperimentalWarning src/cli.ts",
    "demo": "node --experimental-strip-types --disable-warning=ExperimentalWarning usecases/order-management/demo.ts"
```

- [ ] **Step 4: Test laufen lassen**

Run: `npm run test:one -- test/demo.test.ts`
Expected: PASS, 1 Test.

- [ ] **Step 5: README ersetzen**

`README.md` ersetzen durch:

````md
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

`AKR_LLM` wählt das Modell. `fake` (Standard) antwortet mit den Plänen aus `usecases/order-management/fake.ts` oder dem Modul in `AKR_FAKE_FIXTURES`. `openrouter` ruft OpenRouter auf: `.env.example` nach `.env` kopieren und `OPENROUTER_API_KEY` eintragen; `AKR_MODEL` wählt das Modell (Standard `~anthropic/claude-sonnet-latest`). CLI und Demo lesen `.env` selbst.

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

`AKR_DB` setzt die Datenbankdatei (Standard `data/akr.db`), `AKR_COST_LIMITS` das Kostenlimit je Anwendung in USD als JSON, z. B. `{"OrderManagement": 0.5}`. Ist es erreicht, plant die Runtime nicht mehr; gespeicherte Pläne laufen weiter.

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
| `usecases/order-management/` | Referenzfall Bestellverwaltung in zwei Versionen, Demo |
| `test/acceptance.test.ts`, `test/acceptance-lifecycle.test.ts` | Akzeptanztests AK-01 bis AK-22 |

## Stand

Plan 1 (Ausführungskern) und Plan 2 (Lebenszyklus) umgesetzt. Jedes Akzeptanzkriterium AK-01 bis AK-22 hat mindestens einen Test.
````

- [ ] **Step 6: Design nachziehen**

In `docs/specs/2026-12-16-akr-design.md` ersetzen:

```
Eine Issue wird gespeichert und sperrt die Operation, bis eine neue Spec-Version die Operation oder eine ihrer Regeln ändert.
```

durch:

```
Eine Issue wird gespeichert und sperrt die Operation, bis eine neue Spec-Version die Operation oder eine ihrer Regeln ändert. Die Regeln einer Operation sind die, die ihr Text (REQUIRE, EFFECT, `returns`) namentlich nennt.
```

ersetzen:

```
6. Mit `--replan`: für alle invalidierten Operationen sofort neu planen; sonst bei der nächsten Anfrage.
```

durch:

```
6. Mit `--replan`: für alle invalidierten Operationen sofort neu planen; sonst bei der nächsten Anfrage. Jede dieser Planungen steht im Audit mit dem Ergebnis `PLANNED`.

Ein übernommener Plan wird als neue Planversion mit derselben IR für die neue Spec-Version angelegt; der alte Eintrag bleibt der Version zugeordnet, unter der frühere Ausführungen liefen.
```

ersetzen:

```
Schreibzugriffe laufen über `BEGIN IMMEDIATE` seriell; jede Ausführung ist an genau eine Spec-Version gebunden (§9.2, AK-22).
```

durch:

```
Schreibzugriffe laufen über `BEGIN IMMEDIATE` seriell; jede Ausführung ist an genau eine Spec-Version gebunden (§9.2, AK-22). Unter der Schreibsperre prüft die Runtime erneut, dass Spec-Version und Plan noch aktiv sind; ein anderer Prozess kann sie zwischen Nachschlagen und Sperre geändert haben.

Ein Probelauf (`dryRun`) führt auch Pläne aus, die auf Freigabe warten, prüft Invarianten und liefert die verworfenen Änderungen zurück (AK-21).
```

ersetzen:

```
Das Kostenlimit in USD steht je Anwendung in der Konfiguration.
```

durch:

```
Das Kostenlimit in USD steht je Anwendung in der Konfiguration (`RuntimeOptions.costLimits`, in der CLI `AKR_COST_LIMITS` als JSON). Die Runtime vergleicht es vor jeder Planung mit der Summe der Kosten im Audit; eine laufende Planung kann es überschreiten.
```

ersetzen:

```
- `spec-v2.yaml`: nur `Preisberechnung` geändert (anderer Rabatt). Erwartet: `CreateOrder` und `CalculateOffer` werden `INVALIDATED` (§9.1), `CancelOrder` ebenfalls, weil es `Order` schreibt und die Regel `appliesTo: [Order, OrderPosition]` trägt (konservativ); `UpdateCustomer` bleibt gültig.
```

durch:

```
- `spec-v2.yaml`: `Preisberechnung` geändert (10 % statt 5 % Rabatt), dazu die beiden Szenarien, die Preise prüfen. Erwartet: `CreateOrder` und `CalculateOffer` werden `INVALIDATED` (§9.1), `CancelOrder` ebenfalls, weil es `Order` schreibt und die Regel `appliesTo: [Order, OrderPosition]` trägt (konservativ); `UpdateCustomer` bleibt gültig.
```

- [ ] **Step 7: Gesamtprüfung**

Run: `npm test`
Expected: PASS, 112 Tests (Plan 1: 74, Plan 2 zusätzlich 38).

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

Run: `$env:AKR_LLM='fake'; npm run demo`
Expected: Ausgabe wie im Test aus Step 1, Exit-Code 0.

- [ ] **Step 8: Commit**

```bash
git add usecases/order-management/demo.ts test/demo.test.ts package.json README.md docs/specs/2026-12-16-akr-design.md
git commit -m "AKR: Demo, README und Design für Plan 2"
```
