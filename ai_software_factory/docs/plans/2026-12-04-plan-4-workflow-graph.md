# Plan 4: Workflow-Graph und Rollenkonfiguration

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Die Parameter jeder Rolle (Modell, Backend, maxTurns, Budget, Rundenlimit, Prompt) kommen aus `workflow.yaml` statt aus Code-Konstanten, und `npm run ui` zeigt den Workflow als Graph mit diesen Parametern.

**Architecture:** `src/workflow/config.ts` liest und validiert `workflow.yaml` (zod) und löst je Rolle Modell, Backend und Prompt-Text auf. Die Schritte bekommen ihre Rollenkonfiguration als Parameter, `main.ts` baut je Paar aus Backend und Modell eine Session. `src/workflow/graph.ts` setzt aus `STATUSES`, den Übergängen aus `lifecycle.ts` und der Konfiguration ein JSON-Modell zusammen, das ein lokaler `node:http`-Server ausliefert. Die Seite rendert es mit Mermaid.

**Tech Stack:** wie bisher (Node 22 mit `--experimental-strip-types`, zod 4, `node:test`). Neu: `yaml` 2.6.1, `mermaid` 11.4.1.

**Grundlage:** `docs/specs/2026-12-04-workflow-graph-design.md`.

**Branch:** `workflow-graph` (Spec ist dort schon committet).

**Konventionen:**
- Alle Pfade sind relativ zu `ai_software_factory/`, alle Befehle laufen dort in PowerShell
  (`Set-Location C:\workspace\tests\ai_experiments\ai_software_factory`). Die Git-Bash scheitert in dieser Umgebung mit `add_item errno 1`.
- Relative Importe enden auf `.ts`. Reine Typ-Importe mit `import type`. Keine `enum`, kein `namespace` (`erasableSyntaxOnly`).
- Kommentare auf Deutsch, nur wenn sie ein *Warum* erklären.
- Eine Testdatei laufen lassen:
  `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/<name>.test.ts`
- Commit-Messages: `Software-Factory: <was>`.

**Abweichungen von der Spec, die Task 9 in die Spec überträgt:**
- Tests liegen flach unter `test/` (`test/workflow-config.test.ts` usw.) wie alle übrigen Tests, nicht in Unterordnern.
- `ROLE_LIMITS` heißt nach dem Umbau `ROLE_MODES`, weil nur noch `mode` übrig ist.
- `modelSource` kennt zusätzlich `backend`: Modell ist das Default-Modell des Backends.
- `FACTORY_MODEL` gilt nur für Rollen, deren Backend gleich dem Basis-Backend ist (`FACTORY_BACKEND` oder `defaults.backend`). Gleiche Begründung wie bei `defaults.model`: Modellnamen hängen am Backend.

---

## Dateistruktur

| Datei | Verantwortung |
|---|---|
| `workflow.yaml` (neu) | Rollenparameter, einzige Quelle |
| `src/workflow/config.ts` (neu) | Laden, Validieren, Auflösen von `workflow.yaml` |
| `src/workflow/status-role.ts` (neu) | Status → Rolle, Handler-Zuordnung für `main.ts` |
| `src/workflow/graph.ts` (neu) | JSON-Graph aus Status, Übergängen und Konfiguration |
| `src/ui/server.ts` (neu) | HTTP-Server der Workflow-Ansicht |
| `src/ui/main.ts` (neu) | Einstieg für `npm run ui` |
| `src/ui/index.html` (neu) | Seite mit Mermaid-Graph und Detailpanel |
| `src/agents/backend.ts` | `chooseBackend` → `prepareBackend(backend, env, root)` |
| `src/agents/role.ts` | `ROLE_LIMITS` → `ROLE_MODES`, `RoleSettings` im Request |
| `src/lifecycle.ts` | exportiert `nextStatuses` |
| `src/steps/{refinement,refinement-review,implementation,code-review,qs}.ts` | Rollenkonfiguration statt Konstanten |
| `src/main.ts` | lädt Konfiguration, Sessions je Rolle, Handler über `STATUS_ROLE` |
| `test/helpers/role-config.ts` (neu) | Test-Rollenkonfiguration |

---

### Task 1: Abhängigkeiten und Backend-Konstanten

**Files:**
- Modify: `package.json`
- Modify: `src/agents/backend.ts:1-40`

- [ ] **Step 1: Abhängigkeiten installieren**

```powershell
npm install --save-exact yaml@2.6.1 mermaid@11.4.1
```

Erwartet: `package.json` hat unter `dependencies` `"yaml": "2.6.1"` und `"mermaid": "11.4.1"`, `package-lock.json` ist aktualisiert.

- [ ] **Step 2: Backend-Konstanten exportieren**

In `src/agents/backend.ts` den Block

```ts
export type Backend = 'openrouter' | 'claude-login'

const BACKENDS: Backend[] = ['openrouter', 'claude-login']
const DEFAULT_MODEL: Record<Backend, string> = {
```

ersetzen durch

```ts
export const BACKENDS = ['openrouter', 'claude-login'] as const

export type Backend = (typeof BACKENDS)[number]

export function isBackend(value: string): value is Backend {
  return (BACKENDS as readonly string[]).includes(value)
}

export const DEFAULT_MODEL: Record<Backend, string> = {
```

und in `chooseBackend` die Zeilen

```ts
  if (!BACKENDS.includes(name as Backend)) {
    return { error: `FACTORY_BACKEND=${name} ist unbekannt. Erlaubt: ${BACKENDS.join(', ')}.` }
  }
  const backend = name as Backend
```

ersetzen durch

```ts
  if (!isBackend(name)) {
    return { error: `FACTORY_BACKEND=${name} ist unbekannt. Erlaubt: ${BACKENDS.join(', ')}.` }
  }
  const backend = name
```

- [ ] **Step 3: Tests und Typprüfung**

```powershell
npm test; npm run typecheck
```

Erwartet: alle Tests grün, `tsc` ohne Fehler.

- [ ] **Step 4: Commit**

```powershell
git add package.json package-lock.json src/agents/backend.ts
git commit -m "Software-Factory: yaml und mermaid, Backend-Konstanten exportiert"
```

---

### Task 2: `workflow.yaml` und Konfigurationsmodul

**Files:**
- Create: `workflow.yaml`
- Create: `src/workflow/config.ts`
- Modify: `src/agents/role.ts` (nur `RoleSettings` ergänzen)
- Test: `test/workflow-config.test.ts`

- [ ] **Step 1: `RoleSettings` in `src/agents/role.ts` ergänzen**

Direkt unter `export type Role = …` einfügen:

```ts
/** Was eine Rolle je Lauf braucht. Kommt aus `workflow.yaml`. */
export type RoleSettings = { instructions: string; maxTurns: number; maxBudgetUsd: number }
```

- [ ] **Step 2: `workflow.yaml` anlegen**

```yaml
# Parameter je Rolle. Einzige Quelle: Fehlt etwas oder ist es ungültig, startet kein Tick.
# Vorrang für Modell und Backend: Rolle, dann FACTORY_MODEL/FACTORY_BACKEND, dann defaults.
# Modellnamen hängen am Backend: defaults.model gilt nur für Rollen mit defaults.backend.
defaults:
  backend: openrouter
  model: anthropic/claude-opus-5

roles:
  refiner:
    maxTurns: 30
    maxBudgetUsd: 1
    prompt: src/agents/prompts/refiner.md
  refinement-reviewer:
    maxTurns: 20
    maxBudgetUsd: 1
    maxRounds: 3
    prompt: src/agents/prompts/refinement-reviewer.md
  implementer:
    maxTurns: 100
    maxBudgetUsd: 3
    maxRounds: 3
    prompt: src/agents/prompts/implementer.md
  code-reviewer:
    maxTurns: 30
    maxBudgetUsd: 1
    maxRounds: 3
    prompt: src/agents/prompts/code-reviewer.md
  qs:
    maxTurns: 80
    maxBudgetUsd: 3
    maxRounds: 3
    prompt: src/agents/prompts/qs.md
```

- [ ] **Step 3: Failing Test schreiben**

`test/workflow-config.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'
import { loadWorkflowConfig, parseWorkflowConfig, type WorkflowConfig } from '../src/workflow/config.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

// Testdaten werden frei verändert, auch ungültig
type Mutable = Record<string, any>

function file(change: (f: Mutable) => void = () => {}): string {
  const f = parse(readFileSync(join(ROOT, 'workflow.yaml'), 'utf8')) as Mutable
  change(f)
  return stringify(f)
}

function configOf(text: string, env: Record<string, string> = {}): WorkflowConfig {
  const result = parseWorkflowConfig(text, ROOT, env)
  assert.ok(result.ok, result.ok ? '' : result.errors.join('\n'))
  return result.config
}

function errorsOf(text: string, env: Record<string, string> = {}): string {
  const result = parseWorkflowConfig(text, ROOT, env)
  assert.ok(!result.ok, 'Fehler erwartet')
  return result.errors.join('\n')
}

test('mitgelieferte workflow.yaml: genau die bisherigen Werte', () => {
  const result = loadWorkflowConfig(ROOT, {})
  assert.ok(result.ok, result.ok ? '' : result.errors.join('\n'))
  const c = result.config
  const limits = (r: keyof WorkflowConfig) => [c[r].maxTurns, c[r].maxBudgetUsd]
  assert.deepEqual(limits('refiner'), [30, 1])
  assert.deepEqual(limits('refinement-reviewer'), [20, 1])
  assert.deepEqual(limits('implementer'), [100, 3])
  assert.deepEqual(limits('code-reviewer'), [30, 1])
  assert.deepEqual(limits('qs'), [80, 3])
  assert.equal('maxRounds' in c.refiner, false)
  for (const r of ['refinement-reviewer', 'implementer', 'code-reviewer', 'qs'] as const) assert.equal(c[r].maxRounds, 3)
  assert.equal(c.qs.model, 'anthropic/claude-opus-5')
  assert.equal(c.qs.backend, 'openrouter')
  assert.equal(c.qs.modelSource, 'defaults')
  assert.equal(c.refiner.promptPath, 'src/agents/prompts/refiner.md')
  assert.match(c.refiner.instructions, /Refiner/)
  assert.match(c['refinement-reviewer'].instructions, /Refinement-Reviewer/)
  assert.match(c.implementer.instructions, /Implementierer/)
})

test('FACTORY_MODEL überschreibt defaults, nicht die Rolle', () => {
  const c = configOf(
    file((f) => {
      f.roles.qs.model = 'anthropic/claude-haiku-5-5'
    }),
    { FACTORY_MODEL: 'anthropic/claude-sonnet-5-5' },
  )
  assert.equal(c.refiner.model, 'anthropic/claude-sonnet-5-5')
  assert.equal(c.refiner.modelSource, 'env')
  assert.equal(c.qs.model, 'anthropic/claude-haiku-5-5')
  assert.equal(c.qs.modelSource, 'role')
})

test('FACTORY_BACKEND anders als defaults.backend: Default-Modell des Backends', () => {
  const c = configOf(file(), { FACTORY_BACKEND: 'claude-login' })
  assert.equal(c.refiner.backend, 'claude-login')
  assert.equal(c.refiner.model, 'claude-opus-5')
  assert.equal(c.refiner.modelSource, 'backend')
})

test('Rolle mit anderem Backend ohne Modell: Default-Modell des Backends', () => {
  const c = configOf(
    file((f) => {
      f.roles['code-reviewer'].backend = 'claude-login'
    }),
  )
  assert.equal(c['code-reviewer'].model, 'claude-opus-5')
  assert.equal(c['code-reviewer'].modelSource, 'backend')
  assert.equal(c.qs.model, 'anthropic/claude-opus-5')
})

test('FACTORY_MODEL gilt nicht für Rollen mit anderem Backend', () => {
  const c = configOf(
    file((f) => {
      f.roles.qs.backend = 'claude-login'
    }),
    { FACTORY_MODEL: 'anthropic/claude-sonnet-5-5' },
  )
  assert.equal(c.qs.model, 'claude-opus-5')
  assert.equal(c.refiner.model, 'anthropic/claude-sonnet-5-5')
})

test('unbekanntes FACTORY_BACKEND', () => {
  assert.match(errorsOf(file(), { FACTORY_BACKEND: 'bedrock' }), /FACTORY_BACKEND=bedrock ist unbekannt/)
})

test('fehlende Rolle', () => {
  assert.match(errorsOf(file((f) => delete f.roles.qs)), /^roles\.qs:/m)
})

test('unbekannte Rolle', () => {
  assert.match(errorsOf(file((f) => (f.roles['code-reveiwer'] = f.roles['code-reviewer']))), /code-reveiwer/)
})

test('maxTurns 0 und negatives Budget', () => {
  const errors = errorsOf(
    file((f) => {
      f.roles.refiner.maxTurns = 0
      f.roles.qs.maxBudgetUsd = -1
    }),
  )
  assert.match(errors, /^roles\.refiner\.maxTurns: muss ganze Zahl ≥ 1 sein$/m)
  assert.match(errors, /^roles\.qs\.maxBudgetUsd:/m)
})

test('maxRounds fehlt bei qs, ist beim refiner verboten', () => {
  assert.match(errorsOf(file((f) => delete f.roles.qs.maxRounds)), /^roles\.qs\.maxRounds: fehlt$/m)
  assert.match(errorsOf(file((f) => (f.roles.refiner.maxRounds = 2))), /^roles\.refiner\.maxRounds:/m)
})

test('Prompt-Datei fehlt oder liegt außerhalb des Repos', () => {
  assert.match(errorsOf(file((f) => (f.roles.qs.prompt = 'src/agents/prompts/gibtsnicht.md'))), /^roles\.qs\.prompt: Datei fehlt/m)
  assert.match(errorsOf(file((f) => (f.roles.qs.prompt = '../geheim.md'))), /^roles\.qs\.prompt: muss relativ/m)
})

test('kaputtes YAML', () => {
  assert.match(errorsOf('roles: [\n'), /^workflow\.yaml:/)
})

test('Datei fehlt', () => {
  const result = loadWorkflowConfig(mkdtempSync(join(tmpdir(), 'workflow-')), {})
  assert.ok(!result.ok)
  assert.match(result.errors[0] ?? '', /workflow\.yaml fehlt/)
})
```

- [ ] **Step 4: Test laufen lassen, er scheitert**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/workflow-config.test.ts
```

Erwartet: FAIL, `Cannot find module …/src/workflow/config.ts`.

- [ ] **Step 5: `src/workflow/config.ts` implementieren**

```ts
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { BACKENDS, DEFAULT_MODEL, isBackend, type Backend } from '../agents/backend.ts'
import type { Role, RoleSettings } from '../agents/role.ts'

type Env = Record<string, string | undefined>

export const WORKFLOW_FILE = 'workflow.yaml'

export const ROLES = [
  'refiner',
  'refinement-reviewer',
  'implementer',
  'code-reviewer',
  'qs',
] as const satisfies readonly Role[]

const ROUND_ROLES = ['refinement-reviewer', 'implementer', 'code-reviewer', 'qs'] as const

export type ModelSource = 'role' | 'env' | 'defaults' | 'backend'

export type RoleConfig = RoleSettings & {
  backend: Backend
  model: string
  modelSource: ModelSource
  /** relativ zum Repo-Root, wie in workflow.yaml */
  promptPath: string
}

export type RoundRoleConfig = RoleConfig & { maxRounds: number }

export type WorkflowConfig = {
  refiner: RoleConfig
  'refinement-reviewer': RoundRoleConfig
  implementer: RoundRoleConfig
  'code-reviewer': RoundRoleConfig
  qs: RoundRoleConfig
}

export type LoadResult = { ok: true; config: WorkflowConfig } | { ok: false; errors: string[] }

const BackendName = z.enum(BACKENDS)
const WHOLE = { message: 'muss ganze Zahl ≥ 1 sein' }
const wholeNumber = z.number(WHOLE).int(WHOLE).min(1, WHOLE)

const RoleEntry = z.strictObject({
  backend: BackendName.optional(),
  model: z.string().min(1).optional(),
  maxTurns: wholeNumber,
  maxBudgetUsd: z.number({ message: 'muss eine Zahl sein' }).positive({ message: 'muss größer als 0 sein' }),
  maxRounds: wholeNumber.optional(),
  prompt: z.string().min(1),
})
type RoleEntry = z.infer<typeof RoleEntry>

const WorkflowFile = z
  .strictObject({
    defaults: z.strictObject({ backend: BackendName.optional(), model: z.string().min(1).optional() }).optional(),
    roles: z.strictObject({
      refiner: RoleEntry,
      'refinement-reviewer': RoleEntry,
      implementer: RoleEntry,
      'code-reviewer': RoleEntry,
      qs: RoleEntry,
    }),
  })
  .superRefine((file, ctx) => {
    if (file.roles.refiner.maxRounds !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['roles', 'refiner', 'maxRounds'], message: 'nicht erlaubt, der Refiner zählt keine Runden' })
    }
    for (const role of ROUND_ROLES) {
      if (file.roles[role].maxRounds === undefined) {
        ctx.addIssue({ code: 'custom', path: ['roles', role, 'maxRounds'], message: 'fehlt' })
      }
    }
  })
type WorkflowFile = z.infer<typeof WorkflowFile>

function setting(env: Env, name: string): string | undefined {
  const value = env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

export function loadWorkflowConfig(root: string, env: Env): LoadResult {
  const path = join(root, WORKFLOW_FILE)
  if (!existsSync(path)) return { ok: false, errors: [`${WORKFLOW_FILE} fehlt: ${path}`] }
  return parseWorkflowConfig(readFileSync(path, 'utf8'), root, env)
}

export function parseWorkflowConfig(text: string, root: string, env: Env): LoadResult {
  let raw: unknown
  try {
    raw = parse(text)
  } catch (error) {
    return { ok: false, errors: [`${WORKFLOW_FILE}: ${(error as Error).message}`] }
  }
  const envBackend = setting(env, 'FACTORY_BACKEND')
  if (envBackend !== undefined && !isBackend(envBackend)) {
    return { ok: false, errors: [`FACTORY_BACKEND=${envBackend} ist unbekannt. Erlaubt: ${BACKENDS.join(', ')}.`] }
  }
  const parsed = WorkflowFile.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.map(String).join('.') || WORKFLOW_FILE}: ${i.message}`),
    }
  }

  const file = parsed.data
  const errors: string[] = []
  const resolved = {} as Record<Role, RoleConfig>
  for (const role of ROLES) {
    const config = resolveRole(role, file.roles[role], file, envBackend, setting(env, 'FACTORY_MODEL'), root, errors)
    if (config !== undefined) resolved[role] = config
  }
  if (errors.length > 0) return { ok: false, errors }

  // superRefine garantiert maxRounds für diese Rollen.
  const rounds = (role: (typeof ROUND_ROLES)[number]): RoundRoleConfig => ({
    ...resolved[role],
    maxRounds: file.roles[role].maxRounds ?? 0,
  })
  return {
    ok: true,
    config: {
      refiner: resolved.refiner,
      'refinement-reviewer': rounds('refinement-reviewer'),
      implementer: rounds('implementer'),
      'code-reviewer': rounds('code-reviewer'),
      qs: rounds('qs'),
    },
  }
}

function resolveRole(
  role: Role,
  entry: RoleEntry,
  file: WorkflowFile,
  envBackend: Backend | undefined,
  envModel: string | undefined,
  root: string,
  errors: string[],
): RoleConfig | undefined {
  const fileBackend = file.defaults?.backend ?? 'openrouter'
  const baseBackend = envBackend ?? fileBackend
  const backend = entry.backend ?? baseBackend

  // Modellnamen hängen am Backend: ein Modell aus einer tieferen Ebene gilt nur für dessen Backend.
  let model: string
  let modelSource: ModelSource
  if (entry.model !== undefined) {
    model = entry.model
    modelSource = 'role'
  } else if (envModel !== undefined && backend === baseBackend) {
    model = envModel
    modelSource = 'env'
  } else if (file.defaults?.model !== undefined && backend === fileBackend) {
    model = file.defaults.model
    modelSource = 'defaults'
  } else {
    model = DEFAULT_MODEL[backend]
    modelSource = 'backend'
  }

  const absolute = resolve(root, entry.prompt)
  const fromRoot = relative(root, absolute)
  if (isAbsolute(entry.prompt) || fromRoot.startsWith('..') || isAbsolute(fromRoot)) {
    errors.push(`roles.${role}.prompt: muss relativ zum Repo-Root sein und darin liegen: ${entry.prompt}`)
    return undefined
  }
  if (!existsSync(absolute)) {
    errors.push(`roles.${role}.prompt: Datei fehlt: ${entry.prompt}`)
    return undefined
  }
  return {
    backend,
    model,
    modelSource,
    maxTurns: entry.maxTurns,
    maxBudgetUsd: entry.maxBudgetUsd,
    promptPath: entry.prompt,
    instructions: readFileSync(absolute, 'utf8'),
  }
}
```

- [ ] **Step 6: Test laufen lassen, er ist grün**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/workflow-config.test.ts
```

Erwartet: alle Tests PASS. Scheitert nur eine Meldung im Wortlaut (zod-Version), die Regex im Test nicht aufweichen: zuerst prüfen, ob die eigene `message` in `config.ts` greift.

- [ ] **Step 7: Typprüfung und Commit**

```powershell
npm run typecheck
git add workflow.yaml src/workflow/config.ts src/agents/role.ts test/workflow-config.test.ts
git commit -m "Software-Factory: workflow.yaml und Konfigurationsmodul"
```

---

### Task 3: Rollen und Schritte lesen die Konfiguration

Ein Task, weil `runRole` seine Signatur ändert und alle fünf Schritte sie nutzen. Danach gibt es weder `ROLE_LIMITS` noch `MAX_*_ROUNDS` (außer `MAX_DEPLOY_FAILURES`), und kein Schritt liest mehr einen Prompt selbst.

**Files:**
- Create: `test/helpers/role-config.ts`
- Modify: `src/agents/role.ts`, `test/role.test.ts`
- Modify: `src/steps/refinement.ts`, `test/refinement.test.ts`
- Modify: `src/steps/refinement-review.ts`, `test/refinement-review.test.ts`
- Modify: `src/steps/implementation.ts`, `test/implementation.test.ts`
- Modify: `src/steps/code-review.ts`, `test/code-review.test.ts`
- Modify: `src/steps/qs.ts`, `test/qs.test.ts`

- [ ] **Step 1: Test-Helfer anlegen**

`test/helpers/role-config.ts`:

```ts
import type { RoundRoleConfig } from '../../src/workflow/config.ts'

/** Rollenkonfiguration für Schritt-Tests. Passt auch dort, wo nur `RoleConfig` verlangt ist. */
export function testRole(name: string, maxRounds = 3): RoundRoleConfig {
  return {
    backend: 'openrouter',
    model: 'test-model',
    modelSource: 'defaults',
    maxTurns: 10,
    maxBudgetUsd: 0.5,
    maxRounds,
    promptPath: `src/agents/prompts/${name}.md`,
    instructions: `Anweisungen für ${name}`,
  }
}
```

- [ ] **Step 2: `test/role.test.ts` auf die neue Signatur umschreiben (scheitert)**

Ganze Datei ersetzen:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { InvalidOutputError, LimitError } from '../src/agents/errors.ts'
import { runRole } from '../src/agents/role.ts'
import { fakeSession } from './helpers/fake-session.ts'

const Out = z.object({ answer: z.string() })
const settings = { instructions: 'Du bist …', maxTurns: 12, maxBudgetUsd: 0.7 }
const request = { role: 'refiner' as const, settings, cwd: '/w', prompt: 'Issue', output: Out }

test('gültige Ausgabe: Ergebnis und Laufdaten, Limits aus den Einstellungen', async () => {
  const { session, requests } = fakeSession([{ answer: '42' }])
  const { output, run } = await runRole(session, request)
  assert.deepEqual(output, { answer: '42' })
  assert.equal(run.role, 'refiner')
  assert.equal(run.costUsd, 0.1)
  assert.equal(run.result, 'ok')
  assert.equal(requests[0]?.mode, 'read')
  assert.equal(requests[0]?.instructions, 'Du bist …')
  assert.equal(requests[0]?.maxTurns, 12)
  assert.equal(requests[0]?.maxBudgetUsd, 0.7)
  assert.equal('$schema' in (requests[0]?.schema ?? {}), false)
})

test('ungültig, dann gültig: ein Retry, Kosten summiert', async () => {
  const { session, requests } = fakeSession([{ falsch: 1 }, { answer: 'ok' }])
  const { output, run } = await runRole(session, request)
  assert.equal(output.answer, 'ok')
  assert.equal(requests.length, 2)
  assert.equal(run.costUsd, 0.2)
})

test('zweimal ungültig: InvalidOutputError mit Rolle und Kosten', async () => {
  const { session } = fakeSession([{ falsch: 1 }, { falsch: 2 }])
  await assert.rejects(runRole(session, request), (error: unknown) => {
    assert.ok(error instanceof InvalidOutputError)
    assert.equal(error.role, 'refiner')
    assert.equal(error.costUsd, 0.2)
    return true
  })
})

test('InvalidOutputError der Sitzung zählt als ungültige Ausgabe', async () => {
  const { session } = fakeSession([new InvalidOutputError('kein Ergebnis', 0.3), { answer: 'ok' }])
  const { run } = await runRole(session, request)
  assert.equal(run.costUsd, 0.4)
})

test('LimitError wird mit Rolle weitergereicht, ohne Retry', async () => {
  const { session, requests } = fakeSession([new LimitError('error_max_turns', 0.5)])
  await assert.rejects(runRole(session, request), (error: unknown) => {
    assert.ok(error instanceof LimitError)
    assert.equal(error.role, 'refiner')
    assert.equal(error.reason, 'error_max_turns')
    assert.equal(error.costUsd, 0.5)
    return true
  })
  assert.equal(requests.length, 1)
})

test('implementer läuft im Modus write, code-reviewer im Modus read', async () => {
  const { session, requests } = fakeSession([{ answer: 'a' }, { answer: 'b' }])
  await runRole(session, { ...request, role: 'implementer' })
  await runRole(session, { ...request, role: 'code-reviewer' })
  assert.equal(requests[0]?.mode, 'write')
  assert.equal(requests[1]?.mode, 'read')
})

test('qs läuft im Modus qs mit zusätzlicher Umgebung', async () => {
  const { session, requests } = fakeSession([{ answer: 'a' }])
  await runRole(session, { ...request, role: 'qs', env: { APP_URL: 'http://127.0.0.1:3100' } })
  assert.equal(requests[0]?.mode, 'qs')
  assert.deepEqual(requests[0]?.env, { APP_URL: 'http://127.0.0.1:3100' })
})

test('ohne env kein env-Feld in der Sitzung', async () => {
  const { session, requests } = fakeSession([{ answer: 'a' }])
  await runRole(session, request)
  assert.equal('env' in (requests[0] ?? {}), false)
})
```

Laufen lassen:

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/role.test.ts
```

Erwartet: FAIL, `maxTurns` ist 30 statt 12 (noch `ROLE_LIMITS`).

- [ ] **Step 3: `src/agents/role.ts` umbauen**

Den Block `export const ROLE_LIMITS … }` ersetzen durch:

```ts
/** Sicherheitsgrenze der Tool-Policy, darum nicht in workflow.yaml. */
export const ROLE_MODES: Record<Role, Mode> = {
  refiner: 'read',
  'refinement-reviewer': 'read',
  implementer: 'write',
  'code-reviewer': 'read',
  qs: 'qs',
}
```

In `RoleRequest<T>` die Zeile `instructions: string` ersetzen durch `settings: RoleSettings`.

In `runRole` den Sitzungsaufruf

```ts
      const result = await session({
        cwd: request.cwd,
        instructions: request.instructions,
        prompt: request.prompt,
        schema: outputSchema(request.output),
        ...ROLE_LIMITS[request.role],
        ...(request.env === undefined ? {} : { env: request.env }),
      })
```

ersetzen durch

```ts
      const result = await session({
        cwd: request.cwd,
        instructions: request.settings.instructions,
        prompt: request.prompt,
        schema: outputSchema(request.output),
        mode: ROLE_MODES[request.role],
        maxTurns: request.settings.maxTurns,
        maxBudgetUsd: request.settings.maxBudgetUsd,
        ...(request.env === undefined ? {} : { env: request.env }),
      })
```

`test/role.test.ts` laufen lassen. Erwartet: PASS.

- [ ] **Step 4: Refinement**

`src/steps/refinement.ts`:
- Zeile `import { readFileSync } from 'node:fs'` und die Zeile `const INSTRUCTIONS = readFileSync(…)` löschen.
- Import ergänzen: `import type { RoleConfig } from '../workflow/config.ts'`
- `export type RefinementDeps = { session: RunSession; cwd: string }` → `export type RefinementDeps = { session: RunSession; cwd: string; role: RoleConfig }`
- Im `runRole`-Aufruf `instructions: INSTRUCTIONS,` → `settings: deps.role,`

`test/refinement.test.ts`:
- Import ergänzen: `import { testRole } from './helpers/role-config.ts'`
- Alle vier `createRefinementStep({ session, cwd: '/w' })` → `createRefinementStep({ session, cwd: '/w', role: testRole('refiner') })`
- `assert.match(requests[0]?.instructions ?? '', /Refiner/)` ersetzen durch
  ```ts
  assert.equal(requests[0]?.instructions, 'Anweisungen für refiner')
  assert.equal(requests[0]?.maxTurns, 10)
  ```

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/refinement.test.ts
```

Erwartet: PASS.

- [ ] **Step 5: Refinement-Review**

`src/steps/refinement-review.ts`:
- `readFileSync`-Import, `const INSTRUCTIONS = …` und `export const MAX_REVIEW_ROUNDS = 3` löschen.
- Import ergänzen: `import type { RoundRoleConfig } from '../workflow/config.ts'`
- `RefinementReviewDeps` um `role: RoundRoleConfig` ergänzen:
  ```ts
  export type RefinementReviewDeps = {
    session: RunSession
    cwd: string
    definitionOfReady: string
    productHead: string
    role: RoundRoleConfig
  }
  ```
- `instructions: INSTRUCTIONS,` → `settings: deps.role,`
- Alle drei `MAX_REVIEW_ROUNDS` → `deps.role.maxRounds`

`test/refinement-review.test.ts`:
- `import { MAX_REVIEW_ROUNDS, createRefinementReviewStep } from '../src/steps/refinement-review.ts'` → `import { createRefinementReviewStep } from '../src/steps/refinement-review.ts'`
- Import ergänzen: `import { testRole } from './helpers/role-config.ts'` und darunter `const ROLE = testRole('refinement-reviewer')`
- Im `createRefinementReviewStep({ … })` des Helfers `step` die Zeile `role: ROLE,` ergänzen.
- Alle `MAX_REVIEW_ROUNDS` → `ROLE.maxRounds`
- `assert.match(requests[0]?.instructions ?? '', /Refinement-Reviewer/)` → `assert.equal(requests[0]?.instructions, 'Anweisungen für refinement-reviewer')`

Test laufen lassen (`test/refinement-review.test.ts`). Erwartet: PASS.

- [ ] **Step 6: Implementierung**

`src/steps/implementation.ts`:
- `readFileSync`-Import, `const INSTRUCTIONS = …` und `export const MAX_IMPLEMENTATION_ROUNDS = 3` löschen.
- Import ergänzen: `import type { RoundRoleConfig } from '../workflow/config.ts'`
- Deps:
  ```ts
  export type ImplementationDeps = {
    session: RunSession
    worktrees: Worktrees
    base: string
    productHead: string
    role: RoundRoleConfig
  }
  ```
- `instructions: INSTRUCTIONS,` → `settings: deps.role,`
- Die beiden Aufrufe `failed(ctx.comments, ctx.runId, run, …)` bekommen `deps.role.maxRounds` als ersten Parameter:
  `failed(deps.role.maxRounds, ctx.comments, ctx.runId, run, reason)` und
  `failed(deps.role.maxRounds, ctx.comments, ctx.runId, run, 'Keine Änderung gegenüber dem Produkt.')`
- Funktion `failed` ersetzen durch:
  ```ts
  function failed(maxRounds: number, comments: Comment[], runId: string, run: RunRecord, reason: string): Outcome {
    const round = countFactoryComments(comments, 'failed', ROLE) + 1
    if (round >= maxRounds) {
      const text =
        `Nach ${maxRounds} Implementierungsrunden nicht grün:\n\n${reason}\n\n` +
        'Zum Fortsetzen ein anderes Status-Label setzen.'
      return { status: 'eskaliert', comments: [withMarker({ kind: 'escalated', role: ROLE, run: runId }, text)], runs: [run] }
    }
    const text = `Implementierungsrunde ${round} von ${maxRounds} nicht grün:\n\n${reason}`
    return { status: 'implementierung', comments: [withMarker({ kind: 'failed', role: ROLE, run: runId }, text)], runs: [run] }
  }
  ```

`test/implementation.test.ts`:
- `import { MAX_IMPLEMENTATION_ROUNDS, createImplementationStep } …` → `import { createImplementationStep } …`
- `import { testRole } from './helpers/role-config.ts'` und `const ROLE = testRole('implementer')`
- Im `createImplementationStep({ … })` des Helfers `role: ROLE,` ergänzen.
- Alle `MAX_IMPLEMENTATION_ROUNDS` → `ROLE.maxRounds`
- `assert.match(requests[0]?.instructions ?? '', /Implementierer/)` → `assert.equal(requests[0]?.instructions, 'Anweisungen für implementer')`

Test laufen lassen. Erwartet: PASS.

- [ ] **Step 7: Code-Review**

`src/steps/code-review.ts`:
- `readFileSync`-Import, `const INSTRUCTIONS = …` und `export const MAX_CODE_REVIEW_ROUNDS = 3` löschen.
- Import ergänzen: `import type { RoundRoleConfig } from '../workflow/config.ts'`
- In `CodeReviewDeps` die Zeile `role: RoundRoleConfig` ergänzen.
- `instructions: INSTRUCTIONS,` → `settings: deps.role,`
- Alle drei `MAX_CODE_REVIEW_ROUNDS` → `deps.role.maxRounds`

`test/code-review.test.ts`:
- `import { MAX_CODE_REVIEW_ROUNDS, createCodeReviewStep } …` → `import { createCodeReviewStep } …`
- `import { testRole } from './helpers/role-config.ts'` und `const ROLE = testRole('code-reviewer')`
- Im `createCodeReviewStep({ … })` des Helfers `role: ROLE,` ergänzen.
- Alle `MAX_CODE_REVIEW_ROUNDS` → `ROLE.maxRounds`

Test laufen lassen. Erwartet: PASS.

- [ ] **Step 8: QS**

`src/steps/qs.ts`:
- `readFileSync`-Import, `const INSTRUCTIONS = …` und `export const MAX_QS_ROUNDS = 3` löschen.
- Import ergänzen: `import type { RoundRoleConfig } from '../workflow/config.ts'`
- In `QsDeps` die Zeile `role: RoundRoleConfig` ergänzen.
- `instructions: INSTRUCTIONS,` → `settings: deps.role,`
- Alle vier `MAX_QS_ROUNDS` (Zeilen 174–185, innerhalb von `createQsStep`) → `deps.role.maxRounds`

`test/qs.test.ts`:
- `import { MAX_QS_ROUNDS, closeDoneStep, createQsStep } …` → `import { closeDoneStep, createQsStep } …`
- `import { testRole } from './helpers/role-config.ts'` und `const ROLE = testRole('qs')`
- Im `createQsStep({ … })` des Helfers `role: ROLE,` ergänzen.
- Alle `MAX_QS_ROUNDS` → `ROLE.maxRounds`

Test laufen lassen. Erwartet: PASS.

- [ ] **Step 9: Reste suchen**

```powershell
Get-ChildItem -Recurse src, test -Filter *.ts | Select-String -Pattern 'ROLE_LIMITS|MAX_(REVIEW|IMPLEMENTATION|CODE_REVIEW|QS)_ROUNDS|prompts/.*\.md'
```

Erwartet: kein Treffer außer in `test/helpers/role-config.ts` (`promptPath`). `src/main.ts` übergibt noch kein `role`; das behebt Task 6. Bis dahin meldet `npm run typecheck` genau diese Stellen in `src/main.ts`.

- [ ] **Step 10: Alle Tests, Commit**

```powershell
npm test
git add src/agents/role.ts src/steps test/role.test.ts test/helpers/role-config.ts test/refinement.test.ts test/refinement-review.test.ts test/implementation.test.ts test/code-review.test.ts test/qs.test.ts
git commit -m "Software-Factory: Rollen und Schritte lesen Limits, Runden und Prompt aus der Konfiguration"
```

Erwartet: alle Tests grün.

---

### Task 4: Status-Rollen-Zuordnung und `nextStatuses`

**Files:**
- Create: `src/workflow/status-role.ts`
- Modify: `src/lifecycle.ts`
- Test: `test/workflow-status-role.test.ts`, `test/lifecycle.test.ts`

- [ ] **Step 1: Failing Tests**

`test/workflow-status-role.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Role } from '../src/agents/role.ts'
import type { StepHandler } from '../src/steps/types.ts'
import { ROLES } from '../src/workflow/config.ts'
import { STATUS_ROLE, agentHandlers } from '../src/workflow/status-role.ts'

test('jede Rolle arbeitet an mindestens einem Status', () => {
  const used = new Set(Object.values(STATUS_ROLE))
  for (const role of ROLES) assert.ok(used.has(role), role)
})

test('agentHandlers: jeder Agent-Status bekommt den Schritt seiner Rolle', () => {
  const steps = Object.fromEntries(
    ROLES.map((role) => [role, (async () => ({ status: 'eskaliert', comments: [], runs: [] })) as StepHandler]),
  ) as Record<Role, StepHandler>
  const handlers = agentHandlers(steps)
  assert.equal(handlers.neu, steps.refiner)
  assert.equal(handlers.refinement, steps.refiner)
  assert.equal(handlers['ready-for-dev'], steps.implementer)
  assert.equal(handlers.qs, steps.qs)
  assert.equal(handlers.merged, undefined)
  assert.deepEqual(Object.keys(handlers).sort(), Object.keys(STATUS_ROLE).sort())
})
```

In `test/lifecycle.test.ts` den Import um `nextStatuses` ergänzen und anhängen:

```ts
test('nextStatuses liefert die erlaubten Folgestatus', () => {
  assert.deepEqual(nextStatuses('qs-blockiert'), ['qs'])
  assert.deepEqual(nextStatuses('erledigt'), [])
})
```

Beide laufen lassen. Erwartet: FAIL (Modul fehlt, `nextStatuses` fehlt).

- [ ] **Step 2: Implementieren**

In `src/lifecycle.ts` nach `isStatus` einfügen:

```ts
export function nextStatuses(status: Status): readonly Status[] {
  return NEXT[status]
}
```

`src/workflow/status-role.ts`:

```ts
import type { Role } from '../agents/role.ts'
import type { Status } from '../lifecycle.ts'
import type { StepHandler } from '../steps/types.ts'

/** Wer an welchem Status arbeitet. `main.ts` und der Graph nutzen dieselbe Tabelle. */
export const STATUS_ROLE: Partial<Record<Status, Role>> = {
  neu: 'refiner',
  refinement: 'refiner',
  'refinement-review': 'refinement-reviewer',
  'ready-for-dev': 'implementer',
  implementierung: 'implementer',
  'code-review': 'code-reviewer',
  qs: 'qs',
}

export function agentHandlers(steps: Record<Role, StepHandler>): Partial<Record<Status, StepHandler>> {
  const handlers: Partial<Record<Status, StepHandler>> = {}
  for (const [status, role] of Object.entries(STATUS_ROLE) as [Status, Role][]) handlers[status] = steps[role]
  return handlers
}
```

- [ ] **Step 3: Tests grün, Commit**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/workflow-status-role.test.ts test/lifecycle.test.ts
git add src/lifecycle.ts src/workflow/status-role.ts test/workflow-status-role.test.ts test/lifecycle.test.ts
git commit -m "Software-Factory: Status-Rollen-Zuordnung und nextStatuses"
```

---

### Task 5: Graphmodell

**Files:**
- Create: `src/workflow/graph.ts`
- Test: `test/workflow-graph.test.ts`

- [ ] **Step 1: Failing Test**

`test/workflow-graph.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { STATUSES, nextStatuses } from '../src/lifecycle.ts'
import { loadWorkflowConfig } from '../src/workflow/config.ts'
import { PREVIEW_LINES, buildGraph } from '../src/workflow/graph.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function config() {
  const result = loadWorkflowConfig(ROOT, {})
  assert.ok(result.ok)
  return result.config
}

test('jeder Status ist genau ein Knoten, jeder Übergang genau eine Kante', () => {
  const graph = buildGraph(config())
  assert.deepEqual(graph.nodes.map((n) => n.id), [...STATUSES])
  const expected = STATUSES.flatMap((from) => nextStatuses(from).map((to) => `${from}>${to}`))
  assert.deepEqual(graph.edges.map((e) => `${e.from}>${e.to}`), expected)
})

test('Knotentypen', () => {
  const kind = Object.fromEntries(buildGraph(null).nodes.map((n) => [n.id, n.kind]))
  assert.equal(kind.neu, 'agent')
  assert.equal(kind.qs, 'agent')
  assert.equal(kind['wartet-auf-antwort'], 'mensch')
  assert.equal(kind.merged, 'system')
  assert.equal(kind.deployed, 'system')
  assert.equal(kind['qs-blockiert'], 'system')
  assert.equal(kind.erledigt, 'ende')
  assert.equal(kind.eskaliert, 'ende')
})

test('Agent-Knoten tragen die Parameter ihrer Rolle, ohne den vollen Prompt', () => {
  const qs = buildGraph(config()).nodes.find((n) => n.id === 'qs')
  assert.equal(qs?.role, 'qs')
  assert.equal(qs?.params?.maxRounds, 3)
  assert.equal(qs?.params?.maxTurns, 80)
  assert.equal(qs?.params?.promptPath, 'src/agents/prompts/qs.md')
  assert.ok((qs?.params?.promptPreview.split('\n').length ?? 99) <= PREVIEW_LINES)
  assert.equal('instructions' in (qs?.params ?? {}), false)
  for (const node of buildGraph(config()).nodes) assert.equal(node.params !== undefined, node.kind === 'agent', node.id)
})

test('ohne Konfiguration: Rolle ja, Parameter nein', () => {
  const neu = buildGraph(null).nodes.find((n) => n.id === 'neu')
  assert.equal(neu?.role, 'refiner')
  assert.equal(neu?.params, undefined)
})

test('Schleifen- und Eskalationskanten', () => {
  const edge = (from: string, to: string) => buildGraph(null).edges.find((e) => e.from === from && e.to === to)
  assert.deepEqual(edge('code-review', 'implementierung'), { from: 'code-review', to: 'implementierung', loop: true, escalation: false })
  assert.equal(edge('implementierung', 'code-review')?.loop, false)
  assert.equal(edge('wartet-auf-antwort', 'refinement')?.loop, true)
  assert.deepEqual(edge('qs', 'eskaliert'), { from: 'qs', to: 'eskaliert', loop: false, escalation: true })
})
```

Laufen lassen. Erwartet: FAIL, Modul fehlt.

- [ ] **Step 2: `src/workflow/graph.ts`**

```ts
import type { Role } from '../agents/role.ts'
import { STATUSES, nextStatuses, type Status } from '../lifecycle.ts'
import type { RoleConfig, WorkflowConfig } from './config.ts'
import { STATUS_ROLE } from './status-role.ts'

export type NodeKind = 'agent' | 'mensch' | 'system' | 'ende'

export type NodeParams = Omit<RoleConfig, 'instructions'> & { maxRounds?: number; promptPreview: string }

export type GraphNode = { id: Status; kind: NodeKind; role?: Role; params?: NodeParams }

export type GraphEdge = { from: Status; to: Status; loop: boolean; escalation: boolean }

export type WorkflowGraph = { nodes: GraphNode[]; edges: GraphEdge[] }

export const PREVIEW_LINES = 20

const OTHER_KINDS: Partial<Record<Status, NodeKind>> = {
  'wartet-auf-antwort': 'mensch',
  merged: 'system',
  deployed: 'system',
  'qs-blockiert': 'system',
  erledigt: 'ende',
  eskaliert: 'ende',
}

export function paramsOf(config: RoleConfig & { maxRounds?: number }): NodeParams {
  const { instructions, ...rest } = config
  return { ...rest, promptPreview: instructions.split(/\r?\n/).slice(0, PREVIEW_LINES).join('\n') }
}

/** `config: null`, wenn workflow.yaml ungültig ist: Struktur ohne Parameter. */
export function buildGraph(config: WorkflowConfig | null): WorkflowGraph {
  const nodes = STATUSES.map((id): GraphNode => {
    const role = STATUS_ROLE[id]
    if (role === undefined) return { id, kind: OTHER_KINDS[id] ?? 'system' }
    return config === null ? { id, kind: 'agent', role } : { id, kind: 'agent', role, params: paramsOf(config[role]) }
  })
  const position = (status: Status) => STATUSES.indexOf(status)
  const edges = STATUSES.flatMap((from) =>
    nextStatuses(from).map((to) => ({
      from,
      to,
      // Zurück in einen früheren Status. eskaliert steht zuletzt, ist also nie eine Schleife.
      loop: position(to) < position(from),
      escalation: to === 'eskaliert',
    })),
  )
  return { nodes, edges }
}
```

- [ ] **Step 3: Grün, Commit**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/workflow-graph.test.ts
git add src/workflow/graph.ts test/workflow-graph.test.ts
git commit -m "Software-Factory: Graphmodell des Workflows"
```

---

### Task 6: `main.ts` und Backend-Vorbereitung je Rolle

**Files:**
- Modify: `src/agents/backend.ts`, `test/backend.test.ts`
- Modify: `src/main.ts`

- [ ] **Step 1: `test/backend.test.ts` auf `prepareBackend` umschreiben (scheitert)**

Ganze Datei ersetzen:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { prepareBackend } from '../src/agents/backend.ts'

const ROOT = join('projekt', 'fabrik')

test('openrouter: Umgebung zeigt auf OpenRouter, Login und Geheimnisse sind ausgesperrt', () => {
  const prepared = prepareBackend(
    'openrouter',
    { OPENROUTER_API_KEY: 'sk-or-1', PATH: 'x', ANTHROPIC_API_KEY: 'a', GITHUB_TOKEN: 'g' },
    ROOT,
  )
  assert.ok(!('error' in prepared))
  assert.equal(prepared.configDir, join(ROOT, '.claude-factory'))
  assert.deepEqual(prepared.sessionEnv, {
    PATH: 'x',
    ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
    ANTHROPIC_AUTH_TOKEN: 'sk-or-1',
    ANTHROPIC_API_KEY: '',
    CLAUDE_CONFIG_DIR: join(ROOT, '.claude-factory'),
  })
})

test('openrouter ohne Key: Fehler', () => {
  assert.deepEqual(prepareBackend('openrouter', { OPENROUTER_API_KEY: ' ' }, ROOT), {
    error: 'OPENROUTER_API_KEY fehlt. Mindestens eine Rolle läuft über OpenRouter (workflow.yaml, FACTORY_BACKEND).',
  })
})

test('claude-login: Umgebung ohne Geheimnisse, kein eigenes Konfigurationsverzeichnis', () => {
  const prepared = prepareBackend('claude-login', { FACTORY_BACKEND: 'claude-login', GITHUB_TOKEN: 'g', PATH: 'x' }, ROOT)
  assert.ok(!('error' in prepared))
  assert.deepEqual(prepared.sessionEnv, { FACTORY_BACKEND: 'claude-login', PATH: 'x' })
  assert.equal(prepared.configDir, undefined)
})

test('claude-login reicht einen ANTHROPIC_API_KEY durch', () => {
  const prepared = prepareBackend('claude-login', { ANTHROPIC_API_KEY: 'sk-ant', PATH: 'x' }, ROOT)
  assert.ok(!('error' in prepared))
  assert.equal(prepared.sessionEnv.ANTHROPIC_API_KEY, 'sk-ant')
})
```

Laufen lassen. Erwartet: FAIL, `prepareBackend` ist kein Export.

Hinweis: Der letzte Test setzt voraus, dass `withoutSecrets` `ANTHROPIC_API_KEY` entfernt und `prepareBackend` ihn danach wieder setzt, wie es `chooseBackend` heute tut. Scheitert er aus anderem Grund, `src/command.ts` lesen, bevor man den Test ändert.

- [ ] **Step 2: `src/agents/backend.ts` umbauen**

Typ `BackendChoice` und Funktion `chooseBackend` samt Doc-Kommentar ersetzen durch:

```ts
export type BackendEnvironment = {
  /** Umgebung der Sitzung, immer ohne Geheimnisse */
  sessionEnv: Env
  /** Eigenes Claude-Code-Verzeichnis, muss vor der Sitzung existieren */
  configDir?: string
}

/**
 * Bei `openrouter` sieht die Sitzung den Claude-Code-Login nicht: eigenes, leeres
 * Konfigurationsverzeichnis und leerer ANTHROPIC_API_KEY. Stimmt der Token nicht,
 * scheitert sie, statt auf den Login auszuweichen. Den GitHub-Token bekommt sie nie.
 * Modell und Backend je Rolle bestimmt `src/workflow/config.ts`.
 */
export function prepareBackend(backend: Backend, env: Env, root: string): BackendEnvironment | { error: string } {
  if (backend === 'claude-login') {
    const apiKey = setting(env, 'ANTHROPIC_API_KEY')
    return { sessionEnv: { ...withoutSecrets(env), ...(apiKey === undefined ? {} : { ANTHROPIC_API_KEY: apiKey }) } }
  }

  const key = setting(env, 'OPENROUTER_API_KEY')
  if (key === undefined) {
    return { error: 'OPENROUTER_API_KEY fehlt. Mindestens eine Rolle läuft über OpenRouter (workflow.yaml, FACTORY_BACKEND).' }
  }
  const configDir = join(root, '.claude-factory')
  return {
    configDir,
    sessionEnv: {
      ...withoutSecrets(env),
      ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
      ANTHROPIC_AUTH_TOKEN: key,
      ANTHROPIC_API_KEY: '',
      CLAUDE_CONFIG_DIR: configDir,
    },
  }
}
```

`test/backend.test.ts` laufen lassen. Erwartet: PASS.

- [ ] **Step 3: `src/main.ts` umbauen**

Imports: `import { chooseBackend } from './agents/backend.ts'` ersetzen durch

```ts
import { prepareBackend, type Backend, type BackendEnvironment } from './agents/backend.ts'
import type { Role } from './agents/role.ts'
import type { RunSession } from './agents/types.ts'
```

und ergänzen:

```ts
import { ROLES, loadWorkflowConfig } from './workflow/config.ts'
import { agentHandlers } from './workflow/status-role.ts'
```

Den Block ab `const choice = chooseBackend(process.env, ROOT)` bis einschließlich
`if (choice.configDir !== undefined) await mkdir(choice.configDir, { recursive: true })` ersetzen durch:

```ts
  // Vor Lock und Sitzungen: Eine ungültige Konfiguration kostet nichts und ändert kein Issue.
  const workflow = loadWorkflowConfig(ROOT, process.env)
  if (!workflow.ok) {
    log(`workflow.yaml ist ungültig:\n${workflow.errors.map((e) => `  ${e}`).join('\n')}`)
    return 2
  }
  const config = workflow.config
  const backends = new Map<Backend, BackendEnvironment>()
  for (const role of ROLES) {
    const { backend } = config[role]
    if (backends.has(backend)) continue
    const prepared = prepareBackend(backend, process.env, ROOT)
    if ('error' in prepared) {
      log(prepared.error)
      return 2
    }
    if (prepared.configDir !== undefined) await mkdir(prepared.configDir, { recursive: true })
    backends.set(backend, prepared)
  }
```

Im `try`-Block die Zeilen von `const session = agentSdkSession({ model: choice.model, log, env: choice.sessionEnv })`
bis einschließlich der `log(`Tick für …`)`-Zeile ersetzen durch:

```ts
    // Eine Session je Paar aus Backend und Modell, Rollen mit gleichem Paar teilen sie.
    const sessions = new Map<string, RunSession>()
    const sessionFor = (role: Role): RunSession => {
      const { backend, model } = config[role]
      const key = `${backend}|${model}`
      let session = sessions.get(key)
      if (session === undefined) {
        session = agentSdkSession({ model, log, env: backends.get(backend)?.sessionEnv ?? {} })
        sessions.set(key, session)
      }
      return session
    }
    const worktrees = gitWorktrees({
      productDir,
      root: join(ROOT, 'work', 'worktrees'),
      base,
      env: gitAuthEnv(token),
    })
    const deployer = localDeployer({ productDir, root: join(ROOT, 'work', 'deploy'), port: appPort })
    const definitionOfReady = readFileSync(join(ROOT, 'definition-of-ready.md'), 'utf8')
    const steps = {
      refiner: createRefinementStep({ session: sessionFor('refiner'), cwd: productDir, role: config.refiner }),
      'refinement-reviewer': createRefinementReviewStep({
        session: sessionFor('refinement-reviewer'),
        cwd: productDir,
        definitionOfReady,
        productHead,
        role: config['refinement-reviewer'],
      }),
      implementer: createImplementationStep({
        session: sessionFor('implementer'),
        worktrees,
        base,
        productHead,
        role: config.implementer,
      }),
      'code-reviewer': createCodeReviewStep({
        session: sessionFor('code-reviewer'),
        worktrees,
        base,
        merge: (head, title) => mergeByHead(api, head, title),
        role: config['code-reviewer'],
      }),
      qs: createQsStep({
        session: sessionFor('qs'),
        worktrees,
        e2e: e2eTools(join(ROOT, 'product-template')),
        deployer,
        base,
        productHead,
        publish: (pr) => publishAndMerge(api, pr),
        openIssues: () => api.listOpenIssues(),
        role: config.qs,
      }),
    }

    const models = [...new Set(ROLES.map((r) => `${config[r].model} über ${config[r].backend}`))].join(', ')
    log(`Tick für ${repo} mit ${models}, Budget ${budget} $, App unter ${deployer.url}.`)
```

Das `handlers`-Objekt im `runTick`-Aufruf ersetzen durch:

```ts
      handlers: {
        ...agentHandlers(steps),
        'wartet-auf-antwort': waitingStep,
        merged: createDeployStep({ deployer, productHead }),
        deployed: createDeployedStep(deployer),
        'qs-blockiert': createQsBlockedStep({ openIssues: () => api.listOpenIssues() }),
        erledigt: closeDoneStep,
      },
```

Die alten Zeilen `const refinement = …` und `const implementation = …` entfallen (jetzt in `steps`).

- [ ] **Step 4: Typprüfung, Tests**

```powershell
npm run typecheck; npm test
```

Erwartet: `tsc` ohne Fehler, alle Tests grün.

- [ ] **Step 5: Fehlstart prüfen**

```powershell
Copy-Item workflow.yaml workflow.yaml.bak
[IO.File]::WriteAllText("$PWD\workflow.yaml", ((Get-Content workflow.yaml -Raw -Encoding utf8) -replace 'maxTurns: 80', 'maxTurns: 0'))
npm run tick; "Exit: $LASTEXITCODE"
Move-Item -Force workflow.yaml.bak workflow.yaml
```

Erwartet: Ausgabe enthält `workflow.yaml ist ungültig:` und `roles.qs.maxTurns: muss ganze Zahl ≥ 1 sein`, `Exit: 2`. Ohne `.env` mit `FACTORY_REPO`/`GITHUB_TOKEN` meldet der Tick vorher deren Fehlen ebenfalls mit Exit 2. Dann für den Lauf `$env:FACTORY_REPO='x/y'; $env:GITHUB_TOKEN='dummy'` setzen; die Konfigurationsprüfung kommt vor jedem GitHub-Zugriff.

- [ ] **Step 6: Commit**

```powershell
git add src/agents/backend.ts test/backend.test.ts src/main.ts
git commit -m "Software-Factory: Tick lädt workflow.yaml, Session je Backend und Modell"
```

---

### Task 7: UI-Server

**Files:**
- Create: `src/ui/server.ts`, `src/ui/main.ts`
- Create: `src/ui/index.html` (Platzhalter in diesem Task, Inhalt in Task 8)
- Modify: `package.json` (Script `ui`)
- Test: `test/ui-server.test.ts`

- [ ] **Step 1: Failing Test**

`test/ui-server.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createUiServer } from '../src/ui/server.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

async function serve(root: string) {
  const server = createUiServer({ root, env: {} })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
  const { port } = server.address() as AddressInfo
  return {
    url: (path: string) => `http://127.0.0.1:${port}${path}`,
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
}

test('GET /api/workflow mit gültiger Datei: Graph und Parameter, kein voller Prompt', async () => {
  const ui = await serve(ROOT)
  try {
    const response = await fetch(ui.url('/api/workflow'))
    assert.equal(response.status, 200)
    const body = (await response.json()) as any
    assert.deepEqual(body.errors, [])
    assert.equal(body.graph.nodes.length, 13)
    assert.equal(body.config.qs.maxRounds, 3)
    assert.equal('instructions' in body.config.qs, false)
  } finally {
    await ui.close()
  }
})

test('GET /api/workflow mit ungültiger Datei: Graph ohne Parameter und Fehler', async () => {
  const root = mkdtempSync(join(tmpdir(), 'workflow-ui-'))
  writeFileSync(join(root, 'workflow.yaml'), 'roles: {}\n')
  const ui = await serve(root)
  try {
    const body = (await (await fetch(ui.url('/api/workflow'))).json()) as any
    assert.equal(body.config, null)
    assert.ok(body.errors.length > 0)
    assert.equal(body.graph.nodes.length, 13)
    assert.equal(body.graph.nodes.some((n: any) => n.params !== undefined), false)
  } finally {
    await ui.close()
  }
})

test('Seite, Mermaid, 404 und 405', async () => {
  const ui = await serve(ROOT)
  try {
    const page = await fetch(ui.url('/'))
    assert.equal(page.status, 200)
    assert.match(await page.text(), /Workflow der Fabrik/)
    const mermaid = await fetch(ui.url('/vendor/mermaid.js'))
    assert.equal(mermaid.status, 200)
    assert.match(mermaid.headers.get('content-type') ?? '', /javascript/)
    await mermaid.arrayBuffer()
    assert.equal((await fetch(ui.url('/gibtsnicht'))).status, 404)
    assert.equal((await fetch(ui.url('/api/workflow'), { method: 'POST' })).status, 405)
  } finally {
    await ui.close()
  }
})
```

Laufen lassen. Erwartet: FAIL, Modul fehlt.

- [ ] **Step 2: Platzhalter-Seite**

`src/ui/index.html` (Task 8 ersetzt den Inhalt):

```html
<!doctype html>
<html lang="de"><head><meta charset="utf-8"><title>Workflow der Fabrik</title></head><body></body></html>
```

- [ ] **Step 3: `src/ui/server.ts`**

```ts
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { fileURLToPath } from 'node:url'
import { ROLES, loadWorkflowConfig } from '../workflow/config.ts'
import { buildGraph, paramsOf, type NodeParams, type WorkflowGraph } from '../workflow/graph.ts'

type Env = Record<string, string | undefined>

const PAGE = fileURLToPath(new URL('./index.html', import.meta.url))
// Direkt aus node_modules der Fabrik: Die Seite lädt nichts aus dem Netz.
const MERMAID = fileURLToPath(new URL('../../node_modules/mermaid/dist/mermaid.min.js', import.meta.url))

export type WorkflowView = {
  graph: WorkflowGraph
  config: Record<string, NodeParams> | null
  errors: string[]
}

/** Liest workflow.yaml bei jedem Aufruf neu. */
export function workflowView(root: string, env: Env): WorkflowView {
  const result = loadWorkflowConfig(root, env)
  if (!result.ok) return { graph: buildGraph(null), config: null, errors: result.errors }
  const config = Object.fromEntries(ROLES.map((role) => [role, paramsOf(result.config[role])]))
  return { graph: buildGraph(result.config), config, errors: [] }
}

export function createUiServer(options: { root: string; env: Env }): Server {
  return createServer((request, response) => {
    const send = (status: number, type: string, body: string | Buffer) => {
      response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
      response.end(body)
    }
    const routes: Record<string, () => void> = {
      '/': () => send(200, 'text/html; charset=utf-8', readFileSync(PAGE)),
      '/api/workflow': () =>
        send(200, 'application/json; charset=utf-8', JSON.stringify(workflowView(options.root, options.env))),
      '/vendor/mermaid.js': () => send(200, 'text/javascript; charset=utf-8', readFileSync(MERMAID)),
    }
    const route = routes[new URL(request.url ?? '/', 'http://localhost').pathname]
    if (route === undefined) return send(404, 'text/plain; charset=utf-8', 'Nicht gefunden')
    if (request.method !== 'GET') return send(405, 'text/plain; charset=utf-8', 'Nur GET')
    try {
      route()
    } catch (error) {
      send(500, 'text/plain; charset=utf-8', String(error))
    }
  })
}
```

- [ ] **Step 4: `src/ui/main.ts`**

```ts
import { fileURLToPath } from 'node:url'
import { createUiServer } from './server.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const port = Number(process.env.FACTORY_UI_PORT?.trim() || '4310')
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('FACTORY_UI_PORT muss eine ganze Zahl zwischen 1024 und 65535 sein.')
  process.exit(2)
}
createUiServer({ root: ROOT, env: process.env }).listen(port, '127.0.0.1', () => {
  console.log(`Workflow-Ansicht: http://127.0.0.1:${port}/`)
})
```

- [ ] **Step 5: Script in `package.json`**

Unter `scripts` nach `tick` ergänzen:

```json
    "ui": "node --experimental-strip-types --disable-warning=ExperimentalWarning --env-file-if-exists=.env src/ui/main.ts",
```

- [ ] **Step 6: Grün, Typprüfung, Commit**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/ui-server.test.ts
npm run typecheck
git add src/ui package.json test/ui-server.test.ts
git commit -m "Software-Factory: lokaler Server der Workflow-Ansicht"
```

Erwartet: 3 Tests PASS. Scheitert nur `/vendor/mermaid.js` mit 500, liegt die Datei in mermaid 11.4.1 woanders: `Get-ChildItem node_modules/mermaid/dist -Filter *.min.js` und den Pfad in `MERMAID` anpassen.

---

### Task 8: Seite mit Graph und Detailpanel

**Files:**
- Modify: `src/ui/index.html`

- [ ] **Step 1: Seite schreiben**

`src/ui/index.html` ganz ersetzen:

```html
<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Workflow der Fabrik</title>
<style>
  body { margin: 0; font: 14px/1.4 system-ui, sans-serif; color: #1f2328; background: #ffffff; }
  header { display: flex; gap: 16px; align-items: center; padding: 12px 16px; border-bottom: 1px solid #d0d7de; }
  h1 { font-size: 16px; margin: 0; flex: 1; }
  #errors { display: none; background: #ffebe9; color: #82071e; padding: 8px 16px; border-bottom: 1px solid #ff8182; white-space: pre-wrap; }
  main { display: flex; min-height: calc(100vh - 50px); }
  #graph { flex: 1; padding: 16px; overflow: auto; }
  #panel { width: 380px; border-left: 1px solid #d0d7de; padding: 16px; overflow: auto; }
  #panel h2 { font-size: 15px; margin: 0 0 12px; }
  #panel h3 { font-size: 13px; margin: 16px 0 6px; }
  #panel dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 0; }
  #panel dt { color: #59636e; }
  #panel dd { margin: 0; word-break: break-word; }
  #panel pre { background: #f6f8fa; padding: 8px; white-space: pre-wrap; font-size: 12px; margin: 0; }
  #graph .node.agent { cursor: pointer; }
</style>
</head>
<body>
<header>
  <h1>Workflow der Fabrik</h1>
  <label><input type="checkbox" id="escalation"> Eskalationskanten</label>
  <button id="reload">Neu laden</button>
</header>
<div id="errors"></div>
<main>
  <div id="graph"></div>
  <aside id="panel"><p>Agent-Knoten anklicken für die Parameter der Rolle.</p></aside>
</main>
<script src="/vendor/mermaid.js"></script>
<script>
  // securityLevel loose: sonst ruft Mermaid die click-Callbacks nicht auf.
  mermaid.initialize({ startOnLoad: false, securityLevel: 'loose', flowchart: { curve: 'basis' } })

  const SHAPE = { agent: ['[', ']'], mensch: ['([', '])'], system: ['[[', ']]'], ende: ['((', '))'] }
  const SOURCE = {
    role: 'Rolle in workflow.yaml',
    env: 'FACTORY_MODEL',
    defaults: 'defaults in workflow.yaml',
    backend: 'Default des Backends',
  }
  let data = null
  let renders = 0

  const escapeHtml = (value) =>
    String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

  function mermaidText(graph, showEscalation) {
    // Mermaid-IDs ohne Bindestriche: n0, n1, … in der Reihenfolge der Knoten
    const ids = new Map(graph.nodes.map((node, i) => [node.id, 'n' + i]))
    const lines = ['flowchart TB']
    for (const node of graph.nodes) {
      const id = ids.get(node.id)
      const [open, close] = SHAPE[node.kind]
      const label = node.role ? `${node.id}<br/><small>${node.role}</small>` : node.id
      lines.push(`  ${id}${open}"${label}"${close}`, `  class ${id} ${node.kind}`)
      if (node.kind === 'agent') lines.push(`  click ${id} showNode`)
    }
    for (const edge of graph.edges) {
      if (edge.escalation && !showEscalation) continue
      lines.push(`  ${ids.get(edge.from)} ${edge.loop ? '-.->' : '-->'} ${ids.get(edge.to)}`)
    }
    lines.push(
      '  classDef agent fill:#ddf4ff,stroke:#0969da',
      '  classDef mensch fill:#fff8c5,stroke:#9a6700',
      '  classDef system fill:#f6f8fa,stroke:#59636e',
      '  classDef ende fill:#ffffff,stroke:#1f2328',
    )
    return lines.join('\n')
  }

  window.showNode = (mermaidId) => {
    const node = data.graph.nodes[Number(String(mermaidId).slice(1))]
    const panel = document.getElementById('panel')
    if (!node.params) {
      panel.innerHTML = `<h2>${escapeHtml(node.id)}</h2><p>Rolle ${escapeHtml(node.role)}. Keine Parameter: workflow.yaml ist ungültig.</p>`
      return
    }
    const p = node.params
    const rows = [
      ['Rolle', node.role],
      ['Modell', p.model],
      ['Backend', p.backend],
      ['Modell aus', SOURCE[p.modelSource]],
      ['maxTurns', p.maxTurns],
      ['maxBudgetUsd', `${p.maxBudgetUsd} $`],
      ['maxRounds', p.maxRounds ?? '–'],
      ['Prompt', p.promptPath],
    ]
    panel.innerHTML =
      `<h2>${escapeHtml(node.id)}</h2>` +
      `<dl>${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>` +
      `<h3>Prompt, erste Zeilen</h3><pre>${escapeHtml(p.promptPreview)}</pre>`
  }

  async function render() {
    const target = document.getElementById('graph')
    const text = mermaidText(data.graph, document.getElementById('escalation').checked)
    const { svg, bindFunctions } = await mermaid.render('workflow' + ++renders, text)
    target.innerHTML = svg
    if (bindFunctions) bindFunctions(target)
  }

  async function load() {
    const errors = document.getElementById('errors')
    try {
      const response = await fetch('/api/workflow', { cache: 'no-store' })
      data = await response.json()
      errors.textContent = data.errors.length ? 'workflow.yaml ist ungültig:\n' + data.errors.join('\n') : ''
      errors.style.display = data.errors.length ? 'block' : 'none'
      await render()
    } catch (error) {
      errors.textContent = 'Workflow nicht ladbar: ' + error
      errors.style.display = 'block'
    }
  }

  document.getElementById('reload').addEventListener('click', load)
  document.getElementById('escalation').addEventListener('change', () => data && render())
  load()
</script>
</body>
</html>
```

- [ ] **Step 2: Server-Test erneut**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/ui-server.test.ts
```

Erwartet: PASS.

- [ ] **Step 3: Im Browser prüfen**

```powershell
npm run ui
```

`http://127.0.0.1:4310/` öffnen und prüfen:
1. 13 Knoten, Agent-Knoten blau, `wartet-auf-antwort` gelb, `erledigt`/`eskaliert` rund.
2. Rückwärtskanten gestrichelt (z. B. `code-review → implementierung`).
3. Schalter „Eskalationskanten“ blendet die Kanten nach `eskaliert` ein und aus.
4. Klick auf `qs` zeigt Modell, Backend, `Modell aus: defaults in workflow.yaml`, maxTurns 80, maxBudgetUsd 3 $, maxRounds 3, Prompt-Pfad und Prompt-Auszug.
5. In `workflow.yaml` `maxTurns: 80` auf `0` setzen, „Neu laden“: roter Balken mit `roles.qs.maxTurns: …`, Graph ohne Parameter. Danach Änderung zurücknehmen (`git checkout workflow.yaml`).
6. Browser-Konsole ohne Fehler.

Server mit Strg+C beenden.

- [ ] **Step 4: Commit**

```powershell
git add src/ui/index.html
git commit -m "Software-Factory: Workflow-Ansicht mit Mermaid-Graph und Detailpanel"
```

---

### Task 9: Doku

**Files:**
- Modify: `README.md` (nach dem Abschnitt `## Benutzung`, vor `## Tests`)
- Modify: `docs/specs/2026-11-27-ai-software-factory-design.md` („Nicht im Umfang“)
- Modify: `docs/specs/2026-12-04-workflow-graph-design.md` (Abweichungen)

- [ ] **Step 1: README-Abschnitt**

Vor `## Tests` einfügen:

````markdown
## Workflow konfigurieren und anzeigen

Die Parameter jeder Rolle stehen in `workflow.yaml`: Modell, Backend, `maxTurns`,
`maxBudgetUsd`, Rundenlimit (`maxRounds`) und Prompt-Datei. Ist die Datei ungültig,
bricht `npm run tick` vor jedem Agentenlauf mit Exit-Code 2 ab und nennt die Fehler.

Vorrang für Modell und Backend: Angabe der Rolle, dann `FACTORY_MODEL`/`FACTORY_BACKEND`,
dann `defaults`. Modellnamen hängen am Backend (`anthropic/claude-opus-5` über OpenRouter,
`claude-opus-5` über den Login). Ein Modell aus `defaults` oder `FACTORY_MODEL` gilt darum
nur für Rollen mit dem passenden Backend, sonst das Default-Modell des Backends.

Status und Übergänge stehen weiter in `src/lifecycle.ts`, der Modus einer Rolle
(read, write, qs) in `src/agents/role.ts`.

```powershell
npm run ui
```

zeigt den Workflow als Graph unter `http://127.0.0.1:4310/` (Port: `FACTORY_UI_PORT`).
Ein Klick auf einen Agent-Knoten zeigt die Parameter seiner Rolle. Die Ansicht liest
`workflow.yaml` bei jedem „Neu laden“ und ändert nichts.
````

- [ ] **Step 2: Design-Spec der Fabrik**

In `docs/specs/2026-11-27-ai-software-factory-design.md` unter „Nicht im Umfang“
`- Eigene Web-Oberfläche` ersetzen durch
`- Eigene Web-Oberfläche über die lesende Workflow-Ansicht hinaus (siehe docs/specs/2026-12-04-workflow-graph-design.md)`.

- [ ] **Step 3: Abweichungen in die Workflow-Spec**

In `docs/specs/2026-12-04-workflow-graph-design.md`:
- Abschnitt „Tests“: Dateinamen auf `test/workflow-config.test.ts`, `test/workflow-graph.test.ts`, `test/workflow-status-role.test.ts`, `test/ui-server.test.ts` ändern.
- Abschnitt „Umbau bestehender Module“: „`ROLE_LIMITS` … enthält nur noch `mode`“ ersetzen durch „`ROLE_LIMITS` wird zu `ROLE_MODES` und enthält nur noch `mode`“.
- Abschnitt `src/workflow/config.ts`: „`modelSource` ist `role`, `env` oder `defaults`“ ersetzen durch „`modelSource` ist `role`, `env`, `defaults` oder `backend` (Default-Modell des Backends)“.
- Abschnitt „Konfigurationsdatei“, Regeln: nach der Regel zu `defaults.model` ergänzen: „Aus demselben Grund gilt `FACTORY_MODEL` nur für Rollen, deren Backend gleich dem Basis-Backend ist (`FACTORY_BACKEND`, sonst `defaults.backend`).“
- Abschnitt „Umbau bestehender Module“: „`chooseBackend` wird dafür je Backend aufgerufen“ ersetzen durch „`chooseBackend` wird zu `prepareBackend(backend, env, root)` und je verwendetem Backend aufgerufen“.

- [ ] **Step 4: Commit**

```powershell
git add README.md docs/specs/2026-11-27-ai-software-factory-design.md docs/specs/2026-12-04-workflow-graph-design.md
git commit -m "Software-Factory: Doku zu workflow.yaml und Workflow-Ansicht"
```

---

### Task 10: Abschlussprüfung

- [ ] **Step 1: Alles grün**

```powershell
npm test; npm run typecheck
```

Erwartet: alle Tests PASS, `tsc` ohne Fehler.

- [ ] **Step 2: Keine Reste**

```powershell
Get-ChildItem -Recurse src, test -Filter *.ts | Select-String -Pattern 'chooseBackend|ROLE_LIMITS|MAX_(REVIEW|IMPLEMENTATION|CODE_REVIEW|QS)_ROUNDS'
Select-String -Path src/steps/*.ts -Pattern 'readFileSync'
```

Erwartet: keine Treffer.

- [ ] **Step 3: Verhalten unverändert**

Mit gültiger `.env` einen Tick gegen das Produkt-Repo laufen lassen (`npm run tick`). Erwartet: Die Logzeile `Tick für … mit anthropic/claude-opus-5 über openrouter, …` erscheint, und ein Issue wird wie vor dem Umbau einen Schritt weitergeschaltet. Dieser Schritt kostet Geld und braucht ein Produkt-Repo mit offenem Issue; ohne beides auslassen und im Abschluss als nicht geprüft vermerken.
