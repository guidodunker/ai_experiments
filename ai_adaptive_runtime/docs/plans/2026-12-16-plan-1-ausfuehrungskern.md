# AKR Plan 1: Ausführungskern – Implementierungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ausführungskern der Adaptiven KI-Runtime als Bibliothek und CLI: Spezifikation laden, Pläne per (Fake-)KI erzeugen, strukturell und über Szenarien prüfen, cachen und deterministisch mit Invarianten und Policies ausführen; Nachweis von AK-01–AK-06, AK-09–AK-14, AK-16 und AK-20 mit `FakeLlm`.

**Architecture:** Design `ai_adaptive_runtime/docs/specs/2026-12-16-akr-design.md`. Die KI liefert einen JSON-Plan aus registrierten Capabilities; Ausdrücke sind Zeichenketten einer eigenen Ausdruckssprache ohne `eval`. Ein Interpreter führt den Plan in einer SQLite-Transaktion aus, die Runtime prüft vorher Eingabe und Policy und vor dem Commit alle Invarianten. Ein Plan wird `VALIDATED`, wenn er strukturell gültig ist und alle Szenarien seiner Operation in einer Sandbox-Datenbank besteht; ohne Szenario wartet er auf Freigabe.

**Tech Stack:** Node 22.14 (`--experimental-strip-types`), TypeScript 7 nur zur Typprüfung, `node:sqlite`, `node:test`, `zod` 4.6.7, `yaml` 2.6.1.

**Folgeplan:** Plan 2 Versionierung und Invalidierung, Issues, Kostenlimit und Statistik, `dryRun`, `invalidate`, OpenRouter-Adapter, Demo, AK-07, AK-08, AK-15, AK-17–AK-19, AK-21, AK-22.

---

## Konventionen

- Alle Befehle laufen im Verzeichnis `C:\workspace\tests\ai_experiments\ai_adaptive_runtime`.
- Branch `main` im Repo `ai_experiments` (ausdrücklicher Wunsch, kein Feature-Branch). Commit-Messages: `AKR: <kurz, deutsch>`, eine Zeile, keine Trailer. Kein Push.
- Relative Importe enden auf `.ts`; reine Typ-Importe mit `import type`. Keine Parameter-Properties, kein `enum`, kein `namespace` (`erasableSyntaxOnly`).
- Code-Bezeichner Englisch, Fehlermeldungen und Ausgaben Deutsch. Kommentare nur für das *Warum*.
- `src/` enthält kein Wissen über die Bestellverwaltung: Die Wörter `OrderManagement`, `CreateOrder`, `Product`, `Customer` kommen dort nicht vor (AK-02 prüft das).
- Einzelne Testdatei: `npm run test:one -- test/expr/parser.test.ts`. Alle Tests: `npm test`. Typprüfung: `npm run typecheck`.

## Dateistruktur

| Datei | Verantwortung |
|---|---|
| `package.json`, `tsconfig.json`, `.gitignore`, `README.md` | Projektgerüst |
| `src/json.ts` | `Json`, `isRecord`, kanonisches JSON, `hashOf` |
| `src/errors.ts` | `SpecError`, `ExecutionError`, `ExprError`, `Rejection` |
| `src/expr/lexer.ts`, `ast.ts`, `parser.ts`, `evaluate.ts` | Ausdruckssprache |
| `src/spec/types.ts`, `schema.ts`, `fieldtypes.ts`, `load.ts`, `input.ts`, `registry.ts` | Spezifikation: Typen, YAML-Schema, Feldtypen, Loader mit Hashes, Eingabeschema, Versionen in der DB |
| `src/state/db.ts`, `normalize.ts`, `entities.ts` | SQLite-Schema, Typprüfung von Entitäten, Entitätsspeicher |
| `src/capabilities/types.ts`, `builtin.ts`, `registry.ts` | Capability-Verträge, eingebaute Capabilities, Registry |
| `src/ir/plan.ts` | Plan-Schema |
| `src/validation/structure.ts`, `runtime-checks.ts`, `scenarios.ts` | Strukturprüfung; Policies und Invarianten; Szenarioprüfung |
| `src/engine/interpreter.ts`, `execute.ts` | Interpreter; Vorprüfung und transaktionale Ausführung |
| `src/plans/dependencies.ts`, `store.ts` | Abhängigkeiten eines Plans; Plan Store |
| `src/planner/llm.ts`, `fake.ts`, `prompt.ts`, `planner.ts` | LLM-Port, Fake-LLM, Prompt, Planer mit Korrekturversuch |
| `src/audit/audit.ts` | Audit-Einträge und Erklärung |
| `src/runtime.ts` | Execution Orchestrator |
| `src/cli.ts` | Kommandozeile `akr` |
| `usecases/order-management/spec-v1.yaml`, `seed.yaml`, `fake.ts` | Referenzfall |
| `test/helpers/spec.ts`, `test/helpers/runtime.ts` | Testhilfen |
| `test/**/*.test.ts` | Unit- und Akzeptanztests |

---

### Task 1: Projektgerüst, JSON-Hilfen, Fehlerklassen

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`
- Create: `src/json.ts`, `src/errors.ts`
- Test: `test/json.test.ts`

- [ ] **Step 1: Gerüst anlegen**

`package.json`:

```json
{
  "name": "ai-adaptive-runtime",
  "version": "0.1.0",
  "private": true,
  "description": "Adaptive KI-Runtime: führt Fachanwendungen direkt aus ihrer Spezifikation aus",
  "type": "module",
  "scripts": {
    "test": "node --experimental-strip-types --disable-warning=ExperimentalWarning --test --test-concurrency=1 \"test/**/*.test.ts\"",
    "test:one": "node --experimental-strip-types --disable-warning=ExperimentalWarning --test",
    "typecheck": "tsc",
    "akr": "node --experimental-strip-types --disable-warning=ExperimentalWarning src/cli.ts"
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

Run: `npm install`
Expected: `added … packages`, keine Fehler.

- [ ] **Step 2: Failing Test schreiben**

`test/json.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonical, hashOf, isRecord } from '../src/json.ts';

test('canonical sortiert Schlüssel rekursiv und lässt undefined weg', () => {
  assert.equal(
    canonical({ b: 1, a: { d: [2, { y: 1, x: 0 }], c: null, u: undefined } }),
    '{"a":{"c":null,"d":[2,{"x":0,"y":1}]},"b":1}',
  );
});

test('hashOf ist unabhängig von der Schlüsselreihenfolge', () => {
  assert.equal(hashOf({ a: 1, b: 2 }), hashOf({ b: 2, a: 1 }));
  assert.notEqual(hashOf({ a: 1 }), hashOf({ a: 2 }));
  assert.match(hashOf('x'), /^[0-9a-f]{64}$/);
});

test('isRecord erkennt nur Objekte', () => {
  assert.equal(isRecord({}), true);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord('a'), false);
});
```

- [ ] **Step 3: Test laufen lassen**

Run: `npm run test:one -- test/json.test.ts`
Expected: FAIL, `Cannot find module …/src/json.ts`.

- [ ] **Step 4: Implementieren**

`src/json.ts`:

```ts
import { createHash } from 'node:crypto';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function isRecord(value: unknown): value is { [key: string]: Json } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function hashOf(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}
```

`src/errors.ts`:

```ts
export class SpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpecError';
  }
}

export class ExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExecutionError';
  }
}

export class ExprError extends ExecutionError {
  constructor(message: string) {
    super(message);
    this.name = 'ExprError';
  }
}

export class Rejection extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`Fachlich abgelehnt: ${code}`);
    this.name = 'Rejection';
    this.code = code;
  }
}
```

- [ ] **Step 5: Tests und Typprüfung**

Run: `npm run test:one -- test/json.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json .gitignore src/json.ts src/errors.ts test/json.test.ts
git commit -m "AKR: Projektgerüst, JSON-Hilfen und Fehlerklassen"
```

---

### Task 2: Ausdruckssprache – Lexer und Parser

**Files:**
- Create: `src/expr/lexer.ts`, `src/expr/ast.ts`, `src/expr/parser.ts`
- Test: `test/expr/parser.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/expr/parser.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freeIdentifiers, inputFields, type Expr } from '../../src/expr/ast.ts';
import { parseExpr } from '../../src/expr/parser.ts';
import type { Json } from '../../src/json.ts';

const lit = (value: Json): Expr => ({ kind: 'lit', value });

test('Punkt vor Strich', () => {
  assert.deepEqual(parseExpr('1 + 2 * 3'), {
    kind: 'binary',
    op: '+',
    left: lit(1),
    right: { kind: 'binary', op: '*', left: lit(2), right: lit(3) },
  });
});

test('Vergleich bindet stärker als and, not stärker als and', () => {
  assert.deepEqual(parseExpr('not a == 1 and b'), {
    kind: 'binary',
    op: 'and',
    left: { kind: 'unary', op: 'not', operand: { kind: 'binary', op: '==', left: { kind: 'ident', name: 'a' }, right: lit(1) } },
    right: { kind: 'ident', name: 'b' },
  });
});

test('Feldzugriff, Index, Funktionsaufruf mit Lambda', () => {
  const expr = parseExpr("sum(o.positions, x => x.quantity * x.unitPrice) == Item['p1'].price");
  assert.equal(expr.kind, 'binary');
  assert.deepEqual([...freeIdentifiers(expr)].sort(), ['Item', 'o']);
});

test('Listen, Objekte und Bedingungen', () => {
  assert.deepEqual(parseExpr("{ a: [1, 'x'], b: if true then 1 else 2, c: [] }"), {
    kind: 'object',
    entries: [
      { key: 'a', value: { kind: 'list', items: [lit(1), lit('x')] } },
      { key: 'b', value: { kind: 'cond', test: lit(true), then: lit(1), else: lit(2) } },
      { key: 'c', value: { kind: 'list', items: [] } },
    ],
  });
});

test('inputFields sammelt input.<feld>', () => {
  assert.deepEqual([...inputFields(parseExpr('input.a + count(input.b, x => x.c > input.d)'))].sort(), ['a', 'b', 'd']);
});

test('Fehler nennen Position und Quelle', () => {
  assert.throws(() => parseExpr('1 +'), /Ausdruck erwartet, gefunden Ende an Position 3 in: 1 \+/);
  assert.throws(() => parseExpr('eval(1)'), /Unbekannte Funktion eval/);
  assert.throws(() => parseExpr("'offen"), /nicht geschlossen/);
  assert.throws(() => parseExpr('a b'), /Ende erwartet/);
  assert.throws(() => parseExpr('a # b'), /Unerwartetes Zeichen '#'/);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/expr/parser.test.ts`
Expected: FAIL, `Cannot find module …/src/expr/ast.ts`.

- [ ] **Step 3: Implementieren**

`src/expr/lexer.ts`:

```ts
import { ExprError } from '../errors.ts';

export type TokenKind = 'number' | 'string' | 'ident' | 'keyword' | 'punct' | 'eof';

export interface Token {
  kind: TokenKind;
  value: string;
  pos: number;
}

const KEYWORDS: ReadonlySet<string> = new Set(['and', 'or', 'not', 'if', 'then', 'else', 'true', 'false', 'null']);
// Longer operators first, so that '=>' and '==' win over '='-prefixed matches.
const PUNCTUATION = ['=>', '==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '(', ')', '[', ']', '{', '}', ',', '.', ':'];

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const match = /^[0-9]+(\.[0-9]+)?/.exec(source.slice(i))!;
      tokens.push({ kind: 'number', value: match[0], pos: i });
      i += match[0].length;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = source.indexOf(ch, i + 1);
      if (end < 0) throw new ExprError(`Zeichenkette ab Position ${i} nicht geschlossen in: ${source}`);
      tokens.push({ kind: 'string', value: source.slice(i + 1, end), pos: i });
      i = end + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i))!;
      tokens.push({ kind: KEYWORDS.has(match[0]) ? 'keyword' : 'ident', value: match[0], pos: i });
      i += match[0].length;
      continue;
    }
    const punct = PUNCTUATION.find((candidate) => source.startsWith(candidate, i));
    if (!punct) throw new ExprError(`Unerwartetes Zeichen '${ch}' an Position ${i} in: ${source}`);
    tokens.push({ kind: 'punct', value: punct, pos: i });
    i += punct.length;
  }
  tokens.push({ kind: 'eof', value: '', pos: source.length });
  return tokens;
}
```

`src/expr/ast.ts`:

```ts
import type { Json } from '../json.ts';

export type BinaryOp = '+' | '-' | '*' | '/' | '==' | '!=' | '<' | '<=' | '>' | '>=' | 'and' | 'or';

export type Expr =
  | { kind: 'lit'; value: Json }
  | { kind: 'ident'; name: string }
  | { kind: 'member'; object: Expr; field: string }
  | { kind: 'index'; object: Expr; index: Expr }
  | { kind: 'call'; fn: string; args: Expr[] }
  | { kind: 'lambda'; param: string; body: Expr }
  | { kind: 'unary'; op: 'not' | '-'; operand: Expr }
  | { kind: 'binary'; op: BinaryOp; left: Expr; right: Expr }
  | { kind: 'cond'; test: Expr; then: Expr; else: Expr }
  | { kind: 'list'; items: Expr[] }
  | { kind: 'object'; entries: { key: string; value: Expr }[] };

export type CallExpr = Extract<Expr, { kind: 'call' }>;
export type BinaryExpr = Extract<Expr, { kind: 'binary' }>;

export const FUNCTIONS: ReadonlySet<string> = new Set(['sum', 'count', 'all', 'any', 'round']);

export function children(expr: Expr): Expr[] {
  switch (expr.kind) {
    case 'lit':
    case 'ident':
      return [];
    case 'member':
      return [expr.object];
    case 'index':
      return [expr.object, expr.index];
    case 'call':
      return expr.args;
    case 'lambda':
      return [expr.body];
    case 'unary':
      return [expr.operand];
    case 'binary':
      return [expr.left, expr.right];
    case 'cond':
      return [expr.test, expr.then, expr.else];
    case 'list':
      return expr.items;
    case 'object':
      return expr.entries.map((entry) => entry.value);
  }
}

export function freeIdentifiers(expr: Expr): Set<string> {
  const free = new Set<string>();
  const visit = (node: Expr, bound: ReadonlySet<string>): void => {
    if (node.kind === 'ident') {
      if (!bound.has(node.name)) free.add(node.name);
      return;
    }
    if (node.kind === 'lambda') {
      visit(node.body, new Set([...bound, node.param]));
      return;
    }
    for (const child of children(node)) visit(child, bound);
  };
  visit(expr, new Set());
  return free;
}

export function inputFields(expr: Expr): Set<string> {
  const fields = new Set<string>();
  const visit = (node: Expr): void => {
    if (node.kind === 'member' && node.object.kind === 'ident' && node.object.name === 'input') fields.add(node.field);
    for (const child of children(node)) visit(child);
  };
  visit(expr);
  return fields;
}
```

`src/expr/parser.ts`:

```ts
import { ExprError } from '../errors.ts';
import { FUNCTIONS, type BinaryOp, type Expr } from './ast.ts';
import { tokenize, type Token } from './lexer.ts';

const COMPARISON: ReadonlySet<string> = new Set(['==', '!=', '<', '<=', '>', '>=']);

export function parseExpr(source: string): Expr {
  const parser = new Parser(source, tokenize(source));
  const expr = parser.expression();
  parser.expectEnd();
  return expr;
}

class Parser {
  readonly #source: string;
  readonly #tokens: Token[];
  #pos = 0;

  constructor(source: string, tokens: Token[]) {
    this.#source = source;
    this.#tokens = tokens;
  }

  expression(): Expr {
    const token = this.#peek();
    const following = this.#peek(1);
    if (token.kind === 'ident' && following.kind === 'punct' && following.value === '=>') {
      this.#pos += 2;
      return { kind: 'lambda', param: token.value, body: this.expression() };
    }
    if (this.#isKeyword('if')) {
      this.#pos++;
      const test = this.expression();
      this.#expectKeyword('then');
      const then = this.expression();
      this.#expectKeyword('else');
      return { kind: 'cond', test, then, else: this.expression() };
    }
    return this.#or();
  }

  expectEnd(): void {
    const token = this.#peek();
    if (token.kind !== 'eof') throw this.#error(token, 'Ende erwartet');
  }

  #or(): Expr {
    let left = this.#and();
    while (this.#isKeyword('or')) {
      this.#pos++;
      left = { kind: 'binary', op: 'or', left, right: this.#and() };
    }
    return left;
  }

  #and(): Expr {
    let left = this.#not();
    while (this.#isKeyword('and')) {
      this.#pos++;
      left = { kind: 'binary', op: 'and', left, right: this.#not() };
    }
    return left;
  }

  #not(): Expr {
    if (this.#isKeyword('not')) {
      this.#pos++;
      return { kind: 'unary', op: 'not', operand: this.#not() };
    }
    return this.#comparison();
  }

  #comparison(): Expr {
    const left = this.#additive();
    const token = this.#peek();
    if (token.kind === 'punct' && COMPARISON.has(token.value)) {
      this.#pos++;
      return { kind: 'binary', op: token.value as BinaryOp, left, right: this.#additive() };
    }
    return left;
  }

  #additive(): Expr {
    let left = this.#multiplicative();
    while (this.#isPunct('+') || this.#isPunct('-')) {
      const op = this.#next().value as BinaryOp;
      left = { kind: 'binary', op, left, right: this.#multiplicative() };
    }
    return left;
  }

  #multiplicative(): Expr {
    let left = this.#unary();
    while (this.#isPunct('*') || this.#isPunct('/')) {
      const op = this.#next().value as BinaryOp;
      left = { kind: 'binary', op, left, right: this.#unary() };
    }
    return left;
  }

  #unary(): Expr {
    if (this.#isPunct('-')) {
      this.#pos++;
      return { kind: 'unary', op: '-', operand: this.#unary() };
    }
    return this.#postfix();
  }

  #postfix(): Expr {
    let expr = this.#primary();
    for (;;) {
      if (this.#isPunct('.')) {
        this.#pos++;
        const field = this.#next();
        if (field.kind !== 'ident') throw this.#error(field, 'Feldname erwartet');
        expr = { kind: 'member', object: expr, field: field.value };
        continue;
      }
      if (this.#isPunct('[')) {
        this.#pos++;
        const index = this.expression();
        this.#expectPunct(']');
        expr = { kind: 'index', object: expr, index };
        continue;
      }
      return expr;
    }
  }

  #primary(): Expr {
    const token = this.#next();
    if (token.kind === 'number') return { kind: 'lit', value: Number(token.value) };
    if (token.kind === 'string') return { kind: 'lit', value: token.value };
    if (token.kind === 'keyword') {
      if (token.value === 'true') return { kind: 'lit', value: true };
      if (token.value === 'false') return { kind: 'lit', value: false };
      if (token.value === 'null') return { kind: 'lit', value: null };
    }
    if (token.kind === 'ident') return this.#isPunct('(') ? this.#call(token) : { kind: 'ident', name: token.value };
    if (token.kind === 'punct' && token.value === '(') {
      const inner = this.expression();
      this.#expectPunct(')');
      return inner;
    }
    if (token.kind === 'punct' && token.value === '[') return { kind: 'list', items: this.#sequence(']', () => this.expression()) };
    if (token.kind === 'punct' && token.value === '{') return { kind: 'object', entries: this.#sequence('}', () => this.#entry()) };
    throw this.#error(token, 'Ausdruck erwartet');
  }

  #call(name: Token): Expr {
    if (!FUNCTIONS.has(name.value)) throw this.#error(name, `Unbekannte Funktion ${name.value}`);
    this.#pos++;
    return { kind: 'call', fn: name.value, args: this.#sequence(')', () => this.expression()) };
  }

  #entry(): { key: string; value: Expr } {
    const key = this.#next();
    if (key.kind !== 'ident' && key.kind !== 'string' && key.kind !== 'keyword') throw this.#error(key, 'Feldname erwartet');
    this.#expectPunct(':');
    return { key: key.value, value: this.expression() };
  }

  #sequence<T>(close: string, item: () => T): T[] {
    const items: T[] = [];
    if (this.#isPunct(close)) {
      this.#pos++;
      return items;
    }
    for (;;) {
      items.push(item());
      if (this.#isPunct(',')) {
        this.#pos++;
        continue;
      }
      this.#expectPunct(close);
      return items;
    }
  }

  #peek(offset = 0): Token {
    return this.#tokens[Math.min(this.#pos + offset, this.#tokens.length - 1)]!;
  }

  #next(): Token {
    const token = this.#peek();
    if (token.kind !== 'eof') this.#pos++;
    return token;
  }

  #isPunct(value: string): boolean {
    const token = this.#peek();
    return token.kind === 'punct' && token.value === value;
  }

  #isKeyword(value: string): boolean {
    const token = this.#peek();
    return token.kind === 'keyword' && token.value === value;
  }

  #expectPunct(value: string): void {
    if (!this.#isPunct(value)) throw this.#error(this.#peek(), `'${value}' erwartet`);
    this.#pos++;
  }

  #expectKeyword(value: string): void {
    if (!this.#isKeyword(value)) throw this.#error(this.#peek(), `'${value}' erwartet`);
    this.#pos++;
  }

  #error(token: Token, message: string): ExprError {
    const found = token.kind === 'eof' ? 'Ende' : `'${token.value}'`;
    return new ExprError(`${message}, gefunden ${found} an Position ${token.pos} in: ${this.#source}`);
  }
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/expr/parser.test.ts`
Expected: PASS, 6 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/expr test/expr/parser.test.ts
git commit -m "AKR: Ausdruckssprache, Lexer und Parser"
```

---

### Task 3: Ausdruckssprache – Auswertung

**Files:**
- Create: `src/expr/evaluate.ts`
- Test: `test/expr/evaluate.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/expr/evaluate.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate, roundTo, type EntityReader } from '../../src/expr/evaluate.ts';
import { parseExpr } from '../../src/expr/parser.ts';
import type { Json } from '../../src/json.ts';

const items: Json[] = [
  { id: 'i1', price: 10, stock: 3 },
  { id: 'i2', price: 4.99, stock: 0 },
];
const reader: EntityReader = {
  isEntity: (name) => name === 'Item',
  all: () => items,
  get: (_type, id) => items.find((item) => (item as { id: string }).id === id) ?? null,
};
const run = (source: string, vars: Record<string, Json> = {}): Json =>
  evaluate(parseExpr(source), { vars: (name) => vars[name], entities: reader });

test('Arithmetik, Zeichenketten und Zahlenvergleich mit Toleranz', () => {
  assert.equal(run('1 + 2 * 3'), 7);
  assert.equal(run('10 / 4'), 2.5);
  assert.equal(run('-2 + 5'), 3);
  assert.equal(run("'a' + 'b'"), 'ab');
  assert.equal(run('0.1 + 0.2 == 0.3'), true);
  assert.equal(run("'b' > 'a'"), true);
});

test('Entitäten als Liste und per ID', () => {
  assert.equal(run("Item['i1'].stock"), 3);
  assert.equal(run("Item['x']"), null);
  assert.equal(run('count(Item)'), 2);
  assert.equal(run('all(Item, i => i.stock >= 0)'), true);
  assert.equal(run('any(Item, i => i.stock > 5)'), false);
  assert.equal(run('count(Item, i => i.stock == 0)'), 1);
  assert.equal(run('round(sum(Item, i => i.price), 2)'), 14.99);
});

test('Variablen, Objekte, Listen und fehlende Felder', () => {
  assert.equal(run('x.a', { x: { a: 1 } }), 1);
  assert.equal(run('x.missing', { x: {} }), null);
  assert.equal(run('l[1]', { l: [5, 6] }), 6);
  assert.deepEqual(run('{ n: x.a, l: [x.a, 2] }', { x: { a: 1 } }), { n: 1, l: [1, 2] });
  assert.equal(run('x == null', { x: null }), true);
});

test('Bedingungen und Kurzschluss', () => {
  assert.equal(run("if x > 1 then 'gross' else 'klein'", { x: 2 }), 'gross');
  assert.equal(run('not (true and false)'), true);
  assert.equal(run('false and x.a', { x: null }), false);
  assert.equal(run('true or x.a', { x: null }), true);
});

test('Rundung kaufmännisch', () => {
  assert.equal(run('round(9.505, 2)'), 9.51);
  assert.equal(run('round(10 * 0.95, 2)'), 9.5);
  assert.equal(roundTo(2.675, 2), 2.68);
});

test('Fehler', () => {
  assert.throws(() => run('x.a', { x: null }), /Feldzugriff \.a auf null/);
  assert.throws(() => run('1 / 0'), /Division durch 0/);
  assert.throws(() => run('unbekannt'), /Unbekannter Name unbekannt/);
  assert.throws(() => run("1 + 'a'"), /Zahl erwartet/);
  assert.throws(() => run('x => x'), /Lambda nur als Argument/);
  assert.throws(() => run('if 1 then 2 else 3'), /Wahrheitswert erwartet/);
  assert.throws(() => run('sum(Item, 1)'), /Lambda x => \.\.\./);
  assert.throws(() => run('1 < true'), /Vergleich < nur zwischen Zahlen oder Zeichenketten/);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/expr/evaluate.test.ts`
Expected: FAIL, `Cannot find module …/src/expr/evaluate.ts`.

- [ ] **Step 3: Implementieren**

`src/expr/evaluate.ts`:

```ts
import { ExprError } from '../errors.ts';
import { canonical, isRecord, type Json } from '../json.ts';
import type { BinaryExpr, CallExpr, Expr } from './ast.ts';

export interface EntityReader {
  isEntity(name: string): boolean;
  all(type: string): Json[];
  get(type: string, id: string): Json | null;
}

export interface Env {
  vars(name: string): Json | undefined;
  entities: EntityReader;
}

// Decimal values are rounded on write, computed values are not; a tolerance keeps
// invariants like "total == sum(...)" stable against binary floating point.
const EPSILON = 1e-9;

export function evaluate(expr: Expr, env: Env): Json {
  switch (expr.kind) {
    case 'lit':
      return expr.value;
    case 'ident': {
      const value = env.vars(expr.name);
      if (value !== undefined) return value;
      if (env.entities.isEntity(expr.name)) return env.entities.all(expr.name);
      throw new ExprError(`Unbekannter Name ${expr.name}`);
    }
    case 'member': {
      const object = evaluate(expr.object, env);
      if (!isRecord(object)) throw new ExprError(`Feldzugriff .${expr.field} auf ${describe(object)}`);
      return object[expr.field] ?? null;
    }
    case 'index': {
      if (expr.object.kind === 'ident' && env.vars(expr.object.name) === undefined && env.entities.isEntity(expr.object.name)) {
        const id = evaluate(expr.index, env);
        if (typeof id !== 'string') throw new ExprError(`${expr.object.name}[…]: ID muss eine Zeichenkette sein`);
        return env.entities.get(expr.object.name, id);
      }
      const list = evaluate(expr.object, env);
      const index = evaluate(expr.index, env);
      if (!Array.isArray(list) || typeof index !== 'number' || !Number.isInteger(index)) {
        throw new ExprError('Indexzugriff nur mit ganzer Zahl auf eine Liste');
      }
      return list[index] ?? null;
    }
    case 'call':
      return call(expr, env);
    case 'lambda':
      throw new ExprError('Lambda nur als Argument von sum, count, all, any');
    case 'unary': {
      const operand = evaluate(expr.operand, env);
      return expr.op === 'not' ? !asBoolean(operand, 'not') : -asNumber(operand, '-');
    }
    case 'binary':
      return binary(expr, env);
    case 'cond':
      return asBoolean(evaluate(expr.test, env), 'if') ? evaluate(expr.then, env) : evaluate(expr.else, env);
    case 'list':
      return expr.items.map((item) => evaluate(item, env));
    case 'object': {
      const result: { [key: string]: Json } = {};
      for (const entry of expr.entries) result[entry.key] = evaluate(entry.value, env);
      return result;
    }
  }
}

export function equals(a: Json, b: Json): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < EPSILON;
  return canonical(a) === canonical(b);
}

export function roundTo(value: number, scale: number): number {
  const factor = 10 ** scale;
  return Math.round(Number((value * factor).toPrecision(15))) / factor;
}

function binary(expr: BinaryExpr, env: Env): Json {
  if (expr.op === 'and') return asBoolean(evaluate(expr.left, env), 'and') && asBoolean(evaluate(expr.right, env), 'and');
  if (expr.op === 'or') return asBoolean(evaluate(expr.left, env), 'or') || asBoolean(evaluate(expr.right, env), 'or');
  const left = evaluate(expr.left, env);
  const right = evaluate(expr.right, env);
  switch (expr.op) {
    case '==':
      return equals(left, right);
    case '!=':
      return !equals(left, right);
    case '<':
      return compare(left, right, '<') < 0;
    case '<=':
      return compare(left, right, '<=') <= 0;
    case '>':
      return compare(left, right, '>') > 0;
    case '>=':
      return compare(left, right, '>=') >= 0;
    case '+':
      if (typeof left === 'string' && typeof right === 'string') return left + right;
      return asNumber(left, '+') + asNumber(right, '+');
    case '-':
      return asNumber(left, '-') - asNumber(right, '-');
    case '*':
      return asNumber(left, '*') * asNumber(right, '*');
    case '/': {
      const divisor = asNumber(right, '/');
      if (divisor === 0) throw new ExprError('Division durch 0');
      return asNumber(left, '/') / divisor;
    }
  }
}

function compare(a: Json, b: Json, op: string): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  throw new ExprError(`Vergleich ${op} nur zwischen Zahlen oder Zeichenketten`);
}

function call(expr: CallExpr, env: Env): Json {
  if (expr.fn === 'round') {
    const [value, scale] = expr.args;
    if (!value || !scale || expr.args.length !== 2) throw new ExprError('round erwartet zwei Argumente');
    const digits = asNumber(evaluate(scale, env), 'round');
    if (!Number.isInteger(digits) || digits < 0) throw new ExprError('round: Stellen müssen eine ganze Zahl ≥ 0 sein');
    return roundTo(asNumber(evaluate(value, env), 'round'), digits);
  }
  const [listExpr, lambda] = expr.args;
  if (!listExpr || expr.args.length > 2) throw new ExprError(`${expr.fn} erwartet eine Liste und ein Lambda`);
  const list = evaluate(listExpr, env);
  if (!Array.isArray(list)) throw new ExprError(`${expr.fn} erwartet eine Liste, erhalten ${describe(list)}`);
  if (expr.fn === 'count' && !lambda) return list.length;
  if (!lambda || lambda.kind !== 'lambda') throw new ExprError(`${expr.fn} erwartet als zweites Argument ein Lambda x => ...`);
  const apply = (item: Json): Json =>
    evaluate(lambda.body, { entities: env.entities, vars: (name) => (name === lambda.param ? item : env.vars(name)) });
  switch (expr.fn) {
    case 'sum':
      return list.reduce((total: number, item) => total + asNumber(apply(item), 'sum'), 0);
    case 'count':
      return list.filter((item) => asBoolean(apply(item), 'count')).length;
    case 'all':
      return list.every((item) => asBoolean(apply(item), 'all'));
    case 'any':
      return list.some((item) => asBoolean(apply(item), 'any'));
  }
  throw new ExprError(`Unbekannte Funktion ${expr.fn}`);
}

function asNumber(value: Json, context: string): number {
  if (typeof value !== 'number') throw new ExprError(`${context}: Zahl erwartet, erhalten ${describe(value)}`);
  return value;
}

function asBoolean(value: Json, context: string): boolean {
  if (typeof value !== 'boolean') throw new ExprError(`${context}: Wahrheitswert erwartet, erhalten ${describe(value)}`);
  return value;
}

function describe(value: Json): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'Liste';
  if (typeof value === 'object') return 'Objekt';
  return `${typeof value} ${JSON.stringify(value)}`;
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/expr/evaluate.test.ts`
Expected: PASS, 6 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/expr/evaluate.ts test/expr/evaluate.test.ts
git commit -m "AKR: Ausdruckssprache, Auswertung"
```

---

### Task 4: Spezifikation laden

**Files:**
- Create: `src/spec/types.ts`, `src/spec/schema.ts`, `src/spec/fieldtypes.ts`, `src/spec/load.ts`, `src/spec/input.ts`
- Create: `usecases/order-management/spec-v1.yaml`
- Create: `test/helpers/spec.ts`
- Test: `test/spec/load.test.ts`

- [ ] **Step 1: Referenzspezifikation anlegen**

`usecases/order-management/spec-v1.yaml`:

```yaml
application: OrderManagement
version: "1.0"

entities:
  Customer:
    name: String
    email: String
  Product:
    name: String
    price: Decimal(2)
    stock: Integer
  Order:
    customer: ref Customer
    positions: OrderPosition[]
    totalPrice: Decimal(2)
    status: enum [CREATED, CONFIRMED, CANCELLED]
  OrderPosition:
    embedded: true
    product: ref Product
    quantity: Integer
    unitPrice: Decimal(2)

rules:
  Preisberechnung:
    appliesTo: [Order, OrderPosition]
    text: >-
      Der Stückpreis einer Position ist der aktuelle Produktpreis.
      Ab 10 Stück einer Position gibt es 5 % Rabatt auf den Stückpreis, kaufmännisch auf 2 Stellen gerundet.
      Der Gesamtpreis ist die Summe aus Menge mal Stückpreis über alle Positionen.

operations:
  CreateOrder:
    input:
      customerId: UUID
      positions: [{ productId: UUID, quantity: Integer }]
    require:
      - Customer exists.
      - At least one position exists.
      - All quantities are positive.
      - All products exist and have enough stock.
    effect:
      - Create an order with one position per input position.
      - Calculate unit prices and the total price according to rule Preisberechnung.
      - Reduce the stock of each product by the ordered quantity.
      - Set order status to CONFIRMED.
    emits: [OrderConfirmed]
    returns: "{ orderId, totalPrice }"
  CancelOrder:
    input:
      orderId: UUID
    require:
      - Order exists.
      - Order status is CONFIRMED.
    effect:
      - Add the quantity of each position back to the product stock.
      - Set order status to CANCELLED.
    emits: [OrderCancelled]
    returns: "{ orderId, status }"
  CalculateOffer:
    input:
      positions: [{ productId: UUID, quantity: Integer }]
    require:
      - At least one position exists.
      - All quantities are positive.
      - All products exist.
    effect:
      - Calculate unit prices and the total price according to rule Preisberechnung without changing any data.
    returns: "{ positions: [{ productId, quantity, unitPrice }], totalPrice }"
  UpdateCustomer:
    input:
      customerId: UUID
      name: String?
      email: String?
    require:
      - Customer exists.
    effect:
      - Change name and email of the customer to the given values; fields that are not given stay unchanged.
    returns: The updated customer.

invariants:
  stock-nonneg: "all(Product, p => p.stock >= 0)"
  total-sum: "all(Order, o => o.totalPrice == sum(o.positions, x => x.quantity * x.unitPrice))"

policies:
  CreateOrder: { roles: [CUSTOMER] }
  CancelOrder: { roles: [CUSTOMER, ADMIN] }
  CalculateOffer: { roles: [CUSTOMER] }
  UpdateCustomer: { roles: [ADMIN] }

scenarios:
  InsufficientStock:
    given:
      Customer: [{ id: c1, name: Kim, email: kim@example.org }]
      Product: [{ id: p1, name: Stift, price: 10, stock: 3 }]
    when:
      operation: CreateOrder
      as: CUSTOMER
      input: { customerId: c1, positions: [{ productId: p1, quantity: 5 }] }
    then: { rejected: true, unchanged: true }
  OrderWithDiscount:
    given:
      Customer: [{ id: c1, name: Kim, email: kim@example.org }]
      Product:
        - { id: p1, name: Stift, price: 10, stock: 20 }
        - { id: p2, name: Block, price: 4.99, stock: 5 }
    when:
      operation: CreateOrder
      as: CUSTOMER
      input: { customerId: c1, positions: [{ productId: p1, quantity: 10 }, { productId: p2, quantity: 2 }] }
    then:
      expect:
        - "count(Order) == 1"
        - "Product['p1'].stock == 10"
        - "Product['p2'].stock == 3"
        - "all(Order, o => o.status == 'CONFIRMED' and o.totalPrice == 104.98)"
  CancelRestoresStock:
    given:
      Customer: [{ id: c1, name: Kim, email: kim@example.org }]
      Product: [{ id: p1, name: Stift, price: 10, stock: 2 }]
      Order: [{ id: o1, customer: c1, positions: [{ product: p1, quantity: 3, unitPrice: 10 }], totalPrice: 30, status: CONFIRMED }]
    when:
      operation: CancelOrder
      as: CUSTOMER
      input: { orderId: o1 }
    then:
      expect:
        - "Product['p1'].stock == 5"
        - "Order['o1'].status == 'CANCELLED'"
  CancelTwice:
    given:
      Customer: [{ id: c1, name: Kim, email: kim@example.org }]
      Product: [{ id: p1, name: Stift, price: 10, stock: 2 }]
      Order: [{ id: o1, customer: c1, positions: [{ product: p1, quantity: 3, unitPrice: 10 }], totalPrice: 30, status: CANCELLED }]
    when:
      operation: CancelOrder
      as: CUSTOMER
      input: { orderId: o1 }
    then: { rejected: true, unchanged: true }
  OfferWithDiscount:
    given:
      Product: [{ id: p1, name: Stift, price: 10, stock: 0 }]
    when:
      operation: CalculateOffer
      as: CUSTOMER
      input: { positions: [{ productId: p1, quantity: 12 }] }
    then:
      unchanged: true
      expect:
        - "result.totalPrice == 114"
```

`test/helpers/spec.ts`:

```ts
import { readFileSync } from 'node:fs';

export const SPEC_V1 = readFileSync(new URL('../../usecases/order-management/spec-v1.yaml', import.meta.url), 'utf8');
```

- [ ] **Step 2: Failing Test schreiben**

`test/spec/load.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SpecError } from '../../src/errors.ts';
import { parseFieldType } from '../../src/spec/fieldtypes.ts';
import { inputSchema } from '../../src/spec/input.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

test('lädt die Bestellverwaltung', () => {
  const spec = parseSpec(SPEC_V1);
  assert.equal(spec.application, 'OrderManagement');
  assert.equal(spec.version, '1.0');
  assert.deepEqual(spec.entities.Order?.fields.status?.type, { kind: 'enum', values: ['CREATED', 'CONFIRMED', 'CANCELLED'] });
  assert.equal(spec.entities.OrderPosition?.embedded, true);
  assert.equal('embedded' in (spec.entities.OrderPosition?.fields ?? {}), false);
  assert.deepEqual(spec.entities.Product?.fields.price, { type: { kind: 'decimal', scale: 2 }, optional: false });
  assert.deepEqual(spec.operations.UpdateCustomer?.input.name, { kind: 'field', def: { type: { kind: 'string' }, optional: true } });
  assert.equal(spec.operations.CreateOrder?.input.positions?.kind, 'list');
  assert.deepEqual(spec.operations.CreateOrder?.emits, ['OrderConfirmed']);
  assert.deepEqual(Object.keys(spec.invariants), ['stock-nonneg', 'total-sum']);
  assert.deepEqual(spec.policies.CancelOrder?.roles, ['CUSTOMER', 'ADMIN']);
  assert.deepEqual(Object.keys(spec.scenarios), ['InsufficientStock', 'OrderWithDiscount', 'CancelRestoresStock', 'CancelTwice', 'OfferWithDiscount']);
  assert.equal(spec.scenarios.InsufficientStock?.then.rejected, true);
  assert.match(spec.hashes['rule:Preisberechnung'] ?? '', /^[0-9a-f]{64}$/);
  assert.equal(Object.keys(spec.hashes).length, 4 + 1 + 4 + 2 + 4 + 5);
});

test('ein geänderter Regeltext ändert nur den Hash der Regel', () => {
  const v1 = parseSpec(SPEC_V1);
  const v2 = parseSpec(SPEC_V1.replace('Ab 10 Stück', 'Ab 20 Stück'));
  assert.deepEqual(Object.keys(v1.hashes).filter((id) => v1.hashes[id] !== v2.hashes[id]), ['rule:Preisberechnung']);
});

test('meldet Referenzfehler gesammelt', () => {
  const source = [
    'application: Shop',
    'version: "1"',
    'entities:',
    '  Item:',
    '    owner: ref Person',
    '    tags: Tag[]',
    'operations:',
    '  Buy:',
    '    effect: [Buy it.]',
    'invariants:',
    '  positive: "all(Thing, t => true)"',
  ].join('\n');
  assert.throws(
    () => parseSpec(source),
    (error: Error) => {
      assert.ok(error instanceof SpecError);
      assert.match(error.message, /Item\.owner: Entität Person unbekannt/);
      assert.match(error.message, /Item\.tags: Entität Tag unbekannt/);
      assert.match(error.message, /operation Buy: keine Policy/);
      assert.match(error.message, /invariant positive: Thing ist keine Entität/);
      return true;
    },
  );
});

test('Schemafehler, unbekannte Typen und eingebettete Referenzen', () => {
  assert.throws(() => parseSpec('application: shop\n'), /Spezifikation ungültig/);
  assert.throws(() => parseSpec('a: [b'), /kein gültiges YAML/);
  assert.throws(() => parseFieldType('Money'), /unbekannter Typ Money/);
  assert.throws(() => parseSpec(SPEC_V1.replace('customer: ref Customer', 'customer: ref OrderPosition')), /ref auf eingebettete Entität OrderPosition/);
  assert.throws(() => parseSpec(SPEC_V1.replace('positions: OrderPosition[]', 'positions: Customer[]')), /Liste braucht eine eingebettete Entität/);
});

test('Eingabeschema aus der Operation', () => {
  const schema = inputSchema(parseSpec(SPEC_V1).operations.CreateOrder!);
  assert.equal(schema.safeParse({ customerId: 'c1', positions: [{ productId: 'p1', quantity: 2 }] }).success, true);
  assert.equal(schema.safeParse({ customerId: 'c1', positions: [{ productId: 'p1', quantity: 1.5 }] }).success, false);
  assert.equal(schema.safeParse({ customerId: '', positions: [] }).success, false);
  assert.equal(schema.safeParse({ customerId: 'c1', positions: [], extra: 1 }).success, false);
  const update = inputSchema(parseSpec(SPEC_V1).operations.UpdateCustomer!);
  assert.equal(update.safeParse({ customerId: 'c1' }).success, true);
});
```

- [ ] **Step 3: Test laufen lassen**

Run: `npm run test:one -- test/spec/load.test.ts`
Expected: FAIL, `Cannot find module …/src/spec/fieldtypes.ts`.

- [ ] **Step 4: Implementieren**

`src/spec/schema.ts`:

```ts
import { z } from 'zod';

const TypeName = z.string().regex(/^[A-Z][A-Za-z0-9]*$/, 'Name in PascalCase erwartet');
const FieldName = z.string().regex(/^[a-z][A-Za-z0-9]*$/, 'Feldname in camelCase erwartet');
const JsonRecord = z.record(z.string(), z.json());

const Scenario = z.strictObject({
  given: z.record(TypeName, z.array(JsonRecord)).default({}),
  when: z.strictObject({
    operation: TypeName,
    as: z.string().min(1),
    input: JsonRecord.default({}),
  }),
  then: z.strictObject({
    rejected: z.boolean().default(false),
    error: z.string().optional(),
    unchanged: z.boolean().default(false),
    expect: z.array(z.string()).default([]),
  }),
});

export const SpecSourceSchema = z.strictObject({
  application: TypeName,
  version: z.string().min(1),
  entities: z.record(TypeName, z.record(z.string(), z.union([z.string(), z.boolean()]))),
  rules: z.record(TypeName, z.strictObject({ appliesTo: z.array(TypeName).min(1), text: z.string().min(1) })).default({}),
  operations: z.record(
    TypeName,
    z.strictObject({
      input: z.record(FieldName, z.union([z.string(), z.array(z.record(FieldName, z.string())).length(1)])).default({}),
      require: z.array(z.string()).default([]),
      effect: z.array(z.string()).min(1),
      emits: z.array(TypeName).default([]),
      returns: z.string().optional(),
    }),
  ),
  invariants: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/, 'Invariantenname in kebab-case erwartet'), z.string()).default({}),
  policies: z.record(TypeName, z.strictObject({ roles: z.array(z.string().min(1)).min(1) })).default({}),
  scenarios: z.record(TypeName, Scenario).default({}),
});

export type SpecSource = z.infer<typeof SpecSourceSchema>;
```

`src/spec/types.ts`:

```ts
import type { Expr } from '../expr/ast.ts';
import type { Json } from '../json.ts';
import type { SpecSource } from './schema.ts';

export type FieldType =
  | { kind: 'string' }
  | { kind: 'integer' }
  | { kind: 'boolean' }
  | { kind: 'uuid' }
  | { kind: 'decimal'; scale: number }
  | { kind: 'enum'; values: string[] }
  | { kind: 'ref'; entity: string }
  | { kind: 'list'; entity: string };

export interface FieldDef {
  type: FieldType;
  optional: boolean;
}

export interface EntityDef {
  name: string;
  embedded: boolean;
  fields: Record<string, FieldDef>;
}

export interface RuleDef {
  name: string;
  appliesTo: string[];
  text: string;
}

export type InputDef = { kind: 'field'; def: FieldDef } | { kind: 'list'; fields: Record<string, FieldDef> };

export interface OperationDef {
  name: string;
  input: Record<string, InputDef>;
  require: string[];
  effect: string[];
  emits: string[];
  returns?: string;
}

export interface InvariantDef {
  name: string;
  source: string;
  expr: Expr;
}

export interface PolicyDef {
  operation: string;
  roles: string[];
}

export interface ScenarioDef {
  name: string;
  given: Record<string, Record<string, Json>[]>;
  when: { operation: string; as: string; input: Record<string, Json> };
  then: { rejected: boolean; error?: string; unchanged: boolean; expect: string[] };
}

export interface Spec {
  application: string;
  version: string;
  source: string;
  raw: SpecSource;
  entities: Record<string, EntityDef>;
  rules: Record<string, RuleDef>;
  operations: Record<string, OperationDef>;
  invariants: Record<string, InvariantDef>;
  policies: Record<string, PolicyDef>;
  scenarios: Record<string, ScenarioDef>;
  /** Element-ID (`entity:Order`, `rule:Preisberechnung`, …) → SHA-256 der kanonischen Definition. */
  hashes: Record<string, string>;
}
```

`src/spec/fieldtypes.ts`:

```ts
import { SpecError } from '../errors.ts';
import type { FieldDef, FieldType } from './types.ts';

const SCALARS: Record<string, FieldType> = {
  String: { kind: 'string' },
  Integer: { kind: 'integer' },
  Boolean: { kind: 'boolean' },
  UUID: { kind: 'uuid' },
};

export function parseFieldType(source: string): FieldDef {
  let text = source.trim();
  const optional = text.endsWith('?');
  if (optional) text = text.slice(0, -1).trim();
  const scalar = SCALARS[text];
  if (scalar) return { type: scalar, optional };
  const decimal = /^Decimal\((\d+)\)$/.exec(text);
  if (decimal) return { type: { kind: 'decimal', scale: Number(decimal[1]) }, optional };
  const enumeration = /^enum\s*\[(.*)\]$/.exec(text);
  if (enumeration) {
    const values = enumeration[1]!.split(',').map((value) => value.trim()).filter((value) => value.length > 0);
    if (values.length === 0) throw new SpecError(`enum ohne Werte: ${source}`);
    return { type: { kind: 'enum', values }, optional };
  }
  const ref = /^ref\s+([A-Z][A-Za-z0-9]*)$/.exec(text);
  if (ref) return { type: { kind: 'ref', entity: ref[1]! }, optional };
  const list = /^([A-Z][A-Za-z0-9]*)\[\]$/.exec(text);
  if (list) return { type: { kind: 'list', entity: list[1]! }, optional };
  throw new SpecError(`unbekannter Typ ${source}`);
}

export function describeType(type: FieldType): string {
  switch (type.kind) {
    case 'string':
      return 'String';
    case 'integer':
      return 'Integer';
    case 'boolean':
      return 'Boolean';
    case 'uuid':
      return 'UUID';
    case 'decimal':
      return `Decimal(${type.scale})`;
    case 'enum':
      return `enum [${type.values.join(', ')}]`;
    case 'ref':
      return `ref ${type.entity}`;
    case 'list':
      return `${type.entity}[]`;
  }
}
```

`src/spec/load.ts`:

```ts
import { parse } from 'yaml';
import { z } from 'zod';
import { SpecError } from '../errors.ts';
import { freeIdentifiers } from '../expr/ast.ts';
import { parseExpr } from '../expr/parser.ts';
import { hashOf, type Json } from '../json.ts';
import { parseFieldType } from './fieldtypes.ts';
import { SpecSourceSchema, type SpecSource } from './schema.ts';
import type { EntityDef, FieldDef, InputDef, InvariantDef, OperationDef, PolicyDef, RuleDef, ScenarioDef, Spec } from './types.ts';

export function parseSpec(source: string): Spec {
  let data: unknown;
  try {
    data = parse(source);
  } catch (error) {
    throw new SpecError(`Spezifikation ist kein gültiges YAML: ${(error as Error).message}`);
  }
  const parsed = SpecSourceSchema.safeParse(data);
  if (!parsed.success) throw new SpecError(`Spezifikation ungültig:\n${z.prettifyError(parsed.error)}`);
  const raw = parsed.data;
  const errors: string[] = [];
  const attempt = <T>(context: string, build: () => T): T | undefined => {
    try {
      return build();
    } catch (error) {
      errors.push(`${context}: ${(error as Error).message}`);
      return undefined;
    }
  };

  const entities: Record<string, EntityDef> = {};
  for (const [name, definition] of Object.entries(raw.entities)) {
    const fields: Record<string, FieldDef> = {};
    for (const [field, type] of Object.entries(definition)) {
      if (field === 'embedded') continue;
      if (field === 'id') {
        errors.push(`entity ${name}: id ist reserviert`);
        continue;
      }
      if (typeof type !== 'string') {
        errors.push(`entity ${name}.${field}: Typ als Text erwartet`);
        continue;
      }
      const def = attempt(`entity ${name}.${field}`, () => parseFieldType(type));
      if (def) fields[field] = def;
    }
    entities[name] = { name, embedded: definition.embedded === true, fields };
  }
  for (const entity of Object.values(entities)) {
    for (const [field, def] of Object.entries(entity.fields)) {
      if (def.type.kind !== 'ref' && def.type.kind !== 'list') continue;
      const target = entities[def.type.entity];
      if (!target) errors.push(`entity ${entity.name}.${field}: Entität ${def.type.entity} unbekannt`);
      else if (def.type.kind === 'ref' && target.embedded) errors.push(`entity ${entity.name}.${field}: ref auf eingebettete Entität ${target.name}`);
      else if (def.type.kind === 'list' && !target.embedded) errors.push(`entity ${entity.name}.${field}: Liste braucht eine eingebettete Entität (embedded: true)`);
    }
  }
  const rootEntities = new Set(Object.values(entities).filter((entity) => !entity.embedded).map((entity) => entity.name));

  const rules: Record<string, RuleDef> = {};
  for (const [name, rule] of Object.entries(raw.rules)) {
    for (const entity of rule.appliesTo) if (!entities[entity]) errors.push(`rule ${name}: appliesTo ${entity} unbekannt`);
    rules[name] = { name, appliesTo: rule.appliesTo, text: rule.text };
  }

  const operations: Record<string, OperationDef> = {};
  for (const [name, operation] of Object.entries(raw.operations)) {
    const input: Record<string, InputDef> = {};
    for (const [field, type] of Object.entries(operation.input)) {
      const def = attempt(`operation ${name}.input.${field}`, () => parseInput(type));
      if (def) input[field] = def;
    }
    operations[name] = {
      name,
      input,
      require: operation.require,
      effect: operation.effect,
      emits: operation.emits,
      ...(operation.returns === undefined ? {} : { returns: operation.returns }),
    };
    if (!raw.policies[name]) errors.push(`operation ${name}: keine Policy (Fail Closed)`);
  }

  const policies: Record<string, PolicyDef> = {};
  for (const [name, policy] of Object.entries(raw.policies)) {
    if (!operations[name]) errors.push(`policy ${name}: Operation unbekannt`);
    policies[name] = { operation: name, roles: policy.roles };
  }

  const invariants: Record<string, InvariantDef> = {};
  for (const [name, invariantSource] of Object.entries(raw.invariants)) {
    const expr = attempt(`invariant ${name}`, () => parseExpr(invariantSource));
    if (!expr) continue;
    for (const ident of freeIdentifiers(expr)) if (!rootEntities.has(ident)) errors.push(`invariant ${name}: ${ident} ist keine Entität`);
    invariants[name] = { name, source: invariantSource, expr };
  }

  const scenarios: Record<string, ScenarioDef> = {};
  for (const [name, scenario] of Object.entries(raw.scenarios)) {
    if (!operations[scenario.when.operation]) errors.push(`scenario ${name}: Operation ${scenario.when.operation} unbekannt`);
    for (const [type, rows] of Object.entries(scenario.given)) {
      if (!rootEntities.has(type)) errors.push(`scenario ${name}: given ${type} ist keine Entität`);
      rows.forEach((row, index) => {
        if (typeof row.id !== 'string') errors.push(`scenario ${name}: given ${type}[${index}] ohne id`);
      });
    }
    for (const expectation of scenario.then.expect) attempt(`scenario ${name}.expect`, () => parseExpr(expectation));
    scenarios[name] = {
      name,
      given: scenario.given as Record<string, Record<string, Json>[]>,
      when: { operation: scenario.when.operation, as: scenario.when.as, input: scenario.when.input as Record<string, Json> },
      then: {
        rejected: scenario.then.rejected,
        unchanged: scenario.then.unchanged,
        expect: scenario.then.expect,
        ...(scenario.then.error === undefined ? {} : { error: scenario.then.error }),
      },
    };
  }

  if (errors.length > 0) throw new SpecError(`Spezifikation ${raw.application} ${raw.version} ungültig:\n- ${errors.join('\n- ')}`);
  return { application: raw.application, version: raw.version, source, raw, entities, rules, operations, invariants, policies, scenarios, hashes: elementHashes(raw) };
}

function parseInput(type: string | Record<string, string>[]): InputDef {
  if (typeof type === 'string') {
    const def = parseFieldType(type);
    if (def.type.kind === 'list') throw new SpecError('Liste von Entitäten als Eingabe nicht erlaubt, [{ feld: Typ }] verwenden');
    return { kind: 'field', def };
  }
  const fields: Record<string, FieldDef> = {};
  for (const [name, fieldType] of Object.entries(type[0]!)) {
    const def = parseFieldType(fieldType);
    if (def.type.kind === 'list') throw new SpecError(`${name}: verschachtelte Listen nicht erlaubt`);
    fields[name] = def;
  }
  return { kind: 'list', fields };
}

function elementHashes(raw: SpecSource): Record<string, string> {
  const hashes: Record<string, string> = {};
  const add = (kind: string, elements: Record<string, unknown>): void => {
    for (const [name, element] of Object.entries(elements)) hashes[`${kind}:${name}`] = hashOf(element);
  };
  add('entity', raw.entities);
  add('rule', raw.rules);
  add('operation', raw.operations);
  add('invariant', raw.invariants);
  add('policy', raw.policies);
  add('scenario', raw.scenarios);
  return hashes;
}
```

`src/spec/input.ts`:

```ts
import { z } from 'zod';
import type { Json } from '../json.ts';
import type { FieldDef, FieldType, OperationDef } from './types.ts';

export function inputSchema(operation: OperationDef): z.ZodType<Record<string, Json>> {
  const shape: Record<string, z.ZodType> = {};
  for (const [name, input] of Object.entries(operation.input)) {
    if (input.kind === 'field') {
      shape[name] = fieldSchema(input.def);
      continue;
    }
    const itemShape: Record<string, z.ZodType> = {};
    for (const [field, def] of Object.entries(input.fields)) itemShape[field] = fieldSchema(def);
    shape[name] = z.array(z.strictObject(itemShape));
  }
  return z.strictObject(shape) as unknown as z.ZodType<Record<string, Json>>;
}

function fieldSchema(def: FieldDef): z.ZodType {
  const base = scalarSchema(def.type);
  return def.optional ? base.optional() : base;
}

function scalarSchema(type: FieldType): z.ZodType {
  switch (type.kind) {
    case 'string':
      return z.string();
    case 'uuid':
    case 'ref':
      return z.string().min(1);
    case 'integer':
      return z.number().int();
    case 'decimal':
      return z.number();
    case 'boolean':
      return z.boolean();
    case 'enum':
      return z.enum(type.values as [string, ...string[]]);
    case 'list':
      throw new Error('Listen von Entitäten sind als Eingabe nicht erlaubt');
  }
}
```

- [ ] **Step 5: Tests und Typprüfung**

Run: `npm run test:one -- test/spec/load.test.ts`
Expected: PASS, 5 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0. Meldet `tsc` in `load.ts` eine Unverträglichkeit zwischen dem Typ von `z.json()` und `Json`, die beiden Casts `as Record<string, …>` dort zu `as unknown as Record<string, …>` erweitern.

- [ ] **Step 6: Commit**

```bash
git add src/spec usecases/order-management/spec-v1.yaml test/helpers/spec.ts test/spec/load.test.ts
git commit -m "AKR: Spezifikation laden, prüfen und hashen"
```

---

### Task 5: Zustand – Datenbank und Entitätsspeicher

**Files:**
- Create: `src/state/db.ts`, `src/state/normalize.ts`, `src/state/entities.ts`
- Test: `test/state/entities.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/state/entities.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpec } from '../../src/spec/load.ts';
import { inTransaction, openDatabase } from '../../src/state/db.ts';
import { EntityStore } from '../../src/state/entities.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

function store() {
  const spec = parseSpec(SPEC_V1);
  const db = openDatabase(':memory:');
  return { db, spec, entities: new EntityStore(db, 'OrderManagement', spec) };
}

test('legt an, liest und ändert Entitäten mit Änderungsprotokoll', () => {
  const { entities } = store();
  entities.create('Product', 'p1', { name: 'Stift', price: 9.999, stock: 3 });
  assert.deepEqual(entities.get('Product', 'p1'), { id: 'p1', name: 'Stift', price: 10, stock: 3 });
  entities.update('Product', 'p1', { stock: 1 });
  assert.deepEqual(entities.get('Product', 'p1'), { id: 'p1', name: 'Stift', price: 10, stock: 1 });
  assert.deepEqual(
    entities.changes.map((change) => [change.type, change.id, change.before === null ? 'neu' : 'geändert']),
    [['Product', 'p1', 'neu'], ['Product', 'p1', 'geändert']],
  );
  assert.equal(entities.isEntity('Product'), true);
  assert.equal(entities.isEntity('OrderPosition'), false);
});

test('prüft Typen, Pflichtfelder, Referenzen und eingebettete Listen', () => {
  const { entities } = store();
  entities.create('Customer', 'c1', { name: 'Kim', email: 'kim@example.org' });
  entities.create('Product', 'p1', { name: 'Stift', price: 10, stock: 3 });
  assert.throws(() => entities.create('Product', 'p2', { name: 'X', price: 1, stock: 1.5 }), /Product\.stock: Wert 1\.5 passt nicht zu Typ Integer/);
  assert.throws(() => entities.create('Product', 'p3', { name: 'X', price: 1 }), /Product\.stock fehlt/);
  assert.throws(() => entities.create('Product', 'p4', { name: 'X', price: 1, stock: 1, color: 'rot' }), /unbekanntes Feld color/);
  assert.throws(() => entities.create('Product', 'p1', { name: 'X', price: 1, stock: 1 }), /Product p1 existiert bereits/);
  assert.throws(
    () => entities.create('Order', 'o1', { customer: 'c9', positions: [], totalPrice: 0, status: 'CONFIRMED' }),
    /Order\.customer: Customer c9 existiert nicht/,
  );
  assert.throws(
    () => entities.create('Order', 'o2', { customer: 'c1', positions: [{ product: 'p1', quantity: 1 }], totalPrice: 10, status: 'CONFIRMED' }),
    /OrderPosition\.unitPrice fehlt/,
  );
  assert.throws(() => entities.create('Order', 'o3', { customer: 'c1', positions: [], totalPrice: 0, status: 'OPEN' }), /Order\.status/);
  assert.throws(() => entities.create('OrderPosition', 'x', {}), /eingebettet/);
  assert.throws(() => entities.update('Product', 'p9', { stock: 1 }), /Product p9 existiert nicht/);
  assert.throws(() => entities.update('Product', 'p1', { id: 'p2' }), /id ist nicht änderbar/);
});

test('trennt Anwendungen und liefert stabile Schnappschüsse', () => {
  const { db, spec, entities } = store();
  const other = new EntityStore(db, 'Other', spec);
  entities.create('Product', 'p1', { name: 'Stift', price: 10, stock: 3 });
  assert.equal(other.get('Product', 'p1'), null);
  const before = entities.snapshot();
  other.create('Product', 'p1', { name: 'Fremd', price: 1, stock: 1 });
  assert.equal(entities.snapshot(), before);
  assert.equal(entities.all('Product').length, 1);
});

test('inTransaction rollt bei Fehlern zurück', () => {
  const { db, entities } = store();
  assert.throws(() =>
    inTransaction(db, () => {
      entities.create('Product', 'p1', { name: 'Stift', price: 10, stock: 3 });
      throw new Error('Abbruch');
    }),
  /Abbruch/);
  assert.equal(entities.get('Product', 'p1'), null);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/state/entities.test.ts`
Expected: FAIL, `Cannot find module …/src/state/db.ts`.

- [ ] **Step 3: Implementieren**

`src/state/db.ts`:

```ts
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS entities (
  app TEXT NOT NULL, type TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, version INTEGER NOT NULL,
  PRIMARY KEY (app, type, id)
);
CREATE TABLE IF NOT EXISTS spec_versions (
  app TEXT NOT NULL, version TEXT NOT NULL, source TEXT NOT NULL, hashes TEXT NOT NULL,
  active INTEGER NOT NULL, loaded_at TEXT NOT NULL,
  PRIMARY KEY (app, version)
);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY, app TEXT NOT NULL, operation TEXT NOT NULL, spec_version TEXT NOT NULL, version INTEGER NOT NULL,
  ir TEXT, status TEXT NOT NULL, dependencies TEXT NOT NULL, report TEXT NOT NULL, model TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, app TEXT NOT NULL, event TEXT NOT NULL, payload TEXT NOT NULL,
  execution_id TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY, app TEXT NOT NULL, operation TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL, entry TEXT NOT NULL
);
`;

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA);
  return db;
}

export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
```

`src/state/normalize.ts`:

```ts
import { ExecutionError } from '../errors.ts';
import { roundTo } from '../expr/evaluate.ts';
import { isRecord, type Json } from '../json.ts';
import { describeType } from '../spec/fieldtypes.ts';
import type { FieldType, Spec } from '../spec/types.ts';

export type RefExists = (type: string, id: string) => boolean;

export function normalizeEntity(spec: Spec, type: string, data: Record<string, Json>, refExists: RefExists): Record<string, Json> {
  const entity = spec.entities[type];
  if (!entity) throw new ExecutionError(`Unbekannte Entität ${type}`);
  for (const key of Object.keys(data)) {
    if (!(key in entity.fields)) throw new ExecutionError(`${type}: unbekanntes Feld ${key}`);
  }
  const result: Record<string, Json> = {};
  for (const [name, field] of Object.entries(entity.fields)) {
    const value = data[name] ?? null;
    if (value === null) {
      if (!field.optional) throw new ExecutionError(`${type}.${name} fehlt`);
      result[name] = null;
      continue;
    }
    result[name] = normalizeValue(spec, `${type}.${name}`, field.type, value, refExists);
  }
  return result;
}

function normalizeValue(spec: Spec, path: string, type: FieldType, value: Json, refExists: RefExists): Json {
  switch (type.kind) {
    case 'string':
      if (typeof value === 'string') return value;
      break;
    case 'uuid':
      if (typeof value === 'string' && value.length > 0) return value;
      break;
    case 'integer':
      if (typeof value === 'number' && Number.isInteger(value)) return value;
      break;
    case 'boolean':
      if (typeof value === 'boolean') return value;
      break;
    case 'decimal':
      if (typeof value === 'number' && Number.isFinite(value)) return roundTo(value, type.scale);
      break;
    case 'enum':
      if (typeof value === 'string' && type.values.includes(value)) return value;
      break;
    case 'ref':
      if (typeof value === 'string') {
        if (!refExists(type.entity, value)) throw new ExecutionError(`${path}: ${type.entity} ${value} existiert nicht`);
        return value;
      }
      break;
    case 'list':
      if (Array.isArray(value)) {
        return value.map((item) => {
          if (!isRecord(item)) throw new ExecutionError(`${path}: Listeneintrag ist kein Objekt`);
          return normalizeEntity(spec, type.entity, item, refExists);
        });
      }
      break;
  }
  throw new ExecutionError(`${path}: Wert ${JSON.stringify(value)} passt nicht zu Typ ${describeType(type)}`);
}
```

`src/state/entities.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite';
import { ExecutionError } from '../errors.ts';
import type { EntityReader } from '../expr/evaluate.ts';
import { canonical, isRecord, type Json } from '../json.ts';
import type { Spec } from '../spec/types.ts';
import { normalizeEntity } from './normalize.ts';

export interface Change {
  type: string;
  id: string;
  before: Json | null;
  after: Json;
}

export class EntityStore implements EntityReader {
  readonly changes: Change[] = [];
  readonly #db: DatabaseSync;
  readonly #app: string;
  readonly #spec: Spec;

  constructor(db: DatabaseSync, app: string, spec: Spec) {
    this.#db = db;
    this.#app = app;
    this.#spec = spec;
  }

  isEntity(name: string): boolean {
    const entity = this.#spec.entities[name];
    return entity !== undefined && !entity.embedded;
  }

  get(type: string, id: string): Json | null {
    const row = this.#db
      .prepare('SELECT data FROM entities WHERE app = ? AND type = ? AND id = ?')
      .get(this.#app, type, id) as unknown as { data: string } | undefined;
    return row ? { id, ...(JSON.parse(row.data) as Record<string, Json>) } : null;
  }

  all(type: string): Json[] {
    const rows = this.#db
      .prepare('SELECT id, data FROM entities WHERE app = ? AND type = ? ORDER BY id')
      .all(this.#app, type) as unknown as { id: string; data: string }[];
    return rows.map((row) => ({ id: row.id, ...(JSON.parse(row.data) as Record<string, Json>) }));
  }

  create(type: string, id: string, data: Record<string, Json>): Json {
    this.#requireRoot(type);
    if (this.get(type, id) !== null) throw new ExecutionError(`${type} ${id} existiert bereits`);
    const normalized = normalizeEntity(this.#spec, type, data, (refType, refId) => this.get(refType, refId) !== null);
    this.#db
      .prepare('INSERT INTO entities (app, type, id, data, version) VALUES (?, ?, ?, ?, 1)')
      .run(this.#app, type, id, JSON.stringify(normalized));
    const after = { id, ...normalized };
    this.changes.push({ type, id, before: null, after });
    return after;
  }

  update(type: string, id: string, changes: Record<string, Json>): Json {
    this.#requireRoot(type);
    if ('id' in changes) throw new ExecutionError('id ist nicht änderbar');
    const before = this.get(type, id);
    if (!isRecord(before)) throw new ExecutionError(`${type} ${id} existiert nicht`);
    const current: Record<string, Json> = { ...before };
    delete current.id;
    const normalized = normalizeEntity(this.#spec, type, { ...current, ...changes }, (refType, refId) => this.get(refType, refId) !== null);
    this.#db
      .prepare('UPDATE entities SET data = ?, version = version + 1 WHERE app = ? AND type = ? AND id = ?')
      .run(JSON.stringify(normalized), this.#app, type, id);
    const after = { id, ...normalized };
    this.changes.push({ type, id, before, after });
    return after;
  }

  snapshot(): string {
    return canonical(this.#db.prepare('SELECT type, id, data FROM entities WHERE app = ? ORDER BY type, id').all(this.#app));
  }

  #requireRoot(type: string): void {
    const entity = this.#spec.entities[type];
    if (!entity) throw new ExecutionError(`Unbekannte Entität ${type}`);
    if (entity.embedded) throw new ExecutionError(`${type} ist eingebettet und wird nur über die Besitzer-Entität gespeichert`);
  }
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/state/entities.test.ts`
Expected: PASS, 4 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/state test/state/entities.test.ts
git commit -m "AKR: Zustand in SQLite mit Typprüfung der Entitäten"
```

---

### Task 6: Capabilities und Plan-Schema

**Files:**
- Create: `src/capabilities/types.ts`, `src/capabilities/builtin.ts`, `src/capabilities/registry.ts`
- Create: `src/ir/plan.ts`
- Test: `test/capabilities/registry.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/capabilities/registry.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { PlanSchema, stepParts } from '../../src/ir/plan.ts';

test('die eingebauten Capabilities haben Vertrag und gültiges Beispiel', () => {
  const registry = builtinCapabilities();
  assert.deepEqual(
    registry.list().map((capability) => capability.name),
    ['load', 'query', 'let', 'set', 'append', 'assert', 'foreach', 'create', 'update', 'emit', 'return'],
  );
  for (const capability of registry.list()) {
    const [name, args] = stepParts(capability.example as Record<string, unknown>);
    assert.equal(name, capability.name);
    assert.equal(capability.args.safeParse(args).success, true, capability.name);
    assert.equal(capability.version, 1);
  }
  assert.deepEqual(
    registry.list().filter((capability) => capability.sideEffects).map((capability) => capability.name),
    ['create', 'update', 'emit'],
  );
});

test('doppelte Registrierung ist ein Fehler', () => {
  const registry = builtinCapabilities();
  assert.throws(() => registry.register(registry.get('load')!), /load ist bereits registriert/);
});

test('Plan-Schema und Schrittzerlegung', () => {
  const plan = PlanSchema.parse({ operation: 'X', steps: [{ return: { expr: '1' } }] });
  assert.deepEqual(plan.implements, []);
  assert.throws(() => PlanSchema.parse({ operation: 'X', steps: [] }));
  assert.throws(() => PlanSchema.parse({ operation: 'X', steps: [{ return: { expr: '1' } }], extra: 1 }));
  assert.throws(() => stepParts({ a: 1, b: 2 }), /genau einen Schlüssel/);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/capabilities/registry.test.ts`
Expected: FAIL, `Cannot find module …/src/capabilities/registry.ts`.

- [ ] **Step 3: Implementieren**

`src/capabilities/types.ts`:

```ts
import type { z } from 'zod';
import type { Json } from '../json.ts';
import type { OperationDef, Spec } from '../spec/types.ts';
import type { EntityStore } from '../state/entities.ts';

export type Step = Record<string, unknown>;

export interface StepInfo {
  expressions: string[];
  binds?: string | undefined;
  assigns?: string;
  reads: string[];
  writes: string[];
  nested?: { steps: Step[]; binds: string };
}

export interface Scope {
  get(name: string): Json | undefined;
  define(name: string, value: Json): void;
  assign(name: string, value: Json): void;
}

export interface StepContext {
  scope: Scope;
  entities: EntityStore;
  evaluate(source: string): Json;
  apply(lambdaSource: string, argument: Json): Json;
  emit(event: string, payload: Json): void;
  setResult(value: Json): void;
  runNested(steps: Step[], bindings: Record<string, Json>): void;
}

export interface Capability<A> {
  readonly name: string;
  readonly version: number;
  readonly description: string;
  readonly example: Json;
  readonly sideEffects: boolean;
  readonly args: z.ZodType<A>;
  analyze(args: A): StepInfo;
  check?(args: A, spec: Spec, operation: OperationDef): string[];
  execute(args: A, context: StepContext): void;
}

// Each capability has its own argument type; the registry only ever calls a capability
// with arguments that passed that capability's own schema.
export type AnyCapability = Capability<any>;
```

`src/capabilities/builtin.ts`:

```ts
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ExecutionError, Rejection } from '../errors.ts';
import { parseExpr } from '../expr/parser.ts';
import type { Json } from '../json.ts';
import type { Spec } from '../spec/types.ts';
import type { AnyCapability, Capability, Step } from './types.ts';

const VariableName = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*$/, 'Variablenname in camelCase erwartet')
  .refine((name) => name !== 'input' && name !== 'result', 'input und result sind reserviert');
const EntityName = z.string().regex(/^[A-Z][A-Za-z0-9]*$/, 'Entitätsname in PascalCase erwartet');
const Source = z.string().min(1);
const Assignments = z.record(z.string(), Source);
const Steps = z.array(z.record(z.string(), z.unknown())).min(1);

function rootEntity(spec: Spec, name: string): string[] {
  const entity = spec.entities[name];
  if (!entity) return [`Entität ${name} unbekannt`];
  return entity.embedded ? [`${name} ist eingebettet und nur über die Besitzer-Entität erreichbar`] : [];
}

function knownFields(spec: Spec, name: string, fields: string[]): string[] {
  const entity = spec.entities[name];
  if (!entity) return [];
  return fields.filter((field) => !(field in entity.fields)).map((field) => `${name}.${field} ist kein Feld`);
}

function asId(value: Json, capability: string): string {
  if (typeof value !== 'string') throw new ExecutionError(`${capability}: ID muss eine Zeichenkette sein`);
  return value;
}

function evaluateAll(assignments: Record<string, string>, evaluate: (source: string) => Json): Record<string, Json> {
  const result: Record<string, Json> = {};
  for (const [key, source] of Object.entries(assignments)) result[key] = evaluate(source);
  return result;
}

const load: Capability<{ entity: string; id: string; as: string }> = {
  name: 'load',
  version: 1,
  sideEffects: false,
  description: 'Liest eine Entität per ID und bindet sie unter "as"; fehlt sie, wird null gebunden.',
  example: { load: { entity: 'Item', id: 'input.itemId', as: 'item' } },
  args: z.strictObject({ entity: EntityName, id: Source, as: VariableName }),
  analyze: (a) => ({ expressions: [a.id], binds: a.as, reads: [a.entity], writes: [] }),
  check: (a, spec) => rootEntity(spec, a.entity),
  execute: (a, ctx) => ctx.scope.define(a.as, ctx.entities.get(a.entity, asId(ctx.evaluate(a.id), 'load'))),
};

const query: Capability<{ entity: string; where: string; as: string }> = {
  name: 'query',
  version: 1,
  sideEffects: false,
  description: 'Bindet unter "as" die Liste aller Entitäten, für die das Lambda "where" true liefert.',
  example: { query: { entity: 'Item', where: 'i => i.owner == input.accountId', as: 'items' } },
  args: z.strictObject({ entity: EntityName, where: Source, as: VariableName }),
  analyze: (a) => ({ expressions: [a.where], binds: a.as, reads: [a.entity], writes: [] }),
  check: (a, spec) => {
    const errors = rootEntity(spec, a.entity);
    try {
      if (parseExpr(a.where).kind !== 'lambda') errors.push('where muss ein Lambda x => ... sein');
    } catch {
      // Syntax errors are reported by the generic expression check.
    }
    return errors;
  },
  execute: (a, ctx) => {
    const matches = ctx.entities.all(a.entity).filter((item) => {
      const keep = ctx.apply(a.where, item);
      if (typeof keep !== 'boolean') throw new ExecutionError('query: where liefert keinen Wahrheitswert');
      return keep;
    });
    ctx.scope.define(a.as, matches);
  },
};

const letStep: Capability<{ name: string; expr: string }> = {
  name: 'let',
  version: 1,
  sideEffects: false,
  description: 'Bindet einen neuen Namen an den Wert des Ausdrucks.',
  example: { let: { name: 'lines', expr: '[]' } },
  args: z.strictObject({ name: VariableName, expr: Source }),
  analyze: (a) => ({ expressions: [a.expr], binds: a.name, reads: [], writes: [] }),
  execute: (a, ctx) => ctx.scope.define(a.name, ctx.evaluate(a.expr)),
};

const setStep: Capability<{ name: string; expr: string }> = {
  name: 'set',
  version: 1,
  sideEffects: false,
  description: 'Überschreibt einen bereits gebundenen Namen mit dem Wert des Ausdrucks.',
  example: { set: { name: 'total', expr: 'total + line.quantity' } },
  args: z.strictObject({ name: VariableName, expr: Source }),
  analyze: (a) => ({ expressions: [a.expr], assigns: a.name, reads: [], writes: [] }),
  execute: (a, ctx) => ctx.scope.assign(a.name, ctx.evaluate(a.expr)),
};

const append: Capability<{ name: string; expr: string }> = {
  name: 'append',
  version: 1,
  sideEffects: false,
  description: 'Hängt den Wert des Ausdrucks an die gebundene Liste "name" an.',
  example: { append: { name: 'lines', expr: '{ itemId: item.id, quantity: line.quantity }' } },
  args: z.strictObject({ name: VariableName, expr: Source }),
  analyze: (a) => ({ expressions: [a.expr], assigns: a.name, reads: [], writes: [] }),
  execute: (a, ctx) => {
    const list = ctx.scope.get(a.name);
    if (!Array.isArray(list)) throw new ExecutionError(`append: ${a.name} ist keine Liste`);
    ctx.scope.assign(a.name, [...list, ctx.evaluate(a.expr)]);
  },
};

const assertStep: Capability<{ cond: string; error: string }> = {
  name: 'assert',
  version: 1,
  sideEffects: false,
  description: 'Prüft eine Bedingung; ist sie false, wird die Operation mit dem Fehlercode abgelehnt und alle Änderungen werden zurückgerollt.',
  example: { assert: { cond: 'item != null', error: 'ITEM_NOT_FOUND' } },
  args: z.strictObject({
    cond: Source,
    error: z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Fehlercode in GROSSBUCHSTABEN_MIT_UNTERSTRICH erwartet'),
  }),
  analyze: (a) => ({ expressions: [a.cond], reads: [], writes: [] }),
  execute: (a, ctx) => {
    const holds = ctx.evaluate(a.cond);
    if (holds === false) throw new Rejection(a.error);
    if (holds !== true) throw new ExecutionError(`assert ${a.error}: Bedingung liefert keinen Wahrheitswert`);
  },
};

const foreach: Capability<{ in: string; as: string; steps: Step[] }> = {
  name: 'foreach',
  version: 1,
  sideEffects: false,
  description: 'Führt "steps" für jedes Element der Liste "in" aus; das Element ist unter "as" gebunden, Namen aus "steps" gelten nur im jeweiligen Durchlauf.',
  example: { foreach: { in: 'input.lines', as: 'line', steps: [{ assert: { cond: 'line.quantity > 0', error: 'QUANTITY_NOT_POSITIVE' } }] } },
  args: z.strictObject({ in: Source, as: VariableName, steps: Steps }),
  analyze: (a) => ({ expressions: [a.in], reads: [], writes: [], nested: { steps: a.steps, binds: a.as } }),
  execute: (a, ctx) => {
    const list = ctx.evaluate(a.in);
    if (!Array.isArray(list)) throw new ExecutionError('foreach: "in" ist keine Liste');
    for (const item of list) ctx.runNested(a.steps, { [a.as]: item });
  },
};

const create: Capability<{ entity: string; values: Record<string, string>; as?: string | undefined }> = {
  name: 'create',
  version: 1,
  sideEffects: true,
  description: 'Legt eine Entität mit den Feldwerten aus "values" an (Feld → Ausdruck); die ID erzeugt die Runtime. Mit "as" wird die neue Entität gebunden.',
  example: { create: { entity: 'Item', values: { name: 'input.name', status: "'NEW'" }, as: 'item' } },
  args: z.strictObject({ entity: EntityName, values: Assignments, as: VariableName.optional() }),
  analyze: (a) => ({ expressions: Object.values(a.values), binds: a.as, reads: [], writes: [a.entity] }),
  check: (a, spec) => {
    const errors = [...rootEntity(spec, a.entity), ...knownFields(spec, a.entity, Object.keys(a.values))];
    const entity = spec.entities[a.entity];
    if (entity) {
      for (const [field, def] of Object.entries(entity.fields)) {
        if (!def.optional && !(field in a.values)) errors.push(`${a.entity}.${field} fehlt`);
      }
    }
    return errors;
  },
  execute: (a, ctx) => {
    const created = ctx.entities.create(a.entity, randomUUID(), evaluateAll(a.values, ctx.evaluate));
    if (a.as) ctx.scope.define(a.as, created);
  },
};

const update: Capability<{ entity: string; id: string; set: Record<string, string> }> = {
  name: 'update',
  version: 1,
  sideEffects: true,
  description: 'Ändert die Felder aus "set" (Feld → Ausdruck) der Entität mit der ID "id".',
  example: { update: { entity: 'Item', id: 'item.id', set: { stock: 'item.stock - line.quantity' } } },
  args: z.strictObject({ entity: EntityName, id: Source, set: Assignments }),
  analyze: (a) => ({ expressions: [a.id, ...Object.values(a.set)], reads: [a.entity], writes: [a.entity] }),
  check: (a, spec) => [
    ...rootEntity(spec, a.entity),
    ...knownFields(spec, a.entity, Object.keys(a.set)),
    ...(Object.keys(a.set).length === 0 ? ['set ist leer'] : []),
  ],
  execute: (a, ctx) => {
    ctx.entities.update(a.entity, asId(ctx.evaluate(a.id), 'update'), evaluateAll(a.set, ctx.evaluate));
  },
};

const emit: Capability<{ event: string; payload: Record<string, string> }> = {
  name: 'emit',
  version: 1,
  sideEffects: true,
  description: 'Schreibt ein Ereignis aus "emits" der Operation mit dem Payload (Feld → Ausdruck) in die Outbox.',
  example: { emit: { event: 'ItemReserved', payload: { itemId: 'item.id' } } },
  args: z.strictObject({ event: EntityName, payload: Assignments.default({}) }),
  analyze: (a) => ({ expressions: Object.values(a.payload), reads: [], writes: [] }),
  check: (a, _spec, operation) =>
    operation.emits.includes(a.event) ? [] : [`Ereignis ${a.event} steht nicht in emits von ${operation.name}`],
  execute: (a, ctx) => ctx.emit(a.event, evaluateAll(a.payload, ctx.evaluate)),
};

const returnStep: Capability<{ expr: string }> = {
  name: 'return',
  version: 1,
  sideEffects: false,
  description: 'Setzt das Ergebnis der Operation.',
  example: { return: { expr: '{ itemId: item.id }' } },
  args: z.strictObject({ expr: Source }),
  analyze: (a) => ({ expressions: [a.expr], reads: [], writes: [] }),
  execute: (a, ctx) => ctx.setResult(ctx.evaluate(a.expr)),
};

export const BUILTIN: AnyCapability[] = [load, query, letStep, setStep, append, assertStep, foreach, create, update, emit, returnStep];
```

`src/capabilities/registry.ts`:

```ts
import { BUILTIN } from './builtin.ts';
import type { AnyCapability } from './types.ts';

export class CapabilityRegistry {
  readonly #capabilities = new Map<string, AnyCapability>();

  register(capability: AnyCapability): this {
    if (this.#capabilities.has(capability.name)) throw new Error(`Capability ${capability.name} ist bereits registriert`);
    this.#capabilities.set(capability.name, capability);
    return this;
  }

  get(name: string): AnyCapability | undefined {
    return this.#capabilities.get(name);
  }

  list(): AnyCapability[] {
    return [...this.#capabilities.values()];
  }
}

export function builtinCapabilities(): CapabilityRegistry {
  const registry = new CapabilityRegistry();
  for (const capability of BUILTIN) registry.register(capability);
  return registry;
}
```

`src/ir/plan.ts`:

```ts
import { z } from 'zod';
import type { Step } from '../capabilities/types.ts';
import { ExecutionError } from '../errors.ts';

export const PlanSchema = z.strictObject({
  operation: z.string().min(1),
  implements: z.array(z.string()).default([]),
  steps: z.array(z.record(z.string(), z.unknown())).min(1),
});

export type Plan = z.infer<typeof PlanSchema>;

export const PlannerAnswerSchema = z.strictObject({ plan: PlanSchema });

export function stepParts(step: Step): [string, unknown] {
  const keys = Object.keys(step);
  if (keys.length !== 1) throw new ExecutionError(`Ein Schritt braucht genau einen Schlüssel, gefunden: ${keys.join(', ') || 'keiner'}`);
  const name = keys[0]!;
  return [name, step[name]];
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/capabilities/registry.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/capabilities src/ir test/capabilities/registry.test.ts
git commit -m "AKR: Capability-Verträge, eingebaute Capabilities und Plan-Schema"
```

---

### Task 7: Fake-Pläne der Bestellverwaltung und Strukturprüfung

**Files:**
- Create: `usecases/order-management/fake.ts`
- Create: `src/validation/structure.ts`
- Modify: `test/helpers/spec.ts`
- Test: `test/validation/structure.test.ts`

- [ ] **Step 1: Fake-Pläne anlegen**

`usecases/order-management/fake.ts`:

```ts
import type { Json } from '../../src/json.ts';

export type PlanFixture = { operation: string; implements: string[]; steps: Json[] };

const unitPrice = (discount: string): string =>
  `if pos.quantity >= 10 then round(product.price * ${discount}, 2) else product.price`;

export function createOrderPlan(options: { stockCheck?: boolean; discount?: string } = {}): PlanFixture {
  const { stockCheck = true, discount = '0.95' } = options;
  return {
    operation: 'CreateOrder',
    implements: ['rule:Preisberechnung'],
    steps: [
      { load: { entity: 'Customer', id: 'input.customerId', as: 'customer' } },
      { assert: { cond: 'customer != null', error: 'CUSTOMER_NOT_FOUND' } },
      { assert: { cond: 'count(input.positions) > 0', error: 'NO_POSITIONS' } },
      { let: { name: 'positions', expr: '[]' } },
      {
        foreach: {
          in: 'input.positions',
          as: 'pos',
          steps: [
            { assert: { cond: 'pos.quantity > 0', error: 'QUANTITY_NOT_POSITIVE' } },
            { load: { entity: 'Product', id: 'pos.productId', as: 'product' } },
            { assert: { cond: 'product != null', error: 'PRODUCT_NOT_FOUND' } },
            ...(stockCheck ? [{ assert: { cond: 'product.stock >= pos.quantity', error: 'INSUFFICIENT_STOCK' } }] : []),
            { update: { entity: 'Product', id: 'product.id', set: { stock: 'product.stock - pos.quantity' } } },
            { append: { name: 'positions', expr: `{ product: product.id, quantity: pos.quantity, unitPrice: ${unitPrice(discount)} }` } },
          ],
        },
      },
      {
        create: {
          entity: 'Order',
          as: 'order',
          values: {
            customer: 'customer.id',
            positions: 'positions',
            totalPrice: 'sum(positions, x => x.quantity * x.unitPrice)',
            status: "'CONFIRMED'",
          },
        },
      },
      { emit: { event: 'OrderConfirmed', payload: { orderId: 'order.id' } } },
      { return: { expr: '{ orderId: order.id, totalPrice: order.totalPrice }' } },
    ],
  };
}

export function calculateOfferPlan(discount = '0.95'): PlanFixture {
  return {
    operation: 'CalculateOffer',
    implements: ['rule:Preisberechnung'],
    steps: [
      { assert: { cond: 'count(input.positions) > 0', error: 'NO_POSITIONS' } },
      { let: { name: 'lines', expr: '[]' } },
      {
        foreach: {
          in: 'input.positions',
          as: 'pos',
          steps: [
            { assert: { cond: 'pos.quantity > 0', error: 'QUANTITY_NOT_POSITIVE' } },
            { load: { entity: 'Product', id: 'pos.productId', as: 'product' } },
            { assert: { cond: 'product != null', error: 'PRODUCT_NOT_FOUND' } },
            { append: { name: 'lines', expr: `{ productId: product.id, quantity: pos.quantity, unitPrice: ${unitPrice(discount)} }` } },
          ],
        },
      },
      { return: { expr: '{ positions: lines, totalPrice: round(sum(lines, x => x.quantity * x.unitPrice), 2) }' } },
    ],
  };
}

export const cancelOrderPlan: PlanFixture = {
  operation: 'CancelOrder',
  implements: [],
  steps: [
    { load: { entity: 'Order', id: 'input.orderId', as: 'order' } },
    { assert: { cond: 'order != null', error: 'ORDER_NOT_FOUND' } },
    { assert: { cond: "order.status == 'CONFIRMED'", error: 'ORDER_NOT_CONFIRMED' } },
    {
      foreach: {
        in: 'order.positions',
        as: 'pos',
        steps: [
          { load: { entity: 'Product', id: 'pos.product', as: 'product' } },
          { update: { entity: 'Product', id: 'product.id', set: { stock: 'product.stock + pos.quantity' } } },
        ],
      },
    },
    { update: { entity: 'Order', id: 'order.id', set: { status: "'CANCELLED'" } } },
    { emit: { event: 'OrderCancelled', payload: { orderId: 'order.id' } } },
    { return: { expr: "{ orderId: order.id, status: 'CANCELLED' }" } },
  ],
};

export const updateCustomerPlan: PlanFixture = {
  operation: 'UpdateCustomer',
  implements: [],
  steps: [
    { load: { entity: 'Customer', id: 'input.customerId', as: 'customer' } },
    { assert: { cond: 'customer != null', error: 'CUSTOMER_NOT_FOUND' } },
    {
      update: {
        entity: 'Customer',
        id: 'customer.id',
        set: {
          name: 'if input.name != null then input.name else customer.name',
          email: 'if input.email != null then input.email else customer.email',
        },
      },
    },
    { load: { entity: 'Customer', id: 'customer.id', as: 'updated' } },
    { return: { expr: 'updated' } },
  ],
};

export const fixtures: Record<string, Json> = {
  'plan:CreateOrder': { plan: createOrderPlan() },
  'plan:CancelOrder': { plan: cancelOrderPlan },
  'plan:CalculateOffer': { plan: calculateOfferPlan() },
  'plan:UpdateCustomer': { plan: updateCustomerPlan },
};
```

`test/helpers/spec.ts` ersetzen durch:

```ts
import { readFileSync } from 'node:fs';
import { PlanSchema, type Plan } from '../../src/ir/plan.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';

export const SPEC_V1 = readFileSync(new URL('../../usecases/order-management/spec-v1.yaml', import.meta.url), 'utf8');

export function planOf(operation: string): Plan {
  return PlanSchema.parse((fixtures[`plan:${operation}`] as { plan: unknown }).plan);
}
```

- [ ] **Step 2: Failing Test schreiben**

`test/validation/structure.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { PlanSchema } from '../../src/ir/plan.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { validateStructure } from '../../src/validation/structure.ts';
import { planOf, SPEC_V1 } from '../helpers/spec.ts';

const spec = parseSpec(SPEC_V1);
const registry = builtinCapabilities();
const check = (plan: unknown, operation = 'CreateOrder'): string[] =>
  validateStructure(PlanSchema.parse(plan), spec, operation, registry).errors;

test('die Fixture-Pläne der Bestellverwaltung sind strukturell gültig', () => {
  for (const operation of ['CreateOrder', 'CancelOrder', 'CalculateOffer', 'UpdateCustomer']) {
    assert.deepEqual(validateStructure(planOf(operation), spec, operation, registry).errors, [], operation);
  }
});

test('ermittelt gelesene und geschriebene Entitäten', () => {
  const result = validateStructure(planOf('CreateOrder'), spec, 'CreateOrder', registry);
  assert.deepEqual([...result.reads].sort(), ['Customer', 'Product']);
  assert.deepEqual([...result.writes].sort(), ['Order', 'Product']);
  assert.deepEqual([...result.entityRefs], []);
});

test('meldet unbekannte Capabilities, Argumentfehler und mehrdeutige Schritte', () => {
  const errors = check({
    operation: 'CreateOrder',
    steps: [
      { sql: { statement: 'DELETE FROM entities' } },
      { assert: { cond: 'true', error: 'kaputt' } },
      { let: { name: 'a', expr: '1' }, set: { name: 'a', expr: '2' } },
    ],
  });
  assert.equal(errors.length, 3);
  assert.match(errors[0]!, /^\[0\]: unbekannte Capability sql/);
  assert.match(errors[1]!, /^\[1\] assert: [\s\S]*GROSSBUCHSTABEN/);
  assert.match(errors[2]!, /^\[2\]: ein Schritt braucht genau einen Schlüssel/);
});

test('meldet ungebundene Namen, nicht deklarierte Eingaben und Bindungsfehler', () => {
  const errors = check({
    operation: 'CreateOrder',
    steps: [
      { let: { name: 'total', expr: 'price * 2' } },
      { let: { name: 'x', expr: 'input.coupon' } },
      { let: { name: 'x', expr: '1' } },
      { set: { name: 'y', expr: '1' } },
      { foreach: { in: 'input.positions', as: 'pos', steps: [{ let: { name: 'inner', expr: 'pos.quantity' } }] } },
      { return: { expr: 'inner' } },
      { let: { name: 'z', expr: '1 +' } },
    ],
  });
  assert.deepEqual(errors.slice(0, 5), [
    '[0] let: Name price ist nicht gebunden',
    '[1] let: input.coupon ist nicht deklariert',
    '[2] let: x ist bereits gebunden',
    '[3] set: y ist nicht gebunden',
    '[5] return: Name inner ist nicht gebunden',
  ]);
  assert.match(errors[5]!, /^\[6\] let: Ausdruck erwartet/);
});

test('prüft Entitäten, Felder, Pflichtfelder, Ereignisse, Regeln und Operation', () => {
  const errors = check({
    operation: 'CancelOrder',
    implements: ['rule:Rabatt'],
    steps: [
      { load: { entity: 'Invoice', id: 'input.customerId', as: 'invoice' } },
      { update: { entity: 'Product', id: 'input.customerId', set: { color: "'rot'" } } },
      { create: { entity: 'Order', values: { customer: 'input.customerId' } } },
      { emit: { event: 'OrderShipped' } },
      { load: { entity: 'OrderPosition', id: 'input.customerId', as: 'position' } },
    ],
  });
  assert.deepEqual(errors, [
    'Plan gehört zu CancelOrder, erwartet CreateOrder',
    'implements: Regel rule:Rabatt unbekannt',
    '[0] load: Entität Invoice unbekannt',
    '[1] update: Product.color ist kein Feld',
    '[2] create: Order.positions fehlt',
    '[2] create: Order.totalPrice fehlt',
    '[2] create: Order.status fehlt',
    '[3] emit: Ereignis OrderShipped steht nicht in emits von CreateOrder',
    '[4] load: OrderPosition ist eingebettet und nur über die Besitzer-Entität erreichbar',
  ]);
});

test('Namen aus foreach gelten nur im Durchlauf, verschachtelte Pfade', () => {
  const errors = check({
    operation: 'CreateOrder',
    steps: [{ foreach: { in: 'input.positions', as: 'pos', steps: [{ set: { name: 'pos2', expr: 'pos' } }] } }],
  });
  assert.deepEqual(errors, ['[0].foreach.steps[0] set: pos2 ist nicht gebunden']);
});
```

- [ ] **Step 3: Test laufen lassen**

Run: `npm run test:one -- test/validation/structure.test.ts`
Expected: FAIL, `Cannot find module …/src/validation/structure.ts`.

- [ ] **Step 4: Implementieren**

`src/validation/structure.ts`:

```ts
import { z } from 'zod';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { Step } from '../capabilities/types.ts';
import { freeIdentifiers, inputFields, type Expr } from '../expr/ast.ts';
import { parseExpr } from '../expr/parser.ts';
import type { Plan } from '../ir/plan.ts';
import type { Spec } from '../spec/types.ts';

export interface StructureResult {
  errors: string[];
  reads: Set<string>;
  writes: Set<string>;
  /** Entitäten, die Ausdrücke direkt über ihren Namen ansprechen (`Item['x']`, `count(Item)`). */
  entityRefs: Set<string>;
}

export function validateStructure(plan: Plan, spec: Spec, operationName: string, registry: CapabilityRegistry): StructureResult {
  const result: StructureResult = { errors: [], reads: new Set(), writes: new Set(), entityRefs: new Set() };
  const { errors } = result;
  const operation = spec.operations[operationName];
  if (!operation) {
    errors.push(`Operation ${operationName} unbekannt`);
    return result;
  }
  if (plan.operation !== operationName) errors.push(`Plan gehört zu ${plan.operation}, erwartet ${operationName}`);
  for (const rule of plan.implements) {
    if (!rule.startsWith('rule:') || !spec.rules[rule.slice('rule:'.length)]) errors.push(`implements: Regel ${rule} unbekannt`);
  }

  const checkExpression = (source: string, where: string, visible: ReadonlySet<string>): void => {
    let expr: Expr;
    try {
      expr = parseExpr(source);
    } catch (error) {
      errors.push(`${where}: ${(error as Error).message}`);
      return;
    }
    for (const name of freeIdentifiers(expr)) {
      if (name === 'input' || visible.has(name)) continue;
      const entity = spec.entities[name];
      if (entity && !entity.embedded) {
        result.entityRefs.add(name);
        continue;
      }
      errors.push(`${where}: Name ${name} ist nicht gebunden`);
    }
    for (const field of inputFields(expr)) {
      if (!(field in operation.input)) errors.push(`${where}: input.${field} ist nicht deklariert`);
    }
  };

  const visit = (steps: Step[], path: string, inherited: ReadonlySet<string>): void => {
    const visible = new Set(inherited);
    steps.forEach((step, index) => {
      const at = `${path}[${index}]`;
      const keys = Object.keys(step);
      if (keys.length !== 1) {
        errors.push(`${at}: ein Schritt braucht genau einen Schlüssel, gefunden: ${keys.join(', ') || 'keiner'}`);
        return;
      }
      const name = keys[0]!;
      const capability = registry.get(name);
      if (!capability) {
        errors.push(`${at}: unbekannte Capability ${name}`);
        return;
      }
      const parsed = capability.args.safeParse(step[name]);
      if (!parsed.success) {
        errors.push(`${at} ${name}: ${z.prettifyError(parsed.error)}`);
        return;
      }
      const where = `${at} ${name}`;
      const info = capability.analyze(parsed.data);
      for (const message of capability.check?.(parsed.data, spec, operation) ?? []) errors.push(`${where}: ${message}`);
      for (const source of info.expressions) checkExpression(source, where, visible);
      for (const entity of info.reads) result.reads.add(entity);
      for (const entity of info.writes) result.writes.add(entity);
      if (info.assigns !== undefined && !visible.has(info.assigns)) errors.push(`${where}: ${info.assigns} ist nicht gebunden`);
      if (info.binds !== undefined) {
        if (visible.has(info.binds)) errors.push(`${where}: ${info.binds} ist bereits gebunden`);
        visible.add(info.binds);
      }
      if (info.nested) {
        if (visible.has(info.nested.binds)) errors.push(`${where}: ${info.nested.binds} ist bereits gebunden`);
        visit(info.nested.steps, `${at}.${name}.steps`, new Set([...visible, info.nested.binds]));
      }
    });
  };

  visit(plan.steps, '', new Set());
  return result;
}
```

- [ ] **Step 5: Tests und Typprüfung**

Run: `npm run test:one -- test/validation/structure.test.ts`
Expected: PASS, 6 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add usecases/order-management/fake.ts src/validation/structure.ts test/helpers/spec.ts test/validation/structure.test.ts
git commit -m "AKR: Strukturprüfung von Plänen und Fake-Pläne der Bestellverwaltung"
```

---

### Task 8: Interpreter, Policies, Invarianten und transaktionale Ausführung

**Files:**
- Create: `src/validation/runtime-checks.ts`
- Create: `src/engine/interpreter.ts`, `src/engine/execute.ts`
- Test: `test/engine/execute.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/engine/execute.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { describeOutcome, executePlan, precheck, type Outcome } from '../../src/engine/execute.ts';
import { PlanSchema, type Plan } from '../../src/ir/plan.ts';
import type { Json } from '../../src/json.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { openDatabase } from '../../src/state/db.ts';
import { EntityStore } from '../../src/state/entities.ts';
import type { Actor } from '../../src/validation/runtime-checks.ts';
import { planOf, SPEC_V1 } from '../helpers/spec.ts';

const customer: Actor = { id: 'kim', roles: ['CUSTOMER'] };
const admin: Actor = { id: 'ada', roles: ['ADMIN'] };

function setup() {
  const spec = parseSpec(SPEC_V1);
  const db = openDatabase(':memory:');
  const entities = new EntityStore(db, spec.application, spec);
  entities.create('Customer', 'c1', { name: 'Kim', email: 'kim@example.org' });
  entities.create('Product', 'p1', { name: 'Stift', price: 10, stock: 20 });
  entities.create('Product', 'p2', { name: 'Block', price: 4.99, stock: 5 });
  return { spec, db, entities, registry: builtinCapabilities() };
}

type Setup = ReturnType<typeof setup>;

function exec(ctx: Setup, operation: string, input: Json, actor: Actor = customer, plan: Plan = planOf(operation)): Outcome {
  const pre = precheck(ctx.spec, operation, input, actor);
  return pre.ok ? executePlan(ctx.db, ctx.spec, plan, pre.input, ctx.registry, 'exec-test') : pre.outcome;
}

const stock = (ctx: Setup, id: string): number => (ctx.entities.get('Product', id) as { stock: number }).stock;

test('CreateOrder bucht Bestand, berechnet Rabatt und schreibt die Outbox', () => {
  const ctx = setup();
  const outcome = exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 10 }, { productId: 'p2', quantity: 2 }] });
  assert.equal(outcome.status, 'SUCCESS', describeOutcome(outcome));
  const value = outcome.value as { orderId: string; totalPrice: number };
  assert.equal(value.totalPrice, 104.98);
  assert.equal(stock(ctx, 'p1'), 10);
  assert.equal(stock(ctx, 'p2'), 3);
  const orders = ctx.entities.all('Order') as { id: string; status: string; positions: { unitPrice: number }[] }[];
  assert.deepEqual(orders.map((order) => [order.id, order.status, order.positions.map((p) => p.unitPrice)]), [[value.orderId, 'CONFIRMED', [9.5, 4.99]]]);
  const outbox = ctx.db.prepare('SELECT event, execution_id FROM outbox').all().map((row) => ({ ...row }));
  assert.deepEqual(outbox, [{ event: 'OrderConfirmed', execution_id: 'exec-test' }]);
  assert.deepEqual(outcome.trace.slice(0, 5).map((entry) => `${entry.path} ${entry.step}`), ['0 load', '1 assert', '2 assert', '3 let', '4 foreach']);
  assert.equal(outcome.trace[5]?.path, '4.0');
  assert.equal(outcome.changes.length, 3);
});

test('REJECTED rollt alle Änderungen zurück, auch die der ersten Position', () => {
  const ctx = setup();
  const before = ctx.entities.snapshot();
  const outcome = exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 2 }, { productId: 'p2', quantity: 6 }] });
  assert.equal(outcome.status, 'REJECTED');
  assert.equal(outcome.error, 'INSUFFICIENT_STOCK');
  assert.equal(ctx.entities.snapshot(), before);
  assert.deepEqual(outcome.changes, []);
  assert.equal(ctx.db.prepare('SELECT count(*) AS n FROM outbox').get()?.n, 0);
});

test('Invarianten setzt die Runtime unabhängig vom Plan durch', () => {
  const ctx = setup();
  const plan = PlanSchema.parse({ operation: 'UpdateCustomer', steps: [{ update: { entity: 'Product', id: "'p1'", set: { stock: '-1' } } }] });
  const outcome = exec(ctx, 'UpdateCustomer', { customerId: 'c1' }, admin, plan);
  assert.equal(outcome.status, 'INVARIANT_VIOLATED');
  assert.deepEqual(outcome.violated, ['stock-nonneg']);
  assert.equal(stock(ctx, 'p1'), 20);
});

test('Laufzeitfehler werden zu EXECUTION_ERROR mit Rollback', () => {
  const ctx = setup();
  const plan = PlanSchema.parse({
    operation: 'UpdateCustomer',
    steps: [
      { update: { entity: 'Product', id: "'p1'", set: { stock: '1' } } },
      { let: { name: 'broken', expr: 'input.customerId.length' } },
    ],
  });
  const outcome = exec(ctx, 'UpdateCustomer', { customerId: 'c1' }, admin, plan);
  assert.equal(outcome.status, 'EXECUTION_ERROR');
  assert.match(outcome.message ?? '', /Feldzugriff \.length auf string "c1"/);
  assert.equal(stock(ctx, 'p1'), 20);
});

test('precheck prüft Operation, Eingabe und Policy', () => {
  const ctx = setup();
  const invalid = precheck(ctx.spec, 'CreateOrder', { customerId: 'c1' }, admin);
  assert.equal(invalid.ok ? 'ok' : invalid.outcome.status, 'INVALID_INPUT');
  const forbidden = precheck(ctx.spec, 'CreateOrder', { customerId: 'c1', positions: [] }, admin);
  assert.equal(forbidden.ok ? 'ok' : forbidden.outcome.status, 'FORBIDDEN');
  assert.match(forbidden.ok ? '' : forbidden.outcome.message ?? '', /Rollen ADMIN dürfen CreateOrder nicht ausführen/);
  const unknown = precheck(ctx.spec, 'DeleteAll', {}, customer);
  assert.match(unknown.ok ? '' : unknown.outcome.message ?? '', /DeleteAll ist in OrderManagement 1\.0 nicht definiert/);
  assert.equal(precheck(ctx.spec, 'CreateOrder', { customerId: 'c1', positions: [] }, customer).ok, true);
});

test('CancelOrder gibt Bestand zurück und lässt sich nur einmal ausführen', () => {
  const ctx = setup();
  const created = exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 4 }] });
  const orderId = (created.value as { orderId: string }).orderId;
  const cancelled = exec(ctx, 'CancelOrder', { orderId });
  assert.equal(cancelled.status, 'SUCCESS', describeOutcome(cancelled));
  assert.equal(stock(ctx, 'p1'), 20);
  assert.equal((ctx.entities.get('Order', orderId) as { status: string }).status, 'CANCELLED');
  const again = exec(ctx, 'CancelOrder', { orderId });
  assert.equal(describeOutcome(again), 'REJECTED (ORDER_NOT_CONFIRMED)');
});

test('CalculateOffer rechnet ohne Datenänderung', () => {
  const ctx = setup();
  const before = ctx.entities.snapshot();
  const outcome = exec(ctx, 'CalculateOffer', { positions: [{ productId: 'p1', quantity: 12 }, { productId: 'p2', quantity: 1 }] });
  assert.equal(outcome.status, 'SUCCESS', describeOutcome(outcome));
  assert.equal((outcome.value as { totalPrice: number }).totalPrice, 118.99);
  assert.deepEqual(outcome.changes, []);
  assert.equal(ctx.entities.snapshot(), before);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/engine/execute.test.ts`
Expected: FAIL, `Cannot find module …/src/engine/execute.ts`.

- [ ] **Step 3: Implementieren**

`src/validation/runtime-checks.ts`:

```ts
import { evaluate, type EntityReader } from '../expr/evaluate.ts';
import type { Spec } from '../spec/types.ts';

export interface Actor {
  id: string;
  roles: string[];
}

export function isAllowed(spec: Spec, operation: string, actor: Actor): boolean {
  const policy = spec.policies[operation];
  return policy !== undefined && actor.roles.some((role) => policy.roles.includes(role));
}

export function violatedInvariants(spec: Spec, entities: EntityReader): string[] {
  const violated: string[] = [];
  for (const invariant of Object.values(spec.invariants)) {
    try {
      if (evaluate(invariant.expr, { vars: () => undefined, entities }) !== true) violated.push(invariant.name);
    } catch {
      // An invariant that cannot be evaluated counts as violated (fail closed).
      violated.push(invariant.name);
    }
  }
  return violated;
}
```

`src/engine/interpreter.ts`:

```ts
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { Scope, Step, StepContext } from '../capabilities/types.ts';
import { ExecutionError } from '../errors.ts';
import type { Expr } from '../expr/ast.ts';
import { evaluate } from '../expr/evaluate.ts';
import { parseExpr } from '../expr/parser.ts';
import { stepParts, type Plan } from '../ir/plan.ts';
import type { Json } from '../json.ts';
import type { EntityStore } from '../state/entities.ts';

export interface TraceEntry {
  path: string;
  step: string;
}

export interface Emitted {
  event: string;
  payload: Json;
}

class VariableScope implements Scope {
  readonly #vars = new Map<string, Json>();
  readonly #parent: VariableScope | undefined;

  constructor(parent?: VariableScope) {
    this.#parent = parent;
  }

  get(name: string): Json | undefined {
    return this.#vars.has(name) ? this.#vars.get(name) : this.#parent?.get(name);
  }

  define(name: string, value: Json): void {
    if (this.#vars.has(name)) throw new ExecutionError(`${name} ist bereits gebunden`);
    this.#vars.set(name, value);
  }

  assign(name: string, value: Json): void {
    if (this.#vars.has(name)) {
      this.#vars.set(name, value);
      return;
    }
    if (!this.#parent) throw new ExecutionError(`${name} ist nicht gebunden`);
    this.#parent.assign(name, value);
  }
}

export class Interpreter {
  readonly trace: TraceEntry[] = [];
  readonly events: Emitted[] = [];
  readonly #registry: CapabilityRegistry;
  readonly #entities: EntityStore;
  readonly #expressions = new Map<string, Expr>();

  constructor(registry: CapabilityRegistry, entities: EntityStore) {
    this.#registry = registry;
    this.#entities = entities;
  }

  run(plan: Plan, input: Record<string, Json>): Json {
    let result: Json = null;
    const runSteps = (steps: Step[], scope: VariableScope, prefix: string): void => {
      steps.forEach((step, index) => {
        const path = `${prefix}${index}`;
        const [name, rawArgs] = stepParts(step);
        const capability = this.#registry.get(name);
        if (!capability) throw new ExecutionError(`${path}: unbekannte Capability ${name}`);
        const args: unknown = capability.args.parse(rawArgs);
        this.trace.push({ path, step: name });
        const context: StepContext = {
          scope,
          entities: this.#entities,
          evaluate: (source) => evaluate(this.#parse(source), { vars: (variable) => scope.get(variable), entities: this.#entities }),
          apply: (source, argument) => {
            const lambda = this.#parse(source);
            if (lambda.kind !== 'lambda') throw new ExecutionError(`Lambda erwartet: ${source}`);
            return evaluate(lambda.body, {
              vars: (variable) => (variable === lambda.param ? argument : scope.get(variable)),
              entities: this.#entities,
            });
          },
          emit: (event, payload) => {
            this.events.push({ event, payload });
          },
          setResult: (value) => {
            result = value;
          },
          runNested: (nested, bindings) => {
            const child = new VariableScope(scope);
            for (const [key, value] of Object.entries(bindings)) child.define(key, value);
            runSteps(nested, child, `${path}.`);
          },
        };
        capability.execute(args, context);
      });
    };
    const root = new VariableScope();
    root.define('input', input);
    runSteps(plan.steps, root, '');
    return result;
  }

  #parse(source: string): Expr {
    let expr = this.#expressions.get(source);
    if (!expr) {
      expr = parseExpr(source);
      this.#expressions.set(source, expr);
    }
    return expr;
  }
}
```

`src/engine/execute.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import { Rejection } from '../errors.ts';
import type { Plan } from '../ir/plan.ts';
import type { Json } from '../json.ts';
import { inputSchema } from '../spec/input.ts';
import type { Spec } from '../spec/types.ts';
import { EntityStore, type Change } from '../state/entities.ts';
import { isAllowed, violatedInvariants, type Actor } from '../validation/runtime-checks.ts';
import { Interpreter, type Emitted, type TraceEntry } from './interpreter.ts';

export type OutcomeStatus = 'SUCCESS' | 'REJECTED' | 'INVALID_INPUT' | 'FORBIDDEN' | 'INVARIANT_VIOLATED' | 'EXECUTION_ERROR';

export interface Outcome {
  status: OutcomeStatus;
  value?: Json;
  error?: string;
  message?: string;
  violated?: string[];
  trace: TraceEntry[];
  /** Nur bei SUCCESS gefüllt; nach einem Rollback gibt es keine Änderungen. */
  changes: Change[];
  events: Emitted[];
}

export type Precheck = { ok: true; input: Record<string, Json> } | { ok: false; outcome: Outcome };

export function precheck(spec: Spec, operationName: string, input: unknown, actor: Actor): Precheck {
  const fail = (status: OutcomeStatus, message: string): Precheck => ({ ok: false, outcome: { status, message, trace: [], changes: [], events: [] } });
  const operation = spec.operations[operationName];
  if (!operation) return fail('INVALID_INPUT', `Operation ${operationName} ist in ${spec.application} ${spec.version} nicht definiert`);
  const parsed = inputSchema(operation).safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', z.prettifyError(parsed.error));
  if (!isAllowed(spec, operationName, actor)) {
    return fail('FORBIDDEN', `Rollen ${actor.roles.join(', ') || '–'} dürfen ${operationName} nicht ausführen`);
  }
  return { ok: true, input: parsed.data };
}

export function executePlan(
  db: DatabaseSync,
  spec: Spec,
  plan: Plan,
  input: Record<string, Json>,
  registry: CapabilityRegistry,
  executionId: string,
): Outcome {
  const entities = new EntityStore(db, spec.application, spec);
  const interpreter = new Interpreter(registry, entities);
  const outcome = (status: OutcomeStatus, details: Partial<Outcome> = {}): Outcome => ({
    status,
    trace: interpreter.trace,
    changes: status === 'SUCCESS' ? entities.changes : [],
    events: status === 'SUCCESS' ? interpreter.events : [],
    ...details,
  });
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = interpreter.run(plan, input);
    const violated = violatedInvariants(spec, entities);
    if (violated.length > 0) {
      db.exec('ROLLBACK');
      return outcome('INVARIANT_VIOLATED', { violated });
    }
    const insert = db.prepare('INSERT INTO outbox (app, event, payload, execution_id, created_at) VALUES (?, ?, ?, ?, ?)');
    const now = new Date().toISOString();
    for (const event of interpreter.events) insert.run(spec.application, event.event, JSON.stringify(event.payload), executionId, now);
    db.exec('COMMIT');
    return outcome('SUCCESS', { value });
  } catch (error) {
    db.exec('ROLLBACK');
    if (error instanceof Rejection) return outcome('REJECTED', { error: error.code });
    return outcome('EXECUTION_ERROR', { message: (error as Error).message });
  }
}

export function describeOutcome(outcome: Outcome): string {
  const detail = outcome.error ?? outcome.message ?? outcome.violated?.join(', ');
  return detail ? `${outcome.status} (${detail})` : outcome.status;
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/engine/execute.test.ts`
Expected: PASS, 7 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/validation/runtime-checks.ts src/engine test/engine/execute.test.ts
git commit -m "AKR: Interpreter und transaktionale Ausführung mit Policies und Invarianten"
```

---

### Task 9: Szenarioprüfung in der Sandbox

**Files:**
- Create: `src/validation/scenarios.ts`
- Test: `test/validation/scenarios.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/validation/scenarios.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { PlanSchema } from '../../src/ir/plan.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { runScenarios } from '../../src/validation/scenarios.ts';
import { createOrderPlan } from '../../usecases/order-management/fake.ts';
import { planOf, SPEC_V1 } from '../helpers/spec.ts';

const spec = parseSpec(SPEC_V1);
const registry = builtinCapabilities();

test('die Fixture-Pläne bestehen alle Szenarien ihrer Operation', () => {
  const expected: Record<string, string[]> = {
    CreateOrder: ['InsufficientStock', 'OrderWithDiscount'],
    CancelOrder: ['CancelRestoresStock', 'CancelTwice'],
    CalculateOffer: ['OfferWithDiscount'],
    UpdateCustomer: [],
  };
  for (const [operation, names] of Object.entries(expected)) {
    const reports = runScenarios(spec, operation, planOf(operation), registry);
    assert.deepEqual(reports.map((report) => report.name), names, operation);
    assert.deepEqual(reports.filter((report) => !report.passed), [], operation);
  }
});

test('ein Plan ohne Bestandsprüfung fällt durch InsufficientStock', () => {
  const plan = PlanSchema.parse(createOrderPlan({ stockCheck: false }));
  const failed = runScenarios(spec, 'CreateOrder', plan, registry).find((report) => report.name === 'InsufficientStock');
  assert.equal(failed?.passed, false);
  assert.equal(failed?.detail, 'erwartet REJECTED, erhalten INVARIANT_VIOLATED (stock-nonneg)');
});

test('ein Plan mit falschem Rabatt verfehlt die Erwartung', () => {
  const plan = PlanSchema.parse(createOrderPlan({ discount: '0.9' }));
  const failed = runScenarios(spec, 'CreateOrder', plan, registry).find((report) => report.name === 'OrderWithDiscount');
  assert.equal(failed?.passed, false);
  assert.match(failed?.detail ?? '', /nicht erfüllt: all\(Order, o => o\.status == 'CONFIRMED' and o\.totalPrice == 104\.98\)/);
});

test('falsche Ergebnisstruktur wird über result erkannt', () => {
  const plan = PlanSchema.parse({ ...planOf('CalculateOffer'), steps: [...planOf('CalculateOffer').steps.slice(0, -1), { return: { expr: '{ sum: 114 }' } }] });
  const [report] = runScenarios(spec, 'CalculateOffer', plan, registry);
  assert.equal(report?.passed, false);
  assert.match(report?.detail ?? '', /nicht erfüllt: result\.totalPrice == 114|result\.totalPrice == 114: /);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/validation/scenarios.test.ts`
Expected: FAIL, `Cannot find module …/src/validation/scenarios.ts`.

- [ ] **Step 3: Implementieren**

`src/validation/scenarios.ts`:

```ts
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import { describeOutcome, executePlan, precheck, type Outcome } from '../engine/execute.ts';
import { ExecutionError } from '../errors.ts';
import { evaluate } from '../expr/evaluate.ts';
import { parseExpr } from '../expr/parser.ts';
import type { Plan } from '../ir/plan.ts';
import type { Json } from '../json.ts';
import type { ScenarioDef, Spec } from '../spec/types.ts';
import { openDatabase } from '../state/db.ts';
import { EntityStore } from '../state/entities.ts';

export interface ScenarioReport {
  name: string;
  passed: boolean;
  detail: string;
}

export function runScenarios(spec: Spec, operation: string, plan: Plan, registry: CapabilityRegistry): ScenarioReport[] {
  return Object.values(spec.scenarios)
    .filter((scenario) => scenario.when.operation === operation)
    .map((scenario) => runScenario(spec, scenario, plan, registry));
}

export function seedEntities(entities: EntityStore, data: Record<string, Record<string, Json>[]>): void {
  for (const [type, rows] of Object.entries(data)) {
    for (const row of rows) {
      const { id, ...fields } = row;
      if (typeof id !== 'string') throw new ExecutionError(`${type}: Datensatz ohne id`);
      entities.create(type, id, fields);
    }
  }
}

function runScenario(spec: Spec, scenario: ScenarioDef, plan: Plan, registry: CapabilityRegistry): ScenarioReport {
  const db = openDatabase(':memory:');
  try {
    const entities = new EntityStore(db, spec.application, spec);
    try {
      seedEntities(entities, scenario.given);
    } catch (error) {
      return { name: scenario.name, passed: false, detail: `given: ${(error as Error).message}` };
    }
    const before = entities.snapshot();
    const actor = { id: `scenario:${scenario.name}`, roles: [scenario.when.as] };
    const pre = precheck(spec, scenario.when.operation, scenario.when.input, actor);
    const outcome: Outcome = pre.ok ? executePlan(db, spec, plan, pre.input, registry, `scenario:${scenario.name}`) : pre.outcome;

    const problems: string[] = [];
    const expected = scenario.then;
    if (expected.rejected) {
      if (outcome.status !== 'REJECTED') problems.push(`erwartet REJECTED, erhalten ${describeOutcome(outcome)}`);
      else if (expected.error !== undefined && outcome.error !== expected.error) problems.push(`erwartet Fehlercode ${expected.error}, erhalten ${outcome.error}`);
    } else if (outcome.status !== 'SUCCESS') {
      problems.push(`erwartet SUCCESS, erhalten ${describeOutcome(outcome)}`);
    }
    if (expected.unchanged && entities.snapshot() !== before) problems.push('Daten wurden verändert');
    for (const source of expected.expect) {
      try {
        const holds = evaluate(parseExpr(source), { vars: (name) => (name === 'result' ? (outcome.value ?? null) : undefined), entities });
        if (holds !== true) problems.push(`nicht erfüllt: ${source}`);
      } catch (error) {
        problems.push(`${source}: ${(error as Error).message}`);
      }
    }
    return { name: scenario.name, passed: problems.length === 0, detail: problems.length === 0 ? 'ok' : problems.join('; ') };
  } finally {
    db.close();
  }
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/validation/scenarios.test.ts`
Expected: PASS, 4 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/validation/scenarios.ts test/validation/scenarios.test.ts
git commit -m "AKR: Szenarioprüfung in einer Sandbox-Datenbank"
```

---

### Task 10: Abhängigkeiten und Plan Store

**Files:**
- Create: `src/plans/dependencies.ts`, `src/plans/store.ts`
- Test: `test/plans/plans.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/plans/plans.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { computeDependencies } from '../../src/plans/dependencies.ts';
import { PlanStore, type NewPlan } from '../../src/plans/store.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { openDatabase } from '../../src/state/db.ts';
import { validateStructure } from '../../src/validation/structure.ts';
import { planOf, SPEC_V1 } from '../helpers/spec.ts';

const spec = parseSpec(SPEC_V1);
const registry = builtinCapabilities();
const dependencies = (operation: string): Record<string, string> => {
  const plan = planOf(operation);
  return computeDependencies(spec, plan, validateStructure(plan, spec, operation, registry));
};

test('Abhängigkeiten der Fixture-Pläne', () => {
  assert.deepEqual(Object.keys(dependencies('CreateOrder')), [
    'entity:Customer', 'entity:Order', 'entity:OrderPosition', 'entity:Product',
    'operation:CreateOrder', 'rule:Preisberechnung', 'scenario:InsufficientStock', 'scenario:OrderWithDiscount',
  ]);
  assert.deepEqual(Object.keys(dependencies('CalculateOffer')), [
    'entity:Product', 'operation:CalculateOffer', 'rule:Preisberechnung', 'scenario:OfferWithDiscount',
  ]);
  assert.deepEqual(Object.keys(dependencies('CancelOrder')), [
    'entity:Order', 'entity:OrderPosition', 'entity:Product',
    'operation:CancelOrder', 'rule:Preisberechnung', 'scenario:CancelRestoresStock', 'scenario:CancelTwice',
  ]);
  assert.deepEqual(Object.keys(dependencies('UpdateCustomer')), ['entity:Customer', 'operation:UpdateCustomer']);
  for (const [id, hash] of Object.entries(dependencies('CreateOrder'))) assert.equal(hash, spec.hashes[id], id);
});

test('Plan Store: Versionen, aktueller Plan, Status, Löschen', () => {
  const store = new PlanStore(openDatabase(':memory:'));
  const base: NewPlan = {
    app: 'OrderManagement', operation: 'CreateOrder', specVersion: '1.0', plan: planOf('CreateOrder'),
    status: 'VALIDATED', dependencies: { 'operation:CreateOrder': 'h' }, report: { attempts: [] }, model: 'fake',
  };
  const first = store.create(base);
  assert.equal(first.version, 1);
  assert.match(first.id, /^plan-[0-9a-f]{8}$/);
  const rejected = store.create({ ...base, status: 'REJECTED', plan: null });
  assert.equal(rejected.version, 2);
  assert.equal(store.current('OrderManagement', 'CreateOrder', '1.0')?.id, first.id);
  assert.equal(store.current('OrderManagement', 'CreateOrder', '1.1'), undefined);
  assert.deepEqual(store.get(first.id), first);
  assert.equal(store.get(rejected.id)?.plan, null);
  store.setStatus(first.id, 'INVALIDATED');
  assert.equal(store.current('OrderManagement', 'CreateOrder', '1.0'), undefined);
  assert.throws(() => store.setStatus('plan-unknown', 'VALIDATED'), /Plan plan-unknown unbekannt/);
  assert.equal(store.list('OrderManagement').length, 2);
  assert.equal(store.list('Other').length, 0);
  store.deleteAll();
  assert.equal(store.list().length, 0);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/plans/plans.test.ts`
Expected: FAIL, `Cannot find module …/src/plans/dependencies.ts`.

- [ ] **Step 3: Implementieren**

`src/plans/dependencies.ts`:

```ts
import type { Plan } from '../ir/plan.ts';
import type { Spec } from '../spec/types.ts';

export interface PlanFootprint {
  reads: ReadonlySet<string>;
  writes: ReadonlySet<string>;
  entityRefs: ReadonlySet<string>;
}

/**
 * Element-ID → Hash aller Spezifikationselemente, von denen ein Plan abhängt. Regeln zählen auch dann,
 * wenn der Plan sie nicht deklariert, aber eine Entität aus ihrem appliesTo schreibt.
 */
export function computeDependencies(spec: Spec, plan: Plan, footprint: PlanFootprint): Record<string, string> {
  const touched = withEmbedded(spec, new Set([...footprint.reads, ...footprint.writes, ...footprint.entityRefs]));
  const written = withEmbedded(spec, new Set(footprint.writes));
  const ids = new Set<string>([`operation:${plan.operation}`, ...plan.implements]);
  for (const entity of touched) ids.add(`entity:${entity}`);
  for (const rule of Object.values(spec.rules)) {
    if (rule.appliesTo.some((entity) => written.has(entity))) ids.add(`rule:${rule.name}`);
  }
  for (const scenario of Object.values(spec.scenarios)) {
    if (scenario.when.operation === plan.operation) ids.add(`scenario:${scenario.name}`);
  }
  const result: Record<string, string> = {};
  for (const id of [...ids].sort()) result[id] = spec.hashes[id] ?? '';
  return result;
}

// Embedded entities are stored inside their owner, so touching the owner touches them too.
function withEmbedded(spec: Spec, entities: Set<string>): Set<string> {
  for (const name of entities) {
    for (const field of Object.values(spec.entities[name]?.fields ?? {})) {
      if (field.type.kind === 'list') entities.add(field.type.entity);
    }
  }
  return entities;
}
```

`src/plans/store.ts`:

```ts
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Plan } from '../ir/plan.ts';

export type PlanStatus = 'VALIDATED' | 'PENDING_APPROVAL' | 'REJECTED' | 'INVALIDATED';

export interface StoredPlan {
  id: string;
  app: string;
  operation: string;
  specVersion: string;
  version: number;
  plan: Plan | null;
  status: PlanStatus;
  dependencies: Record<string, string>;
  report: unknown;
  model: string;
  createdAt: string;
}

export type NewPlan = Omit<StoredPlan, 'id' | 'version' | 'createdAt'>;

interface PlanRow {
  id: string;
  app: string;
  operation: string;
  spec_version: string;
  version: number;
  ir: string | null;
  status: string;
  dependencies: string;
  report: string;
  model: string;
  created_at: string;
}

function toStoredPlan(row: PlanRow): StoredPlan {
  return {
    id: row.id,
    app: row.app,
    operation: row.operation,
    specVersion: row.spec_version,
    version: row.version,
    plan: row.ir === null ? null : (JSON.parse(row.ir) as Plan),
    status: row.status as PlanStatus,
    dependencies: JSON.parse(row.dependencies) as Record<string, string>,
    report: JSON.parse(row.report) as unknown,
    model: row.model,
    createdAt: row.created_at,
  };
}

export class PlanStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  create(input: NewPlan): StoredPlan {
    const { latest } = this.#db
      .prepare('SELECT coalesce(max(version), 0) AS latest FROM plans WHERE app = ? AND operation = ?')
      .get(input.app, input.operation) as unknown as { latest: number };
    const stored: StoredPlan = { ...input, id: `plan-${randomUUID().slice(0, 8)}`, version: latest + 1, createdAt: new Date().toISOString() };
    this.#db
      .prepare('INSERT INTO plans (id, app, operation, spec_version, version, ir, status, dependencies, report, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        stored.id,
        stored.app,
        stored.operation,
        stored.specVersion,
        stored.version,
        stored.plan === null ? null : JSON.stringify(stored.plan),
        stored.status,
        JSON.stringify(stored.dependencies),
        JSON.stringify(stored.report),
        stored.model,
        stored.createdAt,
      );
    return stored;
  }

  current(app: string, operation: string, specVersion: string): StoredPlan | undefined {
    const row = this.#db
      .prepare(
        "SELECT * FROM plans WHERE app = ? AND operation = ? AND spec_version = ? AND status IN ('VALIDATED', 'PENDING_APPROVAL') ORDER BY version DESC LIMIT 1",
      )
      .get(app, operation, specVersion) as unknown as PlanRow | undefined;
    return row && toStoredPlan(row);
  }

  get(id: string): StoredPlan | undefined {
    const row = this.#db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as unknown as PlanRow | undefined;
    return row && toStoredPlan(row);
  }

  list(app?: string): StoredPlan[] {
    const rows =
      app === undefined
        ? this.#db.prepare('SELECT * FROM plans ORDER BY app, operation, version').all()
        : this.#db.prepare('SELECT * FROM plans WHERE app = ? ORDER BY operation, version').all(app);
    return (rows as unknown as PlanRow[]).map(toStoredPlan);
  }

  setStatus(id: string, status: PlanStatus): void {
    const result = this.#db.prepare('UPDATE plans SET status = ? WHERE id = ?').run(status, id);
    if (Number(result.changes) === 0) throw new Error(`Plan ${id} unbekannt`);
  }

  deleteAll(): void {
    this.#db.exec('DELETE FROM plans');
  }
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/plans/plans.test.ts`
Expected: PASS, 2 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/plans test/plans/plans.test.ts
git commit -m "AKR: Abhängigkeiten von Plänen und Plan Store"
```

---

### Task 11: LLM-Port, Fake-LLM, Prompt und Planer

**Files:**
- Create: `src/planner/llm.ts`, `src/planner/fake.ts`, `src/planner/prompt.ts`, `src/planner/planner.ts`
- Test: `test/planner/planner.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/planner/planner.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { LlmUnavailableError } from '../../src/planner/llm.ts';
import { Planner } from '../../src/planner/planner.ts';
import { buildPlanningRequest } from '../../src/planner/prompt.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { createOrderPlan, fixtures } from '../../usecases/order-management/fake.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const spec = parseSpec(SPEC_V1);
const planner = (llm: FakeLlm): Planner => new Planner(llm, builtinCapabilities());

test('ein gültiger Plan mit Szenarien wird VALIDATED', async () => {
  const llm = new FakeLlm().register(fixtures);
  const result = await planner(llm).plan(spec, 'CreateOrder');
  assert.equal(result.status, 'VALIDATED');
  assert.equal(llm.calls('plan:CreateOrder'), 1);
  assert.equal(result.usage.length, 1);
  assert.equal(result.report.attempts[0]?.scenarios.length, 2);
  assert.ok('rule:Preisberechnung' in result.dependencies);
});

test('ohne Szenario wartet der Plan auf Freigabe', async () => {
  const result = await planner(new FakeLlm().register(fixtures)).plan(spec, 'UpdateCustomer');
  assert.equal(result.status, 'PENDING_APPROVAL');
  assert.deepEqual(result.report.attempts[0]?.scenarios, []);
});

test('ein Korrekturversuch erhält die Fehlermeldungen', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CreateOrder', 'kein json');
  const result = await planner(llm).plan(spec, 'CreateOrder');
  assert.equal(result.status, 'VALIDATED');
  assert.equal(llm.calls('plan:CreateOrder'), 2);
  assert.doesNotMatch(llm.requests[0]!.prompt, /## Korrektur/);
  assert.match(llm.requests[1]!.prompt, /## Korrektur[\s\S]*kein json[\s\S]*Antwort ist kein JSON/);
});

test('nach zwei ungültigen Antworten wird der Plan REJECTED', async () => {
  const faulty = { plan: createOrderPlan({ stockCheck: false }) };
  const llm = new FakeLlm().register(fixtures).queue('plan:CreateOrder', faulty, faulty);
  const result = await planner(llm).plan(spec, 'CreateOrder');
  assert.equal(result.status, 'REJECTED');
  assert.equal(llm.calls('plan:CreateOrder'), 2);
  assert.notEqual(result.plan, null);
  assert.deepEqual(result.dependencies, {});
  assert.match(result.report.attempts[1]?.errors[0] ?? '', /^Szenario InsufficientStock: erwartet REJECTED/);
});

test('eine Antwort im Code-Fence wird akzeptiert', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CreateOrder', '```json\n' + JSON.stringify(fixtures['plan:CreateOrder']) + '\n```');
  const result = await planner(llm).plan(spec, 'CreateOrder');
  assert.equal(result.status, 'VALIDATED');
  assert.equal(llm.calls('plan:CreateOrder'), 1);
});

test('ein KI-Ausfall wird durchgereicht', async () => {
  const llm = new FakeLlm().register(fixtures).failNext('plan:CreateOrder');
  await assert.rejects(planner(llm).plan(spec, 'CreateOrder'), LlmUnavailableError);
});

test('der Prompt enthält Operation, Entitäten, Regeln, Invarianten und Capability-Katalog', () => {
  const request = buildPlanningRequest(spec, 'CreateOrder', builtinCapabilities());
  assert.equal(request.purpose, 'plan:CreateOrder');
  assert.match(request.system, /"plan"/);
  assert.match(request.prompt, /## Operation CreateOrder[\s\S]*All products exist and have enough stock/);
  assert.match(request.prompt, /OrderPosition:[\s\S]*embedded: true/);
  assert.match(request.prompt, /Ab 10 Stück/);
  assert.match(request.prompt, /stock-nonneg/);
  assert.match(request.prompt, /^- foreach: /m);
  assert.doesNotMatch(request.prompt, /InsufficientStock/);
});

test('FakeLlm zählt Aufrufe und berechnet Kosten', async () => {
  const llm = new FakeLlm('fake-b').register({ x: { a: 1 } });
  const response = await llm.complete({ purpose: 'x', system: 's', prompt: 'abcd' });
  assert.equal(response.text, '{"a":1}');
  assert.equal(response.usage.model, 'fake-b');
  assert.equal(response.usage.tokensIn, 2);
  assert.ok(response.usage.costUsd > 0);
  assert.equal(llm.calls(), 1);
  await assert.rejects(llm.complete({ purpose: 'y', system: '', prompt: '' }), /keine Antwort für y/);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/planner/planner.test.ts`
Expected: FAIL, `Cannot find module …/src/planner/fake.ts`.

- [ ] **Step 3: Implementieren**

`src/planner/llm.ts`:

```ts
export interface LlmRequest {
  /** Zweck des Aufrufs, z. B. `plan:<Operation>`; das Fake-LLM wählt seine Antwort danach. */
  purpose: string;
  system: string;
  prompt: string;
}

export interface LlmUsage {
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface LlmResponse {
  text: string;
  usage: LlmUsage;
}

export interface Llm {
  readonly name: string;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export class LlmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}
```

`src/planner/fake.ts`:

```ts
import type { Json } from '../json.ts';
import { LlmUnavailableError, type Llm, type LlmRequest, type LlmResponse } from './llm.ts';

/** Deterministisches LLM für Tests: Antworten je Zweck, Zeichenketten werden roh geliefert. */
export class FakeLlm implements Llm {
  readonly name: string;
  readonly requests: LlmRequest[] = [];
  readonly #fixtures = new Map<string, Json>();
  readonly #queued = new Map<string, (Json | string)[]>();
  readonly #failures = new Map<string, number>();

  constructor(name = 'fake') {
    this.name = name;
  }

  register(fixtures: Record<string, Json>): this {
    for (const [purpose, answer] of Object.entries(fixtures)) this.#fixtures.set(purpose, answer);
    return this;
  }

  queue(purpose: string, ...answers: (Json | string)[]): this {
    this.#queued.set(purpose, [...(this.#queued.get(purpose) ?? []), ...answers]);
    return this;
  }

  failNext(purpose: string, times = 1): this {
    this.#failures.set(purpose, (this.#failures.get(purpose) ?? 0) + times);
    return this;
  }

  calls(purpose?: string): number {
    return purpose === undefined ? this.requests.length : this.requests.filter((request) => request.purpose === purpose).length;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    const failures = this.#failures.get(request.purpose) ?? 0;
    if (failures > 0) {
      this.#failures.set(request.purpose, failures - 1);
      throw new LlmUnavailableError(`Fake-LLM: simulierter Ausfall für ${request.purpose}`);
    }
    const queued = this.#queued.get(request.purpose);
    const answer = queued && queued.length > 0 ? queued.shift() : this.#fixtures.get(request.purpose);
    if (answer === undefined) throw new Error(`Fake-LLM: keine Antwort für ${request.purpose}`);
    const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
    const tokensIn = Math.ceil((request.system.length + request.prompt.length) / 4);
    const tokensOut = Math.ceil(text.length / 4);
    return { text, usage: { model: this.name, tokensIn, tokensOut, costUsd: (tokensIn * 3 + tokensOut * 15) / 1_000_000 } };
  }
}
```

`src/planner/prompt.ts`:

```ts
import { stringify } from 'yaml';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { Spec } from '../spec/types.ts';
import type { LlmRequest } from './llm.ts';

const SYSTEM = [
  'Du bist der Planer einer Laufzeitumgebung, die Fachanwendungen direkt aus ihrer Spezifikation ausführt.',
  'Erzeuge für die genannte Operation einen Ausführungsplan und antworte ausschließlich mit JSON der Form',
  '{"plan": {"operation": "<Name>", "implements": ["rule:<Name>"], "steps": [ ... ]}}.',
  'Regeln für den Plan:',
  '- Jeder Schritt ist ein Objekt mit genau einem Schlüssel, dem Namen einer Capability aus dem Katalog.',
  '- Der Plan ist parametrisiert: Eingabewerte nur über input.<feld>, nie als konkrete Werte.',
  '- Jede REQUIRE-Bedingung wird vor den Änderungen mit assert geprüft; Fehlercodes in GROSSBUCHSTABEN_MIT_UNTERSTRICH.',
  '- Jede Regel, die der Plan umsetzt, steht in implements als rule:<Name>.',
  '- IDs neuer Entitäten vergibt die Runtime; ref-Felder speichern die ID der referenzierten Entität.',
  '- Eingebettete Entitäten (embedded: true) werden als Liste von Objekten im Feld der Besitzer-Entität geschrieben.',
  '- Das Ergebnis der Operation setzt ein return-Schritt in der unter "returns" beschriebenen Form.',
  '- Ausdrücke sind Zeichenketten in der unten beschriebenen Ausdruckssprache.',
].join('\n');

const EXPRESSIONS = [
  "- Literale: 12, 4.5, 'Text', true, false, null, Listen [a, b], Objekte { feld: ausdruck }",
  '- Namen: input (Eingabe der Operation), mit load, query, let, create oder foreach gebundene Namen, Entitätsnamen (Liste aller Entitäten dieses Typs)',
  "- Zugriff: a.feld, Entitaet['id'], liste[0]; Feldzugriff auf null ist ein Fehler",
  '- Operatoren: + - * / == != < <= > >= and or not, if b then x else y',
  '- Funktionen: sum(liste, x => ...), count(liste), count(liste, x => ...), all(liste, x => ...), any(liste, x => ...), round(zahl, stellen)',
  "- Zeichenketten-Konstanten in einfachen Anführungszeichen, z. B. \"'DONE'\"",
].join('\n');

export interface Correction {
  previous: string;
  errors: string[];
}

export function buildPlanningRequest(spec: Spec, operationName: string, registry: CapabilityRegistry, correction?: Correction): LlmRequest {
  const operation = spec.raw.operations[operationName];
  if (!operation) throw new Error(`Operation ${operationName} unbekannt`);
  const catalog = registry
    .list()
    .map((capability) => `- ${capability.name}: ${capability.description}\n  Beispiel: ${JSON.stringify(capability.example)}`)
    .join('\n');
  const sections = [
    `# Anwendung ${spec.application}, Spezifikation ${spec.version}`,
    `## Operation ${operationName}\n${stringify(operation)}`,
    `## Entitäten (id ist implizit)\n${stringify(spec.raw.entities)}`,
    `## Regeln\n${Object.keys(spec.raw.rules).length === 0 ? 'keine' : stringify(spec.raw.rules)}`,
    `## Invarianten (prüft die Runtime vor jedem Commit)\n${Object.keys(spec.raw.invariants).length === 0 ? 'keine' : stringify(spec.raw.invariants)}`,
    `## Capabilities\n${catalog}`,
    `## Ausdruckssprache\n${EXPRESSIONS}`,
  ];
  if (correction) {
    sections.push(
      `## Korrektur\nDie vorherige Antwort wurde abgelehnt.\n\nVorherige Antwort:\n${correction.previous}\n\nFehler:\n- ${correction.errors.join('\n- ')}`,
    );
  }
  return { purpose: `plan:${operationName}`, system: SYSTEM, prompt: sections.join('\n\n') };
}
```

`src/planner/planner.ts`:

```ts
import { z } from 'zod';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import { PlannerAnswerSchema, type Plan } from '../ir/plan.ts';
import { computeDependencies } from '../plans/dependencies.ts';
import type { Spec } from '../spec/types.ts';
import { runScenarios, type ScenarioReport } from '../validation/scenarios.ts';
import { validateStructure, type StructureResult } from '../validation/structure.ts';
import type { Llm, LlmUsage } from './llm.ts';
import { buildPlanningRequest, type Correction } from './prompt.ts';

const MAX_ATTEMPTS = 2;

export interface PlanningAttempt {
  errors: string[];
  scenarios: ScenarioReport[];
}

export interface PlanningReport {
  attempts: PlanningAttempt[];
}

export interface PlanningResult {
  status: 'VALIDATED' | 'PENDING_APPROVAL' | 'REJECTED';
  plan: Plan | null;
  dependencies: Record<string, string>;
  report: PlanningReport;
  usage: LlmUsage[];
}

interface CheckedAnswer {
  plan?: Plan;
  structure?: StructureResult;
  errors: string[];
  scenarios: ScenarioReport[];
}

export class Planner {
  readonly #llm: Llm;
  readonly #registry: CapabilityRegistry;

  constructor(llm: Llm, registry: CapabilityRegistry) {
    this.#llm = llm;
    this.#registry = registry;
  }

  async plan(spec: Spec, operation: string): Promise<PlanningResult> {
    const report: PlanningReport = { attempts: [] };
    const usage: LlmUsage[] = [];
    let correction: Correction | undefined;
    let lastPlan: Plan | null = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const response = await this.#llm.complete(buildPlanningRequest(spec, operation, this.#registry, correction));
      usage.push(response.usage);
      const checked = this.#check(spec, operation, response.text);
      report.attempts.push({ errors: checked.errors, scenarios: checked.scenarios });
      lastPlan = checked.plan ?? lastPlan;
      if (checked.errors.length === 0 && checked.plan && checked.structure) {
        return {
          status: checked.scenarios.length === 0 ? 'PENDING_APPROVAL' : 'VALIDATED',
          plan: checked.plan,
          dependencies: computeDependencies(spec, checked.plan, checked.structure),
          report,
          usage,
        };
      }
      correction = { previous: response.text, errors: checked.errors };
    }
    return { status: 'REJECTED', plan: lastPlan, dependencies: {}, report, usage };
  }

  #check(spec: Spec, operation: string, text: string): CheckedAnswer {
    let data: unknown;
    try {
      data = JSON.parse(stripFence(text));
    } catch {
      return { errors: ['Antwort ist kein JSON'], scenarios: [] };
    }
    const parsed = PlannerAnswerSchema.safeParse(data);
    if (!parsed.success) return { errors: [z.prettifyError(parsed.error)], scenarios: [] };
    const plan = parsed.data.plan;
    const structure = validateStructure(plan, spec, operation, this.#registry);
    if (structure.errors.length > 0) return { plan, structure, errors: structure.errors, scenarios: [] };
    const scenarios = runScenarios(spec, operation, plan, this.#registry);
    const errors = scenarios.filter((scenario) => !scenario.passed).map((scenario) => `Szenario ${scenario.name}: ${scenario.detail}`);
    return { plan, structure, errors, scenarios };
  }
}

function stripFence(text: string): string {
  const fenced = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(text);
  return fenced ? fenced[1]! : text;
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/planner/planner.test.ts`
Expected: PASS, 8 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/planner test/planner/planner.test.ts
git commit -m "AKR: Planer mit Fake-LLM, Prompt und Korrekturversuch"
```

---

### Task 12: Specification Registry und Audit

**Files:**
- Create: `src/spec/registry.ts`, `src/audit/audit.ts`
- Test: `test/spec/registry.test.ts`, `test/audit/audit.test.ts`

- [ ] **Step 1: Failing Tests schreiben**

`test/spec/registry.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpec } from '../../src/spec/load.ts';
import { SpecRegistry } from '../../src/spec/registry.ts';
import { openDatabase } from '../../src/state/db.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

test('lädt, aktiviert und liest Spezifikationen aus der Datenbank', () => {
  const db = openDatabase(':memory:');
  const specs = new SpecRegistry(db);
  assert.equal(specs.active('OrderManagement'), undefined);
  specs.load(SPEC_V1);
  assert.equal(specs.active('OrderManagement')?.version, '1.0');
  assert.equal(new SpecRegistry(db).active('OrderManagement')?.hashes['rule:Preisberechnung'], parseSpec(SPEC_V1).hashes['rule:Preisberechnung']);
  specs.load(SPEC_V1);
  assert.throws(() => specs.load(SPEC_V1.replace('Ab 10 Stück', 'Ab 20 Stück')), /OrderManagement 1\.0 ist bereits mit anderem Inhalt geladen/);
  specs.load(SPEC_V1.replace('version: "1.0"', 'version: "1.1"'));
  assert.equal(specs.active('OrderManagement')?.version, '1.1');
  assert.equal(db.prepare('SELECT count(*) AS n FROM spec_versions WHERE active = 1').get()?.n, 1);
  assert.deepEqual(specs.applications(), ['OrderManagement']);
});
```

`test/audit/audit.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuditLog, explain, type AuditEntry } from '../../src/audit/audit.ts';
import { openDatabase } from '../../src/state/db.ts';

const entry: AuditEntry = {
  id: 'exec-1',
  application: 'Shop',
  specVersion: '1',
  operation: 'Reserve',
  actor: { id: 'kim', roles: ['MEMBER'] },
  planId: 'plan-1',
  planVersion: 2,
  executionMode: 'CACHED',
  aiInvocations: 0,
  tokensIn: 0,
  tokensOut: 0,
  costUsd: 0,
  validation: { input: 'PASSED', policy: 'PASSED', invariants: 'PASSED' },
  result: 'SUCCESS',
  value: { ok: true },
  trace: [{ path: '0', step: 'load' }, { path: '1', step: 'update' }],
  changes: [
    { type: 'Item', id: 'i1', before: { id: 'i1', stock: 3, name: 'A' }, after: { id: 'i1', stock: 2, name: 'A' } },
    { type: 'Ticket', id: 't1', before: null, after: { id: 't1' } },
  ],
  durationMs: 4,
  createdAt: '2026-12-16T10:00:00.000Z',
};

test('schreibt, liest und listet Audit-Einträge', () => {
  const audit = new AuditLog(openDatabase(':memory:'));
  audit.write(entry);
  audit.write({ ...entry, id: 'exec-2', application: 'Other' });
  assert.deepEqual(audit.get('exec-1'), entry);
  assert.equal(audit.get('exec-9'), undefined);
  assert.deepEqual(audit.list().map((item) => item.id), ['exec-2', 'exec-1']);
  assert.deepEqual(audit.list('Shop').map((item) => item.id), ['exec-1']);
});

test('erklärt eine Ausführung aus den gespeicherten Fakten', () => {
  assert.equal(
    explain(entry),
    [
      'Ausführung exec-1 am 2026-12-16T10:00:00.000Z',
      'Anwendung Shop 1, Operation Reserve',
      'Actor kim mit Rollen MEMBER',
      'Plan plan-1 Version 2, Modus CACHED, KI-Aufrufe 0',
      'Prüfungen: Eingabe PASSED, Policy PASSED, Invarianten PASSED',
      'Ergebnis: SUCCESS',
      'Schritte: 0 load, 1 update',
      'Änderungen:',
      '  Item i1 geändert: stock 3 → 2',
      '  Ticket t1 angelegt',
    ].join('\n'),
  );
  assert.match(explain({ ...entry, planId: null, planVersion: null, result: 'FORBIDDEN', message: 'nein', trace: [], changes: [] }), /Kein Plan[\s\S]*Ergebnis: FORBIDDEN \(nein\)[\s\S]*Änderungen: keine/);
});
```

- [ ] **Step 2: Tests laufen lassen**

Run: `npm run test:one -- test/spec/registry.test.ts test/audit/audit.test.ts`
Expected: FAIL, `Cannot find module …/src/spec/registry.ts` und `…/src/audit/audit.ts`.

- [ ] **Step 3: Implementieren**

`src/spec/registry.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite';
import { SpecError } from '../errors.ts';
import { inTransaction } from '../state/db.ts';
import { parseSpec } from './load.ts';
import type { Spec } from './types.ts';

export class SpecRegistry {
  readonly #db: DatabaseSync;
  readonly #cache = new Map<string, Spec>();

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  load(source: string): Spec {
    const spec = parseSpec(source);
    const existing = this.#db
      .prepare('SELECT source FROM spec_versions WHERE app = ? AND version = ?')
      .get(spec.application, spec.version) as unknown as { source: string } | undefined;
    if (existing && existing.source !== source) {
      throw new SpecError(`${spec.application} ${spec.version} ist bereits mit anderem Inhalt geladen; neue Version vergeben`);
    }
    inTransaction(this.#db, () => {
      if (!existing) {
        this.#db
          .prepare('INSERT INTO spec_versions (app, version, source, hashes, active, loaded_at) VALUES (?, ?, ?, ?, 0, ?)')
          .run(spec.application, spec.version, source, JSON.stringify(spec.hashes), new Date().toISOString());
      }
      this.#db.prepare('UPDATE spec_versions SET active = (version = ?) WHERE app = ?').run(spec.version, spec.application);
    });
    this.#cache.set(`${spec.application}@${spec.version}`, spec);
    return spec;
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

  applications(): string[] {
    const rows = this.#db.prepare('SELECT DISTINCT app FROM spec_versions ORDER BY app').all() as unknown as { app: string }[];
    return rows.map((row) => row.app);
  }
}
```

`src/audit/audit.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite';
import type { OutcomeStatus } from '../engine/execute.ts';
import type { TraceEntry } from '../engine/interpreter.ts';
import { canonical, isRecord, type Json } from '../json.ts';
import type { Change } from '../state/entities.ts';
import type { Actor } from '../validation/runtime-checks.ts';

export type ExecutionMode = 'INTERPRETIVE' | 'CACHED' | 'NONE';
export type ResultStatus = OutcomeStatus | 'AWAITING_APPROVAL' | 'PLANNING_FAILED' | 'LLM_UNAVAILABLE';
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
    `Prüfungen: Eingabe ${entry.validation.input}, Policy ${entry.validation.policy}, Invarianten ${entry.validation.invariants}`,
    `Ergebnis: ${entry.result}${detail ? ` (${detail})` : ''}`,
  ];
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

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/spec/registry.test.ts test/audit/audit.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/spec/registry.ts src/audit test/spec/registry.test.ts test/audit/audit.test.ts
git commit -m "AKR: Specification Registry und Audit mit Erklärung"
```

---

### Task 13: Runtime und Akzeptanztests

**Files:**
- Create: `src/runtime.ts`
- Create: `usecases/order-management/seed.yaml`
- Create: `test/helpers/runtime.ts`
- Test: `test/acceptance.test.ts`

- [ ] **Step 1: Seed-Daten und Testhilfe anlegen**

`usecases/order-management/seed.yaml`:

```yaml
Customer:
  - { id: c1, name: Kim Berger, email: kim@example.org }
  - { id: c2, name: Ole Hansen, email: ole@example.org }
Product:
  - { id: p1, name: Stift, price: 10, stock: 100 }
  - { id: p2, name: Block, price: 4.99, stock: 20 }
```

`test/helpers/runtime.ts`:

```ts
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { Json } from '../../src/json.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { Runtime } from '../../src/runtime.ts';
import { EntityStore } from '../../src/state/entities.ts';
import type { Actor } from '../../src/validation/runtime-checks.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';
import { SPEC_V1 } from './spec.ts';

export const APP = 'OrderManagement';
export const SEED = parse(readFileSync(new URL('../../usecases/order-management/seed.yaml', import.meta.url), 'utf8')) as Record<string, Record<string, Json>[]>;
export const customer: Actor = { id: 'kim', roles: ['CUSTOMER'] };
export const admin: Actor = { id: 'ada', roles: ['ADMIN'] };

export function tempDbPath(): string {
  return join(mkdtempSync(join(tmpdir(), 'akr-')), 'akr.db');
}

/** Runtime mit geladener Spezifikation v1; frische Datenbanken werden mit seed.yaml befüllt. */
export function orderRuntime(options: { llm?: FakeLlm; dbPath?: string; runtime?: (dbPath: string, llm: FakeLlm) => Runtime } = {}) {
  const llm = options.llm ?? new FakeLlm().register(fixtures);
  const dbPath = options.dbPath ?? tempDbPath();
  const runtime = options.runtime ? options.runtime(dbPath, llm) : new Runtime({ dbPath, llm });
  runtime.loadSpec(SPEC_V1);
  if (!options.dbPath) runtime.seed(APP, SEED);
  return { runtime, llm, dbPath };
}

export function entities(runtime: Runtime, app = APP): EntityStore {
  return new EntityStore(runtime.db, app, runtime.specs.active(app)!);
}

export function stock(runtime: Runtime, productId: string): number {
  return (entities(runtime).get('Product', productId) as { stock: number }).stock;
}
```

- [ ] **Step 2: Failing Akzeptanztests schreiben**

`test/acceptance.test.ts`:

```ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { explain } from '../src/audit/audit.ts';
import { builtinCapabilities } from '../src/capabilities/registry.ts';
import type { Capability } from '../src/capabilities/types.ts';
import { PlanSchema } from '../src/ir/plan.ts';
import type { Json } from '../src/json.ts';
import { FakeLlm } from '../src/planner/fake.ts';
import { Runtime } from '../src/runtime.ts';
import { calculateOfferPlan, createOrderPlan, fixtures } from '../usecases/order-management/fake.ts';
import { admin, APP, customer, entities, orderRuntime, stock, tempDbPath } from './helpers/runtime.ts';

const order = (productId: string, quantity: number) => ({ customerId: 'c1', positions: [{ productId, quantity }] });

const LIBRARY_SPEC = [
  'application: Library',
  'version: "1"',
  'entities:',
  '  Book:',
  '    title: String',
  '    available: Boolean',
  'operations:',
  '  LendBook:',
  '    input:',
  '      bookId: UUID',
  '    require:',
  '      - The book exists and is available.',
  '    effect:',
  '      - Mark the book as not available.',
  'policies:',
  '  LendBook: { roles: [MEMBER] }',
  'scenarios:',
  '  LendAvailableBook:',
  '    given:',
  '      Book: [{ id: b1, title: Momo, available: true }]',
  '    when: { operation: LendBook, as: MEMBER, input: { bookId: b1 } }',
  `    then: { expect: ["Book['b1'].available == false"] }`,
].join('\n');

const LEND_BOOK: Json = {
  operation: 'LendBook',
  steps: [
    { load: { entity: 'Book', id: 'input.bookId', as: 'book' } },
    { assert: { cond: 'book != null and book.available', error: 'BOOK_NOT_AVAILABLE' } },
    { update: { entity: 'Book', id: 'book.id', set: { available: 'false' } } },
  ],
};

describe('Akzeptanzkriterien Plan 1', () => {
  test('AK-01 eine neue Fachanwendung entsteht allein aus ihrer Spezifikation', async () => {
    const runtime = new Runtime({ dbPath: tempDbPath(), llm: new FakeLlm().register({ 'plan:LendBook': { plan: LEND_BOOK } }) });
    runtime.loadSpec(LIBRARY_SPEC);
    runtime.seed('Library', { Book: [{ id: 'b1', title: 'Momo', available: true }] });
    const reader = { id: 'lea', roles: ['MEMBER'] };
    assert.equal((await runtime.execute('Library', 'LendBook', { bookId: 'b1' }, reader)).status, 'SUCCESS');
    const again = await runtime.execute('Library', 'LendBook', { bookId: 'b1' }, reader);
    assert.equal(again.status, 'REJECTED');
    assert.equal(again.error, 'BOOK_NOT_AVAILABLE');
  });

  test('AK-02 Operationen laufen ohne anwendungsspezifischen Code', async () => {
    const { runtime } = orderRuntime();
    assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer)).status, 'SUCCESS');
    const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
    const sources = readdirSync(srcDir, { recursive: true })
      .map(String)
      .filter((file) => file.endsWith('.ts'))
      .map((file) => readFileSync(join(srcDir, file), 'utf8'))
      .join('\n');
    for (const word of ['OrderManagement', 'CreateOrder', 'Product', 'Customer']) assert.equal(sources.includes(word), false, word);
  });

  test('AK-03 für eine unbekannte Operation entsteht ein strukturierter Plan', async () => {
    const { runtime, llm } = orderRuntime();
    const result = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    assert.equal(result.mode, 'INTERPRETIVE');
    const stored = runtime.plans.get(result.planId!);
    assert.equal(stored?.status, 'VALIDATED');
    assert.equal(PlanSchema.safeParse(stored?.plan).success, true);
    assert.equal(llm.calls('plan:CreateOrder'), 1);
  });

  test('AK-04 ein ungültiger Plan verändert keine Daten', async () => {
    const llm = new FakeLlm()
      .register(fixtures)
      .queue('plan:CreateOrder', { plan: createOrderPlan({ stockCheck: false }) }, { plan: { operation: 'CreateOrder', steps: [{ sql: { statement: 'DELETE FROM entities' } }] } });
    const { runtime } = orderRuntime({ llm });
    const before = entities(runtime).snapshot();
    const result = await runtime.execute(APP, 'CreateOrder', order('p1', 500), customer);
    assert.equal(result.status, 'PLANNING_FAILED');
    assert.match(result.message ?? '', /unbekannte Capability sql/);
    assert.equal(runtime.plans.get(result.planId!)?.status, 'REJECTED');
    assert.equal(entities(runtime).snapshot(), before);
  });

  test('AK-05 ein wiederverwendbarer Plan läuft ohne erneuten KI-Aufruf', async () => {
    const { runtime, llm } = orderRuntime();
    const first = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
    const second = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
    assert.deepEqual([first.mode, second.mode], ['INTERPRETIVE', 'CACHED']);
    assert.equal(second.status, 'SUCCESS');
    assert.equal(llm.calls('plan:CreateOrder'), 1);
    assert.equal(runtime.audit.get(second.executionId)?.aiInvocations, 0);
  });

  test('AK-06 unterschiedliche Eingaben mit demselben parametrisierten Plan', async () => {
    const { runtime } = orderRuntime();
    const a = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    const b = await runtime.execute(APP, 'CreateOrder', { customerId: 'c2', positions: [{ productId: 'p2', quantity: 2 }] }, customer);
    assert.equal(a.planId, b.planId);
    assert.deepEqual([(a.value as { totalPrice: number }).totalPrice, (b.value as { totalPrice: number }).totalPrice], [20, 9.98]);
    assert.deepEqual([stock(runtime, 'p1'), stock(runtime, 'p2')], [98, 18]);
  });

  test('AK-09 Invarianten gelten unabhängig von KI-Entscheidungen', async () => {
    const llm = new FakeLlm()
      .register(fixtures)
      .queue('plan:UpdateCustomer', { plan: { operation: 'UpdateCustomer', steps: [{ update: { entity: 'Product', id: "'p1'", set: { stock: '-5' } } }] } });
    const { runtime } = orderRuntime({ llm });
    const pending = await runtime.execute(APP, 'UpdateCustomer', { customerId: 'c1', name: 'Kim B.' }, admin);
    assert.equal(pending.status, 'AWAITING_APPROVAL');
    runtime.approve(pending.planId!);
    const result = await runtime.execute(APP, 'UpdateCustomer', { customerId: 'c1', name: 'Kim B.' }, admin);
    assert.equal(result.status, 'INVARIANT_VIOLATED');
    assert.deepEqual(result.violated, ['stock-nonneg']);
    assert.equal(stock(runtime, 'p1'), 100);
    assert.equal(runtime.plans.get(pending.planId!)?.status, 'INVALIDATED');
  });

  test('AK-10 fehlerhafte Transaktionen hinterlassen keine inkonsistenten Daten', async () => {
    const { runtime } = orderRuntime();
    const result = await runtime.execute(APP, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 5 }, { productId: 'p2', quantity: 21 }] }, customer);
    assert.equal(result.status, 'REJECTED');
    assert.equal(result.error, 'INSUFFICIENT_STOCK');
    assert.equal(stock(runtime, 'p1'), 100);
    assert.deepEqual(entities(runtime).all('Order'), []);
  });

  test('AK-11 ein KI-Ausfall verhindert nicht die Ausführung validierter Pläne', async () => {
    const { runtime, llm } = orderRuntime();
    await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
    llm.failNext('plan:CreateOrder', 5).failNext('plan:CancelOrder');
    assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).status, 'SUCCESS');
    const cancel = await runtime.execute(APP, 'CancelOrder', { orderId: 'o-unbekannt' }, customer);
    assert.equal(cancel.status, 'LLM_UNAVAILABLE');
  });

  test('AK-12 ein KI-Modell kann ohne Verlust fachlicher Daten ausgetauscht werden', async () => {
    const { runtime, dbPath } = orderRuntime();
    await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    runtime.close();
    const other = new FakeLlm('fake-b').register(fixtures);
    const { runtime: replaced } = orderRuntime({ llm: other, dbPath });
    const result = await replaced.execute(APP, 'CreateOrder', order('p1', 1), customer);
    assert.equal(result.mode, 'CACHED');
    assert.equal(other.calls(), 0);
    assert.equal(stock(replaced, 'p1'), 97);
    assert.equal(entities(replaced).all('Order').length, 2);
  });

  test('AK-13 generierte Pläne können gelöscht und neu erzeugt werden', async () => {
    const { runtime, llm } = orderRuntime();
    await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    const before = entities(runtime).snapshot();
    runtime.plans.deleteAll();
    assert.equal(runtime.plans.list().length, 0);
    assert.equal(entities(runtime).snapshot(), before);
    const result = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    assert.deepEqual([result.status, result.mode], ['SUCCESS', 'INTERPRETIVE']);
    assert.equal(llm.calls('plan:CreateOrder'), 2);
  });

  test('AK-14 jede Ausführung ist auf Spezifikations- und Planversion rückführbar', async () => {
    const { runtime } = orderRuntime();
    const result = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    const entry = runtime.audit.get(result.executionId)!;
    assert.deepEqual([entry.specVersion, entry.planId, entry.planVersion, entry.executionMode], ['1.0', result.planId, 1, 'INTERPRETIVE']);
    assert.equal(entry.aiInvocations, 1);
    assert.ok(entry.tokensIn > 0);
    const text = explain(entry);
    assert.match(text, new RegExp(`Plan ${result.planId} Version 1, Modus INTERPRETIVE`));
    assert.match(text, /Product p1 geändert: stock 100 → 98/);
    assert.match(text, /Order [0-9a-f-]{36} angelegt/);
  });

  test('AK-16 neue Capabilities werden über ihren Vertrag integriert', async () => {
    const notes: Json[] = [];
    const note: Capability<{ text: string }> = {
      name: 'note',
      version: 1,
      sideEffects: false,
      description: 'Merkt sich einen Text.',
      example: { note: { text: "'hallo'" } },
      args: z.strictObject({ text: z.string().min(1) }),
      analyze: (a) => ({ expressions: [a.text], reads: [], writes: [] }),
      execute: (a, ctx) => {
        notes.push(ctx.evaluate(a.text));
      },
    };
    const offer = calculateOfferPlan();
    const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', {
      plan: { ...offer, steps: [{ note: { text: "'Angebot'" } }, ...offer.steps] },
    });
    const { runtime } = orderRuntime({ llm, runtime: (dbPath, fake) => new Runtime({ dbPath, llm: fake, registry: builtinCapabilities().register(note) }) });
    const result = await runtime.execute(APP, 'CalculateOffer', { positions: [{ productId: 'p1', quantity: 1 }] }, customer);
    assert.equal(result.status, 'SUCCESS');
    assert.equal(notes.at(-1), 'Angebot');
    assert.match(llm.requests[0]!.prompt, /^- note: Merkt sich einen Text\./m);
  });

  test('AK-20 Berechtigungen gelten unabhängig vom Ausführungsmodus', async () => {
    const { runtime, llm } = orderRuntime();
    const before = await runtime.execute(APP, 'CreateOrder', order('p1', 1), admin);
    assert.equal(before.status, 'FORBIDDEN');
    assert.equal(llm.calls(), 0);
    assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).mode, 'INTERPRETIVE');
    const after = await runtime.execute(APP, 'CreateOrder', order('p1', 1), admin);
    assert.equal(after.status, 'FORBIDDEN');
    assert.equal(runtime.audit.get(after.executionId)?.validation.policy, 'FAILED');
  });

  test('ADR-07 ohne Szenario braucht ein Plan eine Freigabe', async () => {
    const { runtime, llm } = orderRuntime();
    const input = { customerId: 'c1', email: 'kim@neu.example.org' };
    const first = await runtime.execute(APP, 'UpdateCustomer', input, admin);
    const second = await runtime.execute(APP, 'UpdateCustomer', input, admin);
    assert.deepEqual([first.status, second.status], ['AWAITING_APPROVAL', 'AWAITING_APPROVAL']);
    assert.equal(llm.calls('plan:UpdateCustomer'), 1);
    runtime.approve(first.planId!);
    const approved = await runtime.execute(APP, 'UpdateCustomer', input, admin);
    assert.equal(approved.status, 'SUCCESS');
    assert.deepEqual(approved.value, { id: 'c1', name: 'Kim Berger', email: 'kim@neu.example.org' });
    assert.throws(() => runtime.approve(first.planId!), /wartet nicht auf Freigabe/);
  });
});
```

- [ ] **Step 3: Tests laufen lassen**

Run: `npm run test:one -- test/acceptance.test.ts`
Expected: FAIL, `Cannot find module …/src/runtime.ts`.

- [ ] **Step 4: Implementieren**

`src/runtime.ts`:

```ts
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { DatabaseSync } from 'node:sqlite';
import { AuditLog, type AuditEntry, type ExecutionMode, type ResultStatus } from './audit/audit.ts';
import { builtinCapabilities, type CapabilityRegistry } from './capabilities/registry.ts';
import { executePlan, precheck } from './engine/execute.ts';
import type { Json } from './json.ts';
import { LlmUnavailableError, type Llm } from './planner/llm.ts';
import { Planner, type PlanningResult } from './planner/planner.ts';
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

export class Runtime {
  readonly db: DatabaseSync;
  readonly specs: SpecRegistry;
  readonly plans: PlanStore;
  readonly audit: AuditLog;
  readonly registry: CapabilityRegistry;
  readonly #planner: Planner;

  constructor(options: RuntimeOptions) {
    this.db = openDatabase(options.dbPath);
    this.specs = new SpecRegistry(this.db);
    this.plans = new PlanStore(this.db);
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
    const finish = (result: ResultStatus, details: ResultDetails = {}): ExecutionResult => {
      Object.assign(entry, details, { result, durationMs: Math.round(performance.now() - started) });
      this.audit.write(entry);
      return { executionId: entry.id, status: result, mode: entry.executionMode, planId: entry.planId, ...details };
    };

    const pre = precheck(spec, operation, input, actor);
    if (!pre.ok) {
      entry.validation.input = pre.outcome.status === 'INVALID_INPUT' ? 'FAILED' : 'PASSED';
      entry.validation.policy = pre.outcome.status === 'FORBIDDEN' ? 'FAILED' : 'SKIPPED';
      return finish(pre.outcome.status, { message: pre.outcome.message });
    }
    entry.validation.input = 'PASSED';
    entry.validation.policy = 'PASSED';

    let stored = this.plans.current(app, operation, spec.version);
    entry.executionMode = 'CACHED';
    if (!stored) {
      entry.executionMode = 'INTERPRETIVE';
      let planning: PlanningResult;
      try {
        planning = await this.#planner.plan(spec, operation);
      } catch (error) {
        if (error instanceof LlmUnavailableError) return finish('LLM_UNAVAILABLE', { message: error.message });
        throw error;
      }
      entry.aiInvocations = planning.usage.length;
      entry.tokensIn = planning.usage.reduce((sum, usage) => sum + usage.tokensIn, 0);
      entry.tokensOut = planning.usage.reduce((sum, usage) => sum + usage.tokensOut, 0);
      entry.costUsd = planning.usage.reduce((sum, usage) => sum + usage.costUsd, 0);
      stored = this.plans.create({
        app,
        operation,
        specVersion: spec.version,
        plan: planning.plan,
        status: planning.status,
        dependencies: planning.dependencies,
        report: planning.report,
        model: planning.usage.at(-1)?.model ?? 'unbekannt',
      });
      entry.planId = stored.id;
      entry.planVersion = stored.version;
      if (stored.status === 'REJECTED') {
        return finish('PLANNING_FAILED', { message: planning.report.attempts.at(-1)?.errors.join('; ') ?? '' });
      }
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
```

- [ ] **Step 5: Akzeptanztests, alle Tests und Typprüfung**

Run: `npm run test:one -- test/acceptance.test.ts`
Expected: PASS, 15 Tests.

Run: `npm test`
Expected: alle Testdateien PASS, keine Fehler.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add src/runtime.ts usecases/order-management/seed.yaml test/helpers/runtime.ts test/acceptance.test.ts
git commit -m "AKR: Runtime und Akzeptanztests für Plan 1"
```

---

### Task 14: CLI und README

**Files:**
- Create: `src/cli.ts`, `README.md`
- Test: `test/cli.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/cli.test.ts`:

```ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDbPath } from './helpers/runtime.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

function akr(dbPath: string, ...args: string[]) {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/cli.ts', ...args], {
    cwd: root,
    env: { ...process.env, AKR_DB: dbPath, AKR_LLM: 'fake' },
    encoding: 'utf8',
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

test('akr: laden, seeden, ausführen, Pläne und Audit anzeigen', () => {
  const db = tempDbPath();
  assert.deepEqual(akr(db, 'load', 'usecases/order-management/spec-v1.yaml'), { code: 0, out: 'OrderManagement 1.0 aktiv\n', err: '' });
  assert.equal(akr(db, 'seed', 'usecases/order-management/seed.yaml').code, 0);

  const exec = akr(db, 'exec', 'CreateOrder', '--as', 'CUSTOMER', '--input', '{"customerId":"c1","positions":[{"productId":"p1","quantity":2}]}');
  assert.equal(exec.code, 0, exec.err);
  const result = JSON.parse(exec.out) as { status: string; mode: string; executionId: string; planId: string };
  assert.deepEqual([result.status, result.mode], ['SUCCESS', 'INTERPRETIVE']);

  const plans = akr(db, 'plans');
  assert.match(plans.out, new RegExp(`^${result.planId}\\tOrderManagement\\tCreateOrder\\tv1\\t1\\.0\\tVALIDATED$`, 'm'));

  const audit = akr(db, 'audit', result.executionId);
  assert.match(audit.out, /Ergebnis: SUCCESS/);

  const forbidden = akr(db, 'exec', 'CreateOrder', '--as', 'ADMIN', '--input', '{"customerId":"c1","positions":[]}');
  assert.equal(forbidden.code, 2);
  assert.equal((JSON.parse(forbidden.out) as { status: string }).status, 'FORBIDDEN');
});

test('akr: Fehler und Hilfe', () => {
  const db = tempDbPath();
  const missing = akr(db, 'exec', 'CreateOrder', '--as', 'CUSTOMER');
  assert.equal(missing.code, 1);
  assert.match(missing.err, /Keine Anwendung geladen/);
  assert.equal(akr(db).code, 1);
  assert.match(akr(db, 'help').out, /akr exec <operation>/);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/cli.test.ts`
Expected: FAIL, Exit-Code ≠ 0 mit `Cannot find module …/src/cli.ts`.

- [ ] **Step 3: Implementieren**

`src/cli.ts`:

```ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { explain } from './audit/audit.ts';
import type { Json } from './json.ts';
import { FakeLlm } from './planner/fake.ts';
import type { Llm } from './planner/llm.ts';
import { Runtime } from './runtime.ts';

const HELP = `akr – Adaptive KI-Runtime

  akr load <spec.yaml>
  akr seed <daten.yaml> [--app <name>]
  akr exec <operation> --as <rolle[,rolle]> [--input <json>] [--user <id>] [--app <name>]
  akr plans [--app <name>]
  akr plan <plan-id>
  akr approve <plan-id>
  akr audit [<ausführungs-id>] [--app <name>]

Umgebung: AKR_DB (Standard data/akr.db), AKR_LLM (fake), AKR_FAKE_FIXTURES (Modul mit export fixtures,
Standard usecases/order-management/fake.ts)`;

async function createLlm(): Promise<Llm> {
  const kind = process.env.AKR_LLM ?? 'fake';
  if (kind !== 'fake') throw new Error(`AKR_LLM=${kind} wird nicht unterstützt`);
  const modulePath = resolve(process.env.AKR_FAKE_FIXTURES ?? 'usecases/order-management/fake.ts');
  const module = (await import(pathToFileURL(modulePath).href)) as { fixtures: Record<string, Json> };
  return new FakeLlm().register(module.fixtures);
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} fehlt`);
  return value;
}

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { app: { type: 'string' }, as: { type: 'string' }, input: { type: 'string' }, user: { type: 'string' } },
  });
  const [command, target] = positionals;
  if (!command || command === 'help') {
    console.log(HELP);
    return command ? 0 : 1;
  }
  const runtime = new Runtime({ dbPath: process.env.AKR_DB ?? 'data/akr.db', llm: await createLlm() });
  try {
    const app = (): string => {
      if (values.app) return values.app;
      const apps = runtime.specs.applications();
      if (apps.length === 1) return apps[0]!;
      throw new Error(apps.length === 0 ? 'Keine Anwendung geladen' : `Mehrere Anwendungen geladen, --app angeben: ${apps.join(', ')}`);
    };
    switch (command) {
      case 'load': {
        const spec = runtime.loadSpec(readFileSync(required(target, 'Datei'), 'utf8'));
        console.log(`${spec.application} ${spec.version} aktiv`);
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
        const result = await runtime.execute(application, required(target, 'Operation'), input, { id: values.user ?? 'cli', roles });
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

`README.md`:

````markdown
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
````

- [ ] **Step 4: Tests, alle Tests und Typprüfung**

Run: `npm run test:one -- test/cli.test.ts`
Expected: PASS, 2 Tests.

Run: `npm test`
Expected: alle Testdateien PASS.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Manuelle Probe**

Run: `npm run akr -- load usecases/order-management/spec-v1.yaml`
Expected: `OrderManagement 1.0 aktiv`.

Danach `data/` wieder löschen; sie steht in `.gitignore`.

- [ ] **Step 6: Commit**

```bash
git add src/cli.ts README.md test/cli.test.ts
git commit -m "AKR: Kommandozeile und README"
```

---

## Selbstprüfung gegen das Design

| Design-Abschnitt | Task |
|---|---|
| Spezifikationsformat, Element-IDs, Hashes, Typen | 4 |
| Ausdruckssprache | 2, 3 |
| Plan-IR, Capabilities, Registry | 6 |
| Zustand, Trennung über `app` | 5 |
| Strukturprüfung | 7 |
| Szenarioprüfung, Freigabe (ADR-07) | 9, 11, 13 |
| Korrekturversuch, höchstens zwei KI-Aufrufe | 11 |
| Abhängigkeiten mit `appliesTo` | 10 |
| Ausführung, Ergebnisse, Outbox, Rollback | 8, 13 |
| Audit und Erklärung | 12, 13 |
| CLI-Grundbefehle | 14 |
| Versionierung mit Invalidierung, Issues, Kostenlimit, `stats`, `dryRun`, `invalidate`, OpenRouter, Demo | Plan 2 |
