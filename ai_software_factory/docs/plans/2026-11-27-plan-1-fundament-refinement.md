# Plan 1: Fundament und Refinement-Loop

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run tick` bringt GitHub-Issues eines Produkt-Repos vom Zustand `neu` über Refinement, Review und Rückfragen bis `ready-for-dev`.

**Architecture:** Das Status-Label am Issue ist die einzige Wahrheit. `tick.ts` lädt die offenen Issues, ruft pro Issue den Handler zu seinem Status auf und schreibt das Ergebnis nach GitHub, das Status-Label zuletzt. Handler rufen Agenten über `runRole` auf, die Agenten liefern validiertes JSON und schreiben nie selbst nach GitHub. `lifecycle.ts` enthält die Übergangstabelle und weist unerlaubte Übergänge ab.

**Tech Stack:** Node 22+ mit `--experimental-strip-types`, TypeScript (nur Typprüfung), zod 4, `@anthropic-ai/claude-agent-sdk`, `node:test`.

**Grundlage:** `docs/specs/2026-11-27-ai-software-factory-design.md`. Plan 1 von 3. Plan 2: Implementierung und Code-Review. Plan 3: Deployment, QS, Bug-Rückkopplung.

**Konventionen:**
- Alle Pfade sind relativ zu `ai_software_factory/`, alle Befehle laufen dort (PowerShell).
- Relative Importe enden auf `.ts`. Reine Typ-Importe mit `import type`. Keine `enum`, kein `namespace`, keine Parameter-Properties im Konstruktor (`erasableSyntaxOnly`).
- Kommentare auf Deutsch, nur wenn sie ein *Warum* erklären.
- Eine einzelne Testdatei laufen lassen:
  `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/<name>.test.ts`
- Commit-Messages im Stil des Repos: `Software-Factory: <was>`.

---

## Dateistruktur nach Plan 1

```
ai_software_factory/
  package.json  tsconfig.json  .gitignore  .env.example  README.md
  definition-of-ready.md
  src/
    main.ts                    Konfiguration aus .env, Verdrahtung, Exit-Code
    tick.ts                    ein Durchlauf über alle offenen Issues
    lifecycle.ts               Status, Übergangstabelle, Label-Helfer
    issue.ts                   Anforderung und Spezifikation in der Issue-Beschreibung
    text.ts                    nummerierte Liste
    runlog.ts                  runs.jsonl
    log.ts                     Konsole und factory.log
    command.ts                 Prozesse starten, Geheimnisse aus der Umgebung filtern
    github/
      types.ts                 Issue, Comment, GitHubApi
      client.ts                REST-Client mit Retry
      markers.ts               Marker in Kommentaren der Fabrik
    agents/
      types.ts                 SessionRequest, RunSession
      errors.ts                LimitError, InvalidOutputError
      policy.ts                Tool-Freigaben je Modus
      backend.ts               OpenRouter oder Claude-Login
      session.ts               einziger Ort, der das Agent SDK nutzt
      role.ts                  Rolle aufrufen, Ausgabe validieren, ein Retry
      prompts/refiner.md
      prompts/refinement-reviewer.md
    steps/
      types.ts                 IssueContext, Outcome, StepHandler
      context.ts               Issue als Prompt-Text
      refinement.ts            neu, refinement
      refinement-review.ts     refinement-review
      waiting.ts               wartet-auf-antwort
    workspace/
      product.ts               lokaler Klon des Produkt-Repos
  test/
    helpers/fake-github.ts  helpers/fake-session.ts
    *.test.ts
```

---

### Task 1: Projektgerüst und `command.ts`

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`, `.env.example`
- Create: `src/command.ts`
- Test: `test/command.test.ts`

- [ ] **Step 1: `package.json` anlegen**

```json
{
  "name": "ai-software-factory",
  "version": "0.1.0",
  "private": true,
  "description": "Bringt GitHub-Issues durch einen Lebenszyklus von der Anforderung bis zur abgenommenen Software",
  "type": "module",
  "scripts": {
    "tick": "node --experimental-strip-types --disable-warning=ExperimentalWarning --env-file-if-exists=.env src/main.ts",
    "test": "node --experimental-strip-types --disable-warning=ExperimentalWarning --test \"test/**/*.test.ts\"",
    "typecheck": "tsc"
  },
  "devDependencies": {
    "@types/node": "^22.13.0",
    "typescript": "^7.0.2"
  },
  "dependencies": {
    "@anthropic-ai/claude-agent-sdk": "0.3.330",
    "zod": "4.6.7"
  }
}
```

- [ ] **Step 2: `tsconfig.json` anlegen**

```jsonc
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "types": ["node"],

    "strict": true,
    "noUncheckedIndexedAccess": true,

    // Node entfernt Typen nur, statt zu kompilieren: kein enum, kein namespace,
    // `import type` für reine Typ-Importe.
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,

    // Relative Importe enden auf ".ts", weil Node keine Endungen umschreibt.
    "allowImportingTsExtensions": true,
    "noEmit": true,

    "skipLibCheck": true
  },
  "include": ["src/**/*.ts", "test/**/*.ts"]
}
```

- [ ] **Step 3: `.gitignore` anlegen**

```gitignore
node_modules/

# Enthält Tokens. Nie committen.
.env
.env.*
!.env.example

# Laufzeitdaten der Fabrik
work/
runs.jsonl
factory.log
tick.lock
# Eigenes Claude-Code-Verzeichnis der Sitzungen bei FACTORY_BACKEND=openrouter
.claude-factory/

.idea/
```

- [ ] **Step 4: `.env.example` anlegen**

```dotenv
# Produkt-Repo, in dem die Fabrik arbeitet (owner/name)
FACTORY_REPO=
# Default-Branch des Produkt-Repos
FACTORY_BASE=main
# Token mit Lese- und Schreibrecht auf Issues und Inhalte des Produkt-Repos
GITHUB_TOKEN=

# openrouter (Default) oder claude-login
FACTORY_BACKEND=openrouter
OPENROUTER_API_KEY=
# FACTORY_MODEL=anthropic/claude-opus-5

# Obergrenze der Agentenkosten eines Ticks in USD
FACTORY_TICK_BUDGET_USD=5
```

- [ ] **Step 5: Abhängigkeiten installieren**

Run: `npm install`
Expected: `added … packages`, kein `ERR!`.

- [ ] **Step 6: Failing Test schreiben**

`test/command.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runFile, withoutSecrets } from '../src/command.ts'

test('withoutSecrets entfernt Tokens und Git-Auth-Header', () => {
  const env = withoutSecrets({
    PATH: 'p',
    GITHUB_TOKEN: 't',
    OPENROUTER_API_KEY: 'k',
    ANTHROPIC_API_KEY: 'a',
    ANTHROPIC_AUTH_TOKEN: 'b',
    GIT_CONFIG_VALUE_0: 'h',
  })
  assert.deepEqual(env, { PATH: 'p' })
})

test('runFile liefert Exit-Code und stdout', async () => {
  const result = await runFile(process.execPath, ['-e', 'process.stdout.write("hi"); process.exit(3)'], process.cwd())
  assert.equal(result.code, 3)
  assert.equal(result.stdout, 'hi')
})
```

- [ ] **Step 7: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/command.test.ts`
Expected: FAIL, `Cannot find module …/src/command.ts`.

- [ ] **Step 8: `src/command.ts` schreiben**

```ts
import { spawn, type ChildProcess } from 'node:child_process'

/** `output` enthält stdout und stderr in der Reihenfolge des Eintreffens. */
export type CommandResult = { code: number; stdout: string; output: string }

const TIMEOUT_MS = 5 * 60 * 1000

function collect(child: ChildProcess): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let stdout = ''
    let output = ''
    // Eigener Timer statt der spawn-Option `timeout`: Deren Timer bleibt stehen,
    // wenn der Prozess gar nicht startet, und hält dann Node am Leben.
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS)
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
      output += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      // Ohne Exit-Code (Abbruch durch Signal, Timeout) gilt der Lauf als fehlgeschlagen.
      resolve({ code: code ?? 1, stdout, output })
    })
  })
}

/** Was eine Agenten-Sitzung oder ein Kommando aus dem Produkt nie sehen soll */
const SECRET = /^(GITHUB_TOKEN|OPENROUTER_API_KEY|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|GIT_CONFIG_.*)$/

export function withoutSecrets(env: Record<string, string | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !SECRET.test(key)))
}

/** Führt ein Programm ohne Shell aus; Argumente werden nicht interpretiert. */
export function runFile(file: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): Promise<CommandResult> {
  return collect(spawn(file, args, { cwd, env }))
}
```

- [ ] **Step 9: Test und Typprüfung laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/command.test.ts`
Expected: PASS, 2 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 10: Commit**

```powershell
git add package.json package-lock.json tsconfig.json .gitignore .env.example src/command.ts test/command.test.ts
git commit -m "Software-Factory: Projektgerüst"
```

---

### Task 2: Lebenszyklus `lifecycle.ts`

**Files:**
- Create: `src/lifecycle.ts`
- Test: `test/lifecycle.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/lifecycle.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertTransition, statusOf, withStatus, type Status } from '../src/lifecycle.ts'

const allowed: [Status, Status][] = [
  ['neu', 'refinement-review'],
  ['neu', 'wartet-auf-antwort'],
  ['neu', 'eskaliert'],
  ['refinement', 'refinement-review'],
  ['refinement', 'wartet-auf-antwort'],
  ['refinement-review', 'ready-for-dev'],
  ['refinement-review', 'refinement'],
  ['refinement-review', 'wartet-auf-antwort'],
  ['refinement-review', 'eskaliert'],
  ['wartet-auf-antwort', 'refinement'],
  ['ready-for-dev', 'code-review'],
  ['ready-for-dev', 'implementierung'],
  ['implementierung', 'code-review'],
  ['code-review', 'merged'],
  ['code-review', 'implementierung'],
  ['merged', 'deployed'],
  ['merged', 'implementierung'],
  ['deployed', 'qs'],
  ['qs', 'erledigt'],
  ['qs', 'qs-blockiert'],
  ['qs-blockiert', 'qs'],
]

const forbidden: [Status, Status][] = [
  ['neu', 'ready-for-dev'],
  ['wartet-auf-antwort', 'ready-for-dev'],
  ['wartet-auf-antwort', 'eskaliert'],
  ['refinement', 'ready-for-dev'],
  ['erledigt', 'qs'],
  ['eskaliert', 'refinement'],
  ['deployed', 'erledigt'],
]

for (const [from, to] of allowed) {
  test(`erlaubt: ${from} → ${to}`, () => assert.doesNotThrow(() => assertTransition(from, to)))
}

for (const [from, to] of forbidden) {
  test(`verboten: ${from} → ${to}`, () => assert.throws(() => assertTransition(from, to), /nicht erlaubt/))
}

test('Bleiben im selben Status ist immer erlaubt', () => {
  assert.doesNotThrow(() => assertTransition('refinement', 'refinement'))
})

test('statusOf: ohne Status-Label gilt neu', () => {
  assert.equal(statusOf([]), 'neu')
  assert.equal(statusOf(['typ:bug']), 'neu')
})

test('statusOf: bekanntes Label', () => {
  assert.equal(statusOf(['typ:bug', 'status:ready-for-dev']), 'ready-for-dev')
})

test('statusOf: unbekanntes oder doppeltes Status-Label ist unklar', () => {
  assert.equal(statusOf(['status:irgendwas']), undefined)
  assert.equal(statusOf(['status:neu', 'status:qs']), undefined)
})

test('withStatus ersetzt nur das Status-Label', () => {
  assert.deepEqual(withStatus(['typ:bug', 'status:neu'], 'refinement-review'), ['typ:bug', 'status:refinement-review'])
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/lifecycle.test.ts`
Expected: FAIL, `Cannot find module …/src/lifecycle.ts`.

- [ ] **Step 3: `src/lifecycle.ts` schreiben**

```ts
export const STATUSES = [
  'neu',
  'refinement',
  'refinement-review',
  'wartet-auf-antwort',
  'ready-for-dev',
  'implementierung',
  'code-review',
  'merged',
  'deployed',
  'qs',
  'qs-blockiert',
  'erledigt',
  'eskaliert',
] as const

export type Status = (typeof STATUSES)[number]

/** Folgestatus je Status. `eskaliert` ist von jedem Status erreichbar, in dem ein Agent arbeitet. */
const NEXT: Record<Status, readonly Status[]> = {
  neu: ['refinement-review', 'wartet-auf-antwort', 'eskaliert'],
  refinement: ['refinement-review', 'wartet-auf-antwort', 'eskaliert'],
  'refinement-review': ['ready-for-dev', 'refinement', 'wartet-auf-antwort', 'eskaliert'],
  'wartet-auf-antwort': ['refinement'],
  'ready-for-dev': ['code-review', 'implementierung', 'eskaliert'],
  implementierung: ['code-review', 'eskaliert'],
  'code-review': ['merged', 'implementierung', 'eskaliert'],
  merged: ['deployed', 'implementierung'],
  deployed: ['qs'],
  qs: ['erledigt', 'qs-blockiert', 'eskaliert'],
  'qs-blockiert': ['qs'],
  erledigt: [],
  eskaliert: [],
}

const PREFIX = 'status:'

export function isStatus(value: string): value is Status {
  return (STATUSES as readonly string[]).includes(value)
}

/** Ohne Status-Label gilt ein Issue als `neu`. Unbekannte oder mehrere Status-Labels: undefined. */
export function statusOf(labels: string[]): Status | undefined {
  const values = labels.filter((label) => label.startsWith(PREFIX)).map((label) => label.slice(PREFIX.length))
  if (values.length === 0) return 'neu'
  const [only] = values
  return values.length === 1 && only !== undefined && isStatus(only) ? only : undefined
}

export function statusLabel(status: Status): string {
  return `${PREFIX}${status}`
}

export function withStatus(labels: string[], status: Status): string[] {
  return [...labels.filter((label) => !label.startsWith(PREFIX)), statusLabel(status)]
}

/** Wirft bei einem Übergang, den die Tabelle nicht kennt: Das ist ein Programmfehler. */
export function assertTransition(from: Status, to: Status): void {
  if (from === to) return
  if (!NEXT[from].includes(to)) throw new Error(`Übergang ${from} → ${to} ist nicht erlaubt.`)
}
```

- [ ] **Step 4: Test laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/lifecycle.test.ts`
Expected: PASS, alle Tests.

- [ ] **Step 5: Commit**

```powershell
git add src/lifecycle.ts test/lifecycle.test.ts
git commit -m "Software-Factory: Lebenszyklus mit Übergangstabelle"
```

---

### Task 3: GitHub-Typen, Marker, Issue-Beschreibung, Textbausteine

**Files:**
- Create: `src/github/types.ts`, `src/github/markers.ts`, `src/issue.ts`, `src/text.ts`
- Test: `test/markers.test.ts`, `test/issue.test.ts`

- [ ] **Step 1: `src/github/types.ts` schreiben** (nur Typen, kein Test)

```ts
export type Issue = { number: number; title: string; body: string; labels: string[]; url: string }

/** `association` ist GitHubs `author_association`, z. B. OWNER, MEMBER, NONE. */
export type Comment = { body: string; createdAt: string; login: string; association: string }

/** Die REST-Aufrufe für das Produkt-Repo. Echt in `client.ts`, in Tests ein Fake. */
export type GitHubApi = {
  repo: string
  /** Wirft, wenn Token oder Repo nicht stimmen */
  getRepo(): Promise<void>
  /** Legt fehlende Labels an */
  ensureLabels(names: string[]): Promise<void>
  /** Alle offenen Issues ohne Pull Requests */
  listOpenIssues(): Promise<Issue[]>
  /** Alle Seiten, älteste zuerst */
  listComments(number: number): Promise<Comment[]>
  addComment(number: number, body: string): Promise<void>
  updateBody(number: number, body: string): Promise<void>
  /** Ersetzt alle Labels */
  setLabels(number: number, labels: string[]): Promise<void>
}
```

- [ ] **Step 2: Failing Tests schreiben**

`test/markers.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  countFactoryComments,
  isTrusted,
  lastFactoryMarker,
  markerOf,
  stripMarker,
  withMarker,
} from '../src/github/markers.ts'
import type { Comment } from '../src/github/types.ts'

const c = (body: string, association = 'OWNER'): Comment => ({
  body,
  createdAt: '2026-11-27T10:00:00Z',
  login: 'owner',
  association,
})

test('withMarker und markerOf sind umkehrbar', () => {
  const body = withMarker({ kind: 'questions', role: 'refiner', run: 'abc-123' }, '1. Frage?')
  assert.deepEqual(markerOf(body), { kind: 'questions', role: 'refiner', run: 'abc-123' })
  assert.equal(stripMarker(body), '1. Frage?')
})

test('markerOf: ohne Marker oder mit unbekannter Art undefined', () => {
  assert.equal(markerOf('Antwort vom Menschen'), undefined)
  assert.equal(markerOf('<!-- factory:kind=foo role=refiner run=1 -->\nx'), undefined)
})

test('isTrusted: nur Owner, Member, Collaborator', () => {
  assert.equal(isTrusted(c('x', 'OWNER')), true)
  assert.equal(isTrusted(c('x', 'COLLABORATOR')), true)
  assert.equal(isTrusted(c('x', 'NONE')), false)
})

test('lastFactoryMarker ignoriert fremde und unmarkierte Kommentare', () => {
  const comments = [
    c(withMarker({ kind: 'review', role: 'refinement-reviewer', run: '1' }, 'a')),
    c('Antwort'),
    c(withMarker({ kind: 'abort', role: 'fabrik', run: '2' }, 'b'), 'NONE'),
  ]
  assert.equal(lastFactoryMarker(comments)?.kind, 'review')
})

test('countFactoryComments zählt Art und Rolle', () => {
  const comments = [
    c(withMarker({ kind: 'review', role: 'refinement-reviewer', run: '1' }, 'a')),
    c(withMarker({ kind: 'review', role: 'refinement-reviewer', run: '2' }, 'b')),
    c(withMarker({ kind: 'questions', role: 'refinement-reviewer', run: '3' }, 'c')),
    c(withMarker({ kind: 'review', role: 'refinement-reviewer', run: '4' }, 'd'), 'NONE'),
  ]
  assert.equal(countFactoryComments(comments, 'review', 'refinement-reviewer'), 2)
})
```

`test/issue.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SPEC_HEADING, renderSpec, requestOf, specOf, withSpec } from '../src/issue.ts'

test('ohne Spezifikation: alles ist Anforderung', () => {
  assert.equal(requestOf('Notizen anlegen'), 'Notizen anlegen')
  assert.equal(specOf('Notizen anlegen'), undefined)
})

test('withSpec hängt die Spezifikation an und ersetzt eine vorhandene', () => {
  const once = withSpec('Notizen anlegen', 'S1')
  assert.equal(once, `Notizen anlegen\n\n${SPEC_HEADING}\n\nS1\n`)
  const twice = withSpec(once, 'S2')
  assert.equal(twice, `Notizen anlegen\n\n${SPEC_HEADING}\n\nS2\n`)
  assert.equal(requestOf(twice), 'Notizen anlegen')
  assert.equal(specOf(twice), 'S2')
})

test('renderSpec: Beschreibung und nummerierte Akzeptanzkriterien', () => {
  assert.equal(
    renderSpec('Man kann Notizen anlegen.', ['Wenn A, dann B.', 'Wenn C, dann D.']),
    '### Beschreibung\nMan kann Notizen anlegen.\n\n### Akzeptanzkriterien\n1. Wenn A, dann B.\n2. Wenn C, dann D.',
  )
})
```

- [ ] **Step 3: Tests laufen lassen, sie schlagen fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/markers.test.ts test/issue.test.ts`
Expected: FAIL, Module fehlen.

- [ ] **Step 4: `src/github/markers.ts` schreiben**

```ts
import type { Comment } from './types.ts'

export const COMMENT_KINDS = ['spec', 'questions', 'review', 'ready', 'abort', 'escalated'] as const
export type CommentKind = (typeof COMMENT_KINDS)[number]
export type Marker = { kind: CommentKind; role: string; run: string }

const PATTERN = /^<!-- factory:kind=([a-z]+) role=([a-z-]+) run=([A-Za-z0-9-]+) -->/

/**
 * Die Fabrik kommentiert mit dem Token des Menschen; nur der Marker unterscheidet ihre
 * Kommentare von seinen. Markierungen kann jeder schreiben, daher zählen nur Kommentare
 * von Autoren mit Schreibrecht.
 */
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

export function isTrusted(comment: Comment): boolean {
  return TRUSTED.has(comment.association)
}

export function withMarker(marker: Marker, text: string): string {
  return `<!-- factory:kind=${marker.kind} role=${marker.role} run=${marker.run} -->\n${text.trim()}`
}

export function markerOf(body: string): Marker | undefined {
  const match = PATTERN.exec(body)
  if (match === null) return undefined
  const [, kind, role, run] = match
  if (kind === undefined || role === undefined || run === undefined) return undefined
  if (!(COMMENT_KINDS as readonly string[]).includes(kind)) return undefined
  return { kind: kind as CommentKind, role, run }
}

export function stripMarker(body: string): string {
  return body.replace(PATTERN, '').trim()
}

export function lastFactoryMarker(comments: Comment[]): Marker | undefined {
  for (let i = comments.length - 1; i >= 0; i--) {
    const comment = comments[i]
    if (comment === undefined || !isTrusted(comment)) continue
    const marker = markerOf(comment.body)
    if (marker !== undefined) return marker
  }
  return undefined
}

export function countFactoryComments(comments: Comment[], kind: CommentKind, role: string): number {
  return comments.filter((comment) => {
    const marker = isTrusted(comment) ? markerOf(comment.body) : undefined
    return marker?.kind === kind && marker.role === role
  }).length
}
```

- [ ] **Step 5: `src/text.ts` schreiben**

```ts
export function numbered(items: string[]): string {
  return items.map((item, i) => `${i + 1}. ${item.trim()}`).join('\n')
}
```

- [ ] **Step 6: `src/issue.ts` schreiben**

```ts
import { numbered } from './text.ts'

/** Unter dieser Überschrift steht die Spezifikation der Fabrik; der Text darüber gehört dem Menschen. */
export const SPEC_HEADING = '## Spezifikation (Fabrik)'

export function requestOf(body: string): string {
  const at = body.indexOf(SPEC_HEADING)
  return (at === -1 ? body : body.slice(0, at)).trim()
}

export function specOf(body: string): string | undefined {
  const at = body.indexOf(SPEC_HEADING)
  if (at === -1) return undefined
  const spec = body.slice(at + SPEC_HEADING.length).trim()
  return spec === '' ? undefined : spec
}

export function withSpec(body: string, spec: string): string {
  return `${requestOf(body)}\n\n${SPEC_HEADING}\n\n${spec.trim()}\n`
}

export function renderSpec(description: string, acceptanceCriteria: string[]): string {
  return ['### Beschreibung', description.trim(), '', '### Akzeptanzkriterien', numbered(acceptanceCriteria)].join('\n')
}
```

- [ ] **Step 7: Tests und Typprüfung laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/markers.test.ts test/issue.test.ts`
Expected: PASS, alle Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 8: Commit**

```powershell
git add src/github/types.ts src/github/markers.ts src/issue.ts src/text.ts test/markers.test.ts test/issue.test.ts
git commit -m "Software-Factory: Marker und Spezifikationsabschnitt im Issue"
```

---

### Task 4: GitHub-Client

Übernommen aus `ai_bugfix_agent/src/store/github-client.ts`, reduziert auf die Aufrufe aus `GitHubApi`. `listOpenIssues` filtert nicht nach Label: Das Produkt-Repo gehört der Fabrik.

**Files:**
- Create: `src/github/client.ts`
- Test: `test/github-client.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/github-client.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { githubClient } from '../src/github/client.ts'

type Call = { url: string; method: string; headers: Record<string, string>; body?: string }

function fakeFetch(responses: (Response | Error)[]) {
  const calls: Call[] = []
  const fetchFn = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers: init.headers as Record<string, string>,
      body: init.body as string | undefined,
    })
    const next = responses.shift()
    if (next === undefined) throw new Error('keine Antwort mehr vorbereitet')
    if (next instanceof Error) throw next
    return next
  }
  return { fetchFn, calls }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

const rawIssue = (number: number, extra: object = {}) => ({
  number,
  title: `T${number}`,
  body: 'B',
  labels: [{ name: 'status:neu' }],
  html_url: `https://github.com/o/r/issues/${number}`,
  ...extra,
})

function client(responses: (Response | Error)[]) {
  const fake = fakeFetch(responses)
  const waits: number[] = []
  const api = githubClient('ghp_geheim', 'o/r', { fetch: fake.fetchFn, sleep: async (ms) => void waits.push(ms) })
  return { api, calls: fake.calls, waits }
}

test('Header mit Token und API-Version', async () => {
  const { api, calls } = client([json(200, { full_name: 'o/r' })])
  await api.getRepo()
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r')
  assert.equal(calls[0]?.headers.Authorization, 'Bearer ghp_geheim')
  assert.equal(calls[0]?.headers['X-GitHub-Api-Version'], '2022-11-28')
})

test('503, dann Netzfehler, dann Erfolg: zwei Wiederholungen mit 1 s und 2 s', async () => {
  const { api, waits } = client([json(503, { message: 'down' }), new Error('ECONNRESET'), json(200, [rawIssue(7)])])
  const issues = await api.listOpenIssues()
  assert.deepEqual(
    issues.map((i) => i.number),
    [7],
  )
  assert.deepEqual(waits, [1000, 2000])
})

test('404 wird nicht wiederholt und nennt die Meldung', async () => {
  const { api, waits } = client([json(404, { message: 'Not Found' })])
  await assert.rejects(api.getRepo(), /GitHub GET \/repos\/o\/r: 404 Not Found/)
  assert.deepEqual(waits, [])
})

test('listOpenIssues folgt dem Link-Header und lässt Pull Requests weg', async () => {
  const next = 'https://api.github.com/repos/o/r/issues?state=open&per_page=100&page=2'
  const { api, calls } = client([
    json(200, [rawIssue(1), rawIssue(2, { pull_request: {} })], { link: `<${next}>; rel="next"` }),
    json(200, [rawIssue(3)]),
  ])
  const issues = await api.listOpenIssues()
  assert.deepEqual(
    issues.map((i) => i.number),
    [1, 3],
  )
  assert.deepEqual(issues[0]?.labels, ['status:neu'])
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/issues?state=open&per_page=100')
  assert.equal(calls[1]?.url, next)
})

test('ensureLabels legt fehlende Labels an und fragt kein zweites Mal', async () => {
  const { api, calls } = client([json(404, {}), json(201, {})])
  await api.ensureLabels(['status:neu'])
  await api.ensureLabels(['status:neu'])
  assert.equal(calls.length, 2)
  assert.equal(calls[1]?.method, 'POST')
  assert.deepEqual(JSON.parse(calls[1]?.body ?? '{}'), { name: 'status:neu', color: 'ededed' })
})

test('listComments: fehlende Autor-Angabe gilt als fremd', async () => {
  const { api } = client([
    json(200, [
      { body: 'a', created_at: '2026-11-27T10:00:00Z', user: { login: 'x' }, author_association: 'OWNER' },
      { body: null, created_at: '2026-11-27T10:01:00Z', user: null },
    ]),
  ])
  assert.deepEqual(await api.listComments(1), [
    { body: 'a', createdAt: '2026-11-27T10:00:00Z', login: 'x', association: 'OWNER' },
    { body: '', createdAt: '2026-11-27T10:01:00Z', login: 'unbekannt', association: 'NONE' },
  ])
})

test('setLabels, updateBody, addComment schreiben an die richtigen Pfade', async () => {
  const { api, calls } = client([json(200, []), json(200, {}), json(201, {})])
  await api.setLabels(4, ['status:qs'])
  await api.updateBody(4, 'neu')
  await api.addComment(4, 'Hallo')
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url.replace('https://api.github.com', '')} ${c.body}`),
    [
      'PUT /repos/o/r/issues/4/labels {"labels":["status:qs"]}',
      'PATCH /repos/o/r/issues/4 {"body":"neu"}',
      'POST /repos/o/r/issues/4/comments {"body":"Hallo"}',
    ],
  )
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/github-client.test.ts`
Expected: FAIL, Modul fehlt.

- [ ] **Step 3: `src/github/client.ts` schreiben**

```ts
import type { Comment, GitHubApi, Issue } from './types.ts'

type Fetch = (url: string, init: RequestInit) => Promise<Response>

export type ClientOptions = {
  fetch?: Fetch
  sleep?: (ms: number) => Promise<void>
}

const BASE = 'https://api.github.com'
const BACKOFF_MS = [1000, 2000, 4000]

type RawIssue = {
  number: number
  title: string
  body: string | null
  labels: ({ name?: string } | string)[]
  html_url: string
  pull_request?: unknown
}
type RawComment = {
  body?: string | null
  created_at: string
  user: { login: string } | null
  author_association?: string
}

function toIssue(raw: RawIssue): Issue {
  return {
    number: raw.number,
    title: raw.title,
    body: raw.body ?? '',
    labels: raw.labels.map((label) => (typeof label === 'string' ? label : (label.name ?? ''))),
    url: raw.html_url,
  }
}

function nextLink(header: string | null): string | undefined {
  return header?.match(/<([^>]+)>;\s*rel="next"/)?.[1]
}

async function messageOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown }
    return typeof body.message === 'string' ? body.message : ''
  } catch {
    return ''
  }
}

export function githubClient(token: string, repo: string, options: ClientOptions = {}): GitHubApi {
  const doFetch: Fetch = options.fetch ?? ((url, init) => fetch(url, init))
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const knownLabels = new Set<string>()

  /**
   * Wiederholt bei Netzfehlern, 5xx, 429 und 403 mit Rate-Limit dreimal.
   * Statuscodes in `accept` gelten nicht als Fehler (z. B. 404 beim Lesen).
   */
  async function call(method: string, pathOrUrl: string, body?: unknown, accept: number[] = []): Promise<Response> {
    const url = pathOrUrl.startsWith('https://') ? pathOrUrl : `${BASE}${pathOrUrl}`
    const where = `GitHub ${method} ${url.replace(BASE, '')}`
    for (let attempt = 0; ; attempt++) {
      let failure: string
      let wait = BACKOFF_MS[attempt] ?? 4000
      try {
        const response = await doFetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        if (response.ok || accept.includes(response.status)) return response
        const retryAfter = response.headers.get('retry-after')
        const rateLimited =
          response.status === 429 ||
          (response.status === 403 && (retryAfter !== null || response.headers.get('x-ratelimit-remaining') === '0'))
        failure = `${response.status} ${await messageOf(response)}`.trimEnd()
        if (response.status < 500 && !rateLimited) throw new Error(`${where}: ${failure}`)
        if (retryAfter !== null && Number.isFinite(Number(retryAfter))) wait = Number(retryAfter) * 1000
      } catch (error) {
        if (error instanceof Error && error.message.startsWith(where)) throw error
        failure = `Netzfehler: ${error instanceof Error ? error.message : String(error)}`
      }
      if (attempt >= BACKOFF_MS.length) throw new Error(`${where}: ${failure}`)
      await sleep(wait)
    }
  }

  async function all<T>(path: string): Promise<T[]> {
    const items: T[] = []
    let next: string | undefined = path
    while (next !== undefined) {
      const response = await call('GET', next)
      items.push(...((await response.json()) as T[]))
      next = nextLink(response.headers.get('link'))
    }
    return items
  }

  const issuePath = (number: number) => `/repos/${repo}/issues/${number}`

  return {
    repo,
    async getRepo() {
      await call('GET', `/repos/${repo}`)
    },
    async ensureLabels(names) {
      for (const name of names) {
        if (knownLabels.has(name)) continue
        const found = await call('GET', `/repos/${repo}/labels/${encodeURIComponent(name)}`, undefined, [404])
        // 422: Das Label wurde gerade anderswo angelegt.
        if (found.status === 404) await call('POST', `/repos/${repo}/labels`, { name, color: 'ededed' }, [422])
        knownLabels.add(name)
      }
    },
    async listOpenIssues() {
      const raw = await all<RawIssue>(`/repos/${repo}/issues?state=open&per_page=100`)
      return raw.filter((issue) => issue.pull_request === undefined).map(toIssue)
    },
    async listComments(number) {
      const raw = await all<RawComment>(`${issuePath(number)}/comments?per_page=100`)
      return raw.map(
        (c): Comment => ({
          body: c.body ?? '',
          createdAt: c.created_at,
          login: c.user?.login ?? 'unbekannt',
          association: c.author_association ?? 'NONE',
        }),
      )
    },
    async addComment(number, body) {
      await call('POST', `${issuePath(number)}/comments`, { body })
    },
    async updateBody(number, body) {
      await call('PATCH', issuePath(number), { body })
    },
    async setLabels(number, labels) {
      await call('PUT', `${issuePath(number)}/labels`, { labels })
    },
  }
}
```

- [ ] **Step 4: Test laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/github-client.test.ts`
Expected: PASS, 7 Tests.

- [ ] **Step 5: Commit**

```powershell
git add src/github/client.ts test/github-client.test.ts
git commit -m "Software-Factory: GitHub-Client"
```

---

### Task 5: Run-Log und Test-Helfer

**Files:**
- Create: `src/runlog.ts`, `src/log.ts`
- Create: `test/helpers/fake-github.ts`
- Test: `test/runlog.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/runlog.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendRuns } from '../src/runlog.ts'

test('appendRuns schreibt eine JSON-Zeile je Lauf und hängt an', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'runlog-')), 'runs.jsonl')
  const entry = {
    time: '2026-11-27T12:00:00.000Z',
    runId: 'r1',
    issue: 1,
    status: 'neu' as const,
    role: 'refiner',
    costUsd: 0.4,
    durationMs: 1200,
    result: 'ok',
  }
  await appendRuns(path, [entry])
  await appendRuns(path, [{ ...entry, runId: 'r2' }])
  await appendRuns(path, [])
  const lines = (await readFile(path, 'utf8')).trimEnd().split('\n')
  assert.equal(lines.length, 2)
  assert.deepEqual(JSON.parse(lines[0] ?? ''), entry)
  assert.equal(JSON.parse(lines[1] ?? '').runId, 'r2')
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/runlog.test.ts`
Expected: FAIL, Modul fehlt.

- [ ] **Step 3: `src/runlog.ts` schreiben**

```ts
import { appendFile } from 'node:fs/promises'
import type { Status } from './lifecycle.ts'

/** Ein Agentenlauf aus Sicht des Handlers */
export type RunRecord = { role: string; costUsd: number; durationMs: number; result: string }

export type RunLogEntry = RunRecord & { time: string; runId: string; issue: number; status: Status }

export async function appendRuns(path: string, entries: RunLogEntry[]): Promise<void> {
  if (entries.length === 0) return
  await appendFile(path, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''), 'utf8')
}
```

- [ ] **Step 4: `src/log.ts` schreiben**

```ts
import { appendFileSync } from 'node:fs'

export function createLog(file: string): (message: string) => void {
  return (message) => {
    process.stderr.write(`${message}\n`)
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`)
  }
}
```

- [ ] **Step 5: `test/helpers/fake-github.ts` schreiben**

```ts
import type { Comment, GitHubApi, Issue } from '../../src/github/types.ts'

export type FakeIssue = Issue & { comments: Comment[] }

let clock = 0

/** Kommentare bekommen aufsteigende Zeitstempel in der Reihenfolge ihrer Erzeugung. */
export function comment(body: string, association = 'OWNER', login = 'owner'): Comment {
  clock++
  return { body, createdAt: new Date(Date.UTC(2026, 10, 27, 10, 0, clock)).toISOString(), login, association }
}

export function issue(
  number: number,
  labels: string[],
  body = 'Notizen anlegen und auflisten',
  comments: Comment[] = [],
): FakeIssue {
  return { number, title: `Ticket ${number}`, body, labels, url: `https://github.com/o/r/issues/${number}`, comments }
}

/** GitHub im Speicher. `calls` protokolliert schreibende Aufrufe in Reihenfolge. */
export function fakeGitHub(issues: FakeIssue[]) {
  const calls: string[] = []
  const find = (number: number): FakeIssue => {
    const found = issues.find((i) => i.number === number)
    if (found === undefined) throw new Error(`#${number} unbekannt`)
    return found
  }
  const api: GitHubApi = {
    repo: 'o/r',
    async getRepo() {},
    async ensureLabels(names) {
      calls.push(`ensureLabels ${names.join(',')}`)
    },
    async listOpenIssues() {
      return issues.map(({ comments: _comments, ...rest }) => ({ ...rest, labels: [...rest.labels] }))
    },
    async listComments(number) {
      return [...find(number).comments]
    },
    async addComment(number, body) {
      calls.push(`addComment #${number}`)
      find(number).comments.push(comment(body))
    },
    async updateBody(number, body) {
      calls.push(`updateBody #${number}`)
      find(number).body = body
    },
    async setLabels(number, labels) {
      calls.push(`setLabels #${number} ${labels.join(',')}`)
      find(number).labels = [...labels]
    },
  }
  return { api, issues, calls }
}
```

- [ ] **Step 6: Test und Typprüfung laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/runlog.test.ts`
Expected: PASS.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 7: Commit**

```powershell
git add src/runlog.ts src/log.ts test/helpers/fake-github.ts test/runlog.test.ts
git commit -m "Software-Factory: Run-Log und GitHub-Fake"
```

---

### Task 6: Agenten-Grundlage — Typen, Fehler, Policy, Backend

**Files:**
- Create: `src/agents/types.ts`, `src/agents/errors.ts`, `src/agents/policy.ts`, `src/agents/backend.ts`
- Test: `test/policy.test.ts`, `test/backend.test.ts`

- [ ] **Step 1: Failing Tests schreiben**

`test/policy.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { decide } from '../src/agents/policy.ts'

const ctx = { mode: 'read' as const, cwd: resolve('w', 'product') }

test('read: Lesen im Arbeitsverzeichnis erlaubt', () => {
  assert.deepEqual(decide('Read', { file_path: 'src/app.ts' }, ctx), { allow: true })
  assert.deepEqual(decide('Read', { file_path: resolve(ctx.cwd, 'README.md') }, ctx), { allow: true })
  assert.deepEqual(decide('Grep', { pattern: 'x' }, ctx), { allow: true })
  assert.deepEqual(decide('Glob', { pattern: '**/*.ts' }, ctx), { allow: true })
  assert.deepEqual(decide('StructuredOutput', {}, ctx), { allow: true })
})

test('read: außerhalb des Arbeitsverzeichnisses verboten', () => {
  assert.equal(decide('Read', { file_path: resolve(ctx.cwd, '..', 'geheim.txt') }, ctx).allow, false)
  assert.equal(decide('Glob', { pattern: '../*' }, ctx).allow, false)
  assert.equal(decide('Grep', { pattern: 'x', path: '..' }, ctx).allow, false)
})

test('read: Schreiben und Shell verboten', () => {
  assert.equal(decide('Write', { file_path: 'a.ts' }, ctx).allow, false)
  assert.equal(decide('Edit', { file_path: 'a.ts' }, ctx).allow, false)
  assert.equal(decide('Bash', { command: 'npm test' }, ctx).allow, false)
  assert.equal(decide('WebFetch', { url: 'https://example.org' }, ctx).allow, false)
})
```

`test/backend.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chooseBackend } from '../src/agents/backend.ts'

const ROOT = join('projekt', 'fabrik')

test('Default openrouter: Umgebung zeigt auf OpenRouter, Login und Geheimnisse sind ausgesperrt', () => {
  const choice = chooseBackend({ OPENROUTER_API_KEY: 'sk-or-1', PATH: 'x', ANTHROPIC_API_KEY: 'a', GITHUB_TOKEN: 'g' }, ROOT)
  assert.ok(!('error' in choice))
  assert.equal(choice.backend, 'openrouter')
  assert.equal(choice.model, 'anthropic/claude-opus-5')
  assert.equal(choice.configDir, join(ROOT, '.claude-factory'))
  assert.deepEqual(choice.sessionEnv, {
    PATH: 'x',
    ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
    ANTHROPIC_AUTH_TOKEN: 'sk-or-1',
    ANTHROPIC_API_KEY: '',
    CLAUDE_CONFIG_DIR: join(ROOT, '.claude-factory'),
  })
})

test('openrouter ohne Key: Fehler', () => {
  assert.deepEqual(chooseBackend({ OPENROUTER_API_KEY: ' ' }, ROOT), {
    error: 'OPENROUTER_API_KEY fehlt. Die Fabrik läuft über OpenRouter (FACTORY_BACKEND=openrouter).',
  })
})

test('FACTORY_MODEL überschreibt den Default', () => {
  const choice = chooseBackend({ OPENROUTER_API_KEY: 'k', FACTORY_MODEL: 'anthropic/claude-sonnet-5' }, ROOT)
  assert.ok(!('error' in choice))
  assert.equal(choice.model, 'anthropic/claude-sonnet-5')
})

test('claude-login: Umgebung ohne Geheimnisse, Modell ohne Präfix', () => {
  const choice = chooseBackend({ FACTORY_BACKEND: 'claude-login', GITHUB_TOKEN: 'g', PATH: 'x' }, ROOT)
  assert.ok(!('error' in choice))
  assert.equal(choice.model, 'claude-opus-5')
  assert.deepEqual(choice.sessionEnv, { FACTORY_BACKEND: 'claude-login', PATH: 'x' })
  assert.equal(choice.configDir, undefined)
})

test('unbekanntes Backend', () => {
  assert.deepEqual(chooseBackend({ FACTORY_BACKEND: 'bedrock' }, ROOT), {
    error: 'FACTORY_BACKEND=bedrock ist unbekannt. Erlaubt: openrouter, claude-login.',
  })
})
```

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/policy.test.ts test/backend.test.ts`
Expected: FAIL, Module fehlen.

- [ ] **Step 3: `src/agents/policy.ts` schreiben**

```ts
import { isAbsolute, relative, resolve, sep } from 'node:path'

/** Plan 1 kennt nur lesende Rollen. */
export type Mode = 'read'
export type PolicyContext = { mode: Mode; cwd: string }
export type Decision = { allow: true } | { allow: false; reason: string }

const ALLOW: Decision = { allow: true }

function forbidden(tool: string): Decision {
  return { allow: false, reason: `Das Tool ${tool} ist für diese Rolle nicht erlaubt.` }
}

/**
 * `path.relative` vergleicht unter Windows ohne Groß- und Kleinschreibung
 * und liefert für ein anderes Laufwerk einen absoluten Pfad.
 */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, resolve(root, path))
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

function checkPath(root: string, value: unknown, optional: boolean): Decision {
  if (value === undefined && optional) return ALLOW
  if (typeof value !== 'string') return { allow: false, reason: 'Pfad fehlt oder ist kein Text.' }
  return isInside(root, value) ? ALLOW : { allow: false, reason: `${value} liegt außerhalb des Arbeitsverzeichnisses.` }
}

/** Was hier nicht erlaubt wird, ist verboten. */
export function decide(tool: string, input: Record<string, unknown>, ctx: PolicyContext): Decision {
  switch (tool) {
    case 'Read':
      return checkPath(ctx.cwd, input.file_path, false)
    case 'Grep':
      return checkPath(ctx.cwd, input.path, true)
    case 'Glob': {
      const pattern = input.pattern
      if (typeof pattern !== 'string' || isAbsolute(pattern) || pattern.split(/[\\/]/).includes('..')) {
        return { allow: false, reason: 'Das Glob-Muster muss relativ sein und darf kein .. enthalten.' }
      }
      return checkPath(ctx.cwd, input.path, true)
    }
    case 'StructuredOutput':
      // Über dieses Tool liefert die Sitzung ihr Ergebnis nach `outputFormat`.
      return ALLOW
    default:
      return forbidden(tool)
  }
}

export function describeCall(tool: string, input: Record<string, unknown>): string {
  const detail = [input.command, input.file_path, input.path, input.pattern].find((v) => typeof v === 'string')
  return detail === undefined ? tool : `${tool} (${String(detail)})`
}
```

- [ ] **Step 4: `src/agents/types.ts` schreiben**

```ts
import type { Mode } from './policy.ts'

export type SessionRequest = {
  mode: Mode
  /** Die Sitzung arbeitet nur hier. */
  cwd: string
  /** Prompt der Rolle, wird an den System-Prompt von Claude Code angehängt */
  instructions: string
  /** Issue und Kontext */
  prompt: string
  /** JSON-Schema des Ergebnisses */
  schema: Record<string, unknown>
  maxTurns: number
  maxBudgetUsd: number
}

export type SessionResult = { output: unknown; costUsd: number }

/** In Tests ein Fake, sonst `agentSdkSession`. */
export type RunSession = (request: SessionRequest) => Promise<SessionResult>
```

- [ ] **Step 5: `src/agents/errors.ts` schreiben**

```ts
/** Turn- oder Budget-Grenze einer Sitzung erreicht. Der Tick kommentiert und versucht es beim nächsten Mal erneut. */
export class LimitError extends Error {
  readonly reason: string
  readonly costUsd: number
  readonly role: string

  constructor(reason: string, costUsd: number, role = '') {
    super(`Limit erreicht: ${reason}`)
    this.name = 'LimitError'
    this.reason = reason
    this.costUsd = costUsd
    this.role = role
  }
}

/** Die Sitzung lieferte kein gültiges Ergebnis. Nach dem Retry eskaliert der Tick. */
export class InvalidOutputError extends Error {
  readonly costUsd: number
  readonly role: string

  constructor(message: string, costUsd: number, role = '') {
    super(message)
    this.name = 'InvalidOutputError'
    this.costUsd = costUsd
    this.role = role
  }
}
```

- [ ] **Step 6: `src/agents/backend.ts` schreiben**

```ts
import { join } from 'node:path'
import { withoutSecrets } from '../command.ts'

type Env = Record<string, string | undefined>

export type Backend = 'openrouter' | 'claude-login'

const BACKENDS: Backend[] = ['openrouter', 'claude-login']
const DEFAULT_MODEL: Record<Backend, string> = {
  openrouter: 'anthropic/claude-opus-5',
  'claude-login': 'claude-opus-5',
}

export type BackendChoice = {
  backend: Backend
  model: string
  /** Umgebung der Sitzung, immer ohne Geheimnisse */
  sessionEnv: Env
  /** Eigenes Claude-Code-Verzeichnis, muss vor der Sitzung existieren */
  configDir?: string
}

function setting(env: Env, name: string): string | undefined {
  const value = env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/**
 * Bei `openrouter` sieht die Sitzung den Claude-Code-Login nicht: eigenes, leeres
 * Konfigurationsverzeichnis und leerer ANTHROPIC_API_KEY. Stimmt der Token nicht,
 * scheitert sie, statt auf den Login auszuweichen. Den GitHub-Token bekommt sie nie.
 */
export function chooseBackend(env: Env, root: string): BackendChoice | { error: string } {
  const name = setting(env, 'FACTORY_BACKEND') ?? 'openrouter'
  if (!BACKENDS.includes(name as Backend)) {
    return { error: `FACTORY_BACKEND=${name} ist unbekannt. Erlaubt: ${BACKENDS.join(', ')}.` }
  }
  const backend = name as Backend
  const model = setting(env, 'FACTORY_MODEL') ?? DEFAULT_MODEL[backend]
  if (backend === 'claude-login') {
    const apiKey = setting(env, 'ANTHROPIC_API_KEY')
    return {
      backend,
      model,
      sessionEnv: { ...withoutSecrets(env), ...(apiKey === undefined ? {} : { ANTHROPIC_API_KEY: apiKey }) },
    }
  }

  const key = setting(env, 'OPENROUTER_API_KEY')
  if (key === undefined) {
    return { error: 'OPENROUTER_API_KEY fehlt. Die Fabrik läuft über OpenRouter (FACTORY_BACKEND=openrouter).' }
  }
  const configDir = join(root, '.claude-factory')
  return {
    backend,
    model,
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

- [ ] **Step 7: Tests und Typprüfung laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/policy.test.ts test/backend.test.ts`
Expected: PASS, alle Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 8: Commit**

```powershell
git add src/agents/types.ts src/agents/errors.ts src/agents/policy.ts src/agents/backend.ts test/policy.test.ts test/backend.test.ts
git commit -m "Software-Factory: Policy, Backend und Fehlerklassen für Agenten"
```

---

### Task 7: Agent-SDK-Sitzung und Rollenaufruf

`session.ts` hat keinen Unit-Test, weil es nur das SDK aufruft; es wird per Typprüfung und im manuellen Durchlauf (Task 12) geprüft. `role.ts` wird mit einer gefälschten Sitzung getestet.

**Files:**
- Create: `src/agents/session.ts`, `src/agents/role.ts`
- Create: `test/helpers/fake-session.ts`
- Test: `test/role.test.ts`

- [ ] **Step 1: `test/helpers/fake-session.ts` schreiben**

```ts
import type { RunSession, SessionRequest } from '../../src/agents/types.ts'

/** Liefert die vorbereiteten Ausgaben der Reihe nach; ein Error wird geworfen. Jeder Aufruf kostet 0,1 $. */
export function fakeSession(outputs: unknown[]) {
  const requests: SessionRequest[] = []
  const session: RunSession = async (request) => {
    requests.push(request)
    if (outputs.length === 0) throw new Error('keine Ausgabe vorbereitet')
    const next = outputs.shift()
    if (next instanceof Error) throw next
    return { output: next, costUsd: 0.1 }
  }
  return { session, requests }
}
```

- [ ] **Step 2: Failing Test schreiben**

`test/role.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { InvalidOutputError, LimitError } from '../src/agents/errors.ts'
import { ROLE_LIMITS, runRole } from '../src/agents/role.ts'
import { fakeSession } from './helpers/fake-session.ts'

const Out = z.object({ answer: z.string() })
const request = { role: 'refiner' as const, instructions: 'Du bist …', cwd: '/w', prompt: 'Issue', output: Out }

test('gültige Ausgabe: Ergebnis und Laufdaten', async () => {
  const { session, requests } = fakeSession([{ answer: '42' }])
  const { output, run } = await runRole(session, request)
  assert.deepEqual(output, { answer: '42' })
  assert.equal(run.role, 'refiner')
  assert.equal(run.costUsd, 0.1)
  assert.equal(run.result, 'ok')
  assert.equal(requests[0]?.mode, 'read')
  assert.equal(requests[0]?.maxTurns, ROLE_LIMITS.refiner.maxTurns)
  assert.equal(requests[0]?.maxBudgetUsd, ROLE_LIMITS.refiner.maxBudgetUsd)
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
```

- [ ] **Step 3: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/role.test.ts`
Expected: FAIL, Modul fehlt.

- [ ] **Step 4: `src/agents/role.ts` schreiben**

```ts
import { z } from 'zod'
import type { RunRecord } from '../runlog.ts'
import { InvalidOutputError, LimitError } from './errors.ts'
import type { RunSession } from './types.ts'

export type Role = 'refiner' | 'refinement-reviewer'

export const ROLE_LIMITS: Record<Role, { maxTurns: number; maxBudgetUsd: number }> = {
  refiner: { maxTurns: 30, maxBudgetUsd: 1 },
  'refinement-reviewer': { maxTurns: 20, maxBudgetUsd: 0.5 },
}

export type RoleRequest<T> = {
  role: Role
  instructions: string
  cwd: string
  prompt: string
  output: z.ZodType<T>
}

export type RoleResult<T> = { output: T; run: RunRecord }

/**
 * JSON-Schema für `outputFormat`. Ohne `$schema`: zod trägt Draft 2020-12 ein,
 * und Claude Code lehnt das Schema dann als ungültig ab.
 */
export function outputSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>
  return rest
}

const ATTEMPTS = 2

export async function runRole<T>(session: RunSession, request: RoleRequest<T>): Promise<RoleResult<T>> {
  const started = performance.now()
  let cost = 0
  let lastError = ''
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const result = await session({
        mode: 'read',
        cwd: request.cwd,
        instructions: request.instructions,
        prompt: request.prompt,
        schema: outputSchema(request.output),
        ...ROLE_LIMITS[request.role],
      })
      cost += result.costUsd
      const parsed = request.output.safeParse(result.output)
      if (parsed.success) {
        const durationMs = Math.round(performance.now() - started)
        return { output: parsed.data, run: { role: request.role, costUsd: cost, durationMs, result: 'ok' } }
      }
      lastError = parsed.error.message
    } catch (error) {
      if (error instanceof LimitError) throw new LimitError(error.reason, cost + error.costUsd, request.role)
      if (!(error instanceof InvalidOutputError)) throw error
      cost += error.costUsd
      lastError = error.message
    }
  }
  throw new InvalidOutputError(`Ungültige Ausgabe von ${request.role}: ${lastError}`, cost, request.role)
}
```

- [ ] **Step 5: Test laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/role.test.ts`
Expected: PASS, 5 Tests.

- [ ] **Step 6: `src/agents/session.ts` schreiben**

```ts
import { query, type HookCallback, type SDKResultMessage } from '@anthropic-ai/claude-agent-sdk'
import { InvalidOutputError, LimitError } from './errors.ts'
import { decide, describeCall, type Mode } from './policy.ts'
import type { RunSession } from './types.ts'

export type SessionConfig = {
  model: string
  log: (message: string) => void
  /** Umgebung des Claude-Code-Prozesses: ohne Geheimnisse, ggf. mit OpenRouter-Zugang */
  env: Record<string, string | undefined>
}

const TOOLS: Record<Mode, string[]> = {
  read: ['Read', 'Grep', 'Glob'],
}

const LIMITS = new Set(['error_max_turns', 'error_max_budget_usd'])

/** Der einzige Ort, der das Agent SDK anfasst. */
export function agentSdkSession(config: SessionConfig): RunSession {
  return async (request) => {
    // Greift bei jedem Tool-Aufruf. canUseTool würde lesende Tools nicht sehen.
    const guard: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PreToolUse') return {}
      const toolInput = (input.tool_input ?? {}) as Record<string, unknown>
      const decision = decide(input.tool_name, toolInput, { mode: request.mode, cwd: request.cwd })
      if (!decision.allow) config.log(`  abgelehnt: ${describeCall(input.tool_name, toolInput)}: ${decision.reason}`)
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: decision.allow ? 'allow' : 'deny',
          permissionDecisionReason: decision.allow ? undefined : decision.reason,
        },
      }
    }

    let result: SDKResultMessage | undefined
    for await (const message of query({
      prompt: request.prompt,
      options: {
        cwd: request.cwd,
        model: config.model,
        tools: TOOLS[request.mode],
        permissionMode: 'dontAsk',
        // Keine Nutzer- oder Projekteinstellungen, kein CLAUDE.md aus dem Produkt-Repo
        settingSources: [],
        systemPrompt: { type: 'preset', preset: 'claude_code', append: request.instructions },
        outputFormat: { type: 'json_schema', schema: request.schema },
        maxTurns: request.maxTurns,
        maxBudgetUsd: request.maxBudgetUsd,
        hooks: { PreToolUse: [{ hooks: [guard], onFailure: 'block' }] },
        env: config.env,
      },
    })) {
      if (message.type === 'result') result = message
    }

    if (result === undefined) throw new Error('Sitzung ohne Ergebnis beendet.')
    const cost = result.total_cost_usd
    if (LIMITS.has(result.subtype)) throw new LimitError(result.subtype, cost)
    if (result.subtype === 'error_max_structured_output_retries') {
      throw new InvalidOutputError('Sitzung lieferte kein gültiges strukturiertes Ergebnis.', cost)
    }
    if (result.subtype !== 'success') throw new Error(`Sitzung abgebrochen: ${result.subtype} (${cost.toFixed(2)} $)`)
    if (result.structured_output === undefined) throw new InvalidOutputError('Sitzung ohne strukturiertes Ergebnis.', cost)
    return { output: result.structured_output, costUsd: cost }
  }
}
```

- [ ] **Step 7: Typprüfung laufen lassen**

Run: `npm run typecheck`
Expected: Exit-Code 0. Meldet tsc, dass ein `subtype`-Literal nicht im Typ von `SDKResultMessage['subtype']` vorkommt, in `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts` nach `subtype:` suchen und die Literale an die dort definierten Werte anpassen.

- [ ] **Step 8: Commit**

```powershell
git add src/agents/session.ts src/agents/role.ts test/helpers/fake-session.ts test/role.test.ts
git commit -m "Software-Factory: Agent-SDK-Sitzung und Rollenaufruf mit Retry"
```

---

### Task 8: Step-Typen, Issue-Kontext und Refinement-Schritt

**Files:**
- Create: `src/steps/types.ts`, `src/steps/context.ts`, `src/steps/refinement.ts`
- Create: `src/agents/prompts/refiner.md`
- Test: `test/context.test.ts`, `test/refinement.test.ts`

- [ ] **Step 1: `src/steps/types.ts` schreiben**

```ts
import type { Comment, Issue } from '../github/types.ts'
import type { Status } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'

export type IssueContext = { issue: Issue; comments: Comment[]; status: Status; runId: string }

/**
 * Was der Tick nach GitHub schreibt: zuerst `comments` (fertig mit Marker), dann `body`,
 * zuletzt das Label zu `status`.
 */
export type Outcome = { status: Status; body?: string; comments: string[]; runs: RunRecord[] }

export type StepHandler = (ctx: IssueContext) => Promise<Outcome>
```

- [ ] **Step 2: Failing Tests schreiben**

`test/context.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withMarker } from '../src/github/markers.ts'
import { withSpec } from '../src/issue.ts'
import { describeIssue, fence } from '../src/steps/context.ts'
import { comment, issue } from './helpers/fake-github.ts'

test('fence entschärft die Endmarke im Text', () => {
  assert.equal(fence('X', 'a X>>> b'), '<<<X\na X> > > b\nX>>>')
})

test('ohne Spezifikation und Verlauf nur die Anforderung', () => {
  const text = describeIssue(issue(1, [], 'Notizen anlegen'), [])
  assert.equal(text, '<<<ANFORDERUNG\n# Ticket 1\n\nNotizen anlegen\nANFORDERUNG>>>')
})

test('Spezifikation und Verlauf mit Absender, fremde Kommentare fehlen', () => {
  const body = withSpec('Notizen anlegen', 'S1')
  const comments = [
    comment(withMarker({ kind: 'questions', role: 'refiner', run: 'r1' }, '1. Wie lang?')),
    comment('Höchstens 500 Zeichen.', 'OWNER', 'mensch'),
    comment('Spam', 'NONE', 'fremd'),
  ]
  const text = describeIssue(issue(1, [], body), comments)
  assert.match(text, /<<<SPEZIFIKATION\nS1\nSPEZIFIKATION>>>/)
  assert.match(text, /Fabrik \(refiner, questions\)\n1\. Wie lang\?/)
  assert.match(text, /Mensch \(mensch\)\nHöchstens 500 Zeichen\./)
  assert.doesNotMatch(text, /Spam/)
  assert.doesNotMatch(text, /factory:kind/)
})
```

`test/refinement.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf } from '../src/github/markers.ts'
import { SPEC_HEADING, specOf, withSpec } from '../src/issue.ts'
import { createRefinementStep } from '../src/steps/refinement.ts'
import { comment, issue } from './helpers/fake-github.ts'
import { fakeSession } from './helpers/fake-session.ts'

const output = (questions: string[] = []) => ({
  description: 'Man kann Notizen anlegen.\n\nAnnahmen: keine Anmeldung.',
  acceptanceCriteria: ['Wenn ich eine Notiz speichere, dann steht sie in der Liste.'],
  questions,
})

const ctx = (body = 'Notizen anlegen', comments = [] as ReturnType<typeof comment>[]) => ({
  issue: issue(1, [], body),
  comments,
  status: 'neu' as const,
  runId: 'r1',
})

test('ohne Rückfragen: Spezifikation in die Beschreibung, weiter ins Review', async () => {
  const { session } = fakeSession([output()])
  const outcome = await createRefinementStep({ session, cwd: '/w' })(ctx())
  assert.equal(outcome.status, 'refinement-review')
  assert.ok((outcome.body ?? '').startsWith(`Notizen anlegen\n\n${SPEC_HEADING}`))
  assert.match(specOf(outcome.body ?? '') ?? '', /1\. Wenn ich eine Notiz speichere/)
  assert.equal(outcome.comments.length, 1)
  assert.deepEqual(markerOf(outcome.comments[0] ?? ''), { kind: 'spec', role: 'refiner', run: 'r1' })
  assert.equal(outcome.runs[0]?.role, 'refiner')
})

test('mit Rückfragen: Fragen als Kommentar, wartet auf Antwort', async () => {
  const { session } = fakeSession([output(['Sollen Notizen Titel haben?'])])
  const outcome = await createRefinementStep({ session, cwd: '/w' })(ctx())
  assert.equal(outcome.status, 'wartet-auf-antwort')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'questions')
  assert.match(outcome.comments[0] ?? '', /1\. Sollen Notizen Titel haben\?/)
  assert.ok(specOf(outcome.body ?? '') !== undefined)
})

test('Prompt enthält Anforderung, bisherige Spezifikation und Antwort des Menschen', async () => {
  const { session, requests } = fakeSession([output()])
  const body = withSpec('Notizen anlegen', 'alte Fassung')
  await createRefinementStep({ session, cwd: '/w' })(ctx(body, [comment('Ja, mit Titel.')]))
  const prompt = requests[0]?.prompt ?? ''
  assert.match(prompt, /Notizen anlegen/)
  assert.match(prompt, /alte Fassung/)
  assert.match(prompt, /Ja, mit Titel\./)
  assert.match(requests[0]?.instructions ?? '', /Refiner/)
  assert.equal(requests[0]?.cwd, '/w')
})

test('vorhandene Spezifikation wird ersetzt, nicht verdoppelt', async () => {
  const { session } = fakeSession([output()])
  const outcome = await createRefinementStep({ session, cwd: '/w' })(ctx(withSpec('Notizen anlegen', 'alt')))
  assert.equal((outcome.body ?? '').split(SPEC_HEADING).length, 2)
  assert.doesNotMatch(outcome.body ?? '', /\balt\b/)
})
```

- [ ] **Step 3: Tests laufen lassen, sie schlagen fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/context.test.ts test/refinement.test.ts`
Expected: FAIL, Module fehlen.

- [ ] **Step 4: `src/steps/context.ts` schreiben**

```ts
import { isTrusted, markerOf, stripMarker } from '../github/markers.ts'
import type { Comment, Issue } from '../github/types.ts'
import { requestOf, specOf } from '../issue.ts'

/** Markierter Block. Die Endmarke im Text wird entschärft, damit er den Block nicht schließt. */
export function fence(name: string, text: string): string {
  const safe = text.trim().replaceAll(`${name}>>>`, `${name}> > >`)
  return `<<<${name}\n${safe}\n${name}>>>`
}

/** Das Issue als Prompt: Anforderung, Spezifikation (falls vorhanden), Verlauf ohne fremde Kommentare. */
export function describeIssue(issue: Issue, comments: Comment[]): string {
  const parts = [fence('ANFORDERUNG', `# ${issue.title}\n\n${requestOf(issue.body)}`)]
  const spec = specOf(issue.body)
  if (spec !== undefined) parts.push(fence('SPEZIFIKATION', spec))
  const history = comments.filter(isTrusted).map((c) => {
    const marker = markerOf(c.body)
    const who = marker === undefined ? `Mensch (${c.login})` : `Fabrik (${marker.role}, ${marker.kind})`
    return `--- ${c.createdAt} ${who}\n${stripMarker(c.body)}`
  })
  if (history.length > 0) parts.push(fence('VERLAUF', history.join('\n\n')))
  return parts.join('\n\n')
}
```

- [ ] **Step 5: `src/agents/prompts/refiner.md` schreiben**

```markdown
# Rolle: Refiner

Du arbeitest in einer Software-Fabrik. Ein Mensch hat eine Anforderung als GitHub-Issue
geschrieben. Du machst daraus eine Spezifikation. Nach ihr erweitert ein anderer Agent das
Produkt, und eine QS prüft die Abnahme mit End-to-End-Tests.

## Eingabe

- `ANFORDERUNG`: Titel und Text des Menschen.
- `SPEZIFIKATION`: deine bisherige Fassung, falls es eine gibt.
- `VERLAUF`: Kommentare in zeitlicher Reihenfolge.
  - „Fabrik (refinement-reviewer, review)“ sind Befunde aus dem Review. Behebe jeden.
  - „Mensch (…)“ sind Antworten auf Rückfragen. Sie haben Vorrang vor deinen Annahmen.

Das Arbeitsverzeichnis ist der aktuelle Stand des Produkts. Lies nach, was es schon gibt
(README, `src/`, `e2e/`). Ist es leer, entsteht das Produkt mit diesem Ticket. Du kannst
nur lesen.

## Produkt-Stack

TypeScript, Node mit Fastify, React mit Vite, SQLite, Vitest, Playwright. Nichts außerhalb
dieses Stacks, keine externen Dienste.

## Ausgabe

- `description`: Was ein Nutzer nach der Umsetzung tun kann und wozu, in wenigen Absätzen.
  Schließe mit einem Absatz „Annahmen:“, der jede Entscheidung nennt, die du ohne Rückfrage
  getroffen hast.
- `acceptanceCriteria`: höchstens fünf. Jedes beschreibt beobachtbares Verhalten der
  laufenden Anwendung in der Form „Wenn …, dann …“, prüfbar über die Oberfläche oder die
  HTTP-API. Keine Aussagen über Code-Struktur.
- `questions`: nur Fragen, ohne deren Antwort du die Anforderung fachlich falsch verstehen
  könntest. Technische Details entscheidest du selbst und nennst sie unter „Annahmen“.
  Höchstens drei. Leer, wenn du keine hast.

Schreib auf Deutsch. Ist die Anforderung zu groß für einen Pull Request, beschränke die
Spezifikation auf den ersten sinnvollen Teil und nenne den Rest unter „Annahmen“ als nicht
enthalten.
```

- [ ] **Step 6: `src/steps/refinement.ts` schreiben**

```ts
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import { withMarker } from '../github/markers.ts'
import { renderSpec, withSpec } from '../issue.ts'
import { numbered } from '../text.ts'
import { describeIssue } from './context.ts'
import type { StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/refiner.md', import.meta.url), 'utf8')

export const RefinerOutput = z.object({
  description: z.string().min(1),
  acceptanceCriteria: z.array(z.string().min(1)).min(1),
  questions: z.array(z.string().min(1)),
})

export type RefinementDeps = { session: RunSession; cwd: string }

/** Für `neu` und `refinement`. */
export function createRefinementStep(deps: RefinementDeps): StepHandler {
  return async (ctx) => {
    const { output, run } = await runRole(deps.session, {
      role: 'refiner',
      instructions: INSTRUCTIONS,
      cwd: deps.cwd,
      prompt: describeIssue(ctx.issue, ctx.comments),
      output: RefinerOutput,
    })
    const body = withSpec(ctx.issue.body, renderSpec(output.description, output.acceptanceCriteria))
    if (output.questions.length > 0) {
      const text = `Rückfragen zur Anforderung:\n\n${numbered(output.questions)}\n\nBitte als Kommentar antworten.`
      return {
        status: 'wartet-auf-antwort',
        body,
        comments: [withMarker({ kind: 'questions', role: 'refiner', run: ctx.runId }, text)],
        runs: [run],
      }
    }
    return {
      status: 'refinement-review',
      body,
      comments: [
        withMarker(
          { kind: 'spec', role: 'refiner', run: ctx.runId },
          'Spezifikation in der Issue-Beschreibung aktualisiert. Geht ins Review.',
        ),
      ],
      runs: [run],
    }
  }
}
```

- [ ] **Step 7: Tests und Typprüfung laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/context.test.ts test/refinement.test.ts`
Expected: PASS, alle Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 8: Commit**

```powershell
git add src/steps/types.ts src/steps/context.ts src/steps/refinement.ts src/agents/prompts/refiner.md test/context.test.ts test/refinement.test.ts
git commit -m "Software-Factory: Refiner"
```

---

### Task 9: Definition of Ready und Refinement-Review

**Files:**
- Create: `definition-of-ready.md`
- Create: `src/agents/prompts/refinement-reviewer.md`, `src/steps/refinement-review.ts`
- Test: `test/refinement-review.test.ts`

- [ ] **Step 1: `definition-of-ready.md` schreiben**

```markdown
# Definition of Ready

Ein Ticket ist bereit für die Umsetzung, wenn alle Punkte erfüllt sind.

1. Die Beschreibung sagt, wer was wozu tun kann. Fachbegriffe sind erklärt oder eindeutig.
2. Jedes Akzeptanzkriterium beschreibt beobachtbares Verhalten der laufenden Anwendung
   (Oberfläche oder HTTP-API) und lässt sich mit einem automatisierten End-to-End-Test prüfen.
3. Die Akzeptanzkriterien widersprechen weder einander noch der Anforderung noch den
   Antworten des Menschen im Verlauf.
4. Fehlerfälle und Grenzen (leere Eingaben, ungültige Werte, nicht gefundene Daten) sind
   abgedeckt, soweit die Anforderung sie berührt.
5. Der Umfang passt in einen Pull Request: höchstens fünf Akzeptanzkriterien, keine
   voneinander unabhängigen Funktionen.
6. Das Ticket verträgt sich mit dem vorhandenen Produkt. Änderungen an bestehendem
   Verhalten sind ausdrücklich genannt.
7. Getroffene Annahmen stehen in der Beschreibung. Fachlich offene Fragen gibt es keine.
8. Nichts verlangt Technik außerhalb des Stacks (TypeScript, Fastify, React mit Vite,
   SQLite) oder externe Dienste.
```

- [ ] **Step 2: Failing Test schreiben**

`test/refinement-review.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment } from '../src/github/types.ts'
import { withSpec } from '../src/issue.ts'
import { InvalidOutputError } from '../src/agents/errors.ts'
import { MAX_REVIEW_ROUNDS, createRefinementReviewStep } from '../src/steps/refinement-review.ts'
import { comment, issue } from './helpers/fake-github.ts'
import { fakeSession } from './helpers/fake-session.ts'

const DOR = '# Definition of Ready\n1. Kriterium eins'
const body = withSpec('Notizen anlegen', '### Beschreibung\nX\n\n### Akzeptanzkriterien\n1. Wenn A, dann B.')

const ctx = (comments: Comment[] = [], issueBody = body) => ({
  issue: issue(1, ['status:refinement-review'], issueBody),
  comments,
  status: 'refinement-review' as const,
  runId: 'r9',
})

const step = (outputs: unknown[]) => {
  const fake = fakeSession(outputs)
  return { ...fake, handler: createRefinementReviewStep({ session: fake.session, cwd: '/w', definitionOfReady: DOR }) }
}

const reviewComment = (n: number) =>
  comment(withMarker({ kind: 'review', role: 'refinement-reviewer', run: `x${n}` }, `Runde ${n}`))

test('ready: bereit für die Umsetzung', async () => {
  const { handler } = step([{ verdict: 'ready', findings: [], questions: [] }])
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'ready-for-dev')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'ready')
  assert.equal(outcome.body, undefined)
})

test('ask: Rückfragen an den Menschen', async () => {
  const { handler } = step([{ verdict: 'ask', findings: [], questions: ['Wer darf löschen?'] }])
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'wartet-auf-antwort')
  assert.deepEqual(markerOf(outcome.comments[0] ?? ''), { kind: 'questions', role: 'refinement-reviewer', run: 'r9' })
  assert.match(outcome.comments[0] ?? '', /1\. Wer darf löschen\?/)
})

test('revise in Runde 1: zurück ins Refinement mit Befunden', async () => {
  const { handler } = step([{ verdict: 'revise', findings: ['(2) Kriterium 1 ist nicht beobachtbar.'], questions: [] }])
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'refinement')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'review')
  assert.match(outcome.comments[0] ?? '', new RegExp(`Review-Runde 1 von ${MAX_REVIEW_ROUNDS}`))
  assert.match(outcome.comments[0] ?? '', /nicht beobachtbar/)
})

test('revise in der letzten Runde: eskaliert', async () => {
  const { handler } = step([{ verdict: 'revise', findings: ['(5) zu groß'], questions: [] }])
  const previous = Array.from({ length: MAX_REVIEW_ROUNDS - 1 }, (_, i) => reviewComment(i + 1))
  const outcome = await handler(ctx(previous))
  assert.equal(outcome.status, 'eskaliert')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'escalated')
  assert.match(outcome.comments[0] ?? '', /\(5\) zu groß/)
})

test('revise ohne Befunde ist ungültig', async () => {
  const { handler } = step([
    { verdict: 'revise', findings: [], questions: [] },
    { verdict: 'revise', findings: [], questions: [] },
  ])
  await assert.rejects(handler(ctx()), InvalidOutputError)
})

test('ohne Spezifikation kein Agentenlauf, zurück ins Refinement', async () => {
  const { handler, requests } = step([])
  const outcome = await handler(ctx([], 'Notizen anlegen'))
  assert.equal(outcome.status, 'refinement')
  assert.equal(requests.length, 0)
  assert.deepEqual(outcome.runs, [])
})

test('Prompt enthält Definition of Ready und Spezifikation', async () => {
  const { handler, requests } = step([{ verdict: 'ready', findings: [], questions: [] }])
  await handler(ctx())
  const prompt = requests[0]?.prompt ?? ''
  assert.match(prompt, /<<<DEFINITION_OF_READY\n# Definition of Ready/)
  assert.match(prompt, /<<<SPEZIFIKATION/)
  assert.match(requests[0]?.instructions ?? '', /Refinement-Reviewer/)
})
```

- [ ] **Step 3: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/refinement-review.test.ts`
Expected: FAIL, Modul fehlt.

- [ ] **Step 4: `src/agents/prompts/refinement-reviewer.md` schreiben**

```markdown
# Rolle: Refinement-Reviewer

Du prüfst eine Spezifikation gegen die Definition of Ready, bevor sie umgesetzt wird. Du
schreibst sie nicht selbst um.

## Eingabe

- `DEFINITION_OF_READY`: die Kriterien, nummeriert.
- `ANFORDERUNG`: Titel und Text des Menschen.
- `SPEZIFIKATION`: die Fassung des Refiners.
- `VERLAUF`: Kommentare, darunter deine früheren Befunde und Antworten des Menschen.

Das Arbeitsverzeichnis ist der aktuelle Stand des Produkts, nur lesbar. Prüfe Kriterium 6
dagegen.

## Ausgabe

- `verdict`
  - `ready`: Alle Kriterien sind erfüllt.
  - `revise`: Der Refiner kann die Mängel ohne den Menschen beheben.
  - `ask`: Nur der Mensch kann die Mängel beheben, weil fachlich etwas offen ist, das keine
    vernünftige Annahme schließt.
- `findings`: bei `revise` je Mangel ein Satz, beginnend mit der Nummer des verletzten
  Kriteriums in Klammern, z. B. „(2) Akzeptanzkriterium 3 ist nicht beobachtbar: …“. Bei
  `ready` optional Hinweise, sonst leer.
- `questions`: bei `ask` die Fragen an den Menschen, sonst leer.

Sei streng bei den Kriterien 2, 3 und 5. Bemängle keine Formulierungen, die das Verständnis
nicht berühren. Wiederhole keinen Befund, den der Refiner laut Verlauf schon behoben hat.
```

- [ ] **Step 5: `src/steps/refinement-review.ts` schreiben**

```ts
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import { countFactoryComments, withMarker, type CommentKind } from '../github/markers.ts'
import { specOf } from '../issue.ts'
import type { Status } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'
import { numbered } from '../text.ts'
import { describeIssue, fence } from './context.ts'
import type { Outcome, StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/refinement-reviewer.md', import.meta.url), 'utf8')
const ROLE = 'refinement-reviewer'

export const MAX_REVIEW_ROUNDS = 3

export const ReviewerOutput = z
  .object({
    verdict: z.enum(['ready', 'revise', 'ask']),
    findings: z.array(z.string().min(1)),
    questions: z.array(z.string().min(1)),
  })
  .refine((o) => o.verdict !== 'revise' || o.findings.length > 0, { message: 'revise braucht findings' })
  .refine((o) => o.verdict !== 'ask' || o.questions.length > 0, { message: 'ask braucht questions' })

export type RefinementReviewDeps = { session: RunSession; cwd: string; definitionOfReady: string }

export function createRefinementReviewStep(deps: RefinementReviewDeps): StepHandler {
  return async (ctx) => {
    const reply = (status: Status, kind: CommentKind, text: string, runs: RunRecord[]): Outcome => ({
      status,
      comments: [withMarker({ kind, role: ROLE, run: ctx.runId }, text)],
      runs,
    })

    if (specOf(ctx.issue.body) === undefined) {
      return reply('refinement', 'review', 'Keine Spezifikation in der Issue-Beschreibung gefunden. Zurück ins Refinement.', [])
    }

    const { output, run } = await runRole(deps.session, {
      role: ROLE,
      instructions: INSTRUCTIONS,
      cwd: deps.cwd,
      prompt: `${fence('DEFINITION_OF_READY', deps.definitionOfReady)}\n\n${describeIssue(ctx.issue, ctx.comments)}`,
      output: ReviewerOutput,
    })

    switch (output.verdict) {
      case 'ready': {
        const hints = output.findings.length > 0 ? `\n\nHinweise:\n${numbered(output.findings)}` : ''
        return reply('ready-for-dev', 'ready', `Definition of Ready erfüllt. Bereit für die Umsetzung.${hints}`, [run])
      }
      case 'ask':
        return reply(
          'wartet-auf-antwort',
          'questions',
          `Rückfragen aus dem Review:\n\n${numbered(output.questions)}\n\nBitte als Kommentar antworten.`,
          [run],
        )
      case 'revise': {
        const round = countFactoryComments(ctx.comments, 'review', ROLE) + 1
        if (round >= MAX_REVIEW_ROUNDS) {
          return reply(
            'eskaliert',
            'escalated',
            `Nach ${MAX_REVIEW_ROUNDS} Review-Runden nicht bereit:\n\n${numbered(output.findings)}\n\n` +
              'Zum Fortsetzen ein anderes Status-Label setzen.',
            [run],
          )
        }
        return reply(
          'refinement',
          'review',
          `Review-Runde ${round} von ${MAX_REVIEW_ROUNDS}, nicht bereit:\n\n${numbered(output.findings)}`,
          [run],
        )
      }
    }
  }
}
```

- [ ] **Step 6: Test und Typprüfung laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/refinement-review.test.ts`
Expected: PASS, 7 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0. Meldet tsc für `ReviewerOutput` in `runRole`, dass der Typ nicht zu `z.ZodType<T>` passt, `RoleRequest.output` auf `z.ZodType<T, unknown>` ändern.

- [ ] **Step 7: Commit**

```powershell
git add definition-of-ready.md src/agents/prompts/refinement-reviewer.md src/steps/refinement-review.ts test/refinement-review.test.ts
git commit -m "Software-Factory: Refinement-Review gegen die Definition of Ready"
```

---

### Task 10: Warten auf Antwort

**Files:**
- Create: `src/steps/waiting.ts`
- Test: `test/waiting.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/waiting.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withMarker } from '../src/github/markers.ts'
import type { Comment } from '../src/github/types.ts'
import { waitingStep } from '../src/steps/waiting.ts'
import { comment, issue } from './helpers/fake-github.ts'

const questions = () => comment(withMarker({ kind: 'questions', role: 'refiner', run: 'r1' }, '1. Frage?'))

const run = (comments: Comment[]) =>
  waitingStep({ issue: issue(1, ['status:wartet-auf-antwort']), comments, status: 'wartet-auf-antwort', runId: 'r2' })

test('Antwort des Menschen nach der Frage: zurück ins Refinement', async () => {
  const outcome = await run([questions(), comment('Antwort')])
  assert.deepEqual(outcome, { status: 'refinement', comments: [], runs: [] })
})

test('noch keine Antwort: Status bleibt', async () => {
  const outcome = await run([comment('alter Kommentar'), questions()])
  assert.equal(outcome.status, 'wartet-auf-antwort')
})

test('Kommentar ohne Schreibrecht zählt nicht als Antwort', async () => {
  const outcome = await run([questions(), comment('Spam', 'NONE', 'fremd')])
  assert.equal(outcome.status, 'wartet-auf-antwort')
})

test('Kommentar der Fabrik zählt nicht als Antwort', async () => {
  const outcome = await run([questions(), comment(withMarker({ kind: 'abort', role: 'fabrik', run: 'r3' }, 'x'))])
  assert.equal(outcome.status, 'wartet-auf-antwort')
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/waiting.test.ts`
Expected: FAIL, Modul fehlt.

- [ ] **Step 3: `src/steps/waiting.ts` schreiben**

```ts
import { isTrusted, markerOf } from '../github/markers.ts'
import type { StepHandler } from './types.ts'

/** Kein Agent: prüft nur, ob der Mensch nach der letzten Rückfrage geantwortet hat. */
export const waitingStep: StepHandler = async (ctx) => {
  const lastQuestion = ctx.comments.findLastIndex((c) => isTrusted(c) && markerOf(c.body)?.kind === 'questions')
  const answered = ctx.comments
    .slice(lastQuestion + 1)
    .some((c) => isTrusted(c) && markerOf(c.body) === undefined)
  return { status: answered ? 'refinement' : ctx.status, comments: [], runs: [] }
}
```

- [ ] **Step 4: Test laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/waiting.test.ts`
Expected: PASS, 4 Tests.

- [ ] **Step 5: Commit**

```powershell
git add src/steps/waiting.ts test/waiting.test.ts
git commit -m "Software-Factory: Warten auf Antwort des Menschen"
```

---

### Task 11: Tick

**Files:**
- Create: `src/tick.ts`
- Test: `test/tick.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/tick.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { InvalidOutputError, LimitError } from '../src/agents/errors.ts'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Status } from '../src/lifecycle.ts'
import type { StepHandler } from '../src/steps/types.ts'
import { waitingStep } from '../src/steps/waiting.ts'
import { runTick, type TickDeps } from '../src/tick.ts'
import { comment, fakeGitHub, issue, type FakeIssue } from './helpers/fake-github.ts'

const to =
  (status: Status, costUsd = 0): StepHandler =>
  async (ctx) => ({
    status,
    body: `${ctx.issue.body}\n\nergänzt`,
    comments: [withMarker({ kind: 'spec', role: 'refiner', run: ctx.runId }, 'erledigt')],
    runs: costUsd > 0 ? [{ role: 'refiner', costUsd, durationMs: 5, result: 'ok' }] : [],
  })

async function setup(issues: FakeIssue[], handlers: TickDeps['handlers'], extra: Partial<TickDeps> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'tick-'))
  const gh = fakeGitHub(issues)
  const lines: string[] = []
  const deps: TickDeps = {
    api: gh.api,
    handlers,
    lockPath: join(dir, 'tick.lock'),
    runLogPath: join(dir, 'runs.jsonl'),
    tickBudgetUsd: 10,
    log: (message) => lines.push(message),
    newRunId: () => 'r1',
    now: () => new Date('2026-11-27T12:00:00.000Z'),
    ...extra,
  }
  return { gh, deps, lines }
}

test('jedes Issue geht um höchstens einen Schritt weiter, Status-Label zuletzt', async () => {
  const { gh, deps, lines } = await setup(
    [
      issue(1, []),
      issue(2, ['status:wartet-auf-antwort'], 'B', [
        comment(withMarker({ kind: 'questions', role: 'refiner', run: 'r0' }, '1. ?')),
        comment('Antwort'),
      ]),
      issue(3, ['status:ready-for-dev']),
    ],
    { neu: to('refinement-review'), 'wartet-auf-antwort': waitingStep },
  )
  const summary = await runTick(deps)
  assert.deepEqual(summary, { advanced: 2, failed: 0, spentUsd: 0 })
  assert.deepEqual(gh.calls, [
    'addComment #1',
    'updateBody #1',
    'ensureLabels status:refinement-review',
    'setLabels #1 status:refinement-review',
    'ensureLabels status:refinement',
    'setLabels #2 status:refinement',
  ])
  assert.deepEqual(gh.issues[2]?.labels, ['status:ready-for-dev'])
  assert.ok(lines.some((l) => l.includes('#3: ready-for-dev, kein Schritt.')))
})

test('Lock vorhanden: Abbruch ohne GitHub-Aufrufe', async () => {
  const { gh, deps } = await setup([issue(1, [])], { neu: to('refinement-review') })
  await writeFile(deps.lockPath, '1\n')
  await assert.rejects(runTick(deps), /Läuft schon ein Tick/)
  assert.deepEqual(gh.calls, [])
})

test('unerlaubter Übergang: Tick bricht ab, nichts geschrieben, Lock entfernt', async () => {
  const { gh, deps } = await setup([issue(1, [])], { neu: to('erledigt') })
  await assert.rejects(runTick(deps), /nicht erlaubt/)
  assert.deepEqual(gh.calls, [])
  assert.equal(existsSync(deps.lockPath), false)
})

test('LimitError beim ersten Mal: Kommentar, Status bleibt', async () => {
  const limit: StepHandler = async () => {
    throw new LimitError('error_max_budget_usd', 0.5, 'refiner')
  }
  const { gh, deps } = await setup([issue(1, [])], { neu: limit })
  const summary = await runTick(deps)
  assert.equal(summary.advanced, 0)
  assert.equal(summary.spentUsd, 0.5)
  assert.deepEqual(gh.issues[0]?.labels, [])
  assert.equal(markerOf(gh.issues[0]?.comments[0]?.body ?? '')?.kind, 'abort')
})

test('LimitError zum zweiten Mal in Folge: eskaliert', async () => {
  const limit: StepHandler = async () => {
    throw new LimitError('error_max_turns', 0.5, 'refiner')
  }
  const previous = comment(withMarker({ kind: 'abort', role: 'fabrik', run: 'r0' }, 'abgebrochen'))
  const { gh, deps } = await setup([issue(1, [], 'A', [previous])], { neu: limit })
  await runTick(deps)
  assert.deepEqual(gh.issues[0]?.labels, ['status:eskaliert'])
  assert.equal(markerOf(gh.issues[0]?.comments[1]?.body ?? '')?.kind, 'escalated')
})

test('InvalidOutputError: eskaliert mit Meldung', async () => {
  const invalid: StepHandler = async () => {
    throw new InvalidOutputError('Ungültige Ausgabe von refiner: x', 0.2, 'refiner')
  }
  const { gh, deps } = await setup([issue(1, [])], { neu: invalid })
  await runTick(deps)
  assert.deepEqual(gh.issues[0]?.labels, ['status:eskaliert'])
  assert.match(gh.issues[0]?.comments[0]?.body ?? '', /Ungültige Ausgabe von refiner/)
})

test('anderer Fehler im Handler: gezählt, nichts geschrieben, nächstes Issue läuft', async () => {
  const broken: StepHandler = async (ctx) => {
    if (ctx.issue.number === 1) throw new Error('kaputt')
    return to('refinement-review')(ctx)
  }
  const { gh, deps, lines } = await setup([issue(1, []), issue(2, [])], { neu: broken })
  const summary = await runTick(deps)
  assert.deepEqual(summary, { advanced: 1, failed: 1, spentUsd: 0 })
  assert.deepEqual(gh.issues[0]?.labels, [])
  assert.deepEqual(gh.issues[1]?.labels, ['status:refinement-review'])
  assert.ok(lines.some((l) => l.includes('#1 neu gescheitert: kaputt')))
})

test('Schreibfehler bei GitHub: gezählt, nächstes Issue läuft', async () => {
  const { gh, deps } = await setup([issue(1, []), issue(2, [])], { neu: to('refinement-review') })
  const addComment = gh.api.addComment
  gh.api.addComment = async (number, body) => {
    if (number === 1) throw new Error('GitHub POST: 502')
    await addComment(number, body)
  }
  const summary = await runTick(deps)
  assert.equal(summary.failed, 1)
  assert.deepEqual(gh.issues[0]?.labels, [])
  assert.deepEqual(gh.issues[1]?.labels, ['status:refinement-review'])
})

test('Tick-Budget erreicht: übrige Issues bleiben liegen', async () => {
  const { gh, deps, lines } = await setup([issue(1, []), issue(2, [])], { neu: to('refinement-review', 2) }, {
    tickBudgetUsd: 1,
  })
  const summary = await runTick(deps)
  assert.equal(summary.advanced, 1)
  assert.deepEqual(gh.issues[1]?.labels, [])
  assert.ok(lines.some((l) => l.includes('Tick-Budget')))
})

test('runs.jsonl: eine Zeile je Agentenlauf mit Issue und Ausgangsstatus', async () => {
  const { deps } = await setup([issue(1, [])], { neu: to('refinement-review', 0.4) })
  await runTick(deps)
  const line = JSON.parse((await readFile(deps.runLogPath, 'utf8')).trim())
  assert.deepEqual(line, {
    role: 'refiner',
    costUsd: 0.4,
    durationMs: 5,
    result: 'ok',
    time: '2026-11-27T12:00:00.000Z',
    runId: 'r1',
    issue: 1,
    status: 'neu',
  })
})

test('unklares Status-Label: übersprungen', async () => {
  const { gh, deps, lines } = await setup([issue(1, ['status:quatsch'])], { neu: to('refinement-review') })
  await runTick(deps)
  assert.deepEqual(gh.calls, [])
  assert.ok(lines.some((l) => l.includes('#1: Status-Labels unklar')))
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/tick.test.ts`
Expected: FAIL, Modul fehlt.

- [ ] **Step 3: `src/tick.ts` schreiben**

```ts
import { randomUUID } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { InvalidOutputError, LimitError } from './agents/errors.ts'
import { lastFactoryMarker, withMarker } from './github/markers.ts'
import type { GitHubApi, Issue } from './github/types.ts'
import { assertTransition, statusLabel, statusOf, withStatus, type Status } from './lifecycle.ts'
import { appendRuns, type RunRecord } from './runlog.ts'
import type { IssueContext, Outcome, StepHandler } from './steps/types.ts'

export type TickDeps = {
  api: GitHubApi
  handlers: Partial<Record<Status, StepHandler>>
  lockPath: string
  runLogPath: string
  tickBudgetUsd: number
  log: (message: string) => void
  newRunId?: () => string
  now?: () => Date
}

export type TickSummary = { advanced: number; failed: number; spentUsd: number }

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function lock(path: string): Promise<void> {
  try {
    await writeFile(path, `${process.pid}\n`, { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`${path} existiert. Läuft schon ein Tick? Sonst die Datei löschen.`)
    }
    throw error
  }
}

function escalate(ctx: IssueContext, run: RunRecord, reason: string): Outcome {
  const text = `${reason}\n\nZum Fortsetzen ein anderes Status-Label setzen.`
  return {
    status: 'eskaliert',
    comments: [withMarker({ kind: 'escalated', role: 'fabrik', run: ctx.runId }, text)],
    runs: [run],
  }
}

/** Übersetzt Limit- und Ausgabefehler in ein Ergebnis; alles andere wirft weiter. */
async function handle(handler: StepHandler, ctx: IssueContext): Promise<Outcome> {
  try {
    return await handler(ctx)
  } catch (error) {
    if (error instanceof LimitError) {
      const run = { role: error.role || 'fabrik', costUsd: error.costUsd, durationMs: 0, result: `limit:${error.reason}` }
      if (lastFactoryMarker(ctx.comments)?.kind === 'abort') {
        return escalate(ctx, run, `Zweimal in Folge abgebrochen: ${error.reason}.`)
      }
      const text = `abgebrochen: ${error.reason}. Der nächste Tick versucht es erneut.`
      return {
        status: ctx.status,
        comments: [withMarker({ kind: 'abort', role: 'fabrik', run: ctx.runId }, text)],
        runs: [run],
      }
    }
    if (error instanceof InvalidOutputError) {
      const run = { role: error.role || 'fabrik', costUsd: error.costUsd, durationMs: 0, result: 'invalid-output' }
      return escalate(ctx, run, error.message)
    }
    throw error
  }
}

/**
 * Das Status-Label kommt zuletzt: Bricht der Tick vorher ab, steht das Issue noch im alten
 * Status, und der nächste Tick wiederholt den Schritt.
 */
async function write(api: GitHubApi, issue: Issue, from: Status, outcome: Outcome): Promise<void> {
  for (const body of outcome.comments) await api.addComment(issue.number, body)
  if (outcome.body !== undefined && outcome.body !== issue.body) await api.updateBody(issue.number, outcome.body)
  if (outcome.status !== from) {
    await api.ensureLabels([statusLabel(outcome.status)])
    await api.setLabels(issue.number, withStatus(issue.labels, outcome.status))
  }
}

export async function runTick(deps: TickDeps): Promise<TickSummary> {
  await lock(deps.lockPath)
  try {
    return await tickIssues(deps)
  } finally {
    await rm(deps.lockPath, { force: true })
  }
}

async function tickIssues(deps: TickDeps): Promise<TickSummary> {
  const newRunId = deps.newRunId ?? randomUUID
  const now = deps.now ?? (() => new Date())
  const summary: TickSummary = { advanced: 0, failed: 0, spentUsd: 0 }
  const issues = [...(await deps.api.listOpenIssues())].sort((a, b) => a.number - b.number)

  for (const issue of issues) {
    const name = `#${issue.number}`
    if (summary.spentUsd >= deps.tickBudgetUsd) {
      deps.log(`Tick-Budget von ${deps.tickBudgetUsd} $ erreicht, übrige Issues im nächsten Tick.`)
      break
    }
    const status = statusOf(issue.labels)
    if (status === undefined) {
      deps.log(`${name}: Status-Labels unklar (${issue.labels.join(', ')}), übersprungen.`)
      continue
    }
    const handler = deps.handlers[status]
    if (handler === undefined) {
      deps.log(`${name}: ${status}, kein Schritt.`)
      continue
    }

    const runId = newRunId()
    let outcome: Outcome
    try {
      const comments = await deps.api.listComments(issue.number)
      outcome = await handle(handler, { issue, comments, status, runId })
    } catch (error) {
      deps.log(`${name} ${status} gescheitert: ${message(error)}`)
      summary.failed++
      continue
    }

    const cost = outcome.runs.reduce((sum, run) => sum + run.costUsd, 0)
    summary.spentUsd += cost
    assertTransition(status, outcome.status)
    const entries = outcome.runs.map((run) => ({ ...run, time: now().toISOString(), runId, issue: issue.number, status }))
    await appendRuns(deps.runLogPath, entries)

    try {
      await write(deps.api, issue, status, outcome)
    } catch (error) {
      deps.log(`${name} ${status} → ${outcome.status}: nicht gespeichert: ${message(error)}`)
      summary.failed++
      continue
    }
    if (outcome.status !== status) summary.advanced++
    deps.log(`${name} ${status} → ${outcome.status}${cost > 0 ? ` (${cost.toFixed(2)} $)` : ''}`)
  }
  return summary
}
```

- [ ] **Step 4: Test und Typprüfung laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/tick.test.ts`
Expected: PASS, 11 Tests.

Run: `npm run typecheck`
Expected: Exit-Code 0.

- [ ] **Step 5: Commit**

```powershell
git add src/tick.ts test/tick.test.ts
git commit -m "Software-Factory: Tick über alle offenen Issues"
```

---

### Task 12: Produkt-Klon

Die lesenden Rollen brauchen den aktuellen Stand des Produkts. Die Fabrik hält dafür einen Klon unter `work/product` und setzt ihn vor jedem Tick hart auf `origin/<base>`. Der Token wird als HTTP-Header über die Umgebung an git gegeben, damit er nie in `.git/config` steht, die ein Agent lesen könnte.

**Files:**
- Create: `src/workspace/product.ts`
- Test: `test/product.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/product.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFile } from '../src/command.ts'
import { gitAuthEnv, syncProduct } from '../src/workspace/product.ts'

async function git(cwd: string, args: string[]): Promise<void> {
  const result = await runFile('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], cwd)
  assert.equal(result.code, 0, result.output)
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'product-'))
  const origin = join(root, 'origin.git')
  await git(root, ['init', '--bare', '-b', 'main', origin])
  return { root, origin, dir: join(root, 'work', 'product') }
}

async function pushFile(root: string, origin: string, name: string, content: string): Promise<void> {
  const seed = join(root, `seed-${name}`)
  await git(root, ['clone', origin, seed])
  await writeFile(join(seed, name), content)
  await git(seed, ['add', name])
  await git(seed, ['commit', '-m', name])
  await git(seed, ['push', 'origin', 'HEAD:main'])
}

test('leeres Produkt-Repo: Klon entsteht ohne Fehler', async () => {
  const { origin, dir } = await setup()
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  assert.ok(existsSync(join(dir, '.git')))
})

test('neuer Stand auf origin wird übernommen, lokale Änderungen verworfen', async () => {
  const { root, origin, dir } = await setup()
  await pushFile(root, origin, 'a.txt', 'eins')
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'eins')

  await writeFile(join(dir, 'a.txt'), 'lokal geändert')
  await writeFile(join(dir, 'neu.txt'), 'untracked')
  await pushFile(root, origin, 'b.txt', 'zwei')
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'eins')
  assert.equal(await readFile(join(dir, 'b.txt'), 'utf8'), 'zwei')
  assert.equal(existsSync(join(dir, 'neu.txt')), false)
})

test('gitAuthEnv: Token als Basic-Header für github.com', () => {
  const env = gitAuthEnv('ghp_x')
  assert.equal(env.GIT_CONFIG_COUNT, '1')
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader')
  assert.equal(
    env.GIT_CONFIG_VALUE_0,
    `AUTHORIZATION: basic ${Buffer.from('x-access-token:ghp_x').toString('base64')}`,
  )
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/product.test.ts`
Expected: FAIL, Modul fehlt.

- [ ] **Step 3: `src/workspace/product.ts` schreiben**

```ts
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { runFile, withoutSecrets } from '../command.ts'

export type ProductSync = {
  /** Clone-URL oder lokaler Pfad */
  url: string
  dir: string
  base: string
  /** Zusätzliche Umgebung für git, z. B. aus `gitAuthEnv` */
  env: Record<string, string>
}

/** Der Token geht als Header an git, damit er nicht in `.git/config` landet. */
export function gitAuthEnv(token: string): Record<string, string> {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  }
}

async function git(cwd: string, args: string[], env: Record<string, string>): Promise<void> {
  const result = await runFile('git', args, cwd, { ...withoutSecrets(process.env), ...env })
  if (result.code !== 0) throw new Error(`git ${args[0]} fehlgeschlagen:\n${result.output.trim()}`)
}

/** Klont beim ersten Mal; danach fetch und harter Reset auf `origin/<base>`, falls es ihn schon gibt. */
export async function syncProduct(sync: ProductSync): Promise<void> {
  if (!existsSync(join(sync.dir, '.git'))) {
    await mkdir(dirname(sync.dir), { recursive: true })
    await git(dirname(sync.dir), ['clone', sync.url, sync.dir], sync.env)
  } else {
    await git(sync.dir, ['fetch', '--prune', 'origin'], sync.env)
  }
  const remote = `origin/${sync.base}`
  const exists = await runFile('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}`], sync.dir)
  // Ein neues, leeres Produkt-Repo hat noch keinen Branch.
  if (exists.code !== 0) return
  await git(sync.dir, ['checkout', '-B', sync.base, remote], sync.env)
  await git(sync.dir, ['reset', '--hard', remote], sync.env)
  await git(sync.dir, ['clean', '-fdx'], sync.env)
}
```

- [ ] **Step 4: Test laufen lassen**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/product.test.ts`
Expected: PASS, 3 Tests.

- [ ] **Step 5: Commit**

```powershell
git add src/workspace/product.ts test/product.test.ts
git commit -m "Software-Factory: lokaler Klon des Produkt-Repos"
```

---

### Task 13: Einstieg `main.ts`

Kein Unit-Test: `main.ts` liest nur Konfiguration und verdrahtet getestete Teile. Geprüft durch Typprüfung, die Fehlerfälle in Step 2 und den manuellen Durchlauf in Task 14.

**Files:**
- Create: `src/main.ts`

- [ ] **Step 1: `src/main.ts` schreiben**

```ts
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chooseBackend } from './agents/backend.ts'
import { agentSdkSession } from './agents/session.ts'
import { githubClient } from './github/client.ts'
import { createLog } from './log.ts'
import { createRefinementReviewStep } from './steps/refinement-review.ts'
import { createRefinementStep } from './steps/refinement.ts'
import { waitingStep } from './steps/waiting.ts'
import { runTick } from './tick.ts'
import { gitAuthEnv, syncProduct } from './workspace/product.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const log = createLog(join(ROOT, 'factory.log'))

function setting(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/** Exit-Codes: 2 = falsch konfiguriert, 1 = Tick oder mindestens ein Issue gescheitert. */
async function main(): Promise<number> {
  const repo = setting('FACTORY_REPO')
  const token = setting('GITHUB_TOKEN')
  if (repo === undefined || token === undefined) {
    log('FACTORY_REPO oder GITHUB_TOKEN fehlt. Trage beides in .env ein (siehe .env.example).')
    return 2
  }
  const base = setting('FACTORY_BASE') ?? 'main'
  const budget = Number(setting('FACTORY_TICK_BUDGET_USD') ?? '5')
  if (!(budget > 0)) {
    log('FACTORY_TICK_BUDGET_USD muss eine positive Zahl sein.')
    return 2
  }
  const choice = chooseBackend(process.env, ROOT)
  if ('error' in choice) {
    log(choice.error)
    return 2
  }
  if (choice.configDir !== undefined) await mkdir(choice.configDir, { recursive: true })

  try {
    const api = githubClient(token, repo)
    await api.getRepo()
    const productDir = join(ROOT, 'work', 'product')
    await syncProduct({ url: `https://github.com/${repo}.git`, dir: productDir, base, env: gitAuthEnv(token) })

    const session = agentSdkSession({ model: choice.model, log, env: choice.sessionEnv })
    const refinement = createRefinementStep({ session, cwd: productDir })
    const definitionOfReady = readFileSync(join(ROOT, 'definition-of-ready.md'), 'utf8')

    log(`Tick für ${repo} mit ${choice.model} über ${choice.backend}, Budget ${budget} $.`)
    const summary = await runTick({
      api,
      handlers: {
        neu: refinement,
        refinement,
        'refinement-review': createRefinementReviewStep({ session, cwd: productDir, definitionOfReady }),
        'wartet-auf-antwort': waitingStep,
      },
      lockPath: join(ROOT, 'tick.lock'),
      runLogPath: join(ROOT, 'runs.jsonl'),
      tickBudgetUsd: budget,
      log,
    })
    log(
      `Tick fertig: ${summary.advanced} weitergeschaltet, ${summary.failed} gescheitert, ` +
        `${summary.spentUsd.toFixed(2)} $.`,
    )
    return summary.failed === 0 ? 0 : 1
  } catch (error) {
    log(`Fehler: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

process.exitCode = await main()
```

- [ ] **Step 2: Typprüfung und Konfigurationsfehler prüfen**

Run: `npm run typecheck`
Expected: Exit-Code 0.

Ohne `.env` im Projektordner:

Run: `npm run tick`
Expected: Meldung `FACTORY_REPO oder GITHUB_TOKEN fehlt. …`, Exit-Code 2.

- [ ] **Step 3: Alle Tests laufen lassen**

Run: `npm test`
Expected: alle Tests PASS, `fail 0`.

- [ ] **Step 4: Commit**

```powershell
git add src/main.ts
git commit -m "Software-Factory: Einstieg npm run tick"
```

---

### Task 14: README, Spec-Korrektur, manueller Durchlauf

**Files:**
- Create: `README.md`
- Modify: `docs/specs/2026-11-27-ai-software-factory-design.md` (Abschnitt „Fehler, Grenzen, Kosten“, Liste „Konsistenz“)
- Modify: `../README.md` (Übersicht von `ai_experiments`)

- [ ] **Step 1: `README.md` schreiben**

````markdown
# ai_software_factory

Bringt Anforderungen aus GitHub-Issues durch einen festen Lebenszyklus:
Anforderung → Refinement-Loop → ready for dev → Implementierung → Deployment → QS.
Der Mensch schreibt Anforderungen und beantwortet Rückfragen, alles andere erledigen
Agenten. Design: `docs/specs/2026-11-27-ai-software-factory-design.md`.

Stand: Plan 1. Die Fabrik bringt Issues bis `ready-for-dev`. Implementierung,
Deployment und QS folgen mit Plan 2 und 3.

## Einrichtung

1. Ein leeres GitHub-Repo für das Produkt anlegen, z. B. `<owner>/factory-notes`.
2. `npm install`
3. `.env.example` nach `.env` kopieren und ausfüllen:
   - `FACTORY_REPO=<owner>/factory-notes`
   - `GITHUB_TOKEN`: Fine-grained Token für dieses Repo mit *Issues: Read and write*
     und *Contents: Read and write*
   - `OPENROUTER_API_KEY` oder `FACTORY_BACKEND=claude-login`

## Benutzung

Issue im Produkt-Repo anlegen, ohne Label. Dann:

```powershell
npm run tick
```

Ein Tick bringt jedes offene Issue um höchstens einen Schritt weiter. Den Stand zeigen
die Labels `status:*` und die Kommentare der Fabrik am Issue. Rückfragen beantwortest
du als Kommentar, der nächste Tick nimmt die Antwort auf.

| Status | Was passiert beim Tick |
|---|---|
| `neu`, `refinement` | Refiner schreibt die Spezifikation in die Beschreibung, stellt ggf. Rückfragen |
| `refinement-review` | Reviewer prüft gegen `definition-of-ready.md`: bereit, nachbessern oder fragen |
| `wartet-auf-antwort` | wartet auf deinen Kommentar, dann zurück ins Refinement |
| `ready-for-dev` | Ende von Plan 1 |
| `eskaliert` | Die Fabrik kommt nicht weiter. Grund im letzten Kommentar. Fortsetzen: Status-Label von Hand ändern. |

Laufzeitdaten (alle in `.gitignore`):
- `runs.jsonl`: eine Zeile je Agentenlauf mit Issue, Status, Rolle, Kosten, Dauer
- `factory.log`: Konsolenausgabe mit Zeitstempel
- `work/product`: Klon des Produkt-Repos, den die Agenten lesen

## Tests

```powershell
npm test
npm run typecheck
```
````

- [ ] **Step 2: Spec korrigieren**

In `docs/specs/2026-11-27-ai-software-factory-design.md`, Abschnitt „Konsistenz“, den Punkt

```
- Status-Label wird zuletzt geschrieben. Ein abgebrochener Tick wird beim
  nächsten Tick wiederholt. Doppelte Kommentare erkennt der Marker
  `<!-- factory:run=<id> -->`.
```

ersetzen durch

```
- Status-Label wird zuletzt geschrieben. Ein abgebrochener Tick wird beim
  nächsten Tick wiederholt. Ein Kommentar aus dem abgebrochenen Tick bleibt
  stehen und zählt bei Rundenzählern mit.
```

und im Abschnitt „Zustände und Übergänge“ den Marker

```
  `<!-- factory:step=<status> round=<n> -->`.
```

ersetzen durch

```
  `<!-- factory:kind=<art> role=<rolle> run=<id> -->`. Die Runde ergibt sich aus
  der Zahl der Kommentare gleicher Art und Rolle.
```

- [ ] **Step 3: Übersicht von `ai_experiments` ergänzen**

In `../README.md` nach der Zeile `- ai_bugfix_agent (…)` einfügen:

```markdown
- ai_software_factory (Anforderung → Refinement → Implementierung → Deployment → QS mit Agenten über GitHub Issues)
```

- [ ] **Step 4: Commit**

```powershell
git add README.md docs/specs/2026-11-27-ai-software-factory-design.md ../README.md
git commit -m "Software-Factory: README und Spec-Korrektur zu Markern"
```

- [ ] **Step 5: Manueller Durchlauf (Nachweis Plan 1)**

Voraussetzung: Produkt-Repo und `.env` wie im README.

1. Im Produkt-Repo ein Issue anlegen, Titel „Notiz-App“, Text „Ich möchte Notizen
   anlegen, auflisten und löschen.“
2. `npm run tick`
   Erwartet: Logzeile `#1 neu → refinement-review (…$)` oder
   `#1 neu → wartet-auf-antwort (…$)`. Die Issue-Beschreibung enthält
   `## Spezifikation (Fabrik)`, am Issue hängt das passende Status-Label und ein
   Kommentar der Fabrik.
3. Bei `wartet-auf-antwort`: die Rückfragen als Kommentar beantworten, dann
   `npm run tick`. Erwartet: `#1 wartet-auf-antwort → refinement`.
4. `npm run tick` wiederholen, bis das Issue `status:ready-for-dev` oder
   `status:eskaliert` trägt. Höchstens etwa sechs Ticks.
5. `runs.jsonl` ansehen. Erwartet: eine Zeile je Refiner- und Reviewer-Lauf mit
   `costUsd` > 0.
6. Ein zweites Issue mit absichtlich widersprüchlicher Anforderung anlegen („Notizen
   dürfen nie gelöscht werden. Gelöschte Notizen sollen verschwinden.“). Ticken.
   Erwartet: Rückfrage (`wartet-auf-antwort`) statt `ready-for-dev`.

Ergebnis (Issue-Links, Endstatus, Kosten aus `runs.jsonl`) als Kommentar in den
Pull Request für Plan 1 schreiben.
