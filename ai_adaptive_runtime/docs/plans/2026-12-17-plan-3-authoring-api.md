# AKR Plan 3: Authoring-API – Implementierungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serverseite des Spec-Editors: Spezifikationen prüfen, im Dialog mit der KI ändern, Operationen in einer Sandbox testen, als Dateien laden und speichern, in der Runtime aktivieren; alles über eine JSON-API, die `npm run web:api` startet.

**Architecture:** Design `ai_adaptive_runtime/docs/specs/2026-12-17-akr-spec-editor-design.md`. `src/authoring/` enthält die Logik ohne HTTP (Prüfung, Dateien, Assistent, Sandbox, Aktivierung) und nutzt die vorhandenen Bausteine `parseSpec`, `Planner`, `migratePlans`, `SpecRegistry.check`, `Runtime.loadSpec`. `src/server/app.ts` bildet die Endpunkte mit `node:http` darauf ab, `src/server/main.ts` verdrahtet alles aus der Umgebung.

**Tech Stack:** wie Plan 1 und 2: Node 22.14 (`--experimental-strip-types`), TypeScript 7 nur zur Typprüfung, `node:http`, `node:test`, `zod` 4.6.7, `yaml` 2.6.1.

**Vorgänger:** Plan 2 und OpenRouter-Fix, Stand `82dff71`, 113 Tests grün. **Folgeplan:** Plan 4, Frontend unter `web/`.

---

## Konventionen

- Alle Befehle laufen im Verzeichnis `C:\workspace\tests\ai_experiments\ai_adaptive_runtime`.
- Branch `main` im Repo `ai_experiments` (ausdrücklicher Wunsch, kein Feature-Branch). Commit-Messages: `AKR: <kurz, deutsch>`, eine Zeile, keine Trailer. Kein Push.
- Relative Importe enden auf `.ts`; reine Typ-Importe mit `import type`. Keine Parameter-Properties, kein `enum`, kein `namespace` (`erasableSyntaxOnly`).
- Code-Bezeichner Englisch, Fehlermeldungen und Ausgaben Deutsch. Kommentare nur für das *Warum*.
- `src/` enthält kein Wissen über die Bestellverwaltung: Die Wörter `OrderManagement`, `CreateOrder`, `Product`, `Customer` kommen dort nicht vor (AK-02 prüft das). Das gilt auch für den System-Prompt des Assistenten; sein Beispiel ist eine Bibliothek.
- „Ersetzen“ heißt: genau den angegebenen Text durch den neuen ersetzen. „Anhängen“ heißt: ans Dateiende.
- Einzelne Testdatei: `npm run test:one -- test/authoring/check.test.ts`. Alle Tests: `npm test`. Typprüfung: `npm run typecheck`.

## Abweichung vom Design

`POST /api/chat` bekommt nur `{ messages, source }`; das Prüfergebnis berechnet der Server selbst mit `checkSpec`, statt dem Frontend zu vertrauen. Task 7 zieht die Zeile im Design nach.

## Dateistruktur

| Datei | Verantwortung |
|---|---|
| `src/errors.ts`, `src/spec/load.ts` | `SpecError` führt die Einzelfehler in `details` mit |
| `src/authoring/check.ts` | Prüfung eines Texts: YAML-Fehler mit Zeile, Schema- und Referenzfehler einzeln, Operationen, Hashes |
| `src/authoring/errors.ts` | `InvalidRequestError`, `NotFoundError`, `ConflictError` |
| `src/authoring/files.ts` | Spec-Dateien unter einem Wurzelordner: auflisten, lesen, schreiben mit Konfliktprüfung |
| `src/planner/answer.ts` | `extractJson`, gemeinsam für Planer und Assistent |
| `src/authoring/assistant-prompt.ts` | System-Prompt mit Formatbeschreibung und Bibliotheksbeispiel, Prompt-Aufbau |
| `src/authoring/assistant.ts` | `SpecAssistant`: Antwort der KI, Prüfung des Vorschlags, Korrekturversuch |
| `src/authoring/sandbox.ts` | Operation planen und gegen Szenarien testen |
| `src/spec/registry.ts`, `src/plans/issues.ts` | gespeicherte Versionen auflisten, Text einer Version; Issues ermitteln ohne zu schließen |
| `src/authoring/activation.ts` | Vorschau und Durchführung der Aktivierung |
| `src/server/app.ts` | HTTP-Endpunkte, Fehlerabbildung, statische Dateien |
| `src/server/main.ts` | Start aus der Umgebung (`npm run web:api`) |
| `usecases/order-management/fake.ts` | Chat-Antwort für das Fake-LLM |

---

### Task 1: Prüfung mit Einzelfehlern

**Files:**
- Create: `src/authoring/check.ts`
- Modify: `src/errors.ts`, `src/spec/load.ts`
- Test: `test/authoring/check.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/authoring/check.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSpec } from '../../src/authoring/check.ts';
import { SpecError } from '../../src/errors.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const LOWERCASE_APP = 'application: shop\nversion: "1"\nentities: {}\noperations: {}\n';

test('eine gültige Spezifikation liefert Anwendung, Operationen und Hashes', () => {
  const result = checkSpec(SPEC_V1);
  assert.deepEqual([result.valid, result.errors, result.application, result.version], [true, [], 'OrderManagement', '1.0']);
  assert.deepEqual(result.operations, ['CreateOrder', 'CancelOrder', 'CalculateOffer', 'UpdateCustomer']);
  assert.equal(result.hashes['rule:Preisberechnung'], parseSpec(SPEC_V1).hashes['rule:Preisberechnung']);
});

test('YAML-Syntaxfehler kommen mit Zeilennummer', () => {
  const result = checkSpec('application: Shop\nentities: [1, 2\nrules: {}\n');
  assert.equal(result.valid, false);
  assert.equal(result.errors[0]?.line, 3);
  assert.match(result.errors[0]?.message ?? '', /Flow sequence/);
  assert.deepEqual([result.application, result.operations, result.hashes], [null, [], {}]);
});

test('Schema- und Referenzfehler kommen einzeln', () => {
  assert.deepEqual(checkSpec(LOWERCASE_APP).errors, [{ message: 'application: Name in PascalCase erwartet' }]);
  const references = checkSpec(SPEC_V1.replace('  UpdateCustomer: { roles: [ADMIN] }', '').replace('    customer: ref Customer', '    customer: ref Kunde'));
  assert.deepEqual(references.errors.map((error) => error.message), [
    'entity Order.customer: Entität Kunde unbekannt',
    'operation UpdateCustomer: keine Policy (Fail Closed)',
  ]);
  assert.equal(checkSpec('').valid, false);
});

test('SpecError führt die Einzelfehler mit', () => {
  assert.throws(
    () => parseSpec(LOWERCASE_APP),
    (error: unknown) => error instanceof SpecError && /^Spezifikation ungültig/.test(error.message) && error.details.length === 1,
  );
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/authoring/check.test.ts`
Expected: FAIL, `Cannot find module …/src/authoring/check.ts`.

- [ ] **Step 3: Implementieren**

In `src/errors.ts` ersetzen:

```ts
export class SpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpecError';
  }
}
```

durch:

```ts
export class SpecError extends Error {
  /** Einzelfehler; ohne Angabe nur die Meldung selbst. */
  readonly details: string[];

  constructor(message: string, details?: string[]) {
    super(message);
    this.name = 'SpecError';
    this.details = details ?? [message];
  }
}
```

In `src/spec/load.ts` ersetzen:

```ts
  if (!parsed.success) throw new SpecError(`Spezifikation ungültig:\n${z.prettifyError(parsed.error)}`);
```

durch:

```ts
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(Wurzel)'}: ${issue.message}`);
    throw new SpecError(`Spezifikation ungültig:\n${z.prettifyError(parsed.error)}`, details);
  }
```

und ersetzen:

```ts
  if (errors.length > 0) throw new SpecError(`Spezifikation ${raw.application} ${raw.version} ungültig:\n- ${errors.join('\n- ')}`);
```

durch:

```ts
  if (errors.length > 0) throw new SpecError(`Spezifikation ${raw.application} ${raw.version} ungültig:\n- ${errors.join('\n- ')}`, errors);
```

`src/authoring/check.ts`:

```ts
import { parseDocument } from 'yaml';
import { SpecError } from '../errors.ts';
import { parseSpec } from '../spec/load.ts';

export interface CheckIssue {
  message: string;
  line?: number;
}

export interface CheckResult {
  valid: boolean;
  errors: CheckIssue[];
  application: string | null;
  version: string | null;
  operations: string[];
  /** Element-ID → Hash, wie in `Spec.hashes`; leer, wenn die Spezifikation ungültig ist. */
  hashes: Record<string, string>;
}

/** Prüft einen Spezifikationstext ohne KI; wirft nicht bei fachlichen Fehlern, sondern liefert sie einzeln. */
export function checkSpec(source: string): CheckResult {
  const invalid = (errors: CheckIssue[]): CheckResult => ({ valid: false, errors, application: null, version: null, operations: [], hashes: {} });
  const document = parseDocument(source);
  if (document.errors.length > 0) {
    return invalid(
      document.errors.map((error) => {
        const line = error.linePos?.[0].line;
        const message = error.message.split('\n')[0]!;
        return line === undefined ? { message } : { message, line };
      }),
    );
  }
  try {
    const spec = parseSpec(source);
    return { valid: true, errors: [], application: spec.application, version: spec.version, operations: Object.keys(spec.operations), hashes: spec.hashes };
  } catch (error) {
    if (!(error instanceof SpecError)) throw error;
    return invalid(error.details.map((message) => ({ message })));
  }
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/authoring/check.test.ts`
Expected: PASS, 4 Tests.

Run: `npm test`
Expected: PASS, alle Tests (die Meldungen von `SpecError` sind unverändert).

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/errors.ts src/spec/load.ts src/authoring/check.ts test/authoring/check.test.ts
git commit -m "AKR: Prüfung von Spezifikationen mit Einzelfehlern und Zeilennummern"
```

---

### Task 2: Spec-Dateien

**Files:**
- Create: `src/authoring/errors.ts`, `src/authoring/files.ts`
- Test: `test/authoring/files.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/authoring/files.test.ts`:

```ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConflictError, InvalidRequestError, NotFoundError } from '../../src/authoring/errors.ts';
import { contentHash, SpecFiles } from '../../src/authoring/files.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'akr-files-'));
  mkdirSync(join(root, 'shop'));
  writeFileSync(join(root, 'shop', 'spec-v1.yaml'), SPEC_V1);
  writeFileSync(join(root, 'shop', 'seed.yaml'), 'Customer: []\n');
  writeFileSync(join(root, 'kaputt.yaml'), 'a: [1\n');
  writeFileSync(join(root, 'notiz.txt'), 'x');
  return { root, files: new SpecFiles(root) };
}

test('listet nur YAML-Dateien mit application auf oberster Ebene', () => {
  const { files } = workspace();
  assert.deepEqual(files.list(), [{ path: 'shop/spec-v1.yaml', application: 'OrderManagement', version: '1.0' }]);
  assert.deepEqual(new SpecFiles(join(tmpdir(), 'akr-gibt-es-nicht')).list(), []);
});

test('liest mit Hash und lehnt Pfade außerhalb des Ordners ab', () => {
  const { files } = workspace();
  assert.deepEqual(files.read('shop/spec-v1.yaml'), { path: 'shop/spec-v1.yaml', source: SPEC_V1, hash: contentHash(SPEC_V1) });
  for (const path of ['../x.yaml', '/etc/x.yaml', 'C:/x.yaml', 'shop\\x.yaml', 'shop/../../x.yaml', 'shop/notiz.txt', '']) {
    assert.throws(() => files.read(path), InvalidRequestError, path);
  }
  assert.throws(() => files.read('shop/fehlt.yaml'), NotFoundError);
});

test('schreibt neu, überschreibt mit passendem Hash, meldet Konflikte', () => {
  const { root, files } = workspace();
  const created = files.write('neu/raum.yaml', 'application: Raum\n', null);
  assert.equal(readFileSync(join(root, 'neu', 'raum.yaml'), 'utf8'), 'application: Raum\n');
  assert.equal(created.hash, contentHash('application: Raum\n'));
  assert.throws(
    () => files.write('neu/raum.yaml', 'x', null),
    (error: unknown) => error instanceof ConflictError && error.currentHash === created.hash && /existiert bereits/.test(error.message),
  );
  const updated = files.write('neu/raum.yaml', 'application: Raum2\n', created.hash);
  assert.throws(() => files.write('neu/raum.yaml', 'y', created.hash), /wurde inzwischen geändert/);
  assert.equal(files.read('neu/raum.yaml').hash, updated.hash);
  assert.throws(() => files.write('fehlt.yaml', 'x', 'abc'), (error: unknown) => error instanceof ConflictError && error.currentHash === null);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/authoring/files.test.ts`
Expected: FAIL, `Cannot find module …/src/authoring/errors.ts`.

- [ ] **Step 3: Implementieren**

`src/authoring/errors.ts`:

```ts
export class InvalidRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRequestError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends Error {
  /** Hash des Inhalts auf der Platte; `null`, wenn die Datei nicht existiert. */
  readonly currentHash: string | null;

  constructor(message: string, currentHash: string | null) {
    super(message);
    this.name = 'ConflictError';
    this.currentHash = currentHash;
  }
}
```

`src/authoring/files.ts`:

```ts
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import { isRecord } from '../json.ts';
import { ConflictError, InvalidRequestError, NotFoundError } from './errors.ts';

export interface SpecFileInfo {
  path: string;
  application: string;
  version: string;
}

export interface SpecFile {
  path: string;
  source: string;
  hash: string;
}

export function contentHash(source: string): string {
  return createHash('sha256').update(source).digest('hex');
}

/** Spezifikationen als YAML-Dateien unterhalb eines Wurzelordners; Pfade sind relativ mit `/`. */
export class SpecFiles {
  readonly #root: string;

  constructor(root: string) {
    this.#root = resolve(root);
  }

  list(): SpecFileInfo[] {
    if (!existsSync(this.#root)) return [];
    const result: SpecFileInfo[] = [];
    for (const entry of readdirSync(this.#root, { recursive: true }).map(String)) {
      const full = join(this.#root, entry);
      if (!entry.endsWith('.yaml') || !statSync(full).isFile()) continue;
      let data: unknown;
      try {
        data = parse(readFileSync(full, 'utf8'));
      } catch {
        continue;
      }
      if (!isRecord(data) || typeof data.application !== 'string') continue;
      result.push({ path: entry.split(sep).join('/'), application: data.application, version: data.version === undefined ? '' : String(data.version) });
    }
    return result.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  read(path: string): SpecFile {
    const full = this.#resolve(path);
    if (!existsSync(full)) throw new NotFoundError(`Datei ${path} nicht gefunden`);
    const source = readFileSync(full, 'utf8');
    return { path, source, hash: contentHash(source) };
  }

  /** `baseHash` ist der Hash des zuletzt gelesenen Inhalts; `null` heißt, die Datei darf noch nicht existieren. */
  write(path: string, source: string, baseHash: string | null): SpecFile {
    const full = this.#resolve(path);
    const currentHash = existsSync(full) ? contentHash(readFileSync(full, 'utf8')) : null;
    if (currentHash !== baseHash) {
      const message =
        currentHash === null ? `Datei ${path} existiert nicht mehr` : baseHash === null ? `Datei ${path} existiert bereits` : `Datei ${path} wurde inzwischen geändert`;
      throw new ConflictError(message, currentHash);
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, source);
    return { path, source, hash: contentHash(source) };
  }

  #resolve(path: string): string {
    const invalid = new InvalidRequestError(`Ungültiger Pfad ${path || '(leer)'}: erlaubt sind relative Pfade auf .yaml unterhalb des Spec-Ordners`);
    if (!path.endsWith('.yaml') || isAbsolute(path) || /[:\\]/.test(path)) throw invalid;
    const full = resolve(this.#root, path);
    const rel = relative(this.#root, full);
    if (rel.startsWith('..') || isAbsolute(rel)) throw invalid;
    return full;
  }
}
```

`:` und `\` sind verboten, damit Laufwerksbuchstaben und Windows-Trenner auf jedem Betriebssystem gleich behandelt werden.

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/authoring/files.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/authoring/errors.ts src/authoring/files.ts test/authoring/files.test.ts
git commit -m "AKR: Spec-Dateien lesen und schreiben mit Konfliktprüfung"
```

---

### Task 3: Spec-Assistent

**Files:**
- Create: `src/planner/answer.ts`, `src/authoring/assistant-prompt.ts`, `src/authoring/assistant.ts`
- Modify: `src/planner/planner.ts`, `usecases/order-management/fake.ts`
- Test: `test/authoring/assistant.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/authoring/assistant.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIBRARY_EXAMPLE } from '../../src/authoring/assistant-prompt.ts';
import { SpecAssistant, type ChatMessage } from '../../src/authoring/assistant.ts';
import { InvalidRequestError } from '../../src/authoring/errors.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { LlmUnavailableError } from '../../src/planner/llm.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const ask = (content: string): ChatMessage[] => [{ role: 'user', content }];
const BUMPED = SPEC_V1.replace('version: "1.0"', 'version: "1.1"');
const NO_POLICY = SPEC_V1.replace('  UpdateCustomer: { roles: [ADMIN] }', '');

test('ein gültiger Vorschlag kommt mit Prüfergebnis', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'Version erhöht.', spec: BUMPED });
  const reply = await new SpecAssistant(llm).reply(ask('Erhöhe die Version auf 1.1'), SPEC_V1);
  assert.equal(reply.message, 'Version erhöht.');
  assert.equal(reply.proposal?.source, BUMPED);
  assert.deepEqual([reply.proposal?.check.valid, reply.proposal?.check.version], [true, '1.1']);
  assert.equal(reply.usage.length, 1);
});

test('eine Antwort ohne Änderung hat keinen Vorschlag', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'Welche Rolle darf stornieren?', spec: null }, { message: 'Unverändert.', spec: SPEC_V1 });
  const assistant = new SpecAssistant(llm);
  assert.equal((await assistant.reply(ask('Füge Stornieren hinzu'), SPEC_V1)).proposal, null);
  assert.equal((await assistant.reply(ask('Ist alles da?'), SPEC_V1)).proposal, null);
});

test('ein ungültiger Vorschlag wird einmal mit den Fehlern korrigiert', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'Erster Versuch', spec: NO_POLICY }, { message: 'Korrigiert', spec: BUMPED });
  const reply = await new SpecAssistant(llm).reply(ask('Ändere etwas'), SPEC_V1);
  assert.deepEqual([reply.message, reply.proposal?.check.valid, reply.usage.length], ['Korrigiert', true, 2]);
  assert.match(llm.requests[1]!.prompt, /## Korrektur[\s\S]*operation UpdateCustomer: keine Policy/);
});

test('bleibt der Vorschlag ungültig, kommt er mit den Fehlern', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'A', spec: NO_POLICY }, 'kein json');
  const reply = await new SpecAssistant(llm).reply(ask('Ändere etwas'), SPEC_V1);
  assert.equal(reply.message, 'A');
  assert.equal(reply.proposal?.check.valid, false);
  assert.deepEqual(reply.proposal?.check.errors.map((error) => error.message), ['operation UpdateCustomer: keine Policy (Fail Closed)']);
  assert.equal(reply.usage.length, 2);
});

test('zwei unbrauchbare Antworten ergeben eine Meldung ohne Vorschlag', async () => {
  const llm = new FakeLlm().queue('chat', 'kein json', { message: '', spec: null });
  const reply = await new SpecAssistant(llm).reply(ask('Hallo'), SPEC_V1);
  assert.equal(reply.proposal, null);
  assert.match(reply.message, /^Die Antwort der KI war nicht verwertbar: /);
});

test('der Prompt enthält Format, aktuelle Spec, Prüfergebnis, Verlauf und die neue Nachricht', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'ok', spec: null });
  const messages: ChatMessage[] = [
    { role: 'user', content: 'Erste Frage' },
    { role: 'assistant', content: 'Erste Antwort' },
    { role: 'user', content: 'Zweite Frage' },
  ];
  await new SpecAssistant(llm).reply(messages, NO_POLICY);
  const request = llm.requests[0]!;
  assert.equal(request.purpose, 'chat');
  assert.match(request.system, /"spec": "<vollständige Spezifikation als YAML>"/);
  assert.match(request.system, /Typen: String, Integer, Boolean, UUID, Decimal\(n\)/);
  assert.match(request.system, /application: Library/);
  assert.doesNotMatch(request.system, /OrderManagement|Preisberechnung|Product|Customer/);
  assert.match(request.prompt, /## Aktuelle Spezifikation\n```yaml\napplication: OrderManagement/);
  assert.match(request.prompt, /## Prüfergebnis\nungültig:\n- operation UpdateCustomer: keine Policy/);
  assert.match(request.prompt, /## Bisheriger Verlauf\nNutzer: Erste Frage\n\nAssistent: Erste Antwort\n\n## Neue Nachricht\nZweite Frage$/);
});

test('eine leere Spec und das Beispiel im Prompt', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'ok', spec: null });
  await new SpecAssistant(llm).reply(ask('Lege eine Raumbuchung an'), '');
  assert.match(llm.requests[0]!.prompt, /## Aktuelle Spezifikation\n\(leer, neue Spezifikation\)\n\n## Prüfergebnis\n–/);
  assert.equal(parseSpec(LIBRARY_EXAMPLE).application, 'Library');
});

test('ungültige Verläufe und KI-Ausfall', async () => {
  const assistant = new SpecAssistant(new FakeLlm().failNext('chat'));
  await assert.rejects(assistant.reply([], SPEC_V1), InvalidRequestError);
  await assert.rejects(assistant.reply([{ role: 'assistant', content: 'x' }], SPEC_V1), InvalidRequestError);
  await assert.rejects(assistant.reply(ask('Hallo'), SPEC_V1), LlmUnavailableError);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/authoring/assistant.test.ts`
Expected: FAIL, `Cannot find module …/src/authoring/assistant-prompt.ts`.

- [ ] **Step 3: JSON-Auslese gemeinsam nutzen**

`src/planner/answer.ts`:

```ts
// Models without enforced output format wrap the JSON in a code fence or in explanatory prose.
export function extractJson(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/.exec(text);
  if (fenced) return fenced[1]!;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}
```

In `src/planner/planner.ts` ersetzen:

```ts

// Models without enforced output format wrap the JSON in a code fence or in explanatory prose.
function extractJson(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/.exec(text);
  if (fenced) return fenced[1]!;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}
```

durch:

```ts
```

und ersetzen:

```ts
import type { Llm, LlmUsage } from './llm.ts';
```

durch:

```ts
import { extractJson } from './answer.ts';
import type { Llm, LlmUsage } from './llm.ts';
```

- [ ] **Step 4: Prompt und Assistent**

`src/authoring/assistant-prompt.ts`:

````ts
import type { LlmRequest } from '../planner/llm.ts';
import type { CheckResult } from './check.ts';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatCorrection {
  previous: string;
  errors: string[];
}

export const LIBRARY_EXAMPLE = `application: Library
version: "1"

entities:
  Book:
    title: String
    available: Boolean
  Member:
    name: String
    blocked: Boolean
  Loan:
    book: ref Book
    member: ref Member
    status: enum [OPEN, RETURNED]

rules:
  Ausleihgrenze:
    appliesTo: [Loan]
    text: Ein Mitglied darf höchstens 3 offene Ausleihen haben.

operations:
  LendBook:
    input:
      bookId: UUID
      memberId: UUID
    require:
      - The book exists and is available.
      - The member exists and is not blocked.
      - The member stays within rule Ausleihgrenze.
    effect:
      - Create an open loan for the book and the member.
      - Mark the book as not available.
    emits: [BookLent]
    returns: "{ loanId }"
  ReturnBook:
    input:
      loanId: UUID
    require:
      - The loan exists and is open.
    effect:
      - Set the loan status to RETURNED.
      - Mark the book as available.
    returns: "{ loanId, status }"

invariants:
  max-open-loans: "all(Member, m => count(Loan, l => l.member == m.id and l.status == 'OPEN') <= 3)"

policies:
  LendBook: { roles: [LIBRARIAN] }
  ReturnBook: { roles: [LIBRARIAN] }

scenarios:
  LendAvailableBook:
    given:
      Book: [{ id: b1, title: Momo, available: true }]
      Member: [{ id: m1, name: Lea, blocked: false }]
    when: { operation: LendBook, as: LIBRARIAN, input: { bookId: b1, memberId: m1 } }
    then:
      expect:
        - "Book['b1'].available == false"
        - "count(Loan, l => l.status == 'OPEN') == 1"
  LendToBlockedMember:
    given:
      Book: [{ id: b1, title: Momo, available: true }]
      Member: [{ id: m1, name: Lea, blocked: true }]
    when: { operation: LendBook, as: LIBRARIAN, input: { bookId: b1, memberId: m1 } }
    then: { rejected: true, unchanged: true }
  ReturnOpenLoan:
    given:
      Book: [{ id: b1, title: Momo, available: false }]
      Member: [{ id: m1, name: Lea, blocked: false }]
      Loan: [{ id: l1, book: b1, member: m1, status: OPEN }]
    when: { operation: ReturnBook, as: LIBRARIAN, input: { loanId: l1 } }
    then:
      expect:
        - "Book['b1'].available == true"
        - "Loan['l1'].status == 'RETURNED'"
  ReturnTwice:
    given:
      Book: [{ id: b1, title: Momo, available: true }]
      Member: [{ id: m1, name: Lea, blocked: false }]
      Loan: [{ id: l1, book: b1, member: m1, status: RETURNED }]
    when: { operation: ReturnBook, as: LIBRARIAN, input: { loanId: l1 } }
    then: { rejected: true, unchanged: true }
`;

const SYSTEM = `Du hilfst, Spezifikationen für die Adaptive KI-Runtime (AKR) zu schreiben und zu ändern. Die Runtime führt eine Fachanwendung direkt aus ihrer Spezifikation aus: Eine KI erzeugt je Operation einen Ausführungsplan, die Runtime prüft ihn gegen die Szenarien und setzt Eingabeschema, Policies und Invarianten selbst durch.

Antworte ausschließlich mit JSON der Form {"message": "<Antwort an den Nutzer>", "spec": "<vollständige Spezifikation als YAML>"}.
- "spec" enthält immer die vollständige neue Fassung, nie einen Ausschnitt.
- Ändert deine Antwort nichts (Frage, Rückfrage, Erklärung), ist "spec" null.
- "message" erklärt kurz, was du geändert hast und warum, oder stellt die Rückfrage.

Format der Spezifikation (YAML):
- application: Name in PascalCase. version: Text in Anführungszeichen.
- entities: Name in PascalCase, darunter Felder in camelCase mit Typ. Das Feld id ist implizit und wird nicht deklariert. embedded: true markiert eine Entität, die nur als Liste in einer anderen gespeichert wird.
  Typen: String, Integer, Boolean, UUID, Decimal(n), enum [A, B], ref <Entität> (nicht auf eingebettete Entitäten), <Entität>[] (nur für eingebettete Entitäten); Suffix ? für optionale Felder.
- rules: Name in PascalCase mit appliesTo: [Entitäten] und text in natürlicher Sprache. Regeln beschreiben fachliche Berechnungen und Entscheidungen.
- operations: Name in PascalCase mit
  input: Feld: Typ, oder eine Liste von Objekten als [{ feld: Typ }]
  require: Vorbedingungen in natürlicher Sprache
  effect: Wirkungen in natürlicher Sprache, mindestens eine; Regeln werden namentlich genannt ("according to rule Name")
  emits: Eventnamen (optional), returns: Beschreibung des Ergebnisses (optional)
- invariants: Name in kebab-case, Wert ist ein Ausdruck, der nach jeder Änderung gelten muss.
- policies: für jede Operation genau ein Eintrag { roles: [ROLLE] }; fehlt er, lehnt die Runtime die Spezifikation ab.
- scenarios: Name in PascalCase mit
  given: Entität mit einer Liste von Datensätzen, jeder mit id
  when: { operation, as: ROLLE, input: { ... } }
  then: für Ablehnungen { rejected: true, unchanged: true }, optional error: FEHLERCODE; sonst { expect: [Ausdrücke] }. Das Ergebnis der Operation steht im Ausdruck unter result.

Ausdruckssprache (Invarianten und expect):
- Literale 12, 4.5, 'Text', true, false, null, Listen [a, b], Objekte { feld: ausdruck }
- Ein Entitätsname steht für die Liste aller Entitäten dieses Typs, Entitaet['id'] für eine einzelne.
- a.feld, + - * /, == != < <= > >=, and, or, not, if b then x else y
- sum(liste, x => ...), count(liste), count(liste, x => ...), all(liste, x => ...), any(liste, x => ...), round(zahl, stellen)
- == vergleicht Zahlen mit einer Toleranz von 1e-9.
- In YAML stehen Ausdrücke in doppelten Anführungszeichen, Zeichenketten darin in einfachen.

Arbeitsregeln:
- Jede neue Operation bekommt eine Policy, mindestens ein Szenario für den Erfolg und eines für eine Ablehnung.
- Rechnet eine Regel, prüft ein Szenario das Ergebnis mit konkreten Zahlen, auch an Grenzwerten.
- Bestehende Felder nicht entfernen und ihren Typ nicht ändern; neue Felder bestehender Entitäten optional anlegen. Sonst lehnt die Runtime die neue Version ab, weil sie keine Daten migriert.
- version nur ändern, wenn der Nutzer es verlangt.
- Ist ein Wunsch unklar, frage zurück, statt zu raten.

Beispiel einer vollständigen Spezifikation:
${LIBRARY_EXAMPLE}`;

export function buildChatRequest(messages: ChatMessage[], source: string, check: CheckResult, correction?: ChatCorrection): LlmRequest {
  const history = messages.slice(0, -1);
  const last = messages.at(-1)!;
  const empty = source.trim() === '';
  const sections = [
    `## Aktuelle Spezifikation\n${empty ? '(leer, neue Spezifikation)' : `\`\`\`yaml\n${source.trimEnd()}\n\`\`\``}`,
    `## Prüfergebnis\n${empty ? '–' : describeCheck(check)}`,
  ];
  if (history.length > 0) {
    sections.push(`## Bisheriger Verlauf\n${history.map((message) => `${message.role === 'user' ? 'Nutzer' : 'Assistent'}: ${message.content}`).join('\n\n')}`);
  }
  sections.push(`## Neue Nachricht\n${last.content}`);
  if (correction) {
    sections.push(
      `## Korrektur\nDeine vorherige Antwort war nicht verwendbar.\n\nVorherige Antwort:\n${correction.previous}\n\nFehler:\n- ${correction.errors.join('\n- ')}`,
    );
  }
  return { purpose: 'chat', system: SYSTEM, prompt: sections.join('\n\n') };
}

function describeCheck(check: CheckResult): string {
  if (check.valid) return 'gültig';
  return `ungültig:\n- ${check.errors.map((error) => (error.line === undefined ? error.message : `Zeile ${error.line}: ${error.message}`)).join('\n- ')}`;
}
````

`src/authoring/assistant.ts`:

```ts
import { z } from 'zod';
import { extractJson } from '../planner/answer.ts';
import type { Llm, LlmUsage } from '../planner/llm.ts';
import { buildChatRequest, type ChatCorrection, type ChatMessage } from './assistant-prompt.ts';
import { checkSpec, type CheckResult } from './check.ts';
import { InvalidRequestError } from './errors.ts';

export type { ChatMessage } from './assistant-prompt.ts';

const MAX_ATTEMPTS = 2;

const AnswerSchema = z.strictObject({ message: z.string().min(1), spec: z.string().nullable() });

export interface AssistantReply {
  message: string;
  proposal: { source: string; check: CheckResult } | null;
  usage: LlmUsage[];
}

type Parsed = { ok: true; message: string; spec: string | null } | { ok: false; error: string };

export class SpecAssistant {
  readonly #llm: Llm;

  constructor(llm: Llm) {
    this.#llm = llm;
  }

  async reply(messages: ChatMessage[], source: string): Promise<AssistantReply> {
    if (messages.at(-1)?.role !== 'user') throw new InvalidRequestError('Die letzte Nachricht muss vom Nutzer kommen');
    const current = checkSpec(source);
    const usage: LlmUsage[] = [];
    let correction: ChatCorrection | undefined;
    let invalidProposal: AssistantReply | undefined;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const response = await this.#llm.complete(buildChatRequest(messages, source, current, correction));
      usage.push(response.usage);
      const answer = parseAnswer(response.text);
      if (!answer.ok) {
        correction = { previous: response.text, errors: [answer.error] };
        continue;
      }
      if (answer.spec === null || answer.spec.trim() === source.trim()) return { message: answer.message, proposal: null, usage };
      const check = checkSpec(answer.spec);
      const reply: AssistantReply = { message: answer.message, proposal: { source: answer.spec, check }, usage };
      if (check.valid) return reply;
      invalidProposal = reply;
      correction = { previous: response.text, errors: check.errors.map((error) => error.message) };
    }
    if (invalidProposal) return { ...invalidProposal, usage };
    return { message: `Die Antwort der KI war nicht verwertbar: ${correction?.errors.join('; ') ?? ''}`, proposal: null, usage };
  }
}

function parseAnswer(text: string): Parsed {
  let data: unknown;
  try {
    data = JSON.parse(extractJson(text));
  } catch {
    return { ok: false, error: 'Antwort ist kein JSON' };
  }
  const parsed = AnswerSchema.safeParse(data);
  return parsed.success ? { ok: true, message: parsed.data.message, spec: parsed.data.spec } : { ok: false, error: z.prettifyError(parsed.error) };
}
```

Ein ungültiger Vorschlag aus dem ersten Versuch bleibt erhalten, wenn der zweite Versuch gar kein verwertbares JSON liefert: Ein fehlerhafter Entwurf mit markierten Fehlern hilft dem Nutzer mehr als keiner.

In `usecases/order-management/fake.ts` ersetzen:

```ts
  'plan:CalculateOffer@2.0': { plan: calculateOfferPlan('0.9') },
};
```

durch:

```ts
  'plan:CalculateOffer@2.0': { plan: calculateOfferPlan('0.9') },
  chat: { message: 'Fake-LLM: Ich ändere nichts.', spec: null },
};
```

- [ ] **Step 5: Tests und Typprüfung**

Run: `npm run test:one -- test/authoring/assistant.test.ts`
Expected: PASS, 8 Tests.

Run: `npm test`
Expected: PASS, alle Tests (Planer-Tests decken `extractJson` weiter ab, AK-02 deckt den Prompt ab).

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 6: Commit**

```bash
git add src/planner/answer.ts src/planner/planner.ts src/authoring/assistant-prompt.ts src/authoring/assistant.ts usecases/order-management/fake.ts test/authoring/assistant.test.ts
git commit -m "AKR: Spec-Assistent mit Prüfung und Korrekturversuch"
```

---

### Task 4: Sandbox-Test einer Operation

**Files:**
- Create: `src/authoring/sandbox.ts`
- Test: `test/authoring/sandbox.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/authoring/sandbox.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidRequestError } from '../../src/authoring/errors.ts';
import { testOperation } from '../../src/authoring/sandbox.ts';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { SpecError } from '../../src/errors.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { LlmUnavailableError } from '../../src/planner/llm.ts';
import { Planner } from '../../src/planner/planner.ts';
import { createOrderPlan, fixtures } from '../../usecases/order-management/fake.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const planner = (llm: FakeLlm): Planner => new Planner(llm, builtinCapabilities());

test('testet eine Operation gegen ihre Szenarien', async () => {
  const result = await testOperation(planner(new FakeLlm().register(fixtures)), SPEC_V1, 'CreateOrder');
  assert.equal(result.status, 'VALIDATED');
  assert.deepEqual(result.attempts[0]?.scenarios.map((scenario) => [scenario.name, scenario.passed]), [
    ['InsufficientStock', true],
    ['OrderWithDiscount', true],
  ]);
  assert.equal(result.plan?.operation, 'CreateOrder');
  assert.ok('rule:Preisberechnung' in result.dependencies);
  assert.deepEqual([result.issue, result.usage.length], [null, 1]);
});

test('ein Plan, der ein Szenario verfehlt, wird REJECTED mit Grund', async () => {
  const faulty = { plan: createOrderPlan({ discount: '0.9' }) };
  const result = await testOperation(planner(new FakeLlm().register(fixtures).queue('plan:CreateOrder', faulty, faulty)), SPEC_V1, 'CreateOrder');
  assert.equal(result.status, 'REJECTED');
  const failed = result.attempts[1]?.scenarios.find((scenario) => !scenario.passed);
  assert.equal(failed?.name, 'OrderWithDiscount');
  assert.match(failed?.detail ?? '', /104\.98/);
  assert.equal(result.usage.length, 2);
});

test('Issue, unbekannte Operation, ungültige Spec, KI-Ausfall', async () => {
  const issue = { type: 'AMBIGUOUS_SPECIFICATION', reason: 'unklar' };
  const reported = await testOperation(planner(new FakeLlm().register(fixtures).queue('plan:CalculateOffer', { issue })), SPEC_V1, 'CalculateOffer');
  assert.deepEqual([reported.status, reported.issue, reported.plan], ['ISSUE', issue, null]);
  const llm = new FakeLlm().register(fixtures).failNext('plan:CreateOrder');
  await assert.rejects(testOperation(planner(llm), SPEC_V1, 'Gibtsnicht'), InvalidRequestError);
  await assert.rejects(testOperation(planner(llm), 'application: shop', 'CreateOrder'), SpecError);
  await assert.rejects(testOperation(planner(llm), SPEC_V1, 'CreateOrder'), LlmUnavailableError);
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/authoring/sandbox.test.ts`
Expected: FAIL, `Cannot find module …/src/authoring/sandbox.ts`.

- [ ] **Step 3: Implementieren**

`src/authoring/sandbox.ts`:

```ts
import type { Plan, SpecIssue } from '../ir/plan.ts';
import type { LlmUsage } from '../planner/llm.ts';
import type { Planner, PlanningAttempt, PlanningResult } from '../planner/planner.ts';
import { parseSpec } from '../spec/load.ts';
import { InvalidRequestError } from './errors.ts';

export interface SandboxResult {
  operation: string;
  status: PlanningResult['status'];
  attempts: PlanningAttempt[];
  plan: Plan | null;
  dependencies: Record<string, string>;
  issue: SpecIssue | null;
  usage: LlmUsage[];
}

/**
 * Lässt die KI eine Operation planen und prüft den Plan gegen die Szenarien in einer Datenbank im Speicher.
 * Der Plan wird nirgends gespeichert; die Runtime-Datenbank bleibt unberührt.
 */
export async function testOperation(planner: Planner, source: string, operation: string): Promise<SandboxResult> {
  const spec = parseSpec(source);
  if (!spec.operations[operation]) throw new InvalidRequestError(`Operation ${operation} ist in der Spezifikation nicht definiert`);
  const result = await planner.plan(spec, operation);
  return {
    operation,
    status: result.status,
    attempts: result.report.attempts,
    plan: result.plan,
    dependencies: result.dependencies,
    issue: result.issue ?? null,
    usage: result.usage,
  };
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/authoring/sandbox.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/authoring/sandbox.ts test/authoring/sandbox.test.ts
git commit -m "AKR: Sandbox-Test einer Operation"
```

---

### Task 5: Versionen der Runtime und Aktivierung

**Files:**
- Create: `src/authoring/activation.ts`
- Modify: `src/spec/registry.ts`, `src/plans/issues.ts`
- Test: `test/spec/registry.test.ts`, `test/plans/issues.test.ts`, `test/authoring/activation.test.ts`

- [ ] **Step 1: Failing Tests schreiben**

An `test/spec/registry.test.ts` anhängen:

```ts
test('listet gespeicherte Versionen und liefert ihren Text', () => {
  const specs = new SpecRegistry(openDatabase(':memory:'));
  specs.load(SPEC_V1);
  specs.load(SPEC_V1.replace('version: "1.0"', 'version: "1.1"'));
  assert.deepEqual(specs.versions().map((version) => [version.app, version.version, version.active]), [
    ['OrderManagement', '1.0', false],
    ['OrderManagement', '1.1', true],
  ]);
  assert.match(specs.versions()[0]!.loadedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(specs.source('OrderManagement', '1.0'), SPEC_V1);
  assert.equal(specs.source('OrderManagement', '9'), undefined);
});
```

An `test/plans/issues.test.ts` anhängen:

```ts
test('changedBy ermittelt betroffene Issues, ohne sie zu schließen', () => {
  const store = new IssueStore(openDatabase(':memory:'));
  const offer = store.create({
    app: 'OrderManagement', operation: 'CalculateOffer', specVersion: '1.0', type: 'AMBIGUOUS_SPECIFICATION', reason: 'unklar',
    dependencies: issueDependencies(v1, 'CalculateOffer'),
  });
  assert.deepEqual(store.changedBy(v2).map((issue) => issue.id), [offer.id]);
  assert.equal(store.open('OrderManagement', 'CalculateOffer')?.status, 'OPEN');
});
```

`test/authoring/activation.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activate, previewActivation } from '../../src/authoring/activation.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import type { Runtime } from '../../src/runtime.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';
import { admin, APP, customer, orderRuntime } from '../helpers/runtime.ts';
import { SPEC_V1, SPEC_V2 } from '../helpers/spec.ts';

async function runtimeWithHistory(): Promise<Runtime> {
  const issue = { issue: { type: 'AMBIGUOUS_SPECIFICATION', reason: 'unklar' } };
  const { runtime } = orderRuntime({ llm: new FakeLlm().register(fixtures).queue('plan:CalculateOffer', issue) });
  await runtime.execute(APP, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 1 }] }, customer);
  await runtime.execute(APP, 'UpdateCustomer', { customerId: 'c1', name: 'Kim B.' }, admin);
  await runtime.execute(APP, 'CalculateOffer', { positions: [{ productId: 'p1', quantity: 1 }] }, customer);
  return runtime;
}

const dump = (runtime: Runtime): string =>
  JSON.stringify(['spec_versions', 'plans', 'issues'].map((table) => runtime.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));

test('die Vorschau zeigt Übernahme, Invalidierung und schließende Issues, ohne zu schreiben', async () => {
  const runtime = await runtimeWithHistory();
  const before = dump(runtime);
  const preview = previewActivation(runtime, SPEC_V2);
  assert.deepEqual(
    [preview.application, preview.version, preview.activeVersion, preview.alreadyActive, preview.errors],
    ['OrderManagement', '2.0', '1.0', false, []],
  );
  assert.deepEqual(preview.plans.map((plan) => [plan.operation, plan.action, plan.status]), [
    ['CreateOrder', 'INVALIDATE', 'INVALIDATED'],
    ['UpdateCustomer', 'CARRY', 'PENDING_APPROVAL'],
  ]);
  assert.equal(preview.closingIssues.length, 1);
  assert.equal(dump(runtime), before);
});

test('die Vorschau meldet Fehler und eine schon aktive Version', async () => {
  const runtime = await runtimeWithHistory();
  const incompatible = previewActivation(runtime, SPEC_V2.replace('version: "2.0"', 'version: "3.0"').replace('    stock: Integer', ''));
  assert.match(incompatible.errors[0] ?? '', /nicht kompatibel zu 1\.0[\s\S]*Product\.stock entfernt/);
  assert.deepEqual(incompatible.plans, []);
  assert.match(previewActivation(runtime, SPEC_V1.replace('Ab 10 Stück', 'Ab 20 Stück')).errors[0] ?? '', /bereits mit anderem Inhalt/);
  const broken = previewActivation(runtime, 'x: [');
  assert.deepEqual([broken.application, broken.version], [null, null]);
  assert.match(broken.errors[0] ?? '', /kein gültiges YAML/);
  const same = previewActivation(runtime, SPEC_V1);
  assert.deepEqual([same.alreadyActive, same.errors, same.plans], [true, [], []]);
});

test('Aktivieren lädt die Version und meldet das Ergebnis', async () => {
  const runtime = await runtimeWithHistory();
  const result = activate(runtime, SPEC_V2);
  assert.deepEqual([result.application, result.version, result.previousVersion, result.closedIssues.length], ['OrderManagement', '2.0', '1.0', 1]);
  assert.deepEqual(result.plans.map((plan) => [plan.operation, plan.action]), [
    ['CreateOrder', 'INVALIDATE'],
    ['UpdateCustomer', 'CARRY'],
  ]);
  assert.equal(runtime.specs.activeVersion(APP), '2.0');
});
```

- [ ] **Step 2: Tests laufen lassen**

Run: `npm run test:one -- test/authoring/activation.test.ts`
Expected: FAIL, `Cannot find module …/src/authoring/activation.ts`.

Run: `npm run test:one -- test/spec/registry.test.ts`
Expected: FAIL, `specs.versions is not a function`.

- [ ] **Step 3: Implementieren**

In `src/spec/registry.ts` ersetzen:

```ts
export class SpecRegistry {
```

durch:

```ts
export interface SpecVersionInfo {
  app: string;
  version: string;
  active: boolean;
  loadedAt: string;
}

export class SpecRegistry {
```

ersetzen:

```ts
    const stored = this.#source(spec.application, spec.version);
```

durch:

```ts
    const stored = this.source(spec.application, spec.version);
```

ersetzen:

```ts
    if (this.#source(spec.application, spec.version) === undefined) {
```

durch:

```ts
    if (this.source(spec.application, spec.version) === undefined) {
```

ersetzen:

```ts
  #source(app: string, version: string): string | undefined {
```

durch:

```ts
  versions(): SpecVersionInfo[] {
    const rows = this.#db.prepare('SELECT app, version, active, loaded_at FROM spec_versions ORDER BY app, rowid').all() as unknown as {
      app: string;
      version: string;
      active: number;
      loaded_at: string;
    }[];
    return rows.map((row) => ({ app: row.app, version: row.version, active: row.active === 1, loadedAt: row.loaded_at }));
  }

  source(app: string, version: string): string | undefined {
```

In `src/plans/issues.ts` ersetzen:

```ts
  /** Schließt die offenen Issues der Anwendung, deren Operation oder Regeln sich in `next` geändert haben. */
  closeChanged(next: Spec): StoredIssue[] {
    const closedAt = new Date().toISOString();
    const changed = this.list(next.application, 'OPEN').filter((issue) =>
      Object.entries(issue.dependencies).some(([id, hash]) => next.hashes[id] !== hash),
    );
```

durch:

```ts
  /** Offene Issues der Anwendung, deren Operation oder Regeln sich in `next` geändert haben. */
  changedBy(next: Spec): StoredIssue[] {
    return this.list(next.application, 'OPEN').filter((issue) => Object.entries(issue.dependencies).some(([id, hash]) => next.hashes[id] !== hash));
  }

  /** Schließt die offenen Issues der Anwendung, deren Operation oder Regeln sich in `next` geändert haben. */
  closeChanged(next: Spec): StoredIssue[] {
    const closedAt = new Date().toISOString();
    const changed = this.changedBy(next);
```

`src/authoring/activation.ts`:

```ts
import { SpecError } from '../errors.ts';
import { migratePlans, type PlanDecision } from '../plans/migration.ts';
import type { PlanTransition, Runtime } from '../runtime.ts';
import { parseSpec } from '../spec/load.ts';
import type { Spec } from '../spec/types.ts';

export interface PlanPreview {
  operation: string;
  planId: string;
  action: PlanDecision['action'];
  status: 'VALIDATED' | 'PENDING_APPROVAL' | 'INVALIDATED';
  reason: string;
}

export interface ActivationPreview {
  application: string | null;
  version: string | null;
  activeVersion: string | null;
  /** Dieselbe Version mit demselben Inhalt ist schon aktiv; Aktivieren ändert nichts. */
  alreadyActive: boolean;
  errors: string[];
  plans: PlanPreview[];
  closingIssues: string[];
}

export interface ActivationResult {
  application: string;
  version: string;
  previousVersion: string | null;
  plans: PlanTransition[];
  closedIssues: string[];
}

/** Ermittelt, was `Runtime.loadSpec` bewirken würde, ohne etwas zu speichern. */
export function previewActivation(runtime: Runtime, source: string): ActivationPreview {
  const failed = (errors: string[]): ActivationPreview => ({
    application: null, version: null, activeVersion: null, alreadyActive: false, errors, plans: [], closingIssues: [],
  });
  let spec: Spec;
  try {
    spec = parseSpec(source);
  } catch (error) {
    if (error instanceof SpecError) return failed([error.message]);
    throw error;
  }
  const activeVersion = runtime.specs.activeVersion(spec.application) ?? null;
  const base: ActivationPreview = {
    application: spec.application,
    version: spec.version,
    activeVersion,
    alreadyActive: activeVersion === spec.version,
    errors: [],
    plans: [],
    closingIssues: [],
  };
  try {
    runtime.specs.check(source);
  } catch (error) {
    if (error instanceof SpecError) return { ...base, alreadyActive: false, errors: [error.message] };
    throw error;
  }
  if (activeVersion === null || base.alreadyActive) return base;
  const decisions = migratePlans(spec, runtime.plans.active(spec.application, activeVersion), runtime.registry);
  return {
    ...base,
    plans: decisions.map((decision) => ({
      operation: decision.plan.operation,
      planId: decision.plan.id,
      action: decision.action,
      status: decision.action === 'CARRY' ? decision.status : 'INVALIDATED',
      reason: decision.reason,
    })),
    closingIssues: runtime.issues.changedBy(spec).map((issue) => issue.id),
  };
}

export function activate(runtime: Runtime, source: string): ActivationResult {
  const report = runtime.loadSpec(source);
  return {
    application: report.spec.application,
    version: report.spec.version,
    previousVersion: report.previousVersion,
    plans: report.plans,
    closedIssues: report.closedIssues,
  };
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/authoring/activation.test.ts`
Expected: PASS, 3 Tests.

Run: `npm run test:one -- test/spec/registry.test.ts`
Expected: PASS, 4 Tests.

Run: `npm run test:one -- test/plans/issues.test.ts`
Expected: PASS, 4 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/spec/registry.ts src/plans/issues.ts src/authoring/activation.ts test/spec/registry.test.ts test/plans/issues.test.ts test/authoring/activation.test.ts
git commit -m "AKR: Vorschau und Aktivierung von Spezifikationen, Versionen der Runtime"
```

---

### Task 6: HTTP-Server

**Files:**
- Create: `src/server/app.ts`
- Test: `test/server/app.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/server/app.test.ts`:

```ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SpecAssistant } from '../../src/authoring/assistant.ts';
import { SpecFiles } from '../../src/authoring/files.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { Planner } from '../../src/planner/planner.ts';
import { Runtime } from '../../src/runtime.ts';
import { createEditorServer } from '../../src/server/app.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';
import { tempDbPath } from '../helpers/runtime.ts';
import { SPEC_V1, SPEC_V2 } from '../helpers/spec.ts';

// Antworten der API werden in den Tests feldweise geprüft; ein eigener Typ je Endpunkt brächte hier nichts.
type Body = any;

async function startServer(options: { llm?: FakeLlm; staticDir?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'akr-web-'));
  mkdirSync(join(root, 'shop'));
  writeFileSync(join(root, 'shop', 'spec-v1.yaml'), SPEC_V1);
  const llm = options.llm ?? new FakeLlm().register(fixtures);
  const runtime = new Runtime({ dbPath: tempDbPath(), llm });
  const server = createEditorServer({
    files: new SpecFiles(root),
    runtime,
    assistant: new SpecAssistant(llm),
    planner: new Planner(llm, runtime.registry),
    staticDir: options.staticDir,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Body }> => {
    const response = await fetch(base + path, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const close = async (): Promise<void> => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.close();
  };
  return { base, call, close };
}

test('Dateien: auflisten, lesen, speichern, Konflikt, ungültige Pfade', async () => {
  const s = await startServer();
  try {
    assert.deepEqual((await s.call('GET', '/api/files')).body, [{ path: 'shop/spec-v1.yaml', application: 'OrderManagement', version: '1.0' }]);
    const file = await s.call('GET', '/api/files/content?path=shop%2Fspec-v1.yaml');
    assert.deepEqual([file.status, file.body.source], [200, SPEC_V1]);
    const saved = await s.call('PUT', '/api/files/content', { path: 'shop/spec-v1.yaml', source: `${SPEC_V1}# geändert\n`, baseHash: file.body.hash });
    assert.equal(saved.status, 200);
    const conflict = await s.call('PUT', '/api/files/content', { path: 'shop/spec-v1.yaml', source: 'y', baseHash: file.body.hash });
    assert.deepEqual([conflict.status, conflict.body.currentHash], [409, saved.body.hash]);
    assert.equal((await s.call('GET', '/api/files/content?path=..%2Fx.yaml')).status, 400);
    assert.equal((await s.call('GET', '/api/files/content?path=fehlt.yaml')).status, 404);
    assert.equal((await s.call('GET', '/api/files/content')).status, 400);
  } finally {
    await s.close();
  }
});

test('Prüfen, Chat und Sandbox', async () => {
  const bumped = SPEC_V1.replace('version: "1.0"', 'version: "1.1"');
  const llm = new FakeLlm().register(fixtures).queue('chat', { message: 'Version erhöht.', spec: bumped });
  const s = await startServer({ llm });
  try {
    assert.equal((await s.call('POST', '/api/check', { source: SPEC_V1 })).body.valid, true);
    const broken = await s.call('POST', '/api/check', { source: 'a: [1' });
    assert.deepEqual([broken.status, broken.body.valid], [200, false]);

    const chat = await s.call('POST', '/api/chat', { messages: [{ role: 'user', content: 'Version 1.1' }], source: SPEC_V1 });
    assert.deepEqual([chat.status, chat.body.message, chat.body.proposal.check.version], [200, 'Version erhöht.', '1.1']);
    assert.equal((await s.call('POST', '/api/chat', { messages: 'x', source: SPEC_V1 })).status, 400);

    const tested = await s.call('POST', '/api/sandbox/test', { source: SPEC_V1, operation: 'CalculateOffer' });
    assert.deepEqual([tested.status, tested.body.status], [200, 'VALIDATED']);
    const invalid = await s.call('POST', '/api/sandbox/test', { source: 'application: shop', operation: 'X' });
    assert.equal(invalid.status, 400);
    assert.ok(Array.isArray(invalid.body.details) && invalid.body.details.length > 0);
    assert.equal((await s.call('POST', '/api/sandbox/test', { source: SPEC_V1, operation: 'Gibtsnicht' })).status, 400);
    llm.failNext('plan:CreateOrder');
    const unavailable = await s.call('POST', '/api/sandbox/test', { source: SPEC_V1, operation: 'CreateOrder' });
    assert.deepEqual([unavailable.status, typeof unavailable.body.error], [502, 'string']);
  } finally {
    await s.close();
  }
});

test('Runtime: Versionen, Text einer Version, Vorschau, Aktivieren', async () => {
  const s = await startServer();
  try {
    assert.deepEqual((await s.call('GET', '/api/runtime/specs')).body, []);
    const activated = await s.call('POST', '/api/activation', { source: SPEC_V1 });
    assert.deepEqual([activated.status, activated.body.version, activated.body.previousVersion], [200, '1.0', null]);
    const versions = (await s.call('GET', '/api/runtime/specs')).body as { app: string; version: string; active: boolean }[];
    assert.deepEqual(versions.map((version) => [version.app, version.version, version.active]), [['OrderManagement', '1.0', true]]);
    assert.equal((await s.call('GET', '/api/runtime/specs/source?app=OrderManagement&version=1.0')).body.source, SPEC_V1);
    assert.equal((await s.call('GET', '/api/runtime/specs/source?app=OrderManagement&version=9')).status, 404);
    const preview = await s.call('POST', '/api/activation/preview', { source: SPEC_V2 });
    assert.deepEqual([preview.status, preview.body.activeVersion, preview.body.errors], [200, '1.0', []]);
    const incompatible = SPEC_V2.replace('version: "2.0"', 'version: "3.0"').replace('    stock: Integer', '');
    assert.equal((await s.call('POST', '/api/activation', { source: incompatible })).status, 400);
  } finally {
    await s.close();
  }
});

test('unbekannte Endpunkte, kaputtes JSON und statische Dateien', async () => {
  const staticDir = mkdtempSync(join(tmpdir(), 'akr-static-'));
  mkdirSync(join(staticDir, 'assets'));
  writeFileSync(join(staticDir, 'index.html'), '<h1>AKR</h1>');
  writeFileSync(join(staticDir, 'assets', 'app.js'), 'console.log(1)');
  const s = await startServer({ staticDir });
  try {
    assert.equal((await s.call('GET', '/api/gibtsnicht')).status, 404);
    assert.equal((await s.call('DELETE', '/api/files')).status, 404);
    const raw = await fetch(`${s.base}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{kaputt' });
    assert.equal(raw.status, 400);
    const index = await fetch(`${s.base}/`);
    assert.deepEqual([index.status, await index.text()], [200, '<h1>AKR</h1>']);
    const script = await fetch(`${s.base}/assets/app.js`);
    assert.match(script.headers.get('content-type') ?? '', /javascript/);
    assert.equal(await (await fetch(`${s.base}/irgendwo/tief`)).text(), '<h1>AKR</h1>');
    assert.equal(await (await fetch(`${s.base}/..%2F..%2Fpackage.json`)).text(), '<h1>AKR</h1>');
  } finally {
    await s.close();
  }
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/server/app.test.ts`
Expected: FAIL, `Cannot find module …/src/server/app.ts`.

- [ ] **Step 3: Implementieren**

`src/server/app.ts`:

```ts
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { activate, previewActivation } from '../authoring/activation.ts';
import type { SpecAssistant } from '../authoring/assistant.ts';
import { checkSpec } from '../authoring/check.ts';
import { ConflictError, InvalidRequestError, NotFoundError } from '../authoring/errors.ts';
import type { SpecFiles } from '../authoring/files.ts';
import { testOperation } from '../authoring/sandbox.ts';
import { SpecError } from '../errors.ts';
import { LlmUnavailableError } from '../planner/llm.ts';
import type { Planner } from '../planner/planner.ts';
import type { Runtime } from '../runtime.ts';

export interface EditorDeps {
  files: SpecFiles;
  runtime: Runtime;
  assistant: SpecAssistant;
  planner: Planner;
  /** Gebautes Frontend; fehlt der Ordner, liefert der Server nur die API. */
  staticDir?: string | undefined;
}

const MAX_BODY_BYTES = 2_000_000;
const NOT_FOUND = Symbol('not found');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const SourceBody = z.object({ source: z.string() });
const SaveBody = z.object({ path: z.string(), source: z.string(), baseHash: z.string().nullable().optional() });
const ChatBody = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })).min(1),
  source: z.string(),
});
const TestBody = z.object({ source: z.string(), operation: z.string().min(1) });

export function createEditorServer(deps: EditorDeps): Server {
  return createServer((request, response) => {
    handle(deps, request, response).catch((error: unknown) => {
      const { status, body } = failure(error);
      sendJson(response, status, body);
    });
  });
}

async function handle(deps: EditorDeps, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method ?? 'GET';
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const result = await route(deps, method, url, request);
    if (result === NOT_FOUND) throw new NotFoundError(`${method} ${url.pathname} gibt es nicht`);
    sendJson(response, 200, result);
    return;
  }
  if (method === 'GET' && deps.staticDir !== undefined && serveStatic(deps.staticDir, url.pathname, response)) return;
  throw new NotFoundError(`${url.pathname} nicht gefunden`);
}

async function route(deps: EditorDeps, method: string, url: URL, request: IncomingMessage): Promise<unknown> {
  switch (`${method} ${url.pathname}`) {
    case 'GET /api/files':
      return deps.files.list();
    case 'GET /api/files/content':
      return deps.files.read(query(url, 'path'));
    case 'PUT /api/files/content': {
      const body = input(SaveBody, await readJson(request));
      return deps.files.write(body.path, body.source, body.baseHash ?? null);
    }
    case 'GET /api/runtime/specs':
      return deps.runtime.specs.versions();
    case 'GET /api/runtime/specs/source': {
      const app = query(url, 'app');
      const version = query(url, 'version');
      const source = deps.runtime.specs.source(app, version);
      if (source === undefined) throw new NotFoundError(`${app} ${version} ist in der Runtime nicht gespeichert`);
      return { app, version, source };
    }
    case 'POST /api/check':
      return checkSpec(input(SourceBody, await readJson(request)).source);
    case 'POST /api/chat': {
      const body = input(ChatBody, await readJson(request));
      return deps.assistant.reply(body.messages, body.source);
    }
    case 'POST /api/sandbox/test': {
      const body = input(TestBody, await readJson(request));
      return testOperation(deps.planner, body.source, body.operation);
    }
    case 'POST /api/activation/preview':
      return previewActivation(deps.runtime, input(SourceBody, await readJson(request)).source);
    case 'POST /api/activation':
      return activate(deps.runtime, input(SourceBody, await readJson(request)).source);
    default:
      return NOT_FOUND;
  }
}

function query(url: URL, name: string): string {
  const value = url.searchParams.get(name);
  if (!value) throw new InvalidRequestError(`Parameter ${name} fehlt`);
  return value;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new InvalidRequestError('Anfrage zu groß');
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new InvalidRequestError('Anfrage ist kein JSON');
  }
}

function input<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new InvalidRequestError(`Anfrage ungültig:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function failure(error: unknown): { status: number; body: Record<string, unknown> } {
  if (error instanceof ConflictError) return { status: 409, body: { error: error.message, currentHash: error.currentHash } };
  if (error instanceof NotFoundError) return { status: 404, body: { error: error.message } };
  if (error instanceof SpecError) return { status: 400, body: { error: error.message, details: error.details } };
  if (error instanceof InvalidRequestError) return { status: 400, body: { error: error.message } };
  if (error instanceof LlmUnavailableError) return { status: 502, body: { error: error.message } };
  return { status: 500, body: { error: (error as Error).message } };
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

/** Liefert eine Datei des gebauten Frontends; unbekannte Pfade bekommen index.html, damit das Frontend selbst routet. */
function serveStatic(staticDir: string, pathname: string, response: ServerResponse): boolean {
  const root = resolve(staticDir);
  const index = join(root, 'index.html');
  if (!existsSync(index)) return false;
  let file = index;
  try {
    const candidate = resolve(root, `.${decodeURIComponent(pathname)}`);
    const rel = relative(root, candidate);
    if (!rel.startsWith('..') && !isAbsolute(rel) && existsSync(candidate) && statSync(candidate).isFile()) file = candidate;
  } catch {
    file = index;
  }
  response.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
  response.end(readFileSync(file));
  return true;
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/server/app.test.ts`
Expected: PASS, 4 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Commit**

```bash
git add src/server/app.ts test/server/app.test.ts
git commit -m "AKR: HTTP-API des Spec-Editors"
```

---

### Task 7: Start aus der Umgebung, Skript, Dokumentation

**Files:**
- Create: `src/server/main.ts`
- Modify: `package.json`, `README.md`, `docs/specs/2026-12-17-akr-spec-editor-design.md`
- Test: `test/server/main.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/server/main.test.ts`:

```ts
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDbPath } from '../helpers/runtime.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const projectRoot = fileURLToPath(new URL('../..', import.meta.url));

test('web:api startet mit dem Fake-LLM und beantwortet Anfragen', async () => {
  const specDir = mkdtempSync(join(tmpdir(), 'akr-main-'));
  writeFileSync(join(specDir, 'spec.yaml'), SPEC_V1);
  const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/server/main.ts'], {
    cwd: projectRoot,
    env: { ...process.env, AKR_LLM: 'fake', AKR_DB: tempDbPath(), AKR_SPEC_DIR: specDir, AKR_WEB_PORT: '0' },
  });
  try {
    const base = await new Promise<string>((resolve, reject) => {
      let output = '';
      child.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        const match = /http:\/\/127\.0\.0\.1:\d+/.exec(output);
        if (match) resolve(match[0]);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        output += chunk.toString();
      });
      child.once('exit', (code) => reject(new Error(`Server beendet mit ${code}: ${output}`)));
    });
    assert.deepEqual(await (await fetch(`${base}/api/files`)).json(), [{ path: 'spec.yaml', application: 'OrderManagement', version: '1.0' }]);
    const chat = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Hallo' }], source: SPEC_V1 }),
    });
    assert.equal(((await chat.json()) as { message: string }).message, 'Fake-LLM: Ich ändere nichts.');
  } finally {
    child.kill();
  }
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/server/main.test.ts`
Expected: FAIL, `Server beendet mit 1: … Cannot find module …/src/server/main.ts`.

- [ ] **Step 3: Implementieren**

`src/server/main.ts`:

```ts
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpecAssistant } from '../authoring/assistant.ts';
import { SpecFiles } from '../authoring/files.ts';
import { Planner } from '../planner/planner.ts';
import { llmFromEnv } from '../planner/select.ts';
import { Runtime } from '../runtime.ts';
import { createEditorServer } from './app.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
const plannerLlm = await llmFromEnv(env);
const chatLlm = await llmFromEnv({ ...env, AKR_MODEL: env.AKR_CHAT_MODEL?.trim() || env.AKR_MODEL });
const runtime = new Runtime({ dbPath: env.AKR_DB ?? 'data/akr.db', llm: plannerLlm });
const server = createEditorServer({
  files: new SpecFiles(resolve(env.AKR_SPEC_DIR ?? 'usecases')),
  runtime,
  assistant: new SpecAssistant(chatLlm),
  planner: new Planner(plannerLlm, runtime.registry),
  staticDir: fileURLToPath(new URL('../../web/dist', import.meta.url)),
});
server.listen(Number(env.AKR_WEB_PORT ?? 4800), '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo;
  console.log(`AKR Spec-Editor API auf http://127.0.0.1:${port} (Planer ${plannerLlm.name}, Chat ${chatLlm.name})`);
});
```

In `package.json` ersetzen:

```json
    "demo": "node --experimental-strip-types --disable-warning=ExperimentalWarning usecases/order-management/demo.ts"
```

durch:

```json
    "demo": "node --experimental-strip-types --disable-warning=ExperimentalWarning usecases/order-management/demo.ts",
    "web:api": "node --experimental-strip-types --disable-warning=ExperimentalWarning src/server/main.ts"
```

In `README.md` ersetzen:

```md
## Aufbau
```

durch:

````md
## Spec-Editor (API)

```bash
npm run web:api
```

Startet die API des Spec-Editors auf `http://127.0.0.1:4800` (`AKR_WEB_PORT`). Sie prüft Spezifikationen, ändert sie im Dialog mit der KI, testet Operationen in einer Sandbox, lädt und speichert Dateien unter `AKR_SPEC_DIR` (Standard `usecases`) und aktiviert Versionen in der Runtime-Datenbank (`AKR_DB`). Der Chat nutzt `AKR_CHAT_MODEL`, sonst `AKR_MODEL`. Endpunkte: Design [docs/specs/2026-12-17-akr-spec-editor-design.md](docs/specs/2026-12-17-akr-spec-editor-design.md). Das Frontend folgt mit Plan 4.

```bash
curl -s -X POST http://127.0.0.1:4800/api/check -H "content-type: application/json" -d '{"source":"application: Shop"}'
```

## Aufbau
````

und ersetzen:

```md
| `src/audit/`, `src/runtime.ts`, `src/cli.ts` | Audit und Statistik, Orchestrierung, Kommandozeile |
```

durch:

```md
| `src/audit/`, `src/runtime.ts`, `src/cli.ts` | Audit und Statistik, Orchestrierung, Kommandozeile |
| `src/authoring/`, `src/server/` | Spec-Editor: Prüfung, Dateien, Assistent, Sandbox, Aktivierung, HTTP-API |
```

In `docs/specs/2026-12-17-akr-spec-editor-design.md` ersetzen:

```md
| `POST /api/chat` | `{ messages, source, check }`; Antwort der KI mit optionalem Vorschlag |
```

durch:

```md
| `POST /api/chat` | `{ messages, source }`; Antwort der KI mit optionalem Vorschlag; das Prüfergebnis von `source` ermittelt der Server selbst |
```

und ersetzen:

```md
Der Server ist zustandslos; den Chatverlauf hält das Frontend und schickt ihn mit, zusammen mit dem aktuellen Text des Editors (auch einem fehlerhaften Entwurf) und dessen Prüfergebnis.
```

durch:

```md
Der Server ist zustandslos; den Chatverlauf hält das Frontend und schickt ihn mit, zusammen mit dem aktuellen Text des Editors (auch einem fehlerhaften Entwurf). Das Prüfergebnis dieses Texts ermittelt der Server selbst und gibt es der KI mit.
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/server/main.test.ts`
Expected: PASS, 1 Test.

Run: `npm test`
Expected: PASS, 141 Tests (113 bisher, Plan 3 zusätzlich 28).

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 5: Von Hand prüfen**

Run: `npm run web:api` (mit `.env`), in einem zweiten Terminal:
`curl -s -X POST http://127.0.0.1:4800/api/check -H "content-type: application/json" -d '{"source":"application: Shop"}'`
Expected: JSON mit `"valid":false` und den Schemafehlern. Server mit Strg+C beenden.

- [ ] **Step 6: Commit**

```bash
git add src/server/main.ts test/server/main.test.ts package.json README.md docs/specs/2026-12-17-akr-spec-editor-design.md
git commit -m "AKR: Start der Spec-Editor-API aus der Umgebung"
```
