# Plan 2: Implementierung und Code-Review

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run tick` bringt ein Issue von `ready-for-dev` über Implementierung und Code-Review bis zum Squash-Merge nach `main` des Produkt-Repos (`merged`).

**Architecture:** Höchstens ein Ticket ist in Arbeit (`implementierung`, `code-review`). Ein `ready-for-dev`-Ticket startet nur, wenn keines in Arbeit ist, das älteste zuerst. Hat sich `main` seit dem Ready-Urteil geändert, geht es vorher zurück in `refinement-review`. Dafür trägt der `ready`-Marker den SHA von `main` (`base=<sha>`). Der Implementierer arbeitet mit Schreibrechten in einem git-Worktree je Ticket. Prüfung (Install, Typecheck, Build, Tests), Commit, Push und Merge führt der Handler aus, nie der Agent. PR-Anlage und PR-Kommentare liefert der Handler im `Outcome`, der Tick schreibt sie vor dem Status-Label. Ein leeres Produkt-Repo bekommt beim ersten Tick den Inhalt von `product-template/` als ersten Commit auf `main`.

**Tech Stack:** wie Plan 1. Produkt: Node 22.13+, Fastify 5, React 19 mit Vite 6, SQLite über `node:sqlite`, Vitest 3.

**Grundlage:** `docs/specs/2026-11-27-ai-software-factory-design.md`, Plan 1 (`docs/plans/2026-11-27-plan-1-fundament-refinement.md`). Plan 2 von 3. Plan 3: Deployment, QS, Bug-Rückkopplung.

**Branch:** `ai-software-factory-plan-2`, abgezweigt von `ai-software-factory` (PR für Plan 1 ist noch offen).

**Konventionen:**
- Alle Pfade sind relativ zu `ai_software_factory/`, alle Befehle laufen dort (PowerShell, vorher `Set-Location C:\workspace\tests\ai_experiments\ai_software_factory`).
- Relative Importe enden auf `.ts`. Reine Typ-Importe mit `import type`. Keine `enum`, kein `namespace`, keine Parameter-Properties im Konstruktor (`erasableSyntaxOnly`).
- Kommentare auf Deutsch, nur wenn sie ein *Warum* erklären.
- Eine einzelne Testdatei laufen lassen:
  `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/<name>.test.ts`
- Commit-Messages im Stil des Repos: `Software-Factory: <was>`.
- `test/product.test.ts` ist in der Claude-Code-Sandbox gelegentlich rot (`sh.exe add_item errno 1`), ohne dass der Code schuld ist. Dann einmal wiederholen.

**Abweichungen von der Spec, die Task 14 in die Spec überträgt:**
- Der Implementierer committet nicht selbst. Der Handler committet alles nach grüner Prüfung.
- Änderungswünsche aus dem Code-Review stehen im PR und zusätzlich als Marker-Kommentar am Issue. Nur so sieht der Implementierer sie im Verlauf, und die Runden lassen sich zählen.
- Der Worktree wird nach dem Merge entfernt, nicht erst nach `erledigt`. Braucht Plan 3 ihn nach einem gescheiterten Deploy wieder, entsteht er neu aus dem Remote-Branch.
- Neuer Übergang `ready-for-dev → refinement-review` (erneute Prüfung, wenn `main` sich geändert hat).

---

## Dateistruktur nach Plan 2

Neu oder geändert gegenüber Plan 1:

```
ai_software_factory/
  product-template/            Gerüst des Produkts, wird beim ersten Tick nach main gepusht
    package.json  package-lock.json  tsconfig.json  vite.config.ts  vitest.config.ts
    index.html  .gitignore  README.md
    src/server/main.ts  app.ts  db.ts  routes.ts  app.test.ts
    src/client/main.tsx  App.tsx
  src/
    main.ts                    + Seed, Worktrees, neue Handler
    tick.ts                    + Auswahl über wip.ts, PR-Aktion schreiben
    wip.ts                     NEU: höchstens ein Ticket in Arbeit
    lifecycle.ts               + ready-for-dev → refinement-review
    github/
      types.ts                 + PullRequest, NewPullRequest, MergeResult
      client.ts                + findPullRequest, createPullRequest, mergePullRequest
      markers.ts               + neue Arten, base=<sha>, lastMarker
      pulls.ts                 NEU: mergeByHead
    agents/
      policy.ts                + Modus write
      session.ts               + Tools für write
      role.ts                  + implementer, code-reviewer, Modus je Rolle
      prompts/implementer.md   NEU
      prompts/code-reviewer.md NEU
      prompts/refiner.md, refinement-reviewer.md   ergänzt
    steps/
      types.ts                 + Outcome.pr
      refinement-review.ts     + base im ready-Marker
      implementation.ts        NEU: ready-for-dev, implementierung
      code-review.ts           NEU: code-review
    workspace/
      product.ts               + headOf, seedProduct
      checks.ts                NEU: npm ci, typecheck, build, test
      worktree.ts              NEU: Worktree je Ticket, Commit, Push, Diff
  test/
    helpers/fake-github.ts     + Pull Requests
    helpers/fake-worktrees.ts  NEU
    wip.test.ts  pulls.test.ts  checks.test.ts  worktree.test.ts
    implementation.test.ts  code-review.test.ts   NEU
```

---

### Task 1: Übergang für die erneute Prüfung, Marker mit `base`

**Files:**
- Modify: `src/lifecycle.ts`
- Modify: `src/github/markers.ts`
- Test: `test/lifecycle.test.ts`, `test/markers.test.ts`

- [ ] **Step 1: Tests ergänzen**

In `test/lifecycle.test.ts` in die Liste `allowed` nach `['wartet-auf-antwort', 'refinement'],` einfügen:

```ts
  ['ready-for-dev', 'refinement-review'],
```

In `test/markers.test.ts` den Import um `lastMarker` erweitern:

```ts
import {
  countFactoryComments,
  isTrusted,
  lastFactoryMarker,
  lastMarker,
  markerOf,
  stripMarker,
  withMarker,
} from '../src/github/markers.ts'
```

und am Ende anhängen:

```ts
test('base wird geschrieben und gelesen', () => {
  const body = withMarker({ kind: 'ready', role: 'refinement-reviewer', run: 'r1', base: 'abc1234' }, 'bereit')
  assert.deepEqual(markerOf(body), { kind: 'ready', role: 'refinement-reviewer', run: 'r1', base: 'abc1234' })
  const empty = withMarker({ kind: 'ready', role: 'refinement-reviewer', run: 'r1', base: 'none' }, 'bereit')
  assert.equal(markerOf(empty)?.base, 'none')
})

test('ohne base kein base-Feld', () => {
  assert.equal('base' in (markerOf(withMarker({ kind: 'spec', role: 'refiner', run: '1' }, 'x')) ?? {}), false)
})

test('neue Arten für Implementierung und Review', () => {
  for (const kind of ['recheck', 'failed', 'implemented', 'changes', 'merged'] as const) {
    assert.equal(markerOf(withMarker({ kind, role: 'fabrik', run: '1' }, 'x'))?.kind, kind)
  }
})

test('lastMarker: letzter vertrauenswürdiger Marker einer Art', () => {
  const comments = [
    c(withMarker({ kind: 'ready', role: 'refinement-reviewer', run: '1', base: 'aaaaaaa' }, 'a')),
    c(withMarker({ kind: 'recheck', role: 'fabrik', run: '2' }, 'b')),
    c(withMarker({ kind: 'ready', role: 'refinement-reviewer', run: '3', base: 'bbbbbbb' }, 'c')),
    c(withMarker({ kind: 'ready', role: 'refinement-reviewer', run: '4', base: 'ccccccc' }, 'd'), 'NONE'),
  ]
  assert.equal(lastMarker(comments, 'ready')?.base, 'bbbbbbb')
  assert.equal(lastMarker(comments, 'merged'), undefined)
})
```

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/lifecycle.test.ts test/markers.test.ts`
Expected: FAIL. Der Übergang `ready-for-dev → refinement-review` ist nicht erlaubt, und `lastMarker` gibt es nicht.

- [ ] **Step 3: `src/lifecycle.ts` ändern**

Die Zeile

```ts
  'ready-for-dev': ['code-review', 'implementierung', 'eskaliert'],
```

ersetzen durch

```ts
  'ready-for-dev': ['refinement-review', 'code-review', 'implementierung', 'eskaliert'],
```

- [ ] **Step 4: `src/github/markers.ts` ändern**

Die Zeilen 3 bis 7 (`COMMENT_KINDS` bis `PATTERN`) ersetzen durch

```ts
export const COMMENT_KINDS = [
  'spec',
  'questions',
  'review',
  'ready',
  'abort',
  'escalated',
  'recheck',
  'failed',
  'implemented',
  'changes',
  'merged',
] as const
export type CommentKind = (typeof COMMENT_KINDS)[number]
/** `base`: SHA von main zum Zeitpunkt des Kommentars, `none` bei leerem Produkt-Repo */
export type Marker = { kind: CommentKind; role: string; run: string; base?: string }

const PATTERN = /^<!-- factory:kind=([a-z]+) role=([a-z-]+) run=([A-Za-z0-9-]+)(?: base=([0-9a-f]{7,40}|none))? -->/
```

`withMarker` ersetzen durch

```ts
export function withMarker(marker: Marker, text: string): string {
  const base = marker.base === undefined ? '' : ` base=${marker.base}`
  return `<!-- factory:kind=${marker.kind} role=${marker.role} run=${marker.run}${base} -->\n${text.trim()}`
}
```

`markerOf` ersetzen durch

```ts
export function markerOf(body: string): Marker | undefined {
  const match = PATTERN.exec(body)
  if (match === null) return undefined
  const [, kind, role, run, base] = match
  if (kind === undefined || role === undefined || run === undefined) return undefined
  if (!(COMMENT_KINDS as readonly string[]).includes(kind)) return undefined
  const marker = { kind: kind as CommentKind, role, run }
  return base === undefined ? marker : { ...marker, base }
}
```

und nach `lastFactoryMarker` einfügen:

```ts
export function lastMarker(comments: Comment[], kind: CommentKind): Marker | undefined {
  for (let i = comments.length - 1; i >= 0; i--) {
    const comment = comments[i]
    if (comment === undefined || !isTrusted(comment)) continue
    const marker = markerOf(comment.body)
    if (marker?.kind === kind) return marker
  }
  return undefined
}
```

- [ ] **Step 5: Tests laufen lassen, sie sind grün**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/lifecycle.test.ts test/markers.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```powershell
git add src/lifecycle.ts src/github/markers.ts test/lifecycle.test.ts test/markers.test.ts
git commit -m "Software-Factory: Marker mit base und Übergang für erneute Prüfung"
```

---

### Task 2: Pull Requests im GitHub-Client

**Files:**
- Modify: `src/github/types.ts`, `src/github/client.ts`
- Create: `src/github/pulls.ts`
- Modify: `test/helpers/fake-github.ts`
- Test: `test/github-client.test.ts`, `test/pulls.test.ts`

- [ ] **Step 1: Client-Tests ergänzen**

Am Ende von `test/github-client.test.ts` anhängen:

```ts
test('findPullRequest: offener PR über owner:branch', async () => {
  const { api, calls } = client([json(200, [{ number: 7, html_url: 'https://github.com/o/r/pull/7' }])])
  assert.deepEqual(await api.findPullRequest('factory/issue-1'), { number: 7, url: 'https://github.com/o/r/pull/7' })
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/pulls?state=open&head=o%3Afactory%2Fissue-1')
})

test('findPullRequest: keiner offen', async () => {
  const { api } = client([json(200, [])])
  assert.equal(await api.findPullRequest('factory/issue-1'), undefined)
})

test('createPullRequest: POST mit head, base, title, body', async () => {
  const { api, calls } = client([json(201, { number: 8, html_url: 'https://github.com/o/r/pull/8' })])
  const pr = await api.createPullRequest({ head: 'factory/issue-1', base: 'main', title: '#1 T', body: 'B' })
  assert.deepEqual(pr, { number: 8, url: 'https://github.com/o/r/pull/8' })
  assert.equal(calls[0]?.method, 'POST')
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/pulls')
  assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), { head: 'factory/issue-1', base: 'main', title: '#1 T', body: 'B' })
})

test('mergePullRequest: Squash mit Titel', async () => {
  const { api, calls } = client([json(200, { merged: true })])
  assert.deepEqual(await api.mergePullRequest(8, '#1 T'), { merged: true, message: '' })
  assert.equal(calls[0]?.method, 'PUT')
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/pulls/8/merge')
  assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), { merge_method: 'squash', commit_title: '#1 T' })
})

test('mergePullRequest: 405 ist ein Ergebnis, kein Fehler', async () => {
  const { api } = client([json(405, { message: 'Pull Request is not mergeable' })])
  assert.deepEqual(await api.mergePullRequest(8, '#1 T'), {
    merged: false,
    message: '405 Pull Request is not mergeable',
  })
})
```

- [ ] **Step 2: Test für `mergeByHead` anlegen**

`test/pulls.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeByHead } from '../src/github/pulls.ts'
import { fakeGitHub } from './helpers/fake-github.ts'

test('mergeByHead: offenen PR des Branches mergen', async () => {
  const gh = fakeGitHub([])
  const pr = await gh.api.createPullRequest({ head: 'factory/issue-1', base: 'main', title: 'T', body: 'B' })
  assert.deepEqual(await mergeByHead(gh.api, 'factory/issue-1', '#1 T'), { merged: true, message: '' })
  assert.ok(gh.calls.includes(`mergePullRequest ${pr.number}`))
})

test('mergeByHead: ohne offenen PR nicht gemergt', async () => {
  const gh = fakeGitHub([])
  const result = await mergeByHead(gh.api, 'factory/issue-9', '#9 T')
  assert.equal(result.merged, false)
  assert.match(result.message, /kein offener Pull Request für factory\/issue-9/)
})

test('mergeByHead: nicht mergebar', async () => {
  const gh = fakeGitHub([], { mergeable: false })
  await gh.api.createPullRequest({ head: 'factory/issue-1', base: 'main', title: 'T', body: 'B' })
  assert.deepEqual(await mergeByHead(gh.api, 'factory/issue-1', '#1 T'), { merged: false, message: '405 not mergeable' })
})
```

- [ ] **Step 3: Tests laufen lassen, sie schlagen fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/github-client.test.ts test/pulls.test.ts`
Expected: FAIL. `findPullRequest` ist keine Funktion, und `src/github/pulls.ts` gibt es nicht.

- [ ] **Step 4: Typen erweitern**

In `src/github/types.ts` nach dem Typ `Comment` einfügen:

```ts
export type PullRequest = { number: number; url: string }
export type NewPullRequest = { head: string; base: string; title: string; body: string }
export type MergeResult = { merged: boolean; message: string }
```

und in `GitHubApi` vor der schließenden Klammer:

```ts
  /** Offener PR aus einem Branch dieses Repos */
  findPullRequest(head: string): Promise<PullRequest | undefined>
  createPullRequest(pr: NewPullRequest): Promise<PullRequest>
  /** Squash-Merge. 405 (nicht mergebar) und 409 (Head geändert) sind Ergebnisse, keine Fehler. */
  mergePullRequest(number: number, title: string): Promise<MergeResult>
```

- [ ] **Step 5: Client erweitern**

In `src/github/client.ts` nach `type RawComment = { … }` einfügen:

```ts
type RawPull = { number: number; html_url: string }
```

In `githubClient` nach `const issuePath = …` einfügen:

```ts
  const owner = repo.split('/')[0] ?? ''
  const toPull = (raw: RawPull) => ({ number: raw.number, url: raw.html_url })
```

und im zurückgegebenen Objekt nach `setLabels` ergänzen:

```ts
    async findPullRequest(head) {
      const query = encodeURIComponent(`${owner}:${head}`)
      const response = await call('GET', `/repos/${repo}/pulls?state=open&head=${query}`)
      const [first] = (await response.json()) as RawPull[]
      return first === undefined ? undefined : toPull(first)
    },
    async createPullRequest(pr) {
      const response = await call('POST', `/repos/${repo}/pulls`, pr)
      return toPull((await response.json()) as RawPull)
    },
    async mergePullRequest(number, title) {
      const body = { merge_method: 'squash', commit_title: title }
      const response = await call('PUT', `/repos/${repo}/pulls/${number}/merge`, body, [405, 409])
      if (response.ok) return { merged: true, message: '' }
      return { merged: false, message: `${response.status} ${await messageOf(response)}`.trimEnd() }
    },
```

- [ ] **Step 6: `src/github/pulls.ts` anlegen**

```ts
import type { GitHubApi, MergeResult } from './types.ts'

export async function mergeByHead(api: GitHubApi, head: string, title: string): Promise<MergeResult> {
  const pr = await api.findPullRequest(head)
  if (pr === undefined) return { merged: false, message: `kein offener Pull Request für ${head}` }
  return api.mergePullRequest(pr.number, title)
}
```

- [ ] **Step 7: Fake um Pull Requests erweitern**

`test/helpers/fake-github.ts` vollständig ersetzen durch:

```ts
import type { Comment, GitHubApi, Issue, NewPullRequest, PullRequest } from '../../src/github/types.ts'

export type FakeIssue = Issue & { comments: Comment[] }
export type FakePull = PullRequest & NewPullRequest & { comments: string[]; merged: boolean }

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

/**
 * GitHub im Speicher. `calls` protokolliert schreibende Aufrufe in Reihenfolge.
 * PR-Nummern beginnen bei 100, damit sie nicht mit Issue-Nummern kollidieren.
 */
export function fakeGitHub(issues: FakeIssue[], options: { mergeable?: boolean } = {}) {
  const calls: string[] = []
  const pulls: FakePull[] = []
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
      const pull = pulls.find((p) => p.number === number)
      if (pull !== undefined) {
        calls.push(`addComment PR ${number}`)
        pull.comments.push(body)
        return
      }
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
    async findPullRequest(head) {
      const pull = pulls.find((p) => p.head === head && !p.merged)
      return pull === undefined ? undefined : { number: pull.number, url: pull.url }
    },
    async createPullRequest(pr) {
      calls.push(`createPullRequest ${pr.head}`)
      const number = 100 + pulls.length
      const url = `https://github.com/o/r/pull/${number}`
      pulls.push({ ...pr, number, url, comments: [], merged: false })
      return { number, url }
    },
    async mergePullRequest(number) {
      calls.push(`mergePullRequest ${number}`)
      const pull = pulls.find((p) => p.number === number)
      if (pull === undefined || options.mergeable === false) return { merged: false, message: '405 not mergeable' }
      pull.merged = true
      return { merged: true, message: '' }
    },
  }
  return { api, issues, pulls, calls }
}
```

- [ ] **Step 8: Tests und Typprüfung**

Run: `npm test`
Expected: PASS, alle Tests

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0

- [ ] **Step 9: Commit**

```powershell
git add src/github test/github-client.test.ts test/pulls.test.ts test/helpers/fake-github.ts
git commit -m "Software-Factory: Pull Requests im GitHub-Client"
```

---

### Task 3: PR-Aktion im Outcome, der Tick schreibt sie

**Files:**
- Modify: `src/steps/types.ts`, `src/tick.ts`
- Test: `test/tick.test.ts`

- [ ] **Step 1: Tests ergänzen**

Am Ende von `test/tick.test.ts` anhängen:

```ts
const withPr: StepHandler = async () => ({
  status: 'code-review',
  comments: [],
  runs: [],
  pr: { head: 'factory/issue-1', base: 'main', title: '#1 Ticket 1', body: 'Umsetzung', comments: ['Hinweis'] },
})

test('PR-Aktion: PR anlegen und kommentieren, Status-Label zuletzt', async () => {
  const { gh, deps } = await setup([issue(1, ['status:implementierung'])], { implementierung: withPr })
  await runTick(deps)
  assert.deepEqual(gh.calls, [
    'createPullRequest factory/issue-1',
    'addComment PR 100',
    'ensureLabels status:code-review',
    'setLabels #1 status:code-review',
  ])
  assert.deepEqual(gh.pulls[0]?.comments, ['Hinweis'])
  assert.equal(gh.pulls[0]?.base, 'main')
})

test('PR-Aktion: vorhandener offener PR wird wiederverwendet', async () => {
  const { gh, deps } = await setup([issue(1, ['status:implementierung'])], { implementierung: withPr })
  await gh.api.createPullRequest({ head: 'factory/issue-1', base: 'main', title: 'alt', body: 'alt' })
  gh.calls.length = 0
  await runTick(deps)
  assert.equal(gh.pulls.length, 1)
  assert.equal(gh.calls.includes('createPullRequest factory/issue-1'), false)
  assert.deepEqual(gh.pulls[0]?.comments, ['Hinweis'])
})
```

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/tick.test.ts`
Expected: FAIL. Die Typprüfung meldet nichts, weil Node Typen nur entfernt. `gh.calls` enthält aber keinen `createPullRequest`.

- [ ] **Step 3: `src/steps/types.ts` ersetzen**

```ts
import type { Comment, Issue, NewPullRequest } from '../github/types.ts'
import type { Status } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'

export type IssueContext = { issue: Issue; comments: Comment[]; status: Status; runId: string }

/** Gibt es zu `head` keinen offenen PR, legt der Tick ihn an; danach kommentiert er ihn mit `comments`. */
export type PullRequestAction = NewPullRequest & { comments: string[] }

/**
 * Was der Tick nach GitHub schreibt: zuerst `comments` (fertig mit Marker), dann `body`,
 * dann die PR-Aktion, zuletzt das Label zu `status`.
 */
export type Outcome = { status: Status; body?: string; comments: string[]; runs: RunRecord[]; pr?: PullRequestAction }

export type StepHandler = (ctx: IssueContext) => Promise<Outcome>
```

- [ ] **Step 4: `write` in `src/tick.ts` erweitern**

In `write` nach der Zeile mit `updateBody` einfügen:

```ts
  if (outcome.pr !== undefined) {
    const { comments, ...wanted } = outcome.pr
    const pr = (await api.findPullRequest(wanted.head)) ?? (await api.createPullRequest(wanted))
    for (const body of comments) await api.addComment(pr.number, body)
  }
```

- [ ] **Step 5: Tests laufen lassen, sie sind grün**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/tick.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```powershell
git add src/steps/types.ts src/tick.ts test/tick.test.ts
git commit -m "Software-Factory: PR-Aktion im Ergebnis eines Schritts"
```

---

### Task 4: Höchstens ein Ticket in Arbeit

**Files:**
- Create: `src/wip.ts`
- Modify: `src/tick.ts`
- Test: `test/wip.test.ts`, `test/tick.test.ts`

- [ ] **Step 1: Test anlegen**

`test/wip.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectWork } from '../src/wip.ts'
import { issue } from './helpers/fake-github.ts'

const numbers = (list: { number: number }[]) => list.map((i) => i.number)

test('ohne Ticket in Arbeit: nur das älteste ready-for-dev startet', () => {
  const { work, deferred } = selectWork([
    issue(5, ['status:ready-for-dev']),
    issue(2, ['status:ready-for-dev']),
    issue(3, ['status:refinement']),
  ])
  assert.deepEqual(numbers(work), [2, 3])
  assert.deepEqual(numbers(deferred.map((d) => d.issue)), [5])
  assert.equal(deferred[0]?.reason, 'zuerst #2')
})

test('mit Ticket in Arbeit: kein ready-for-dev startet', () => {
  const { work, deferred } = selectWork([
    issue(1, ['status:code-review']),
    issue(2, ['status:ready-for-dev']),
    issue(4, []),
  ])
  assert.deepEqual(numbers(work), [1, 4])
  assert.equal(deferred[0]?.reason, 'in Arbeit: #1')
})

test('Issues mit unklarem Status bleiben in der Arbeitsliste', () => {
  const { work } = selectWork([issue(1, ['status:quatsch'])])
  assert.deepEqual(numbers(work), [1])
})
```

In `test/tick.test.ts` anhängen:

```ts
test('zweites ready-for-dev wartet, solange ein Ticket in Arbeit ist', async () => {
  const { gh, deps, lines } = await setup(
    [issue(1, ['status:implementierung']), issue(2, ['status:ready-for-dev'])],
    { implementierung: to('implementierung'), 'ready-for-dev': to('implementierung') },
  )
  await runTick(deps)
  assert.deepEqual(gh.issues[1]?.labels, ['status:ready-for-dev'])
  assert.ok(lines.some((l) => l.includes('#2: ready-for-dev, wartet (in Arbeit: #1).')))
})
```

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/wip.test.ts test/tick.test.ts`
Expected: FAIL. `src/wip.ts` fehlt.

- [ ] **Step 3: `src/wip.ts` anlegen**

```ts
import type { Issue } from './github/types.ts'
import { statusOf, type Status } from './lifecycle.ts'

/** Status, in denen ein Ticket den Produktcode verändert. Plan 3 ergänzt merged, deployed und qs. */
export const ACTIVE: readonly Status[] = ['implementierung', 'code-review']

export type Selection = { work: Issue[]; deferred: { issue: Issue; reason: string }[] }

/**
 * Höchstens ein Ticket ist in Arbeit, damit jedes gegen den gemergten Stand seines Vorgängers
 * entsteht. Ein ready-for-dev-Ticket startet nur, wenn keines aktiv ist, und dann nur das älteste.
 */
export function selectWork(issues: Issue[]): Selection {
  const sorted = [...issues].sort((a, b) => a.number - b.number)
  const active = sorted.filter((i) => {
    const status = statusOf(i.labels)
    return status !== undefined && ACTIVE.includes(status)
  })
  const ready = sorted.filter((i) => statusOf(i.labels) === 'ready-for-dev')
  const next = active.length === 0 ? ready[0] : undefined
  const reason =
    next === undefined ? `in Arbeit: ${active.map((i) => `#${i.number}`).join(', ')}` : `zuerst #${next.number}`
  return {
    work: sorted.filter((i) => statusOf(i.labels) !== 'ready-for-dev' || i === next),
    deferred: ready.filter((i) => i !== next).map((issue) => ({ issue, reason })),
  }
}
```

- [ ] **Step 4: `src/tick.ts` auf die Auswahl umstellen**

Import ergänzen:

```ts
import { selectWork } from './wip.ts'
```

In `tickIssues` die Zeilen

```ts
  const issues = [...(await deps.api.listOpenIssues())].sort((a, b) => a.number - b.number)

  for (const issue of issues) {
```

ersetzen durch

```ts
  const { work, deferred } = selectWork(await deps.api.listOpenIssues())
  for (const { issue, reason } of deferred) deps.log(`#${issue.number}: ready-for-dev, wartet (${reason}).`)

  for (const issue of work) {
```

- [ ] **Step 5: Tests laufen lassen, sie sind grün**

Run: `npm test`
Expected: PASS

- [ ] **Step 6: Commit**

```powershell
git add src/wip.ts src/tick.ts test/wip.test.ts test/tick.test.ts
git commit -m "Software-Factory: höchstens ein Ticket in Arbeit"
```

---

### Task 5: `product-template/`

**Files:**
- Create: `product-template/package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `.gitignore`, `README.md`
- Create: `product-template/src/server/main.ts`, `app.ts`, `db.ts`, `routes.ts`, `app.test.ts`
- Create: `product-template/src/client/main.tsx`, `App.tsx`
- Create (generiert): `product-template/package-lock.json`

Die Vorlage ist das Produkt vor dem ersten Ticket. Sie legt die Skripte fest, auf die sich die Prüfung der Fabrik verlässt: `typecheck`, `build`, `test`.

- [ ] **Step 1: `product-template/package.json`**

```json
{
  "name": "product",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22.13"
  },
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "typecheck": "tsc",
    "test": "vitest run",
    "start": "node --experimental-strip-types --disable-warning=ExperimentalWarning src/server/main.ts"
  },
  "dependencies": {
    "@fastify/static": "^8.1.1",
    "fastify": "^5.2.1",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@types/node": "^22.13.5",
    "@types/react": "^19.0.10",
    "@types/react-dom": "^19.0.4",
    "@vitejs/plugin-react": "^4.3.4",
    "typescript": "^5.8.2",
    "vite": "^6.2.0",
    "vitest": "^3.0.7"
  }
}
```

- [ ] **Step 2: `product-template/tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023", "dom", "dom.iterable"],
    "module": "preserve",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "types": ["node"],

    "strict": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,

    "allowImportingTsExtensions": true,
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["src", "vite.config.ts", "vitest.config.ts"]
}
```

- [ ] **Step 3: `product-template/vite.config.ts` und `vitest.config.ts`**

`vite.config.ts`:

```ts
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
  build: { outDir: 'dist' },
})
```

`vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['src/**/*.test.ts', 'src/**/*.test.tsx'], environment: 'node' },
})
```

- [ ] **Step 4: `product-template/index.html` und `.gitignore`**

`index.html`:

```html
<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Produkt</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/client/main.tsx"></script>
  </body>
</html>
```

`.gitignore`:

```
node_modules/
dist/
data/
```

- [ ] **Step 5: Server**

`product-template/src/server/db.ts`:

```ts
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Jede Schemaänderung ist ein neuer Eintrag am Ende. Bestehende Einträge nie ändern: Sie liefen schon. */
const MIGRATIONS: string[] = []

export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
  const row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined
  if (row === undefined) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run()
  for (let version = row?.version ?? 0; version < MIGRATIONS.length; version++) {
    db.exec(MIGRATIONS[version] ?? '')
    db.prepare('UPDATE schema_version SET version = ?').run(version + 1)
  }
  return db
}
```

`product-template/src/server/routes.ts`:

```ts
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'

export function registerRoutes(app: FastifyInstance, _db: DatabaseSync): void {
  app.get('/api/health', async () => ({ status: 'ok' }))
}
```

`product-template/src/server/app.ts`:

```ts
import { existsSync } from 'node:fs'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance } from 'fastify'
import { openDb } from './db.ts'
import { registerRoutes } from './routes.ts'

export type AppOptions = { dbPath: string; staticDir?: string }

export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify()
  const db = openDb(options.dbPath)
  app.addHook('onClose', async () => {
    db.close()
  })
  registerRoutes(app, db)
  if (options.staticDir !== undefined && existsSync(options.staticDir)) {
    void app.register(fastifyStatic, { root: options.staticDir })
  }
  return app
}
```

`product-template/src/server/main.ts`:

```ts
import { join } from 'node:path'
import { buildApp } from './app.ts'

const port = Number(process.env.PORT ?? '3000')
const app = buildApp({
  dbPath: process.env.DB_PATH ?? join(process.cwd(), 'data', 'app.db'),
  staticDir: join(process.cwd(), 'dist'),
})
await app.listen({ port, host: '127.0.0.1' })
console.log(`läuft auf http://127.0.0.1:${port}`)
```

`product-template/src/server/app.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { buildApp } from './app.ts'

describe('app', () => {
  it('meldet sich gesund', async () => {
    const app = buildApp({ dbPath: ':memory:' })
    const response = await app.inject({ method: 'GET', url: '/api/health' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ status: 'ok' })
    await app.close()
  })
})
```

- [ ] **Step 6: Client**

`product-template/src/client/main.tsx`:

```tsx
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

const root = document.getElementById('root')
if (root === null) throw new Error('#root fehlt in index.html')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
```

`product-template/src/client/App.tsx`:

```tsx
export function App() {
  return (
    <main>
      <h1>Produkt</h1>
      <p>Noch keine Funktionen.</p>
    </main>
  )
}
```

- [ ] **Step 7: `product-template/README.md`**

```markdown
# Produkt

Entsteht Ticket für Ticket durch die ai_software_factory. Dieses README beschreibt Aufbau
und Regeln. Wer Aufbau oder Regeln ändert, zieht es nach.

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run dev` | Oberfläche mit Vite, API-Aufrufe gehen an Port 3000 |
| `npm start` | Server auf Port 3000 (`PORT`), liefert API und gebaute Oberfläche aus `dist/` |
| `npm run build` | Oberfläche nach `dist/` bauen |
| `npm run typecheck` | Typprüfung |
| `npm test` | Vitest |

## Aufbau

- `src/server/app.ts`: `buildApp` erzeugt die Fastify-Instanz mit Datenbank und Routen.
- `src/server/routes.ts`: alle Routen, JSON unter `/api/…`.
- `src/server/db.ts`: SQLite über `node:sqlite`. Schema nur über neue Einträge am Ende von `MIGRATIONS`.
- `src/server/main.ts`: Start mit `PORT` und `DB_PATH` (Default `data/app.db`).
- `src/client/`: React-Oberfläche.
- `e2e/`: End-to-End-Tests der QS (kommt später).

## Regeln

- Tests liegen neben dem Code (`*.test.ts`). API-Tests über `buildApp({ dbPath: ':memory:' })` und `app.inject`.
- SQL nur mit Parametern (`?`), nie mit zusammengesetzten Strings.
- Nur dieser Stack: TypeScript, Fastify, React mit Vite, SQLite über `node:sqlite`, Vitest. Keine externen Dienste.
```

- [ ] **Step 8: Abhängigkeiten installieren und Vorlage prüfen**

```powershell
Set-Location C:\workspace\tests\ai_experiments\ai_software_factory\product-template; npm install --no-audit --no-fund
```

Expected: `added … packages`, `package-lock.json` entsteht.

```powershell
Set-Location C:\workspace\tests\ai_experiments\ai_software_factory\product-template; npm run typecheck; npm run build; npm test
```

Expected: Typecheck ohne Ausgabe, Build schreibt `dist/index.html`, Vitest `1 passed`.
Meldet Vitest `Cannot find package 'sqlite'`, `vitest` und `vite` auf die neueste Version heben (`npm install -D vitest@latest vite@latest`). Danach die drei Befehle wiederholen.

- [ ] **Step 9: Start einmal von Hand prüfen**

```powershell
Set-Location C:\workspace\tests\ai_experiments\ai_software_factory\product-template; $p = Start-Process -PassThru -NoNewWindow node -ArgumentList '--experimental-strip-types','--disable-warning=ExperimentalWarning','src/server/main.ts'; Start-Sleep -Seconds 3; Invoke-RestMethod http://127.0.0.1:3000/api/health; Stop-Process $p.Id
```

Expected: `status` mit dem Wert `ok`. Danach `product-template/data/` löschen.

- [ ] **Step 10: Commit**

Vorher prüfen, dass `node_modules/`, `dist/` und `data/` nicht vorgemerkt sind (`git status --short product-template`).

```powershell
git add product-template
git commit -m "Software-Factory: Produktvorlage"
```

---

### Task 6: Leeres Produkt-Repo aus der Vorlage anlegen

**Files:**
- Modify: `src/workspace/product.ts`
- Test: `test/product.test.ts`

- [ ] **Step 1: Tests ergänzen**

In `test/product.test.ts` den Import ändern zu

```ts
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
```

```ts
import { gitAuthEnv, headOf, seedProduct, syncProduct } from '../src/workspace/product.ts'
```

und anhängen:

```ts
test('headOf: none bei leerem Repo, sonst SHA von origin/main', async () => {
  const { root, origin, dir } = await setup()
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  assert.equal(await headOf(dir, 'main'), 'none')
  await pushFile(root, origin, 'a.txt', 'eins')
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  const remote = await runFile('git', ['--git-dir', origin, 'rev-parse', 'main'], root)
  assert.equal(await headOf(dir, 'main'), remote.stdout.trim())
})

test('seedProduct: Vorlage ohne node_modules, dist und data als erster Commit auf main', async () => {
  const { root, origin, dir } = await setup()
  const template = join(root, 'template')
  await mkdir(join(template, 'src'), { recursive: true })
  await mkdir(join(template, 'node_modules', 'x'), { recursive: true })
  await mkdir(join(template, 'data'), { recursive: true })
  await writeFile(join(template, 'package.json'), '{}')
  await writeFile(join(template, 'src', 'app.ts'), 'export {}')
  await writeFile(join(template, 'node_modules', 'x', 'index.js'), '')
  await writeFile(join(template, 'data', 'app.db'), '')

  const sync = { url: origin, dir, base: 'main', env: {} }
  await syncProduct(sync)
  await seedProduct(sync, template)

  const files = await runFile('git', ['--git-dir', origin, 'ls-tree', '-r', '--name-only', 'main'], root)
  assert.deepEqual(files.stdout.trim().split('\n').sort(), ['package.json', 'src/app.ts'])
  assert.notEqual(await headOf(dir, 'main'), 'none')

  await syncProduct(sync)
  assert.equal(await readFile(join(dir, 'src', 'app.ts'), 'utf8'), 'export {}')
})
```

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/product.test.ts`
Expected: FAIL. `headOf` ist nicht exportiert.

- [ ] **Step 3: `src/workspace/product.ts` erweitern**

Importe ersetzen durch

```ts
import { existsSync } from 'node:fs'
import { cp, mkdir } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { runFile, withoutSecrets } from '../command.ts'
```

und am Ende anhängen:

```ts
/** SHA von origin/<base>, oder `none`, solange das Produkt-Repo leer ist */
export async function headOf(dir: string, base: string): Promise<string> {
  const result = await runFile('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}^{commit}`], dir)
  return result.code === 0 ? result.stdout.trim() : 'none'
}

const IDENTITY = ['-c', 'user.name=software-factory', '-c', 'user.email=software-factory@localhost']
/** Erzeugnisse eines lokalen Laufs der Vorlage, gehören nicht ins Produkt */
const SKIP = new Set(['node_modules', 'dist', 'data'])

/** Erster Stand eines leeren Produkt-Repos: der Inhalt von `templateDir` als Commit auf `<base>`. */
export async function seedProduct(sync: ProductSync, templateDir: string): Promise<void> {
  await git(sync.dir, ['checkout', '--orphan', sync.base], sync.env)
  await cp(templateDir, sync.dir, {
    recursive: true,
    filter: (source) => !SKIP.has(relative(templateDir, source).split(sep)[0] ?? ''),
  })
  await git(sync.dir, ['add', '-A'], sync.env)
  await git(sync.dir, [...IDENTITY, 'commit', '-m', 'Produkt aus product-template'], sync.env)
  await git(sync.dir, ['push', 'origin', `HEAD:refs/heads/${sync.base}`], sync.env)
  await git(sync.dir, ['fetch', 'origin'], sync.env)
}
```

- [ ] **Step 4: Tests laufen lassen, sie sind grün**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/product.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add src/workspace/product.ts test/product.test.ts
git commit -m "Software-Factory: leeres Produkt-Repo aus der Vorlage anlegen"
```

---

### Task 7: Ready-Urteil mit Stand von `main`, Prompts für die erneute Prüfung

**Files:**
- Modify: `src/steps/refinement-review.ts`
- Modify: `src/agents/prompts/refiner.md`, `src/agents/prompts/refinement-reviewer.md`
- Test: `test/refinement-review.test.ts`

- [ ] **Step 1: Test anpassen**

In `test/refinement-review.test.ts` den Helfer `step` ersetzen durch

```ts
const step = (outputs: unknown[]) => {
  const fake = fakeSession(outputs)
  return {
    ...fake,
    handler: createRefinementReviewStep({
      session: fake.session,
      cwd: '/w',
      definitionOfReady: DOR,
      productHead: 'abc1234',
    }),
  }
}
```

und im Test `ready: bereit für die Umsetzung` die Zeile

```ts
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'ready')
```

ersetzen durch

```ts
  assert.deepEqual(markerOf(outcome.comments[0] ?? ''), {
    kind: 'ready',
    role: 'refinement-reviewer',
    run: 'r9',
    base: 'abc1234',
  })
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/refinement-review.test.ts`
Expected: FAIL. Im Marker fehlt `base`.

- [ ] **Step 3: `src/steps/refinement-review.ts` ändern**

`RefinementReviewDeps` ersetzen durch

```ts
/** `productHead`: SHA von main beim Review, landet im ready-Marker */
export type RefinementReviewDeps = { session: RunSession; cwd: string; definitionOfReady: string; productHead: string }
```

und den Fall `ready` ersetzen durch

```ts
      case 'ready': {
        const hints = output.findings.length > 0 ? `\n\nHinweise:\n${numbered(output.findings)}` : ''
        const marker = { kind: 'ready' as const, role: ROLE, run: ctx.runId, base: deps.productHead }
        return {
          status: 'ready-for-dev',
          comments: [withMarker(marker, `Definition of Ready erfüllt. Bereit für die Umsetzung.${hints}`)],
          runs: [run],
        }
      }
```

- [ ] **Step 4: Prompts ergänzen**

In `src/agents/prompts/refiner.md` den Satz

```
(README, `src/`, `e2e/`). Ist es leer, entsteht das Produkt mit diesem Ticket. Du kannst
nur lesen.
```

ersetzen durch

```
(README, `src/`, `e2e/`). Beschreibe nur, was sich gegenüber diesem Stand ändert.
Was es schon gibt, setzt du voraus und beschreibst es nicht neu. Du kannst nur lesen.
```

In `src/agents/prompts/refinement-reviewer.md` nach dem Absatz, der mit „Das Arbeitsverzeichnis ist der aktuelle Stand des Produkts“ beginnt, einfügen:

```
Steht im Verlauf „Fabrik (fabrik, recheck)“, hat sich das Produkt seit deinem letzten Urteil
geändert. Prüfe dann Kriterium 6 besonders: Beschreibt die Spezifikation Vorhandenes neu oder
widerspricht sie dem jetzigen Code, ist das `revise`.
```

- [ ] **Step 5: Tests laufen lassen, sie sind grün**

Run: `npm test`
Expected: PASS

Run: `npm run typecheck`
Expected: FAIL in `src/main.ts`, weil `productHead` fehlt. Das behebt Task 13. Bis dahin ist der Typecheck nur an dieser Stelle rot.

- [ ] **Step 6: Commit**

```powershell
git add src/steps/refinement-review.ts src/agents/prompts test/refinement-review.test.ts
git commit -m "Software-Factory: Ready-Urteil mit Stand von main"
```

---

### Task 8: Prüfung im Worktree (`checks.ts`)

**Files:**
- Create: `src/workspace/checks.ts`
- Test: `test/checks.test.ts`

- [ ] **Step 1: Test anlegen**

`test/checks.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { npmCli, runChecks } from '../src/workspace/checks.ts'

const ok = 'node -e "process.exit(0)"'

async function project(scripts: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'checks-'))
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'p', version: '1.0.0', private: true, scripts }))
  return dir
}

test('npmCli findet npm-cli.js', () => {
  assert.match(npmCli(), /npm-cli\.js$/)
})

test('alles grün', async () => {
  const dir = await project({ typecheck: ok, build: ok, test: ok })
  assert.deepEqual(await runChecks(dir), { ok: true })
})

test('Test rot: Schritt und Ausgabe', async () => {
  const dir = await project({ typecheck: ok, build: ok, test: `node -e "console.error('kaputt');process.exit(1)"` })
  const result = await runChecks(dir)
  assert.equal(result.ok, false)
  assert.equal(result.ok ? '' : result.step, 'test')
  assert.match(result.ok ? '' : result.output, /kaputt/)
})

test('Typecheck rot: Build und Test laufen nicht', async () => {
  const dir = await project({ typecheck: 'node -e "process.exit(2)"', build: ok, test: ok })
  const result = await runChecks(dir)
  assert.equal(result.ok ? '' : result.step, 'typecheck')
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/checks.test.ts`
Expected: FAIL. `src/workspace/checks.ts` fehlt.

- [ ] **Step 3: `src/workspace/checks.ts` anlegen**

```ts
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { runFile, withoutSecrets } from '../command.ts'

export type CheckResult = { ok: true } | { ok: false; step: string; output: string }

const TAIL = 4000

/**
 * npm wird über Node gestartet: Unter Windows ist `npm` eine .cmd-Datei, und spawn ohne
 * Shell führt .cmd nicht aus. `npm run …` setzt `npm_execpath`; sonst liegt npm neben Node.
 */
export function npmCli(env: NodeJS.ProcessEnv = process.env): string {
  const candidates = [
    env.npm_execpath,
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]
  const found = candidates.find((c) => c !== undefined && c.endsWith('npm-cli.js') && existsSync(c))
  if (found === undefined) throw new Error('npm-cli.js nicht gefunden.')
  return found
}

/** Installation, Typprüfung, Build, Tests. Bricht beim ersten Fehlschlag ab. */
export async function runChecks(dir: string): Promise<CheckResult> {
  const install = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install'
  const steps: [string, string[]][] = [
    ['install', [install, '--no-audit', '--no-fund']],
    ['typecheck', ['run', 'typecheck']],
    ['build', ['run', 'build']],
    ['test', ['test']],
  ]
  const cli = npmCli()
  const env = withoutSecrets(process.env)
  for (const [step, args] of steps) {
    const result = await runFile(process.execPath, [cli, ...args], dir, env)
    if (result.code !== 0) return { ok: false, step, output: result.output.slice(-TAIL) }
  }
  return { ok: true }
}
```

- [ ] **Step 4: Test laufen lassen, er ist grün**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/checks.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add src/workspace/checks.ts test/checks.test.ts
git commit -m "Software-Factory: Prüfung mit npm im Worktree"
```

---

### Task 9: Worktree je Ticket (`worktree.ts`)

**Files:**
- Create: `src/workspace/worktree.ts`
- Create: `test/helpers/fake-worktrees.ts`
- Test: `test/worktree.test.ts`

- [ ] **Step 1: Test anlegen**

`test/worktree.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFile } from '../src/command.ts'
import { syncProduct } from '../src/workspace/product.ts'
import { branchOf, gitWorktrees } from '../src/workspace/worktree.ts'

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await runFile('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], cwd)
  assert.equal(result.code, 0, result.output)
  return result.stdout
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'worktree-'))
  const origin = join(root, 'origin.git')
  await git(root, ['init', '--bare', '-b', 'main', origin])
  const seed = join(root, 'seed')
  await git(root, ['clone', origin, seed])
  await writeFile(join(seed, 'README.md'), 'Produkt')
  await git(seed, ['add', 'README.md'])
  await git(seed, ['commit', '-m', 'start'])
  await git(seed, ['push', 'origin', 'HEAD:main'])
  const productDir = join(root, 'work', 'product')
  await syncProduct({ url: origin, dir: productDir, base: 'main', env: {} })
  const worktrees = gitWorktrees({ productDir, root: join(root, 'work', 'worktrees'), base: 'main', env: {} })
  return { root, origin, productDir, worktrees }
}

test('branchOf', () => {
  assert.equal(branchOf(12), 'factory/issue-12')
})

test('prepare: neuer Branch ab main', async () => {
  const { worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-1')
  assert.equal(await readFile(join(dir, 'README.md'), 'utf8'), 'Produkt')
  assert.equal((await git(dir, ['branch', '--show-current'])).trim(), 'factory/issue-1')
})

test('commitAll, commitsAhead, push, diff', async () => {
  const { origin, root, worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-1')
  assert.equal(await worktrees.commitAll(dir, 'leer'), false)
  assert.equal(await worktrees.commitsAhead(dir), 0)

  await writeFile(join(dir, 'notes.ts'), 'export const notes = []\n')
  await writeFile(join(dir, 'package-lock.json'), '{}\n')
  assert.equal(await worktrees.commitAll(dir, '#1: Notizen'), true)
  assert.equal(await worktrees.commitsAhead(dir), 1)

  const diff = await worktrees.diff(dir)
  assert.match(diff, /notes\.ts/)
  assert.doesNotMatch(diff, /package-lock\.json/)

  await worktrees.push(dir, 'factory/issue-1')
  const remote = await runFile('git', ['--git-dir', origin, 'ls-tree', '-r', '--name-only', 'factory/issue-1'], root)
  assert.match(remote.stdout, /notes\.ts/)
})

test('prepare: vorhandener Worktree behält seinen Stand', async () => {
  const { worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-1')
  await writeFile(join(dir, 'halb.ts'), 'x')
  assert.equal(await worktrees.prepare('factory/issue-1'), dir)
  assert.ok(existsSync(join(dir, 'halb.ts')))
})

test('remove, dann prepare: neu ab dem gepushten Branch', async () => {
  const { worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-1')
  await writeFile(join(dir, 'notes.ts'), 'x')
  await worktrees.commitAll(dir, '#1')
  await worktrees.push(dir, 'factory/issue-1')
  await worktrees.remove('factory/issue-1')
  assert.equal(existsSync(dir), false)

  const again = await worktrees.prepare('factory/issue-1')
  assert.equal(await readFile(join(again, 'notes.ts'), 'utf8'), 'x')
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/worktree.test.ts`
Expected: FAIL. `src/workspace/worktree.ts` fehlt.

- [ ] **Step 3: `src/workspace/worktree.ts` anlegen**

```ts
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { runFile, withoutSecrets } from '../command.ts'
import { runChecks, type CheckResult } from './checks.ts'

/** Ein git-Worktree je Ticket. In Tests ein Fake, sonst `gitWorktrees`. */
export type Worktrees = {
  /** Vorhandener Worktree bleibt mit seinem Stand; sonst neu ab origin/<branch> oder origin/<base>. */
  prepare(branch: string): Promise<string>
  check(dir: string): Promise<CheckResult>
  /** false, wenn es nichts zu committen gab */
  commitAll(dir: string, message: string): Promise<boolean>
  /** Commits auf HEAD, die origin/<base> nicht hat */
  commitsAhead(dir: string): Promise<number>
  push(dir: string, branch: string): Promise<void>
  /** Änderungen gegenüber origin/<base> ohne package-lock.json, gekürzt auf MAX_DIFF Zeichen */
  diff(dir: string): Promise<string>
  remove(branch: string): Promise<void>
}

/** `env`: zusätzliche Umgebung für git, z. B. aus `gitAuthEnv` */
export type WorktreeConfig = { productDir: string; root: string; base: string; env: Record<string, string> }

const IDENTITY = ['-c', 'user.name=software-factory', '-c', 'user.email=software-factory@localhost']
export const MAX_DIFF = 150_000

export function branchOf(issue: number): string {
  return `factory/issue-${issue}`
}

export function gitWorktrees(config: WorktreeConfig): Worktrees {
  const env = { ...withoutSecrets(process.env), ...config.env }
  const pathOf = (branch: string) => join(config.root, branch.replaceAll('/', '-'))

  async function git(cwd: string, args: string[]): Promise<string> {
    const result = await runFile('git', args, cwd, env)
    if (result.code !== 0) throw new Error(`git ${args[0]} fehlgeschlagen:\n${result.output.trim()}`)
    return result.stdout
  }

  async function hasRemote(branch: string): Promise<boolean> {
    const ref = `refs/remotes/origin/${branch}`
    return (await runFile('git', ['rev-parse', '--verify', '--quiet', ref], config.productDir, env)).code === 0
  }

  return {
    async prepare(branch) {
      const path = pathOf(branch)
      if (existsSync(join(path, '.git'))) return path
      const start = (await hasRemote(branch)) ? `origin/${branch}` : `origin/${config.base}`
      await git(config.productDir, ['worktree', 'prune'])
      await git(config.productDir, ['worktree', 'add', '-B', branch, path, start])
      return path
    },
    check: runChecks,
    async commitAll(dir, message) {
      await git(dir, ['add', '-A'])
      const staged = await runFile('git', ['diff', '--cached', '--quiet'], dir, env)
      if (staged.code === 0) return false
      await git(dir, [...IDENTITY, 'commit', '-m', message])
      return true
    },
    async commitsAhead(dir) {
      return Number((await git(dir, ['rev-list', '--count', `origin/${config.base}..HEAD`])).trim())
    },
    async push(dir, branch) {
      // Der Branch gehört der Fabrik; nach einem verworfenen Stand darf er zurückgesetzt werden.
      await git(dir, ['push', '--force', 'origin', `HEAD:refs/heads/${branch}`])
    },
    async diff(dir) {
      const text = await git(dir, ['diff', `origin/${config.base}...HEAD`, '--', '.', ':(exclude)package-lock.json'])
      if (text.length <= MAX_DIFF) return text
      return `${text.slice(0, MAX_DIFF)}\n… gekürzt, ${text.length - MAX_DIFF} Zeichen fehlen`
    },
    async remove(branch) {
      const path = pathOf(branch)
      // Schlägt fehl, wenn git den Worktree nicht kennt; dann bleibt nur das Verzeichnis.
      await runFile('git', ['worktree', 'remove', '--force', path], config.productDir, env)
      await rm(path, { recursive: true, force: true })
      await git(config.productDir, ['worktree', 'prune'])
      await runFile('git', ['branch', '-D', branch], config.productDir, env)
    },
  }
}
```

- [ ] **Step 4: Fake für die Handler-Tests anlegen**

`test/helpers/fake-worktrees.ts`:

```ts
import type { CheckResult } from '../../src/workspace/checks.ts'
import type { Worktrees } from '../../src/workspace/worktree.ts'

/** `checks` werden der Reihe nach geliefert, danach grün. */
export function fakeWorktrees(options: { checks?: CheckResult[]; ahead?: number; diff?: string } = {}) {
  const calls: string[] = []
  const checks = [...(options.checks ?? [])]
  const worktrees: Worktrees = {
    async prepare(branch) {
      calls.push(`prepare ${branch}`)
      return `/wt/${branch}`
    },
    async check(dir) {
      calls.push(`check ${dir}`)
      return checks.shift() ?? { ok: true }
    },
    async commitAll(_dir, message) {
      calls.push(`commit ${message}`)
      return true
    },
    async commitsAhead() {
      return options.ahead ?? 1
    },
    async push(_dir, branch) {
      calls.push(`push ${branch}`)
    },
    async diff() {
      return options.diff ?? 'diff --git a/src/a.ts b/src/a.ts'
    },
    async remove(branch) {
      calls.push(`remove ${branch}`)
    },
  }
  return { worktrees, calls }
}
```

- [ ] **Step 5: Test laufen lassen, er ist grün**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/worktree.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```powershell
git add src/workspace/worktree.ts test/worktree.test.ts test/helpers/fake-worktrees.ts
git commit -m "Software-Factory: Worktree je Ticket"
```

---

### Task 10: Schreibende Rolle: Policy, Tools, Rollenkonfiguration

**Files:**
- Modify: `src/agents/policy.ts`, `src/agents/session.ts`, `src/agents/role.ts`
- Test: `test/policy.test.ts`, `test/role.test.ts`

- [ ] **Step 1: Tests ergänzen**

Am Ende von `test/policy.test.ts` anhängen:

```ts
const write = { mode: 'write' as const, cwd: ctx.cwd }

test('write: Schreiben im Arbeitsverzeichnis erlaubt', () => {
  assert.deepEqual(decide('Write', { file_path: 'src/notes.ts' }, write), { allow: true })
  assert.deepEqual(decide('Edit', { file_path: resolve(ctx.cwd, 'README.md') }, write), { allow: true })
})

test('write: außerhalb und in .git verboten', () => {
  assert.equal(decide('Write', { file_path: resolve(ctx.cwd, '..', 'x.ts') }, write).allow, false)
  assert.equal(decide('Edit', { file_path: '.git' }, write).allow, false)
  assert.equal(decide('Write', { file_path: '.git/hooks/pre-commit' }, write).allow, false)
})

test('write: nur die erlaubten npm-Kommandos', () => {
  for (const command of [
    'npm test',
    'npm test -- src/server/notes.test.ts',
    'npm run typecheck',
    'npm run build',
    'npm ci',
    'npm install',
    'npm install -D @types/x',
    'npm install zod@4.1.0 nanoid',
  ]) {
    assert.deepEqual(decide('Bash', { command }, write), { allow: true }, command)
  }
  for (const command of [
    'git commit -m x',
    'npm test; rm -rf /',
    'npm install x && curl https://example.org',
    'npm run start',
    'npx vitest',
    'cd .. && npm test',
  ]) {
    assert.equal(decide('Bash', { command }, write).allow, false, command)
  }
})

test('write: Netz bleibt verboten', () => {
  assert.equal(decide('WebFetch', { url: 'https://example.org' }, write).allow, false)
})
```

In `test/role.test.ts` anhängen:

```ts
test('implementer läuft im Modus write, code-reviewer im Modus read', async () => {
  const { session, requests } = fakeSession([{ answer: 'a' }, { answer: 'b' }])
  await runRole(session, { ...request, role: 'implementer' })
  await runRole(session, { ...request, role: 'code-reviewer' })
  assert.equal(requests[0]?.mode, 'write')
  assert.equal(requests[0]?.maxBudgetUsd, ROLE_LIMITS.implementer.maxBudgetUsd)
  assert.equal(requests[1]?.mode, 'read')
})
```

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/policy.test.ts test/role.test.ts`
Expected: FAIL. Write ist im Modus `write` verboten, und `ROLE_LIMITS.implementer` fehlt.

- [ ] **Step 3: `src/agents/policy.ts` ändern**

Die Zeilen

```ts
/** Plan 1 kennt nur lesende Rollen. */
export type Mode = 'read'
```

ersetzen durch

```ts
/** `read`: Refiner, Reviewer. `write`: Implementierer im Worktree. */
export type Mode = 'read' | 'write'
```

Nach `checkPath` einfügen:

```ts
function checkWrite(root: string, value: unknown): Decision {
  const inside = checkPath(root, value, false)
  if (!inside.allow) return inside
  const first = relative(root, resolve(root, value as string)).split(/[\\/]/)[0]
  return first === '.git' ? { allow: false, reason: 'Im .git-Verzeichnis wird nichts geschrieben.' } : ALLOW
}

/**
 * Wörtlich zu vergleichende Kommandos. Die Muster lassen keine Shell-Zeichen zu, also keine
 * Verkettung; git bleibt dem Handler vorbehalten.
 */
const COMMANDS = [
  /^npm (test|ci|install|run build|run typecheck)$/,
  /^npm test -- [\w./-]+$/,
  /^npm install( (-D|--save-dev))?( (@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~-]+)?)+$/,
]

function checkCommand(value: unknown): Decision {
  const command = typeof value === 'string' ? value.trim() : ''
  if (COMMANDS.some((pattern) => pattern.test(command))) return ALLOW
  return {
    allow: false,
    reason: 'Erlaubt sind nur: npm test [-- <pfad>], npm run typecheck, npm run build, npm ci, npm install [-D] <paket>…',
  }
}
```

In `decide` vor `case 'StructuredOutput':` einfügen:

```ts
    case 'Write':
    case 'Edit':
      return ctx.mode === 'write' ? checkWrite(ctx.cwd, input.file_path) : forbidden(tool)
    case 'Bash':
      return ctx.mode === 'write' ? checkCommand(input.command) : forbidden(tool)
```

- [ ] **Step 4: `src/agents/session.ts` ändern**

```ts
const TOOLS: Record<Mode, string[]> = {
  read: ['Read', 'Grep', 'Glob'],
  write: ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'],
}
```

- [ ] **Step 5: `src/agents/role.ts` ändern**

Import ergänzen:

```ts
import type { Mode } from './policy.ts'
```

`Role` und `ROLE_LIMITS` ersetzen durch

```ts
export type Role = 'refiner' | 'refinement-reviewer' | 'implementer' | 'code-reviewer'

export const ROLE_LIMITS: Record<Role, { mode: Mode; maxTurns: number; maxBudgetUsd: number }> = {
  refiner: { mode: 'read', maxTurns: 30, maxBudgetUsd: 1 },
  'refinement-reviewer': { mode: 'read', maxTurns: 20, maxBudgetUsd: 0.5 },
  implementer: { mode: 'write', maxTurns: 100, maxBudgetUsd: 3 },
  'code-reviewer': { mode: 'read', maxTurns: 30, maxBudgetUsd: 1 },
}
```

und im Aufruf von `session` die Zeile `mode: 'read',` löschen. Der Modus kommt jetzt über `...ROLE_LIMITS[request.role]`.

- [ ] **Step 6: Tests laufen lassen, sie sind grün**

Run: `npm test`
Expected: PASS

- [ ] **Step 7: Commit**

```powershell
git add src/agents test/policy.test.ts test/role.test.ts
git commit -m "Software-Factory: schreibende Rolle im Worktree"
```

---

### Task 11: Implementierung

**Files:**
- Create: `src/agents/prompts/implementer.md`
- Create: `src/steps/implementation.ts`
- Test: `test/implementation.test.ts`

- [ ] **Step 1: Test anlegen**

`test/implementation.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment } from '../src/github/types.ts'
import { withSpec } from '../src/issue.ts'
import type { Status } from '../src/lifecycle.ts'
import { MAX_IMPLEMENTATION_ROUNDS, createImplementationStep } from '../src/steps/implementation.ts'
import type { CheckResult } from '../src/workspace/checks.ts'
import { comment, issue } from './helpers/fake-github.ts'
import { fakeSession } from './helpers/fake-session.ts'
import { fakeWorktrees } from './helpers/fake-worktrees.ts'

const body = withSpec('Notizen anlegen', '### Beschreibung\nX\n\n### Akzeptanzkriterien\n1. Wenn A, dann B.')
const output = { summary: 'Notizen-API mit Tests.', testsRun: ['npm test: 5 bestanden'] }
const ready = (base: string) =>
  comment(withMarker({ kind: 'ready', role: 'refinement-reviewer', run: 'r0', base }, 'bereit'))
const failedComment = (n: number) => comment(withMarker({ kind: 'failed', role: 'implementer', run: `f${n}` }, 'rot'))

const ctx = (status: Status, comments: Comment[]) => ({
  issue: issue(1, [`status:${status}`], body),
  comments,
  status,
  runId: 'r5',
})

function step(outputs: unknown[], options: { checks?: CheckResult[]; ahead?: number } = {}) {
  const fake = fakeSession(outputs)
  const wt = fakeWorktrees(options)
  const handler = createImplementationStep({
    session: fake.session,
    worktrees: wt.worktrees,
    base: 'main',
    productHead: 'abc1234',
  })
  return { ...fake, wt, handler }
}

test('ready-for-dev, main unverändert: umsetzen, prüfen, committen, pushen, PR', async () => {
  const { handler, wt, requests } = step([output])
  const outcome = await handler(ctx('ready-for-dev', [ready('abc1234')]))
  assert.equal(outcome.status, 'code-review')
  assert.deepEqual(wt.calls, [
    'prepare factory/issue-1',
    'check /wt/factory/issue-1',
    'commit #1: Ticket 1',
    'push factory/issue-1',
  ])
  assert.equal(requests[0]?.cwd, '/wt/factory/issue-1')
  assert.equal(requests[0]?.mode, 'write')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'implemented')
  assert.match(outcome.comments[0] ?? '', /npm test: 5 bestanden/)
  assert.deepEqual(outcome.pr, {
    head: 'factory/issue-1',
    base: 'main',
    title: '#1 Ticket 1',
    body: 'Umsetzung von #1.\n\nNotizen-API mit Tests.',
    comments: [],
  })
})

test('ready-for-dev, main geändert: zurück ins Review, kein Agent, kein Worktree', async () => {
  const { handler, wt, requests } = step([])
  const outcome = await handler(ctx('ready-for-dev', [ready('0000000')]))
  assert.equal(outcome.status, 'refinement-review')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'recheck')
  assert.match(outcome.comments[0] ?? '', /0000000.*abc1234/)
  assert.equal(requests.length, 0)
  assert.deepEqual(wt.calls, [])
  assert.deepEqual(outcome.runs, [])
})

test('ready-for-dev ohne ready-Marker: erneute Prüfung', async () => {
  const { handler } = step([])
  const outcome = await handler(ctx('ready-for-dev', []))
  assert.equal(outcome.status, 'refinement-review')
})

test('implementierung: keine erneute Prüfung, auch ohne ready-Marker', async () => {
  const { handler } = step([output])
  const outcome = await handler(ctx('implementierung', []))
  assert.equal(outcome.status, 'code-review')
})

test('Prüfung rot: bleibt in implementierung, Runde 1, kein Commit', async () => {
  const { handler, wt } = step([output], { checks: [{ ok: false, step: 'test', output: '1 failed' }] })
  const outcome = await handler(ctx('implementierung', []))
  assert.equal(outcome.status, 'implementierung')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'failed')
  assert.match(outcome.comments[0] ?? '', new RegExp(`Implementierungsrunde 1 von ${MAX_IMPLEMENTATION_ROUNDS}`))
  assert.match(outcome.comments[0] ?? '', /`test`[\s\S]*1 failed/)
  assert.equal(wt.calls.some((c) => c.startsWith('commit') || c.startsWith('push')), false)
  assert.equal(outcome.pr, undefined)
  assert.equal(outcome.runs.length, 1)
})

test('Prüfung rot in der letzten Runde: eskaliert', async () => {
  const { handler } = step([output], { checks: [{ ok: false, step: 'build', output: 'x' }] })
  const previous = Array.from({ length: MAX_IMPLEMENTATION_ROUNDS - 1 }, (_, i) => failedComment(i + 1))
  const outcome = await handler(ctx('implementierung', previous))
  assert.equal(outcome.status, 'eskaliert')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'escalated')
})

test('keine Änderung gegenüber main: Runde zählt, kein Push', async () => {
  const { handler, wt } = step([output], { ahead: 0 })
  const outcome = await handler(ctx('implementierung', []))
  assert.equal(outcome.status, 'implementierung')
  assert.match(outcome.comments[0] ?? '', /Keine Änderung/)
  assert.equal(wt.calls.some((c) => c.startsWith('push')), false)
})

test('Prompt enthält Spezifikation und Änderungswünsche aus dem Code-Review', async () => {
  const { handler, requests } = step([output])
  const changes = comment(withMarker({ kind: 'changes', role: 'code-reviewer', run: 'c1' }, '`src/a.ts:3` SQL ohne Parameter'))
  await handler(ctx('implementierung', [changes]))
  const prompt = requests[0]?.prompt ?? ''
  assert.match(prompt, /<<<SPEZIFIKATION/)
  assert.match(prompt, /SQL ohne Parameter/)
  assert.match(requests[0]?.instructions ?? '', /Implementierer/)
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/implementation.test.ts`
Expected: FAIL. `src/steps/implementation.ts` fehlt.

- [ ] **Step 3: `src/agents/prompts/implementer.md` anlegen**

```markdown
# Rolle: Implementierer

Du arbeitest in einer Software-Fabrik und setzt ein Ticket im Produkt um, genau nach seiner
Spezifikation.

## Eingabe

- `ANFORDERUNG`, `SPEZIFIKATION`: was gebaut wird. Die Akzeptanzkriterien sind verbindlich.
- `VERLAUF`: Kommentare in zeitlicher Reihenfolge.
  - „Fabrik (implementer, failed)“: Ausgabe einer fehlgeschlagenen Prüfung nach deinem letzten Lauf.
  - „Fabrik (code-reviewer, changes)“: Änderungswünsche aus dem Code-Review.
  Behebe jeden dieser Punkte.

## Arbeitsweise

Das Arbeitsverzeichnis ist ein git-Worktree des Produkts auf dem Branch dieses Tickets, mit
deinem Stand aus früheren Runden. Lies zuerst `README.md`: Es beschreibt Aufbau und Regeln
des Produkts. Halte dich daran. Änderst du Aufbau oder Regeln, zieh das README nach.

- Schreib zu jedem Akzeptanzkriterium mindestens einen Vitest-Test, der das Verhalten über die
  HTTP-API prüft (`app.inject`). End-to-End-Tests der Oberfläche schreibt die QS, nicht du.
- Erlaubte Kommandos: `npm test`, `npm test -- <pfad>`, `npm run typecheck`, `npm run build`,
  `npm ci`, `npm install [-D] <paket>…`. Kein git: Commit und Push übernimmt die Fabrik.
- Bevor du fertig meldest, müssen `npm run typecheck`, `npm run build` und `npm test` grün
  sein. Die Fabrik prüft danach selbst; ist etwas rot, kommt das Ticket zu dir zurück.
- Setz nur um, was das Ticket verlangt. Kein Umbau ohne Bezug, keine Funktionen auf Vorrat.
- Nur der Stack aus dem README, keine externen Dienste.

## Ausgabe

- `summary`: was du geändert hast, in wenigen Sätzen auf Deutsch. Es steht in der
  Beschreibung des Pull Requests.
- `testsRun`: die Prüfkommandos deines letzten Durchgangs mit Ergebnis, z. B.
  „npm test: 12 bestanden“.
```

- [ ] **Step 4: `src/steps/implementation.ts` anlegen**

```ts
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import { countFactoryComments, lastMarker, withMarker } from '../github/markers.ts'
import type { Comment } from '../github/types.ts'
import type { RunRecord } from '../runlog.ts'
import { branchOf, type Worktrees } from '../workspace/worktree.ts'
import { describeIssue } from './context.ts'
import type { Outcome, StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/implementer.md', import.meta.url), 'utf8')
const ROLE = 'implementer'

export const MAX_IMPLEMENTATION_ROUNDS = 3

export const ImplementerOutput = z.object({
  summary: z.string().min(1),
  testsRun: z.array(z.string().min(1)),
})

/** `productHead`: SHA von main zu Beginn des Ticks */
export type ImplementationDeps = { session: RunSession; worktrees: Worktrees; base: string; productHead: string }

/** Für `ready-for-dev` und `implementierung`. */
export function createImplementationStep(deps: ImplementationDeps): StepHandler {
  return async (ctx) => {
    const { issue } = ctx
    if (ctx.status === 'ready-for-dev') {
      const ready = lastMarker(ctx.comments, 'ready')
      if (ready?.base !== deps.productHead) {
        const text =
          `Das Produkt hat sich seit dem Review geändert (Stand ${ready?.base ?? 'unbekannt'}, ` +
          `jetzt ${deps.productHead}). Die Spezifikation wird gegen den aktuellen Stand geprüft.`
        return {
          status: 'refinement-review',
          comments: [withMarker({ kind: 'recheck', role: 'fabrik', run: ctx.runId }, text)],
          runs: [],
        }
      }
    }

    const branch = branchOf(issue.number)
    const dir = await deps.worktrees.prepare(branch)
    const { output, run } = await runRole(deps.session, {
      role: ROLE,
      instructions: INSTRUCTIONS,
      cwd: dir,
      prompt: describeIssue(issue, ctx.comments),
      output: ImplementerOutput,
    })

    const check = await deps.worktrees.check(dir)
    if (!check.ok) {
      return failed(ctx.comments, ctx.runId, run, `Schritt \`${check.step}\` ist fehlgeschlagen:\n\n\`\`\`\n${check.output.trim()}\n\`\`\``)
    }
    await deps.worktrees.commitAll(dir, `#${issue.number}: ${issue.title}`)
    if ((await deps.worktrees.commitsAhead(dir)) === 0) {
      return failed(ctx.comments, ctx.runId, run, 'Keine Änderung gegenüber dem Produkt.')
    }
    await deps.worktrees.push(dir, branch)

    const tests = output.testsRun.length > 0 ? `\n\nPrüfungen:\n${output.testsRun.map((t) => `- ${t}`).join('\n')}` : ''
    const text = `Umgesetzt auf \`${branch}\`. Geht ins Code-Review.\n\n${output.summary}${tests}`
    return {
      status: 'code-review',
      comments: [withMarker({ kind: 'implemented', role: ROLE, run: ctx.runId }, text)],
      pr: {
        head: branch,
        base: deps.base,
        title: `#${issue.number} ${issue.title}`,
        body: `Umsetzung von #${issue.number}.\n\n${output.summary}`,
        comments: [],
      },
      runs: [run],
    }
  }
}

function failed(comments: Comment[], runId: string, run: RunRecord, reason: string): Outcome {
  const round = countFactoryComments(comments, 'failed', ROLE) + 1
  if (round >= MAX_IMPLEMENTATION_ROUNDS) {
    const text =
      `Nach ${MAX_IMPLEMENTATION_ROUNDS} Implementierungsrunden nicht grün:\n\n${reason}\n\n` +
      'Zum Fortsetzen ein anderes Status-Label setzen.'
    return { status: 'eskaliert', comments: [withMarker({ kind: 'escalated', role: ROLE, run: runId }, text)], runs: [run] }
  }
  const text = `Implementierungsrunde ${round} von ${MAX_IMPLEMENTATION_ROUNDS} nicht grün:\n\n${reason}`
  return { status: 'implementierung', comments: [withMarker({ kind: 'failed', role: ROLE, run: runId }, text)], runs: [run] }
}
```

- [ ] **Step 5: Test laufen lassen, er ist grün**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/implementation.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```powershell
git add src/agents/prompts/implementer.md src/steps/implementation.ts test/implementation.test.ts
git commit -m "Software-Factory: Implementierungsschritt"
```

---

### Task 12: Code-Review

**Files:**
- Create: `src/agents/prompts/code-reviewer.md`
- Create: `src/steps/code-review.ts`
- Test: `test/code-review.test.ts`

- [ ] **Step 1: Test anlegen**

`test/code-review.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InvalidOutputError } from '../src/agents/errors.ts'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment, MergeResult } from '../src/github/types.ts'
import { withSpec } from '../src/issue.ts'
import { MAX_CODE_REVIEW_ROUNDS, createCodeReviewStep } from '../src/steps/code-review.ts'
import type { CheckResult } from '../src/workspace/checks.ts'
import { comment, issue } from './helpers/fake-github.ts'
import { fakeSession } from './helpers/fake-session.ts'
import { fakeWorktrees } from './helpers/fake-worktrees.ts'

const body = withSpec('Notizen anlegen', '### Beschreibung\nX\n\n### Akzeptanzkriterien\n1. Wenn A, dann B.')
const approve = { verdict: 'approve', comments: [] }
const changes = { verdict: 'changes', comments: [{ file: 'src/server/routes.ts', line: 12, text: 'SQL ohne Parameter.' }] }

const ctx = (comments: Comment[] = []) => ({
  issue: issue(1, ['status:code-review'], body),
  comments,
  status: 'code-review' as const,
  runId: 'r7',
})

function step(outputs: unknown[], options: { checks?: CheckResult[]; merge?: MergeResult } = {}) {
  const fake = fakeSession(outputs)
  const wt = fakeWorktrees({ checks: options.checks, diff: 'diff --git a/src/server/routes.ts' })
  const merges: string[] = []
  const handler = createCodeReviewStep({
    session: fake.session,
    worktrees: wt.worktrees,
    base: 'main',
    merge: async (head, title) => {
      merges.push(`${head} | ${title}`)
      return options.merge ?? { merged: true, message: '' }
    },
  })
  return { ...fake, wt, merges, handler }
}

test('approve: Squash-Merge, Worktree weg, merged', async () => {
  const { handler, wt, merges, requests } = step([approve])
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'merged')
  assert.deepEqual(merges, ['factory/issue-1 | #1 Ticket 1'])
  assert.ok(wt.calls.includes('remove factory/issue-1'))
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'merged')
  assert.match(requests[0]?.prompt ?? '', /<<<DIFF\ndiff --git a\/src\/server\/routes\.ts/)
  assert.equal(requests[0]?.mode, 'read')
  assert.equal(requests[0]?.cwd, '/wt/factory/issue-1')
})

test('changes in Runde 1: Kommentar am Issue und im PR, zurück in die Implementierung', async () => {
  const { handler, merges } = step([changes])
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'implementierung')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'changes')
  assert.match(outcome.comments[0] ?? '', new RegExp(`Code-Review-Runde 1 von ${MAX_CODE_REVIEW_ROUNDS}`))
  assert.match(outcome.comments[0] ?? '', /`src\/server\/routes\.ts:12` SQL ohne Parameter\./)
  assert.deepEqual(outcome.pr?.comments, outcome.comments)
  assert.equal(outcome.pr?.head, 'factory/issue-1')
  assert.deepEqual(merges, [])
})

test('changes in der letzten Runde: eskaliert', async () => {
  const { handler } = step([changes])
  const previous = Array.from({ length: MAX_CODE_REVIEW_ROUNDS - 1 }, (_, i) =>
    comment(withMarker({ kind: 'changes', role: 'code-reviewer', run: `c${i}` }, 'x')),
  )
  const outcome = await handler(ctx(previous))
  assert.equal(outcome.status, 'eskaliert')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'escalated')
})

test('Prüfung rot: kein Agent, zurück in die Implementierung', async () => {
  const { handler, requests } = step([], { checks: [{ ok: false, step: 'typecheck', output: 'TS2322' }] })
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'implementierung')
  assert.match(outcome.comments[0] ?? '', /`typecheck`[\s\S]*TS2322/)
  assert.equal(requests.length, 0)
  assert.deepEqual(outcome.runs, [])
})

test('Merge scheitert: eskaliert, Worktree bleibt', async () => {
  const { handler, wt } = step([approve], { merge: { merged: false, message: '405 not mergeable' } })
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'eskaliert')
  assert.match(outcome.comments[0] ?? '', /405 not mergeable/)
  assert.equal(wt.calls.includes('remove factory/issue-1'), false)
})

test('changes ohne Kommentare ist ungültig', async () => {
  const { handler } = step([
    { verdict: 'changes', comments: [] },
    { verdict: 'changes', comments: [] },
  ])
  await assert.rejects(handler(ctx()), InvalidOutputError)
})
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/code-review.test.ts`
Expected: FAIL. `src/steps/code-review.ts` fehlt.

- [ ] **Step 3: `src/agents/prompts/code-reviewer.md` anlegen**

```markdown
# Rolle: Code-Reviewer

Du prüfst die Umsetzung eines Tickets, bevor sie nach main gemergt wird. Du änderst nichts
selbst.

## Eingabe

- `ANFORDERUNG`, `SPEZIFIKATION`: was gebaut werden sollte.
- `VERLAUF`: Kommentare, darunter deine früheren Änderungswünsche.
- `DIFF`: Änderungen des Branches gegenüber main, ohne `package-lock.json`.

Das Arbeitsverzeichnis ist der Worktree des Branches, nur lesbar. Typprüfung, Build und
Tests hat die Fabrik vor dir ausgeführt; sie sind grün.

## Prüfe

1. Jedes Akzeptanzkriterium ist umgesetzt und durch mindestens einen Test abgedeckt, der das
   Verhalten prüft, nicht nur den Aufruf.
2. Nichts ist enthalten, was die Spezifikation nicht verlangt.
3. Die Fehlerfälle der Spezifikation (Statuscodes, leere oder ungültige Eingaben) sind umgesetzt.
4. Keine offensichtlichen Fehler: SQL nur mit Parametern, keine verschluckten Fehler.
5. Das README des Produkts stimmt noch, falls sich Aufbau oder Regeln geändert haben.

Bemängle keinen Stil und keinen Geschmack. Wiederhole keinen Wunsch, der laut Verlauf und
Diff schon umgesetzt ist.

## Ausgabe

- `verdict`: `approve`, wenn keiner der Punkte verletzt ist, sonst `changes`.
- `comments`: bei `changes` je Mangel ein Eintrag mit `file` (Pfad relativ zum Repo), `line`
  (Zeile im neuen Stand, falls zuordenbar) und `text` (was falsch ist und was stattdessen
  gelten muss). Bei `approve` leer oder nicht blockierende Hinweise.

Schreib auf Deutsch.
```

- [ ] **Step 4: `src/steps/code-review.ts` anlegen**

```ts
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import { countFactoryComments, withMarker } from '../github/markers.ts'
import type { MergeResult } from '../github/types.ts'
import type { RunRecord } from '../runlog.ts'
import { numbered } from '../text.ts'
import { branchOf, type Worktrees } from '../workspace/worktree.ts'
import { describeIssue, fence } from './context.ts'
import type { Outcome, StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/code-reviewer.md', import.meta.url), 'utf8')
const ROLE = 'code-reviewer'

export const MAX_CODE_REVIEW_ROUNDS = 3

const ReviewComment = z.object({
  file: z.string().min(1),
  line: z.number().int().positive().optional(),
  text: z.string().min(1),
})

export const CodeReviewerOutput = z
  .object({ verdict: z.enum(['approve', 'changes']), comments: z.array(ReviewComment) })
  .refine((o) => o.verdict !== 'changes' || o.comments.length > 0, { message: 'changes braucht comments' })

export type CodeReviewDeps = {
  session: RunSession
  worktrees: Worktrees
  base: string
  merge: (head: string, title: string) => Promise<MergeResult>
}

function render(comments: z.infer<typeof ReviewComment>[]): string {
  return numbered(comments.map((c) => `\`${c.file}${c.line === undefined ? '' : `:${c.line}`}\` ${c.text}`))
}

export function createCodeReviewStep(deps: CodeReviewDeps): StepHandler {
  return async (ctx) => {
    const { issue } = ctx
    const branch = branchOf(issue.number)
    const title = `#${issue.number} ${issue.title}`

    const escalate = (reason: string, runs: RunRecord[]): Outcome => ({
      status: 'eskaliert',
      comments: [
        withMarker(
          { kind: 'escalated', role: ROLE, run: ctx.runId },
          `${reason}\n\nZum Fortsetzen ein anderes Status-Label setzen.`,
        ),
      ],
      runs,
    })

    const requestChanges = (text: string, runs: RunRecord[]): Outcome => {
      const round = countFactoryComments(ctx.comments, 'changes', ROLE) + 1
      if (round >= MAX_CODE_REVIEW_ROUNDS) {
        return escalate(`Nach ${MAX_CODE_REVIEW_ROUNDS} Code-Review-Runden nicht abgenommen:\n\n${text}`, runs)
      }
      const comment = withMarker(
        { kind: 'changes', role: ROLE, run: ctx.runId },
        `Code-Review-Runde ${round} von ${MAX_CODE_REVIEW_ROUNDS}, Änderungen nötig:\n\n${text}`,
      )
      return {
        status: 'implementierung',
        comments: [comment],
        pr: { head: branch, base: deps.base, title, body: `Umsetzung von #${issue.number}.`, comments: [comment] },
        runs,
      }
    }

    const dir = await deps.worktrees.prepare(branch)
    const check = await deps.worktrees.check(dir)
    if (!check.ok) {
      return requestChanges(`Schritt \`${check.step}\` ist fehlgeschlagen:\n\n\`\`\`\n${check.output.trim()}\n\`\`\``, [])
    }

    const { output, run } = await runRole(deps.session, {
      role: ROLE,
      instructions: INSTRUCTIONS,
      cwd: dir,
      prompt: `${describeIssue(issue, ctx.comments)}\n\n${fence('DIFF', await deps.worktrees.diff(dir))}`,
      output: CodeReviewerOutput,
    })
    if (output.verdict === 'changes') return requestChanges(render(output.comments), [run])

    const merge = await deps.merge(branch, title)
    if (!merge.merged) return escalate(`Merge von \`${branch}\` nicht möglich: ${merge.message}`, [run])
    await deps.worktrees.remove(branch)

    const hints = output.comments.length > 0 ? `\n\nHinweise:\n${render(output.comments)}` : ''
    return {
      status: 'merged',
      comments: [
        withMarker(
          { kind: 'merged', role: ROLE, run: ctx.runId },
          `Code-Review bestanden, nach \`${deps.base}\` gemergt.${hints}`,
        ),
      ],
      runs: [run],
    }
  }
}
```

- [ ] **Step 5: Test laufen lassen, er ist grün**

Run: `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/code-review.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```powershell
git add src/agents/prompts/code-reviewer.md src/steps/code-review.ts test/code-review.test.ts
git commit -m "Software-Factory: Code-Review-Schritt mit Squash-Merge"
```

---

### Task 13: Verdrahtung in `main.ts`

**Files:**
- Modify: `src/main.ts`

Kein Unit-Test. `main.ts` liest nur Konfiguration und verdrahtet getestete Teile. Geprüft wird über die Typprüfung und den manuellen Durchlauf in Task 14.

- [ ] **Step 1: Importe ergänzen**

```ts
import { mergeByHead } from './github/pulls.ts'
import { createCodeReviewStep } from './steps/code-review.ts'
import { createImplementationStep } from './steps/implementation.ts'
import { gitAuthEnv, headOf, seedProduct, syncProduct } from './workspace/product.ts'
import { gitWorktrees } from './workspace/worktree.ts'
```

Die alte Importzeile aus `./workspace/product.ts` dabei ersetzen.

- [ ] **Step 2: Den Block im `try` ersetzen**

Von `const api = githubClient(token, repo)` bis einschließlich des Aufrufs `runTick({ … })` ersetzen durch:

```ts
    const api = githubClient(token, repo)
    await api.getRepo()
    const productDir = join(ROOT, 'work', 'product')
    const sync = { url: `https://github.com/${repo}.git`, dir: productDir, base, env: gitAuthEnv(token) }
    await syncProduct(sync)
    if ((await headOf(productDir, base)) === 'none') {
      log(`${repo} ist leer: lege ${base} aus product-template/ an.`)
      await seedProduct(sync, join(ROOT, 'product-template'))
    }
    const productHead = await headOf(productDir, base)

    const session = agentSdkSession({ model: choice.model, log, env: choice.sessionEnv })
    const worktrees = gitWorktrees({
      productDir,
      root: join(ROOT, 'work', 'worktrees'),
      base,
      env: gitAuthEnv(token),
    })
    const refinement = createRefinementStep({ session, cwd: productDir })
    const implementation = createImplementationStep({ session, worktrees, base, productHead })
    const definitionOfReady = readFileSync(join(ROOT, 'definition-of-ready.md'), 'utf8')

    log(`Tick für ${repo} mit ${choice.model} über ${choice.backend}, Budget ${budget} $.`)
    const summary = await runTick({
      api,
      handlers: {
        neu: refinement,
        refinement,
        'refinement-review': createRefinementReviewStep({ session, cwd: productDir, definitionOfReady, productHead }),
        'wartet-auf-antwort': waitingStep,
        'ready-for-dev': implementation,
        implementierung: implementation,
        'code-review': createCodeReviewStep({
          session,
          worktrees,
          base,
          merge: (head, title) => mergeByHead(api, head, title),
        }),
      },
      lockPath: join(ROOT, 'tick.lock'),
      runLogPath: join(ROOT, 'runs.jsonl'),
      tickBudgetUsd: budget,
      log,
    })
```

- [ ] **Step 3: Typprüfung und Tests**

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0

Run: `npm test`
Expected: PASS

- [ ] **Step 4: Commit**

```powershell
git add src/main.ts
git commit -m "Software-Factory: Implementierung und Code-Review verdrahtet"
```

---

### Task 14: README, Spec, manueller Durchlauf

**Files:**
- Modify: `README.md`, `.env.example`
- Modify: `docs/specs/2026-11-27-ai-software-factory-design.md`

- [ ] **Step 1: `.env.example`**

Die Zeile

```
# Token mit Lese- und Schreibrecht auf Issues und Inhalte des Produkt-Repos
```

ersetzen durch

```
# Token mit Lese- und Schreibrecht auf Issues, Inhalte und Pull Requests des Produkt-Repos
```

- [ ] **Step 2: `README.md`**

Den Absatz unter der Einleitung

```
Stand: Plan 1. Die Fabrik bringt Issues bis `ready-for-dev`. Implementierung,
Deployment und QS folgen mit Plan 2 und 3.
```

ersetzen durch

```
Stand: Plan 2. Die Fabrik bringt Issues bis `merged`: Spezifikation, Umsetzung,
Code-Review und Squash-Merge nach `main`. Deployment und QS folgen mit Plan 3.
```

In der Einrichtung die Zeilen zum Token ersetzen durch

```
   - `GITHUB_TOKEN`: Fine-grained Token für dieses Repo mit *Issues*, *Contents* und
     *Pull requests*, jeweils *Read and write*
```

und nach Punkt 3 ergänzen:

```
Ist das Produkt-Repo leer, legt der erste Tick `main` mit dem Inhalt von
`product-template/` an.
```

In der Status-Tabelle die Zeile zu `ready-for-dev` ersetzen durch

```
| `ready-for-dev` | Startet, wenn kein anderes Ticket in Arbeit ist, das älteste zuerst. Hat sich `main` seit dem Review geändert, zuerst zurück in `refinement-review`. Sonst Implementierer im Worktree, Prüfung, Push, PR. |
| `implementierung` | Implementierer arbeitet Prüffehler oder Review-Wünsche ab. Nach 3 roten Runden `eskaliert`. |
| `code-review` | Fabrik prüft erneut, Code-Reviewer liest den Diff: Squash-Merge oder Änderungswünsche in PR und Issue. Nach 3 Runden `eskaliert`. |
| `merged` | Ende von Plan 2 |
```

In den Laufzeitdaten ergänzen:

```
- `work/worktrees`: ein git-Worktree je Ticket in Arbeit, nach dem Merge entfernt
```

- [ ] **Step 3: Spec nachziehen**

In `docs/specs/2026-11-27-ai-software-factory-design.md`:

Im Abschnitt „Regeln“ nach dem Punkt zu `wartet-auf-antwort` einfügen:

```
- Höchstens ein Ticket ist in Arbeit (`implementierung`, `code-review`, ab Plan 3
  auch `merged`, `deployed`, `qs`). Ein `ready-for-dev`-Ticket startet nur, wenn
  keines in Arbeit ist, das älteste zuerst.
- Das Ready-Urteil trägt den Stand von `main` im Marker (`base=<sha>`). Weicht
  `main` beim Start davon ab, geht das Ticket zurück in `refinement-review`
  (`ready-for-dev → refinement-review`).
```

In der Rollentabelle die Zeile zum Implementierer ersetzen durch

```
| Implementierer | `ready-for-dev`, `implementierung` | Spec, Akzeptanzkriterien, Prüffehler und Review-Wünsche im Verlauf, Worktree | lesen, schreiben im Worktree, `npm test`, `npm run typecheck`, `npm run build`, `npm ci`, `npm install` | `summary`, `testsRun` |
```

In „Folgestatus je Ergebnis“ den Punkt zum Implementierer ersetzen durch

```
- Implementierer: Der Handler prüft (Install, Typecheck, Build, Tests). Grün →
  Commit, Push, PR anlegen oder weiterverwenden, `code-review`. Rot oder keine
  Änderung → bleibt `implementierung`, Runde zählt.
```

und den Punkt zum Code-Reviewer ersetzen durch

```
- Code-Reviewer: Der Handler prüft vorher erneut; rot → `implementierung`.
  `approve` → Squash-Merge, `merged`. `changes` → Kommentar in PR und Issue,
  `implementierung`.
```

Unter „Konsistenz“ den Punkt

```
- Worktrees werden nach `erledigt` oder `eskaliert` entfernt.
```

ersetzen durch

```
- Der Worktree eines Tickets wird nach dem Merge entfernt. Braucht ein späterer
  Schritt ihn wieder, entsteht er neu aus dem Remote-Branch.
```

- [ ] **Step 4: Commit**

```powershell
git add README.md .env.example docs/specs/2026-11-27-ai-software-factory-design.md
git commit -m "Software-Factory: README und Spec zu Plan 2"
```

- [ ] **Step 5: Manueller Durchlauf (Nachweis Plan 2)**

Voraussetzungen:
- Der Token hat zusätzlich *Pull requests: Read and write*.
- Im Produkt-Repo `guidodunker/software_factory` stehen #1 „Notiz-App“ und #2 „Notizen löschen“ auf `ready-for-dev`, beide noch mit einem ready-Marker ohne `base`.

1. `npm run tick`
   Erwartet: Logzeile `… ist leer: lege main aus product-template/ an.` Auf GitHub hat `main` einen Commit „Produkt aus product-template“. Dazu kommt `#1 ready-for-dev → refinement-review`, und #2 wartet (`zuerst #1`).
2. `npm run tick`, bis #1 wieder `ready-for-dev` ist.
   Erwartet: Der ready-Kommentar trägt `base=<sha von main>`. Die Spezifikation beschreibt die Notiz-App als Erweiterung der Vorlage.
3. `npm run tick`
   Erwartet: `#1 ready-for-dev → code-review` oder `→ implementierung`. Bei `code-review` gibt es einen PR `#1 Notiz-App` aus `factory/issue-1`, und das Issue hat einen Kommentar `implemented`.
4. `npm run tick` wiederholen, bis #1 `merged` oder `eskaliert` ist, höchstens etwa acht Ticks.
   Erwartet bei `merged`: Der PR ist squash-gemergt, `work/worktrees/factory-issue-1` ist weg, und auf `main` liegt die Notiz-App.
5. Frischen Stand prüfen:
   `git clone https://github.com/guidodunker/software_factory.git $env:TEMP\sf-check; Set-Location $env:TEMP\sf-check; npm ci; npm run typecheck; npm run build; npm test`
   Erwartet: alles grün.
6. `npm run tick`
   Erwartet: `#2 ready-for-dev → refinement-review`, weil `main` sich geändert hat (recheck). Weiter ticken. Erwartet ist, dass der Reviewer nach Kriterium 6 `revise` liefert, weil #2 die Notiz-App neu beschreibt. Danach spezifiziert der Refiner nur noch den Papierkorb als Änderung. Weiter bis `merged` oder `eskaliert`.
7. `runs.jsonl` ansehen. Erwartet: Zeilen für `implementer` und `code-reviewer` mit `costUsd` > 0.

Ergebnis (Issue- und PR-Links, Endstatus, Kosten je Rolle aus `runs.jsonl`, Auffälligkeiten) als Kommentar in den Pull Request für Plan 2 schreiben.
