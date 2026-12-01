# Plan 3: Deployment, QS und Bug-Rückkopplung

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run tick` bringt ein Issue von `merged` über ein lokales Deployment und eine QS mit Playwright bis `erledigt` (Issue geschlossen). Findet die QS Fehler, legt sie Bug-Issues an, und das Ticket wartet in `qs-blockiert`, bis sie geschlossen sind.

**Architecture:** Der Deploy-Handler baut den Stand von `main` in einem eigenen Release-Verzeichnis (`git worktree add --detach`), startet ihn zur Probe auf `FACTORY_APP_PORT + 1` und ersetzt die laufende Instanz auf `FACTORY_APP_PORT` erst nach erfolgreichem Health-Check. Der Server läuft losgelöst vom Tick weiter, PID und Stand stehen in `work/deploy/current.json`. Die QS-Rolle schreibt Playwright-Tests unter `e2e/` in einem Worktree auf `factory/qs-<n>`, die Fabrik führt sie danach selbst gegen die laufende App aus. Ihr Ergebnis entscheidet. Grün: Die Fabrik mergt den QS-Branch ohne Code-Review, das Issue ist `erledigt` und wird geschlossen. Rot: Je Befund entsteht ein Bug-Issue (`typ:bug`, `blockiert #<n>`, `Basis: factory/qs-<n>`). Der Bugfix beginnt auf dem QS-Branch, sodass Fix und Test zusammen nach `main` kommen.

**Tech Stack:** wie Plan 2. Produkt zusätzlich: `@playwright/test` 1.52.0 mit Chromium.

**Grundlage:** `docs/specs/2026-11-27-ai-software-factory-design.md`, Plan 2 (`docs/plans/2026-11-30-plan-2-implementierung-review.md`). Plan 3 von 3.

**Branch:** `ai-software-factory-plan-3`, abgezweigt von `ai-software-factory-plan-2`. Die PRs für Plan 1 und Plan 2 sind noch offen.

**Konventionen:**
- Alle Pfade sind relativ zu `ai_software_factory/`, alle Befehle laufen dort (PowerShell, vorher `Set-Location C:\workspace\tests\ai_experiments\ai_software_factory`).
- Relative Importe enden auf `.ts`. Reine Typ-Importe mit `import type`. Keine `enum`, kein `namespace`, keine Parameter-Properties im Konstruktor (`erasableSyntaxOnly`).
- Kommentare auf Deutsch, nur wenn sie ein *Warum* erklären.
- Eine einzelne Testdatei laufen lassen:
  `node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/<name>.test.ts`
- Commit-Messages im Stil des Repos: `Software-Factory: <was>`.
- Tests mit git oder echten Prozessen (`worktree`, `product`, `deployer`) außerhalb der Claude-Code-Sandbox ausführen. Unter Git für Windows scheitern sie dort mit `sh.exe add_item errno 1`. `test/deployer.test.ts` belegt die Ports 3191 und 3192.

**Abweichungen von der Spec, die Task 15 in die Spec überträgt:**
- Neue Übergänge: `merged → eskaliert` (Deployment dreimal gescheitert), `deployed → merged` und `qs → merged` (App läuft nicht und startet nicht neu: neu deployen).
- Nach dem Merge löscht die Fabrik auch den entfernten Branch. Ein Fix nach gescheitertem Deployment beginnt so bei `main`, nicht auf dem schon gemergten Branch.
- Deployment mit Probestart auf `FACTORY_APP_PORT + 1`. Erst danach wird die alte Instanz gestoppt und die neue auf dem festen Port gestartet. Scheitert dieser Start, startet die alte Version wieder.
- Jede QS-Runde beginnt mit einem frischen `factory/qs-<n>` ab `main`. Das Löschen des alten Branches schließt einen offenen QS-PR aus einer roten Runde.
- Bug-Issues der Klassen `bug` und `regression` bekommen von der QS eine Spezifikation und einen `ready`-Marker mit `base`. Sie gehen ohne Refinement in die Umsetzung. `unclear` geht ins Refinement.
- Bug-Issues starten vor älteren `ready-for-dev`-Tickets. `qs-blockiert` zählt als „in Arbeit“, sobald kein offenes Bug-Issue das Ticket mehr blockiert, damit kein anderes Ticket dazwischenstartet.
- QS ist auf 3 rote Runden begrenzt, das Deployment auf 3 Fehlschläge. Danach `eskaliert`.
- Bricht ein Tick zwischen Status-Label und Schließen ab, schließt der nächste Tick das `erledigt`-Issue.

---

## Dateistruktur nach Plan 3

Neu oder geändert gegenüber Plan 2:

```
ai_software_factory/
  product-template/
    package.json, package-lock.json   + @playwright/test
    playwright.config.ts              NEU
    e2e/app.spec.ts                   NEU
    tsconfig.json, .gitignore, README.md   ergänzt
  src/
    main.ts                    + Deployer, neue Handler, FACTORY_APP_PORT
    tick.ts                    + neue Issues anlegen, Issue schließen
    wip.ts                     + merged, deployed, qs aktiv; Bugs zuerst
    issue.ts                   + BUG_LABEL, blockedIssueOf, basisOf
    lifecycle.ts               + merged → eskaliert, deployed → merged, qs → merged
    github/
      types.ts                 + NewIssue, createIssue, closeIssue
      client.ts                + createIssue, closeIssue
      markers.ts               + Arten für Deployment und QS, Bindestrich im Namen
      pulls.ts                 + publishAndMerge
    agents/
      types.ts                 + env je Sitzung
      session.ts               + Tools und Umgebung für qs
      policy.ts                + Modus qs
      role.ts                  + Rolle qs
      prompts/qs.md            NEU
      prompts/implementer.md   ergänzt
    deploy/
      process.ts               NEU: Server starten, stoppen, Health-Check
      deployer.ts              NEU: Release bauen, Probestart, ersetzen
    steps/
      types.ts                 + Outcome.issues, Outcome.close
      deploy.ts                NEU: merged, deployed
      qs.ts                    NEU: qs, erledigt
      qs-blocked.ts            NEU: qs-blockiert
      implementation.ts        + Basis-Branch für Bug-Issues
    workspace/
      worktree.ts              + prepare ab anderem Branch, remove löscht Remote-Branch, qsBranchOf
      e2e.ts                   NEU: Playwright vorbereiten und ausführen
  test/
    helpers/fake-github.ts     + Issues anlegen und schließen
    helpers/fake-worktrees.ts  + prepare mit from
    helpers/fake-deployer.ts   NEU
    deployer.test.ts  deploy-step.test.ts  e2e.test.ts  qs.test.ts  qs-blocked.test.ts   NEU
```

---

### Task 1: Übergänge, Marker-Arten, Bug-Issues im Text erkennen

**Files:**
- Modify: `src/lifecycle.ts`
- Modify: `src/github/markers.ts`
- Modify: `src/issue.ts`
- Test: `test/lifecycle.test.ts`, `test/markers.test.ts`, `test/issue.test.ts`

- [ ] **Step 1: Tests ergänzen**

In `test/lifecycle.test.ts` in die Liste `allowed` nach `['merged', 'implementierung'],` einfügen:

```ts
  ['merged', 'eskaliert'],
  ['deployed', 'merged'],
  ['qs', 'merged'],
  ['qs', 'eskaliert'],
```

Am Ende von `test/markers.test.ts` anfügen:

```ts
test('Arten für Deployment und QS, auch mit Bindestrich', () => {
  for (const kind of ['deployed', 'deploy-failed', 'redeploy', 'qs-passed', 'qs-failed', 'unblocked'] as const) {
    assert.equal(markerOf(withMarker({ kind, role: 'fabrik', run: '1' }, 'x'))?.kind, kind)
  }
})
```

In `test/issue.test.ts` den Import ersetzen durch

```ts
import { SPEC_HEADING, basisOf, blockedIssueOf, renderSpec, requestOf, specOf, withSpec } from '../src/issue.ts'
```

und am Ende anfügen:

```ts
test('blockedIssueOf und basisOf lesen die Zeilen der QS', () => {
  const body = withSpec('blockiert #12\nBasis: `factory/qs-12`\n\nFehlschlagender E2E-Test: `x`', '### Beschreibung\nX')
  assert.equal(blockedIssueOf(body), 12)
  assert.equal(basisOf(body), 'factory/qs-12')
})

test('blockedIssueOf und basisOf: ohne Zeile undefined, Spezifikation zählt nicht', () => {
  const body = withSpec('Notizen anlegen', 'blockiert #3\nBasis: `factory/qs-3`')
  assert.equal(blockedIssueOf(body), undefined)
  assert.equal(basisOf(body), undefined)
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/lifecycle.test.ts test/markers.test.ts test/issue.test.ts
```

Erwartet: FAIL. Die vier neuen Übergänge sind nicht erlaubt, `markerOf` liefert für die neuen Arten `undefined`, `basisOf` und `blockedIssueOf` gibt es nicht.

- [ ] **Step 3: `src/lifecycle.ts` ändern**

In `NEXT` die drei Zeilen ersetzen:

```ts
  merged: ['deployed', 'implementierung', 'eskaliert'],
  deployed: ['qs', 'merged'],
  qs: ['erledigt', 'qs-blockiert', 'merged', 'eskaliert'],
```

- [ ] **Step 4: `src/github/markers.ts` ändern**

`COMMENT_KINDS` ersetzen durch:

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
  'deployed',
  'deploy-failed',
  'redeploy',
  'qs-passed',
  'qs-failed',
  'unblocked',
] as const
```

`PATTERN` ersetzen durch (Bindestrich in der Art):

```ts
const PATTERN = /^<!-- factory:kind=([a-z-]+) role=([a-z-]+) run=([A-Za-z0-9-]+)(?: base=([0-9a-f]{7,40}|none))? -->/
```

- [ ] **Step 5: `src/issue.ts` ergänzen**

Am Ende anfügen:

```ts
/** Label der Bug-Issues, die die QS anlegt */
export const BUG_LABEL = 'typ:bug'

const BLOCKS = /^blockiert #(\d+)\s*$/m
const BASIS = /^Basis: `(factory\/[\w./-]+)`\s*$/m

/** Ticket, dessen QS dieses Bug-Issue blockiert. Nur im Text des Menschen bzw. der QS, nicht in der Spezifikation. */
export function blockedIssueOf(body: string): number | undefined {
  const match = BLOCKS.exec(requestOf(body))
  return match?.[1] === undefined ? undefined : Number(match[1])
}

/** Branch mit dem fehlschlagenden E2E-Test, auf dem der Bugfix beginnt */
export function basisOf(body: string): string | undefined {
  return BASIS.exec(requestOf(body))?.[1]
}
```

- [ ] **Step 6: Tests laufen lassen, erwartet grün**

Befehl aus Step 2. Erwartet: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/lifecycle.ts src/github/markers.ts src/issue.ts test/lifecycle.test.ts test/markers.test.ts test/issue.test.ts
git commit -m "Software-Factory: Übergänge und Marker für Deployment und QS"
```

---

### Task 2: Issues anlegen und schließen, QS-PR mergen

**Files:**
- Modify: `src/github/types.ts`
- Modify: `src/github/client.ts`
- Modify: `src/github/pulls.ts`
- Modify: `test/helpers/fake-github.ts`
- Test: `test/github-client.test.ts`, `test/pulls.test.ts`

- [ ] **Step 1: Tests ergänzen**

Am Ende von `test/github-client.test.ts` anfügen:

```ts
test('createIssue: POST mit Titel, Text und Labels, liefert die Nummer', async () => {
  const { api, calls } = client([json(201, { number: 12 })])
  const number = await api.createIssue({ title: 'Bug: X', body: 'blockiert #1', labels: ['typ:bug'] })
  assert.equal(number, 12)
  assert.equal(calls[0]?.method, 'POST')
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/issues')
  assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), { title: 'Bug: X', body: 'blockiert #1', labels: ['typ:bug'] })
})

test('closeIssue: PATCH auf closed', async () => {
  const { api, calls } = client([json(200, {})])
  await api.closeIssue(3)
  assert.equal(calls[0]?.method, 'PATCH')
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/issues/3')
  assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), { state: 'closed', state_reason: 'completed' })
})
```

In `test/pulls.test.ts` den Import ersetzen durch

```ts
import { mergeByHead, publishAndMerge } from '../src/github/pulls.ts'
```

und am Ende anfügen:

```ts
test('publishAndMerge: legt den PR an und mergt ihn', async () => {
  const gh = fakeGitHub([])
  const pr = { head: 'factory/qs-1', base: 'main', title: 'QS #1: E2E-Tests', body: 'B' }
  assert.deepEqual(await publishAndMerge(gh.api, pr), { merged: true, message: '' })
  assert.deepEqual(gh.calls, ['createPullRequest factory/qs-1', 'mergePullRequest 100'])
})

test('publishAndMerge: vorhandenen PR wiederverwenden', async () => {
  const gh = fakeGitHub([])
  await gh.api.createPullRequest({ head: 'factory/qs-1', base: 'main', title: 'alt', body: 'alt' })
  gh.calls.length = 0
  await publishAndMerge(gh.api, { head: 'factory/qs-1', base: 'main', title: 'QS #1', body: 'B' })
  assert.deepEqual(gh.calls, ['mergePullRequest 100'])
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/github-client.test.ts test/pulls.test.ts
```

Erwartet: FAIL, `createIssue`, `closeIssue` und `publishAndMerge` fehlen.

- [ ] **Step 3: `src/github/types.ts` ergänzen**

Nach `export type MergeResult …` einfügen:

```ts
export type NewIssue = { title: string; body: string; labels: string[] }
```

In `GitHubApi` nach `setLabels(…)` einfügen:

```ts
  /** Liefert die Nummer des neuen Issues */
  createIssue(issue: NewIssue): Promise<number>
  closeIssue(number: number): Promise<void>
```

- [ ] **Step 4: `src/github/client.ts` ergänzen**

Im zurückgegebenen Objekt nach `setLabels` einfügen:

```ts
    async createIssue(issue) {
      const response = await call('POST', `/repos/${repo}/issues`, issue)
      return ((await response.json()) as { number: number }).number
    },
    async closeIssue(number) {
      await call('PATCH', issuePath(number), { state: 'closed', state_reason: 'completed' })
    },
```

- [ ] **Step 5: `src/github/pulls.ts` ergänzen**

Import ersetzen und Funktion anfügen:

```ts
import type { GitHubApi, MergeResult, NewPullRequest } from './types.ts'
```

```ts
/** Für Branches ohne Code-Review, die E2E-Tests der QS: PR anlegen oder wiederverwenden, dann mergen. */
export async function publishAndMerge(api: GitHubApi, pr: NewPullRequest): Promise<MergeResult> {
  const existing = (await api.findPullRequest(pr.head)) ?? (await api.createPullRequest(pr))
  return api.mergePullRequest(existing.number, pr.title)
}
```

- [ ] **Step 6: `test/helpers/fake-github.ts` ergänzen**

`FakeIssue` ersetzen durch:

```ts
export type FakeIssue = Issue & { comments: Comment[]; closed?: boolean }
```

`listOpenIssues` ersetzen durch:

```ts
    async listOpenIssues() {
      return issues
        .filter((i) => i.closed !== true)
        .map(({ comments: _comments, closed: _closed, ...rest }) => ({ ...rest, labels: [...rest.labels] }))
    },
```

Nach `setLabels` einfügen:

```ts
    async createIssue(created) {
      const number = Math.max(0, ...issues.map((i) => i.number)) + 1
      calls.push(`createIssue #${number} ${created.title}`)
      issues.push({ ...created, labels: [...created.labels], number, url: `https://github.com/o/r/issues/${number}`, comments: [] })
      return number
    },
    async closeIssue(number) {
      calls.push(`closeIssue #${number}`)
      find(number).closed = true
    },
```

- [ ] **Step 7: Tests und Typprüfung**

Befehl aus Step 2, dann `npm run typecheck`. Erwartet: PASS, keine Typfehler.

- [ ] **Step 8: Commit**

```powershell
git add src/github test/helpers/fake-github.ts test/github-client.test.ts test/pulls.test.ts
git commit -m "Software-Factory: Issues anlegen und schließen, QS-PR mergen"
```

---

### Task 3: Der Tick legt Issues an und schließt Issues

**Files:**
- Modify: `src/steps/types.ts`
- Modify: `src/tick.ts`
- Test: `test/tick.test.ts`

- [ ] **Step 1: Tests ergänzen**

Am Ende von `test/tick.test.ts` anfügen:

```ts
test('neue Issues: vor dem Status-Label angelegt und kommentiert', async () => {
  const handler: StepHandler = async () => ({
    status: 'qs-blockiert',
    comments: ['Befund'],
    runs: [],
    issues: [{ title: 'Bug: A', body: 'blockiert #1', labels: ['typ:bug', 'status:ready-for-dev'], comments: ['bereit'] }],
  })
  const { gh, deps, lines } = await setup([issue(1, ['status:qs'])], { qs: handler })
  await runTick(deps)
  assert.deepEqual(gh.calls, [
    'addComment #1',
    'ensureLabels typ:bug,status:ready-for-dev',
    'createIssue #2 Bug: A',
    'addComment #2',
    'ensureLabels status:qs-blockiert',
    'setLabels #1 status:qs-blockiert',
  ])
  assert.equal(gh.issues[1]?.comments[0]?.body, 'bereit')
  assert.ok(lines.some((l) => l.includes('#1 qs → qs-blockiert, neue Issues: #2')))
})

test('close: Issue wird nach dem Status-Label geschlossen', async () => {
  const handler: StepHandler = async () => ({ status: 'erledigt', comments: [], runs: [], close: true })
  const { gh, deps } = await setup([issue(1, ['status:qs'])], { qs: handler })
  await runTick(deps)
  assert.deepEqual(gh.calls.slice(-2), ['setLabels #1 status:erledigt', 'closeIssue #1'])
  assert.equal(gh.issues[0]?.closed, true)
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/tick.test.ts
```

Erwartet: FAIL, `issues` und `close` werden nicht geschrieben.

- [ ] **Step 3: `src/steps/types.ts` ändern**

Ganze Datei ersetzen:

```ts
import type { Comment, Issue, NewIssue, NewPullRequest } from '../github/types.ts'
import type { Status } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'

export type IssueContext = { issue: Issue; comments: Comment[]; status: Status; runId: string }

/** Gibt es zu `head` keinen offenen PR, legt der Tick ihn an; danach kommentiert er ihn mit `comments`. */
export type PullRequestAction = NewPullRequest & { comments: string[] }

/** Der Tick legt das Issue an und kommentiert es danach mit `comments`. */
export type NewIssueAction = NewIssue & { comments: string[] }

/**
 * Was der Tick nach GitHub schreibt: zuerst `comments` (fertig mit Marker), dann `body`,
 * die PR-Aktion und neue Issues, dann das Label zu `status`, mit `close` zuletzt das Schließen.
 */
export type Outcome = {
  status: Status
  body?: string
  comments: string[]
  runs: RunRecord[]
  pr?: PullRequestAction
  issues?: NewIssueAction[]
  close?: boolean
}

export type StepHandler = (ctx: IssueContext) => Promise<Outcome>
```

- [ ] **Step 4: `src/tick.ts` ändern**

`write` ersetzen durch:

```ts
/**
 * Das Status-Label kommt nach allen Inhalten: Bricht der Tick vorher ab, steht das Issue noch im
 * alten Status, und der nächste Tick wiederholt den Schritt. Liefert die Nummern neuer Issues.
 */
async function write(api: GitHubApi, issue: Issue, from: Status, outcome: Outcome): Promise<number[]> {
  for (const body of outcome.comments) await api.addComment(issue.number, body)
  if (outcome.body !== undefined && outcome.body !== issue.body) await api.updateBody(issue.number, outcome.body)
  if (outcome.pr !== undefined) {
    const { comments, ...wanted } = outcome.pr
    const pr = (await api.findPullRequest(wanted.head)) ?? (await api.createPullRequest(wanted))
    for (const body of comments) await api.addComment(pr.number, body)
  }
  const created: number[] = []
  for (const { comments, ...wanted } of outcome.issues ?? []) {
    await api.ensureLabels(wanted.labels)
    const number = await api.createIssue(wanted)
    for (const body of comments) await api.addComment(number, body)
    created.push(number)
  }
  if (outcome.status !== from) {
    await api.ensureLabels([statusLabel(outcome.status)])
    await api.setLabels(issue.number, withStatus(issue.labels, outcome.status))
  }
  if (outcome.close === true) await api.closeIssue(issue.number)
  return created
}
```

In `tickIssues` den Block ab `try { await write(…)` bis zur Log-Zeile ersetzen durch:

```ts
    let created: number[]
    try {
      created = await write(deps.api, issue, status, outcome)
    } catch (error) {
      deps.log(`${name} ${status} → ${outcome.status}: nicht gespeichert: ${message(error)}`)
      summary.failed++
      continue
    }
    if (outcome.status !== status) summary.advanced++
    const spent = cost > 0 ? ` (${cost.toFixed(2)} $)` : ''
    const extra = created.length > 0 ? `, neue Issues: ${created.map((n) => `#${n}`).join(', ')}` : ''
    deps.log(`${name} ${status} → ${outcome.status}${spent}${extra}`)
```

- [ ] **Step 5: Tests laufen lassen, erwartet grün**

Befehl aus Step 2. Erwartet: PASS, auch die bisherigen Tick-Tests.

- [ ] **Step 6: Commit**

```powershell
git add src/steps/types.ts src/tick.ts test/tick.test.ts
git commit -m "Software-Factory: Tick legt Issues an und schließt Issues"
```

---

### Task 4: Ticket in Arbeit bis zur Abnahme, Bug-Issues zuerst

**Files:**
- Modify: `src/wip.ts`
- Test: `test/wip.test.ts`

- [ ] **Step 1: Tests ergänzen**

Am Ende von `test/wip.test.ts` anfügen:

```ts
test('merged, deployed und qs zählen als in Arbeit', () => {
  for (const status of ['merged', 'deployed', 'qs']) {
    const { deferred } = selectWork([issue(1, [`status:${status}`]), issue(2, ['status:ready-for-dev'])])
    assert.equal(deferred[0]?.reason, 'in Arbeit: #1', status)
  }
})

test('qs-blockiert mit offenem Bug-Issue: Bug-Issue startet vor älteren Tickets', () => {
  const { work, deferred } = selectWork([
    issue(1, ['status:qs-blockiert']),
    issue(2, ['status:ready-for-dev']),
    issue(3, ['typ:bug', 'status:ready-for-dev'], 'blockiert #1'),
  ])
  assert.deepEqual(numbers(work), [1, 3])
  assert.equal(deferred[0]?.reason, 'zuerst #3')
})

test('qs-blockiert mit offenem Bug-Issue im Refinement: andere Tickets laufen weiter', () => {
  const { work } = selectWork([
    issue(1, ['status:qs-blockiert']),
    issue(2, ['status:ready-for-dev']),
    issue(3, ['typ:bug', 'status:wartet-auf-antwort'], 'blockiert #1'),
  ])
  assert.deepEqual(numbers(work), [1, 2, 3])
})

test('qs-blockiert ohne offenes Bug-Issue zählt als in Arbeit', () => {
  const { deferred } = selectWork([issue(1, ['status:qs-blockiert']), issue(2, ['status:ready-for-dev'])])
  assert.equal(deferred[0]?.reason, 'in Arbeit: #1')
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/wip.test.ts
```

- [ ] **Step 3: `src/wip.ts` ersetzen**

```ts
import type { Issue } from './github/types.ts'
import { BUG_LABEL, blockedIssueOf } from './issue.ts'
import { statusOf, type Status } from './lifecycle.ts'

/** Status, in denen ein Ticket den Produktcode oder die laufende App beansprucht */
export const ACTIVE: readonly Status[] = ['implementierung', 'code-review', 'merged', 'deployed', 'qs']

export type Selection = { work: Issue[]; deferred: { issue: Issue; reason: string }[] }

const isBug = (issue: Issue) => issue.labels.includes(BUG_LABEL)

/**
 * Höchstens ein Ticket ist in Arbeit, damit jedes gegen den gemergten und abgenommenen Stand
 * seines Vorgängers entsteht. Ein ready-for-dev-Ticket startet nur, wenn keines aktiv ist:
 * Bug-Issues zuerst, weil ein Ticket in qs-blockiert auf sie wartet, sonst das älteste.
 * qs-blockiert ist aktiv, sobald kein offenes Bug-Issue es mehr blockiert: Im selben Tick geht es
 * zurück in die QS, und kein anderes Ticket darf dazwischen starten.
 */
export function selectWork(issues: Issue[]): Selection {
  const sorted = [...issues].sort((a, b) => a.number - b.number)
  const blocked = (issue: Issue) => sorted.some((b) => isBug(b) && blockedIssueOf(b.body) === issue.number)
  const active = sorted.filter((i) => {
    const status = statusOf(i.labels)
    if (status === 'qs-blockiert') return !blocked(i)
    return status !== undefined && ACTIVE.includes(status)
  })
  const ready = sorted
    .filter((i) => statusOf(i.labels) === 'ready-for-dev')
    .sort((a, b) => Number(isBug(b)) - Number(isBug(a)))
  const next = active.length === 0 ? ready[0] : undefined
  const reason =
    next === undefined ? `in Arbeit: ${active.map((i) => `#${i.number}`).join(', ')}` : `zuerst #${next.number}`
  return {
    work: sorted.filter((i) => statusOf(i.labels) !== 'ready-for-dev' || i === next),
    deferred: ready.filter((i) => i !== next).map((issue) => ({ issue, reason })),
  }
}
```

- [ ] **Step 4: Tests laufen lassen, erwartet grün**

Befehl aus Step 2. Erwartet: PASS, auch die drei bisherigen Tests.

- [ ] **Step 5: Commit**

```powershell
git add src/wip.ts test/wip.test.ts
git commit -m "Software-Factory: Ticket bis zur Abnahme in Arbeit, Bug-Issues zuerst"
```

---

### Task 5: Worktree ab anderem Branch, Remote-Branch beim Entfernen löschen

**Files:**
- Modify: `src/workspace/worktree.ts`
- Modify: `test/helpers/fake-worktrees.ts`
- Test: `test/worktree.test.ts`

- [ ] **Step 1: Tests ändern**

In `test/worktree.test.ts` den Import ersetzen durch

```ts
import { branchOf, gitWorktrees, qsBranchOf } from '../src/workspace/worktree.ts'
```

`test('branchOf', …)` ersetzen durch:

```ts
test('branchOf und qsBranchOf', () => {
  assert.equal(branchOf(12), 'factory/issue-12')
  assert.equal(qsBranchOf(12), 'factory/qs-12')
})
```

Den Test `'remove, dann prepare: neu ab dem gepushten Branch'` ersetzen und zwei Tests anfügen:

```ts
test('remove löscht auch den entfernten Branch, prepare beginnt danach bei main', async () => {
  const { origin, root, worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-1')
  await writeFile(join(dir, 'notes.ts'), 'x')
  await worktrees.commitAll(dir, '#1')
  await worktrees.push(dir, 'factory/issue-1')
  await worktrees.remove('factory/issue-1')
  assert.equal(existsSync(dir), false)
  const remote = await runFile('git', ['--git-dir', origin, 'branch', '--list', 'factory/issue-1'], root)
  assert.equal(remote.stdout.trim(), '')

  const again = await worktrees.prepare('factory/issue-1')
  assert.equal(existsSync(join(again, 'notes.ts')), false)
})

test('prepare mit from: neu ab einem anderen Branch', async () => {
  const { worktrees } = await setup()
  const qs = await worktrees.prepare('factory/qs-1')
  await writeFile(join(qs, 'e2e.spec.ts'), 'test')
  await worktrees.commitAll(qs, 'QS #1')
  await worktrees.push(qs, 'factory/qs-1')

  const fix = await worktrees.prepare('factory/issue-2', 'factory/qs-1')
  assert.equal(await readFile(join(fix, 'e2e.spec.ts'), 'utf8'), 'test')
})

test('prepare mit unbekanntem from: ab main', async () => {
  const { worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-2', 'factory/qs-9')
  assert.equal(await readFile(join(dir, 'README.md'), 'utf8'), 'Produkt')
})

test('remove ohne Worktree und Branch: kein Fehler', async () => {
  const { worktrees } = await setup()
  await worktrees.remove('factory/qs-5')
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot (außerhalb der Sandbox)**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/worktree.test.ts
```

Erwartet: FAIL, `qsBranchOf` fehlt.

- [ ] **Step 3: `src/workspace/worktree.ts` ändern**

Im Typ `Worktrees` die Kommentare und Signaturen von `prepare` und `remove` ersetzen:

```ts
  /**
   * Vorhandener Worktree bleibt mit seinem Stand. Sonst neu ab origin/<branch>, origin/<from>
   * oder origin/<base>, dem ersten, das es gibt.
   */
  prepare(branch: string, from?: string): Promise<string>
```

```ts
  /** Entfernt Worktree, lokalen und entfernten Branch */
  remove(branch: string): Promise<void>
```

Nach `branchOf` einfügen:

```ts
export function qsBranchOf(issue: number): string {
  return `factory/qs-${issue}`
}
```

`prepare` in `gitWorktrees` ersetzen durch:

```ts
    async prepare(branch, from) {
      const path = pathOf(branch)
      if (existsSync(join(path, '.git'))) return path
      let start = config.base
      for (const candidate of [branch, from]) {
        if (candidate !== undefined && (await hasRemote(candidate))) {
          start = candidate
          break
        }
      }
      await git(config.productDir, ['worktree', 'prune'])
      await git(config.productDir, ['worktree', 'add', '-B', branch, path, `origin/${start}`])
      return path
    },
```

In `remove` nach der Zeile mit `branch -D` anfügen:

```ts
      // Ein späterer Neuanfang, etwa nach einem gescheiterten Deployment, beginnt so bei main.
      // Einen offenen PR des Branches schließt GitHub dabei. Fehlt der Branch, ist das kein Fehler.
      await runFile('git', ['push', 'origin', '--delete', branch], config.productDir, env)
```

- [ ] **Step 4: `test/helpers/fake-worktrees.ts` ändern**

`prepare` ersetzen durch:

```ts
    async prepare(branch, from) {
      calls.push(`prepare ${branch}${from === undefined ? '' : ` ${from}`}`)
      return `/wt/${branch}`
    },
```

- [ ] **Step 5: Tests laufen lassen, erwartet grün**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/worktree.test.ts test/implementation.test.ts test/code-review.test.ts
```

Erwartet: PASS.

- [ ] **Step 6: Commit**

```powershell
git add src/workspace/worktree.ts test/helpers/fake-worktrees.ts test/worktree.test.ts
git commit -m "Software-Factory: Worktree ab anderem Branch, Remote-Branch beim Entfernen löschen"
```

---

### Task 6: Lokales Deployment

**Files:**
- Create: `src/deploy/process.ts`
- Create: `src/deploy/deployer.ts`
- Test: `test/deployer.test.ts`

- [ ] **Step 1: Test schreiben**

`test/deployer.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFile } from '../src/command.ts'
import { localDeployer } from '../src/deploy/deployer.ts'

const PORT = 3191

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await runFile('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], cwd)
  assert.equal(result.code, 0, result.output)
  return result.stdout.trim()
}

const server = (version: string) => `import { createServer } from 'node:http'
createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ status: 'ok', version: '${version}' }))
}).listen(Number(process.env.PORT), '127.0.0.1')
`

/** Mini-Produkt ohne Abhängigkeiten; jede Version ist ein Commit */
async function product() {
  const root = await mkdtemp(join(tmpdir(), 'deploy-'))
  const dir = join(root, 'product')
  await mkdir(join(dir, 'src', 'server'), { recursive: true })
  await git(root, ['init', '-b', 'main', dir])
  const pkg = { name: 'mini', version: '1.0.0', private: true, scripts: { build: 'node -e "0"' } }
  await writeFile(join(dir, 'package.json'), JSON.stringify(pkg))
  const lock = {
    name: 'mini',
    version: '1.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: { '': { name: 'mini', version: '1.0.0' } },
  }
  await writeFile(join(dir, 'package-lock.json'), JSON.stringify(lock))
  const commit = async (source: string, message: string) => {
    await writeFile(join(dir, 'src', 'server', 'main.ts'), source)
    await git(dir, ['add', '-A'])
    await git(dir, ['commit', '-m', message])
    return git(dir, ['rev-parse', 'HEAD'])
  }
  const deployer = localDeployer({ productDir: dir, root: join(root, 'deploy'), port: PORT, healthTimeoutMs: 15_000 })
  return { root, deployer, commit }
}

async function version(): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${PORT}/api/health`)
  return ((await response.json()) as { version: string }).version
}

test('deploy: starten, kaputte Version verwerfen, ersetzen, nach Stopp neu starten', async (t) => {
  const { root, deployer, commit } = await product()
  t.after(() => deployer.stop())

  const v1 = await commit(server('v1'), 'v1')
  assert.deepEqual(await deployer.deploy(v1), { ok: true })
  assert.equal(await version(), 'v1')
  assert.equal(deployer.url, `http://127.0.0.1:${PORT}`)

  const v2 = await commit('process.exit(1)\n', 'v2')
  const failed = await deployer.deploy(v2)
  assert.equal(failed.ok, false)
  assert.equal(failed.ok ? '' : failed.step, 'start')
  assert.equal(await version(), 'v1')

  const v3 = await commit(server('v3'), 'v3')
  assert.deepEqual(await deployer.deploy(v3), { ok: true })
  assert.equal(await version(), 'v3')
  const state = JSON.parse(await readFile(join(root, 'deploy', 'current.json'), 'utf8')) as { sha: string }
  assert.equal(state.sha, v3)

  await deployer.stop()
  assert.equal(await deployer.ensureRunning(), true)
  assert.equal(await version(), 'v3')
})
```

- [ ] **Step 2: Test laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/deployer.test.ts
```

Erwartet: FAIL, `src/deploy/deployer.ts` fehlt.

- [ ] **Step 3: `src/deploy/process.ts` schreiben**

```ts
import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { withoutSecrets } from '../command.ts'

export type Server = { pid: number; exited: () => boolean }

/**
 * Einstieg laut README des Produkts. Direkt über Node statt `npm start`: Unter Windows beendet
 * process.kill sonst nur npm, und der Server läuft weiter.
 */
const ENTRY = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/server/main.ts']

/** Startet den Server losgelöst vom Tick: Er läuft weiter, wenn der Tick endet. Ausgabe nach `logPath`. */
export function startServer(dir: string, port: number, dbPath: string, logPath: string): Server {
  const log = openSync(logPath, 'a')
  try {
    const child = spawn(process.execPath, ENTRY, {
      cwd: dir,
      env: { ...withoutSecrets(process.env), PORT: String(port), DB_PATH: dbPath },
      detached: true,
      stdio: ['ignore', log, log],
      windowsHide: true,
    })
    let exited = false
    child.on('exit', () => {
      exited = true
    })
    child.on('error', () => {
      exited = true
    })
    child.unref()
    if (child.pid === undefined) throw new Error(`Server in ${dir} nicht gestartet.`)
    return { pid: child.pid, exited: () => exited }
  } finally {
    closeSync(log)
  }
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export async function stopServer(pid: number): Promise<void> {
  try {
    process.kill(pid)
  } catch {
    return
  }
  for (let i = 0; i < 50 && isRunning(pid); i++) await delay(100)
}

/** Fragt `url` ab, bis sie mit 2xx antwortet. false nach `timeoutMs` oder sobald der Prozess endet. */
export async function waitHealthy(url: string, timeoutMs: number, exited: () => boolean = () => false): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (exited()) return false
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return true
    } catch {
      // Server lauscht noch nicht
    }
    await delay(250)
  }
  return false
}
```

- [ ] **Step 4: `src/deploy/deployer.ts` schreiben**

```ts
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runFile, withoutSecrets } from '../command.ts'
import { npmCli } from '../workspace/checks.ts'
import { startServer, stopServer, waitHealthy } from './process.ts'

export type DeployResult = { ok: true } | { ok: false; step: string; output: string }

/** Die lokal laufende App. In Tests ein Fake, sonst `localDeployer`. */
export type Deployer = {
  url: string
  /** Baut `sha` und ersetzt die laufende Instanz erst nach erfolgreichem Probestart. */
  deploy(sha: string): Promise<DeployResult>
  /** true, wenn die App antwortet; startet sonst die zuletzt deployte Version. */
  ensureRunning(): Promise<boolean>
  stop(): Promise<void>
}

/** `port`: fester Port der App, `port + 1` für den Probestart. `root` enthält Releases, Daten und Zustand. */
export type DeployConfig = { productDir: string; root: string; port: number; healthTimeoutMs?: number }

type Current = { pid: number; sha: string; dir: string }

const TAIL = 4000

export function localDeployer(config: DeployConfig): Deployer {
  const url = `http://127.0.0.1:${config.port}`
  const statePath = join(config.root, 'current.json')
  const releases = join(config.root, 'releases')
  // Außerhalb der Releases, damit die Daten ein Deployment überleben
  const dbPath = join(config.root, 'data', 'app.db')
  const timeout = config.healthTimeoutMs ?? 30_000
  const health = (port: number) => `http://127.0.0.1:${port}/api/health`
  const logOf = (dir: string, port: number) => join(dir, `server-${port}.log`)

  async function readCurrent(): Promise<Current | undefined> {
    try {
      return JSON.parse(await readFile(statePath, 'utf8')) as Current
    } catch {
      return undefined
    }
  }

  /** Nur wenn der Port antwortet: Nach einem Neustart des Rechners kann die PID einem fremden Prozess gehören. */
  async function stopCurrent(current: Current | undefined): Promise<void> {
    if (current !== undefined && (await waitHealthy(health(config.port), 2000))) await stopServer(current.pid)
  }

  async function launch(dir: string, port: number): Promise<number | undefined> {
    const server = startServer(dir, port, dbPath, logOf(dir, port))
    if (await waitHealthy(health(port), timeout, server.exited)) return server.pid
    await stopServer(server.pid)
    return undefined
  }

  async function restart(current: Current): Promise<boolean> {
    const pid = await launch(current.dir, config.port)
    if (pid === undefined) return false
    await writeFile(statePath, JSON.stringify({ ...current, pid } satisfies Current))
    return true
  }

  async function logTail(dir: string, port: number): Promise<string> {
    try {
      return (await readFile(logOf(dir, port), 'utf8')).slice(-TAIL)
    } catch {
      return ''
    }
  }

  async function checkout(dir: string, sha: string): Promise<DeployResult> {
    if (existsSync(join(dir, 'package.json'))) return { ok: true }
    await runFile('git', ['worktree', 'remove', '--force', dir], config.productDir)
    await rm(dir, { recursive: true, force: true })
    await runFile('git', ['worktree', 'prune'], config.productDir)
    const added = await runFile('git', ['worktree', 'add', '--detach', dir, sha], config.productDir)
    return added.code === 0 ? { ok: true } : { ok: false, step: 'checkout', output: added.output.slice(-TAIL) }
  }

  async function build(dir: string): Promise<DeployResult> {
    const install = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install'
    const steps: [string, string[]][] = [
      ['install', [install, '--no-audit', '--no-fund']],
      ['build', ['run', 'build']],
    ]
    const cli = npmCli()
    const env = withoutSecrets(process.env)
    for (const [step, args] of steps) {
      const result = await runFile(process.execPath, [cli, ...args], dir, env)
      if (result.code !== 0) return { ok: false, step, output: result.output.slice(-TAIL) }
    }
    return { ok: true }
  }

  /** Behält die neue und die vorherige Version; ältere Releases fallen weg. */
  async function prune(keep: string[]): Promise<void> {
    for (const name of await readdir(releases)) {
      const dir = join(releases, name)
      if (keep.includes(dir)) continue
      await runFile('git', ['worktree', 'remove', '--force', dir], config.productDir)
      await rm(dir, { recursive: true, force: true })
    }
    await runFile('git', ['worktree', 'prune'], config.productDir)
  }

  return {
    url,
    async deploy(sha) {
      const current = await readCurrent()
      if (current?.sha === sha && (await waitHealthy(health(config.port), 2000))) return { ok: true }
      await mkdir(join(config.root, 'data'), { recursive: true })
      await mkdir(releases, { recursive: true })
      const dir = join(releases, sha.slice(0, 12))

      const prepared = await checkout(dir, sha)
      if (!prepared.ok) return prepared
      const built = await build(dir)
      if (!built.ok) return built

      const probePort = config.port + 1
      const probe = await launch(dir, probePort)
      if (probe === undefined) return { ok: false, step: 'start', output: await logTail(dir, probePort) }
      await stopServer(probe)

      await stopCurrent(current)
      const pid = await launch(dir, config.port)
      if (pid === undefined) {
        const output = await logTail(dir, config.port)
        if (current !== undefined) await restart(current)
        return { ok: false, step: 'start', output }
      }
      await writeFile(statePath, JSON.stringify({ pid, sha, dir } satisfies Current))
      await prune(current === undefined ? [dir] : [dir, current.dir])
      return { ok: true }
    },
    async ensureRunning() {
      if (await waitHealthy(health(config.port), 2000)) return true
      const current = await readCurrent()
      return current === undefined ? false : restart(current)
    },
    async stop() {
      await stopCurrent(await readCurrent())
    },
  }
}
```

- [ ] **Step 5: Test laufen lassen, erwartet grün (außerhalb der Sandbox)**

Befehl aus Step 2. Erwartet: PASS in unter einer Minute. Danach darf kein Prozess mehr auf Port 3191 lauschen:

```powershell
Get-NetTCPConnection -LocalPort 3191,3192 -State Listen -ErrorAction SilentlyContinue
```

Erwartet: keine Ausgabe.

- [ ] **Step 6: Typprüfung und Commit**

```powershell
npm run typecheck
git add src/deploy test/deployer.test.ts
git commit -m "Software-Factory: lokales Deployment mit Probestart"
```

---

### Task 7: Deploy-Schritte für `merged` und `deployed`

**Files:**
- Create: `src/steps/deploy.ts`
- Create: `test/helpers/fake-deployer.ts`
- Test: `test/deploy-step.test.ts`

- [ ] **Step 1: Fake und Tests schreiben**

`test/helpers/fake-deployer.ts`:

```ts
import type { DeployResult, Deployer } from '../../src/deploy/deployer.ts'

/** `results` und `running` werden der Reihe nach geliefert, danach Erfolg. */
export function fakeDeployer(options: { results?: DeployResult[]; running?: boolean[] } = {}) {
  const calls: string[] = []
  const results = [...(options.results ?? [])]
  const running = [...(options.running ?? [])]
  const deployer: Deployer = {
    url: 'http://127.0.0.1:3100',
    async deploy(sha) {
      calls.push(`deploy ${sha}`)
      return results.shift() ?? { ok: true }
    },
    async ensureRunning() {
      calls.push('ensureRunning')
      return running.shift() ?? true
    },
    async stop() {
      calls.push('stop')
    },
  }
  return { deployer, calls }
}
```

`test/deploy-step.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment } from '../src/github/types.ts'
import type { Status } from '../src/lifecycle.ts'
import { MAX_DEPLOY_FAILURES, createDeployStep, createDeployedStep } from '../src/steps/deploy.ts'
import { fakeDeployer } from './helpers/fake-deployer.ts'
import { comment, issue } from './helpers/fake-github.ts'

const SHA = 'abc1234def5678abc1234def5678abc1234def56'

const ctx = (status: Status, comments: Comment[] = []) => ({
  issue: issue(1, [`status:${status}`]),
  comments,
  status,
  runId: 'r9',
})

test('merged: Deployment klappt, deployed mit Stand und URL', async () => {
  const fake = fakeDeployer()
  const outcome = await createDeployStep({ deployer: fake.deployer, productHead: SHA })(ctx('merged'))
  assert.equal(outcome.status, 'deployed')
  assert.deepEqual(fake.calls, [`deploy ${SHA}`])
  assert.deepEqual(markerOf(outcome.comments[0] ?? ''), { kind: 'deployed', role: 'fabrik', run: 'r9', base: SHA })
  assert.match(outcome.comments[0] ?? '', /abc1234.*http:\/\/127\.0\.0\.1:3100/)
  assert.deepEqual(outcome.runs, [])
})

test('merged: Deployment scheitert, zurück in die Implementierung mit Log', async () => {
  const fake = fakeDeployer({ results: [{ ok: false, step: 'build', output: 'vite: Fehler in App.tsx' }] })
  const outcome = await createDeployStep({ deployer: fake.deployer, productHead: SHA })(ctx('merged'))
  assert.equal(outcome.status, 'implementierung')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'deploy-failed')
  assert.match(outcome.comments[0] ?? '', /`build`[\s\S]*vite: Fehler in App\.tsx/)
  assert.match(outcome.comments[0] ?? '', /vorherige Version läuft weiter/)
})

test('merged: zu oft gescheitert, eskaliert', async () => {
  const fake = fakeDeployer({ results: [{ ok: false, step: 'start', output: 'EADDRINUSE' }] })
  const previous = Array.from({ length: MAX_DEPLOY_FAILURES - 1 }, (_, i) =>
    comment(withMarker({ kind: 'deploy-failed', role: 'fabrik', run: `d${i}` }, 'x')),
  )
  const outcome = await createDeployStep({ deployer: fake.deployer, productHead: SHA })(ctx('merged', previous))
  assert.equal(outcome.status, 'eskaliert')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'escalated')
})

test('deployed: App läuft, weiter zur QS', async () => {
  const fake = fakeDeployer({ running: [true] })
  const outcome = await createDeployedStep(fake.deployer)(ctx('deployed'))
  assert.equal(outcome.status, 'qs')
  assert.deepEqual(outcome.comments, [])
})

test('deployed: App läuft nicht und startet nicht, neues Deployment', async () => {
  const fake = fakeDeployer({ running: [false] })
  const outcome = await createDeployedStep(fake.deployer)(ctx('deployed'))
  assert.equal(outcome.status, 'merged')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'redeploy')
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/deploy-step.test.ts
```

- [ ] **Step 3: `src/steps/deploy.ts` schreiben**

```ts
import type { Deployer } from '../deploy/deployer.ts'
import { countFactoryComments, withMarker } from '../github/markers.ts'
import type { Outcome, StepHandler } from './types.ts'

export const MAX_DEPLOY_FAILURES = 3

/** `productHead`: SHA von main zu Beginn des Ticks, also der gemergte Stand des Tickets */
export type DeployStepDeps = { deployer: Deployer; productHead: string }

/** Für `merged` */
export function createDeployStep(deps: DeployStepDeps): StepHandler {
  return async (ctx) => {
    const sha = deps.productHead
    const short = sha.slice(0, 7)
    const result = await deps.deployer.deploy(sha)
    if (result.ok) {
      const text = `Stand \`${short}\` läuft unter ${deps.deployer.url}. Als Nächstes die QS.`
      return {
        status: 'deployed',
        comments: [withMarker({ kind: 'deployed', role: 'fabrik', run: ctx.runId, base: sha }, text)],
        runs: [],
      }
    }

    const reason =
      `Deployment von \`${short}\` fehlgeschlagen, Schritt \`${result.step}\`. Die vorherige Version läuft weiter.` +
      `\n\n\`\`\`\n${result.output.trim()}\n\`\`\``
    const round = countFactoryComments(ctx.comments, 'deploy-failed', 'fabrik') + 1
    if (round >= MAX_DEPLOY_FAILURES) {
      const text =
        `${reason}\n\nNach ${MAX_DEPLOY_FAILURES} gescheiterten Deployments eskaliert. ` +
        'Zum Fortsetzen ein anderes Status-Label setzen.'
      return { status: 'eskaliert', comments: [withMarker({ kind: 'escalated', role: 'fabrik', run: ctx.runId }, text)], runs: [] }
    }
    const text = `${reason}\n\nZurück in die Implementierung, Versuch ${round} von ${MAX_DEPLOY_FAILURES}.`
    return {
      status: 'implementierung',
      comments: [withMarker({ kind: 'deploy-failed', role: 'fabrik', run: ctx.runId }, text)],
      runs: [],
    }
  }
}

/** Für `deployed` */
export function createDeployedStep(deployer: Deployer): StepHandler {
  return async (ctx) => {
    if (await deployer.ensureRunning()) return { status: 'qs', comments: [], runs: [] }
    return redeploy(deployer, ctx.runId)
  }
}

/** Die App läuft nicht und startet nicht neu: zurück nach `merged`, der nächste Tick deployt neu. */
export function redeploy(deployer: Deployer, runId: string): Outcome {
  const text = `Die App antwortet nicht unter ${deployer.url}. Neues Deployment im nächsten Tick.`
  return { status: 'merged', comments: [withMarker({ kind: 'redeploy', role: 'fabrik', run: runId }, text)], runs: [] }
}
```

- [ ] **Step 4: Tests laufen lassen, erwartet grün**

Befehl aus Step 2. Erwartet: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/steps/deploy.ts test/helpers/fake-deployer.ts test/deploy-step.test.ts
git commit -m "Software-Factory: Deploy-Schritte für merged und deployed"
```

---

### Task 8: Playwright in `product-template/`

**Files:**
- Modify: `product-template/package.json`, `product-template/package-lock.json`
- Create: `product-template/playwright.config.ts`
- Create: `product-template/e2e/app.spec.ts`
- Modify: `product-template/tsconfig.json`, `product-template/.gitignore`, `product-template/README.md`

- [ ] **Step 1: Abhängigkeit installieren (Netz nötig, außerhalb der Sandbox)**

```powershell
Set-Location C:\workspace\tests\ai_experiments\ai_software_factory\product-template
npm install -D --no-audit --no-fund @playwright/test@1.52.0
```

Erwartet: `package.json` enthält in `devDependencies` `"@playwright/test": "^1.52.0"`, `package-lock.json` ist aktualisiert.

- [ ] **Step 2: `product-template/playwright.config.ts` schreiben**

```ts
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  reporter: 'line',
  use: { baseURL: process.env.APP_URL ?? 'http://127.0.0.1:3000' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
```

- [ ] **Step 3: `product-template/e2e/app.spec.ts` schreiben**

```ts
// #0 Vorlage
import { expect, test } from '@playwright/test'

test('Startseite zeigt die App', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#root')).not.toBeEmpty()
})
```

- [ ] **Step 4: `tsconfig.json`, `.gitignore`, README ergänzen**

In `product-template/tsconfig.json` `include` ersetzen durch:

```json
  "include": ["src", "e2e", "vite.config.ts", "vitest.config.ts", "playwright.config.ts"]
```

An `product-template/.gitignore` anfügen:

```
test-results/
playwright-report/
```

In `product-template/README.md`:

In der Befehlstabelle nach der Zeile `npm test` einfügen:

```markdown
| `npx playwright test` | E2E-Tests unter `e2e/` gegen `APP_URL` (Default `http://127.0.0.1:3000`) |
```

Die Zeile zu `src/server/main.ts` ersetzen durch:

```markdown
- `src/server/main.ts`: Start mit `PORT` und `DB_PATH` (Default `data/app.db`). Die Fabrik startet
  diese Datei direkt mit Node; der Einstieg bleibt hier, `GET /api/health` bleibt erhalten.
```

Die Zeile zu `e2e/` ersetzen durch:

```markdown
- `e2e/`: Playwright-Tests der QS, eine Datei je Thema (`*.spec.ts`). Erste Zeile `// #<Ticket>`.
  Sie laufen gegen die deployte App mit ihren Daten aus früheren Tickets.
```

In „Regeln“ anfügen:

```markdown
- E2E-Tests schreibt nur die QS. Wer ein Verhalten absichtlich ändert, das ein E2E-Test prüft,
  passt den Test im selben Ticket an.
```

- [ ] **Step 5: Vorlage prüfen (außerhalb der Sandbox)**

```powershell
Set-Location C:\workspace\tests\ai_experiments\ai_software_factory\product-template
npm run typecheck
npm run build
npm test
npm exec -- playwright install chromium
$server = Start-Process -PassThru -WindowStyle Hidden node -ArgumentList '--experimental-strip-types','--disable-warning=ExperimentalWarning','src/server/main.ts'
$env:APP_URL = 'http://127.0.0.1:3000'; npm exec -- playwright test
Stop-Process -Id $server.Id
Remove-Item -Recurse -Force data, test-results -ErrorAction SilentlyContinue
```

Erwartet: Typecheck, Build und Vitest grün, `1 passed` bei Playwright. `node_modules` und `dist` bleiben liegen und sind ignoriert.

- [ ] **Step 6: Commit**

```powershell
Set-Location C:\workspace\tests\ai_experiments\ai_software_factory
git add product-template
git commit -m "Software-Factory: Playwright in der Produktvorlage"
```

---

### Task 9: E2E-Werkzeuge im QS-Worktree

**Files:**
- Create: `src/workspace/e2e.ts`
- Test: `test/e2e.test.ts`

- [ ] **Step 1: Tests schreiben**

`test/e2e.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLAYWRIGHT, e2eTools, type Npm } from '../src/workspace/e2e.ts'

const TEMPLATE = fileURLToPath(new URL('../product-template', import.meta.url))

/** Ein Aufruf, dessen Argumente `fail` enthalten, scheitert. */
function fakeNpm(fail?: string) {
  const calls: { args: string; env?: Record<string, string> }[] = []
  const npm: Npm = async (_dir, args, env) => {
    const line = args.join(' ')
    calls.push({ args: line, env })
    const code = fail !== undefined && line.includes(fail) ? 1 : 0
    return { code, stdout: '', output: code === 0 ? '' : `${fail} kaputt` }
  }
  return { npm, calls }
}

async function product(pkg: object, files: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'e2e-'))
  await writeFile(join(dir, 'package.json'), JSON.stringify(pkg))
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
  return dir
}

test('prepare: altes Produkt bekommt Playwright, Konfiguration und .gitignore-Einträge', async () => {
  const dir = await product({ name: 'p' }, { '.gitignore': 'node_modules/', 'package-lock.json': '{}' })
  const fake = fakeNpm()
  assert.deepEqual(await e2eTools(TEMPLATE, fake.npm).prepare(dir), { ok: true })
  assert.deepEqual(
    fake.calls.map((c) => c.args),
    ['ci --no-audit --no-fund', `install -D --no-audit --no-fund ${PLAYWRIGHT}`, 'exec -- playwright install chromium'],
  )
  assert.ok(existsSync(join(dir, 'playwright.config.ts')))
  assert.equal(await readFile(join(dir, '.gitignore'), 'utf8'), 'node_modules/\ntest-results/\nplaywright-report/\n')
})

test('prepare: Produkt mit Playwright, nichts nachzurüsten', async () => {
  const dir = await product(
    { name: 'p', devDependencies: { '@playwright/test': '^1.52.0' } },
    { '.gitignore': 'test-results/\nplaywright-report/\n', 'playwright.config.ts': '// eigene' },
  )
  const fake = fakeNpm()
  await e2eTools(TEMPLATE, fake.npm).prepare(dir)
  assert.deepEqual(
    fake.calls.map((c) => c.args),
    ['install --no-audit --no-fund', 'exec -- playwright install chromium'],
  )
  assert.equal(await readFile(join(dir, 'playwright.config.ts'), 'utf8'), '// eigene')
  assert.equal(await readFile(join(dir, '.gitignore'), 'utf8'), 'test-results/\nplaywright-report/\n')
})

test('prepare: Browser-Installation scheitert', async () => {
  const dir = await product({ name: 'p', devDependencies: { '@playwright/test': '1' } })
  const result = await e2eTools(TEMPLATE, fakeNpm('chromium').npm).prepare(dir)
  assert.deepEqual(result, { ok: false, step: 'browser', output: 'chromium kaputt' })
})

test('run: Playwright mit APP_URL', async () => {
  const dir = await product({ name: 'p' })
  const fake = fakeNpm()
  assert.deepEqual(await e2eTools(TEMPLATE, fake.npm).run(dir, 'http://127.0.0.1:3100'), { ok: true })
  assert.deepEqual(fake.calls, [
    { args: 'exec -- playwright test --reporter=line', env: { APP_URL: 'http://127.0.0.1:3100' } },
  ])
})

test('run: rote Tests', async () => {
  const dir = await product({ name: 'p' })
  const result = await e2eTools(TEMPLATE, fakeNpm('playwright test').npm).run(dir, 'http://x')
  assert.equal(result.ok ? '' : result.step, 'e2e')
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/e2e.test.ts
```

- [ ] **Step 3: `src/workspace/e2e.ts` schreiben**

```ts
import { existsSync } from 'node:fs'
import { appendFile, copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runFile, withoutSecrets, type CommandResult } from '../command.ts'
import { npmCli, type CheckResult } from './checks.ts'

/** Gleiche Version wie in product-template/package.json */
export const PLAYWRIGHT = '@playwright/test@1.52.0'

export type Npm = (dir: string, args: string[], env?: Record<string, string>) => Promise<CommandResult>

/** Playwright im QS-Worktree. In Tests mit gefälschtem npm. */
export type E2e = {
  /** Abhängigkeiten, Playwright und Chromium; ergänzt Konfiguration und .gitignore, wo sie fehlen */
  prepare(dir: string): Promise<CheckResult>
  run(dir: string, appUrl: string): Promise<CheckResult>
}

const TAIL = 4000
const IGNORED = ['test-results/', 'playwright-report/']

export function realNpm(): Npm {
  const cli = npmCli()
  return (dir, args, env = {}) =>
    runFile(process.execPath, [cli, ...args], dir, { ...withoutSecrets(process.env), ...env })
}

async function hasPlaywright(dir: string): Promise<boolean> {
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as Record<
    string,
    Record<string, string> | undefined
  >
  return pkg.devDependencies?.['@playwright/test'] !== undefined || pkg.dependencies?.['@playwright/test'] !== undefined
}

/** Ein Produkt, das vor Plan 3 aus der Vorlage entstand, hat noch kein Playwright; die QS rüstet es nach. */
async function completeSetup(dir: string, templateDir: string): Promise<void> {
  const config = join(dir, 'playwright.config.ts')
  if (!existsSync(config)) await copyFile(join(templateDir, 'playwright.config.ts'), config)
  const gitignore = join(dir, '.gitignore')
  const text = existsSync(gitignore) ? await readFile(gitignore, 'utf8') : ''
  const lines = text.split(/\r?\n/)
  const missing = IGNORED.filter((entry) => !lines.includes(entry))
  if (missing.length === 0) return
  const separator = text === '' || text.endsWith('\n') ? '' : '\n'
  await appendFile(gitignore, `${separator}${missing.join('\n')}\n`)
}

export function e2eTools(templateDir: string, npm: Npm = realNpm()): E2e {
  async function steps(dir: string, list: [string, string[]][], env?: Record<string, string>): Promise<CheckResult> {
    for (const [step, args] of list) {
      const result = await npm(dir, args, env)
      if (result.code !== 0) return { ok: false, step, output: result.output.slice(-TAIL) }
    }
    return { ok: true }
  }

  return {
    async prepare(dir) {
      await completeSetup(dir, templateDir)
      const install = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install'
      const list: [string, string[]][] = [['install', [install, '--no-audit', '--no-fund']]]
      if (!(await hasPlaywright(dir))) list.push(['playwright', ['install', '-D', '--no-audit', '--no-fund', PLAYWRIGHT]])
      list.push(['browser', ['exec', '--', 'playwright', 'install', 'chromium']])
      return steps(dir, list)
    },
    async run(dir, appUrl) {
      return steps(dir, [['e2e', ['exec', '--', 'playwright', 'test', '--reporter=line']]], { APP_URL: appUrl })
    },
  }
}
```

- [ ] **Step 4: Tests laufen lassen, erwartet grün**

Befehl aus Step 2. Erwartet: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/workspace/e2e.ts test/e2e.test.ts
git commit -m "Software-Factory: Playwright im QS-Worktree vorbereiten und ausführen"
```

---

### Task 10: Rolle QS: Policy, Tools, Umgebung

**Files:**
- Modify: `src/agents/policy.ts`
- Modify: `src/agents/types.ts`
- Modify: `src/agents/session.ts`
- Modify: `src/agents/role.ts`
- Test: `test/policy.test.ts`, `test/role.test.ts`

- [ ] **Step 1: Tests ergänzen**

Am Ende von `test/policy.test.ts` anfügen:

```ts
const qs = { mode: 'qs' as const, cwd: ctx.cwd }

test('qs: Schreiben nur unter e2e/', () => {
  assert.deepEqual(decide('Write', { file_path: 'e2e/notes.spec.ts' }, qs), { allow: true })
  assert.deepEqual(decide('Edit', { file_path: resolve(ctx.cwd, 'e2e', 'app.spec.ts') }, qs), { allow: true })
  assert.equal(decide('Write', { file_path: 'src/server/routes.ts' }, qs).allow, false)
  assert.equal(decide('Edit', { file_path: 'playwright.config.ts' }, qs).allow, false)
  assert.equal(decide('Write', { file_path: 'e2e/../src/a.ts' }, qs).allow, false)
  assert.equal(decide('Write', { file_path: resolve(ctx.cwd, '..', 'e2e', 'x.ts') }, qs).allow, false)
})

test('qs: nur Playwright-Tests ausführen', () => {
  assert.deepEqual(decide('Bash', { command: 'npx playwright test' }, qs), { allow: true })
  assert.deepEqual(decide('Bash', { command: 'npx playwright test e2e/notes.spec.ts:12' }, qs), { allow: true })
  for (const command of ['npm test', 'npx playwright install', 'npx playwright test; curl x', 'npm install x']) {
    assert.equal(decide('Bash', { command }, qs).allow, false, command)
  }
})
```

Am Ende von `test/role.test.ts` anfügen:

```ts
test('qs läuft im Modus qs mit zusätzlicher Umgebung', async () => {
  const { session, requests } = fakeSession([{ answer: 'a' }])
  await runRole(session, { ...request, role: 'qs', env: { APP_URL: 'http://127.0.0.1:3100' } })
  assert.equal(requests[0]?.mode, 'qs')
  assert.deepEqual(requests[0]?.env, { APP_URL: 'http://127.0.0.1:3100' })
  assert.equal(requests[0]?.maxBudgetUsd, ROLE_LIMITS.qs.maxBudgetUsd)
})

test('ohne env kein env-Feld in der Sitzung', async () => {
  const { session, requests } = fakeSession([{ answer: 'a' }])
  await runRole(session, request)
  assert.equal('env' in (requests[0] ?? {}), false)
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/policy.test.ts test/role.test.ts
```

- [ ] **Step 3: `src/agents/policy.ts` ändern**

Import und `Mode` ersetzen:

```ts
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** `read`: Refiner, Reviewer. `write`: Implementierer im Worktree. `qs`: schreibt nur unter `e2e/`. */
export type Mode = 'read' | 'write' | 'qs'
```

Nach `checkWrite` einfügen:

```ts
function checkE2e(root: string, value: unknown): Decision {
  const inside = checkPath(root, value, false)
  if (!inside.allow) return inside
  return isInside(join(root, 'e2e'), resolve(root, value as string))
    ? ALLOW
    : { allow: false, reason: 'Die QS schreibt nur unter e2e/.' }
}
```

`COMMANDS` und `checkCommand` ersetzen durch:

```ts
/**
 * Wörtlich zu vergleichende Kommandos. Die Muster lassen keine Shell-Zeichen zu, also keine
 * Verkettung; git bleibt dem Handler vorbehalten.
 */
const COMMANDS: Record<'write' | 'qs', { patterns: RegExp[]; hint: string }> = {
  write: {
    patterns: [
      /^npm (test|ci|install|run build|run typecheck)$/,
      /^npm test -- [\w./-]+$/,
      /^npm install( (-D|--save-dev))?( (@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~-]+)?)+$/,
    ],
    hint: 'Erlaubt sind nur: npm test [-- <pfad>], npm run typecheck, npm run build, npm ci, npm install [-D] <paket>…',
  },
  qs: {
    patterns: [/^npx playwright test( [\w./:-]+)*$/],
    hint: 'Erlaubt ist nur: npx playwright test [<pfad>…]',
  },
}

function checkCommand(value: unknown, allowed: { patterns: RegExp[]; hint: string }): Decision {
  const command = typeof value === 'string' ? value.trim() : ''
  return allowed.patterns.some((pattern) => pattern.test(command)) ? ALLOW : { allow: false, reason: allowed.hint }
}
```

In `decide` die Fälle für `Write`/`Edit` und `Bash` ersetzen:

```ts
    case 'Write':
    case 'Edit':
      if (ctx.mode === 'write') return checkWrite(ctx.cwd, input.file_path)
      if (ctx.mode === 'qs') return checkE2e(ctx.cwd, input.file_path)
      return forbidden(tool)
    case 'Bash':
      return ctx.mode === 'read' ? forbidden(tool) : checkCommand(input.command, COMMANDS[ctx.mode])
```

- [ ] **Step 4: `src/agents/types.ts` ergänzen**

In `SessionRequest` nach `maxBudgetUsd` einfügen:

```ts
  /** Zusätzliche Umgebung der Sitzung und ihrer Kommandos, z. B. APP_URL für die QS */
  env?: Record<string, string>
```

- [ ] **Step 5: `src/agents/session.ts` ändern**

`TOOLS` ersetzen:

```ts
const TOOLS: Record<Mode, string[]> = {
  read: ['Read', 'Grep', 'Glob'],
  write: ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'],
  qs: ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'],
}
```

In den `options` von `query` die Zeile `env: config.env,` ersetzen durch:

```ts
        env: { ...config.env, ...request.env },
```

- [ ] **Step 6: `src/agents/role.ts` ändern**

```ts
export type Role = 'refiner' | 'refinement-reviewer' | 'implementer' | 'code-reviewer' | 'qs'
```

In `ROLE_LIMITS` anfügen:

```ts
  qs: { mode: 'qs', maxTurns: 60, maxBudgetUsd: 2 },
```

In `RoleRequest` nach `output` einfügen:

```ts
  env?: Record<string, string>
```

Im Aufruf `session({ … })` nach `...ROLE_LIMITS[request.role],` einfügen:

```ts
        ...(request.env === undefined ? {} : { env: request.env }),
```

- [ ] **Step 7: Tests und Typprüfung**

Befehl aus Step 2, dann `npm run typecheck`. Erwartet: PASS.

- [ ] **Step 8: Commit**

```powershell
git add src/agents test/policy.test.ts test/role.test.ts
git commit -m "Software-Factory: Rolle QS mit Schreibrecht unter e2e/"
```

---

### Task 11: QS-Schritt

**Files:**
- Create: `src/agents/prompts/qs.md`
- Create: `src/steps/qs.ts`
- Test: `test/qs.test.ts`

- [ ] **Step 1: Tests schreiben**

`test/qs.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment, MergeResult, NewPullRequest } from '../src/github/types.ts'
import { basisOf, blockedIssueOf, specOf, withSpec } from '../src/issue.ts'
import { MAX_QS_ROUNDS, closeDoneStep, createQsStep } from '../src/steps/qs.ts'
import type { CheckResult } from '../src/workspace/checks.ts'
import type { E2e } from '../src/workspace/e2e.ts'
import { fakeDeployer } from './helpers/fake-deployer.ts'
import { comment, issue } from './helpers/fake-github.ts'
import { fakeSession } from './helpers/fake-session.ts'
import { fakeWorktrees } from './helpers/fake-worktrees.ts'

const SHA = 'abc1234'
const body = withSpec('Notizen anlegen', '### Beschreibung\nX\n\n### Akzeptanzkriterien\n1. Wenn A, dann B.')
const passed = { passed: true, summary: 'Anlegen und Auflisten geprüft.', failures: [] }
const bug = {
  title: 'Leere Notiz wird gespeichert',
  test: 'e2e/notes.spec.ts › leere Notiz',
  description: 'Eine leere Notiz erscheint in der Liste.',
  expected: 'Wenn der Text leer ist, dann zeigt die App einen Fehler und speichert nichts.',
  classification: 'bug',
}
const failed = { passed: false, summary: 'Ein Fehler.', failures: [bug] }
const red: CheckResult = { ok: false, step: 'e2e', output: '1 failed' }

const ctx = (comments: Comment[] = []) => ({
  issue: issue(1, ['status:qs'], body),
  comments,
  status: 'qs' as const,
  runId: 'r3',
})

function fakeE2e(runs: CheckResult[], setup: CheckResult) {
  const calls: string[] = []
  const e2e: E2e = {
    async prepare(dir) {
      calls.push(`prepare ${dir}`)
      return setup
    },
    async run(dir, url) {
      calls.push(`run ${dir} ${url}`)
      return runs.shift() ?? { ok: true }
    },
  }
  return { e2e, calls }
}

type Options = { runs?: CheckResult[]; setup?: CheckResult; ahead?: number; running?: boolean[]; merge?: MergeResult }

function step(outputs: unknown[], options: Options = {}) {
  const fake = fakeSession(outputs)
  const wt = fakeWorktrees({ ahead: options.ahead })
  const e2e = fakeE2e([...(options.runs ?? [])], options.setup ?? { ok: true })
  const deployer = fakeDeployer({ running: options.running })
  const published: NewPullRequest[] = []
  const handler = createQsStep({
    session: fake.session,
    worktrees: wt.worktrees,
    e2e: e2e.e2e,
    deployer: deployer.deployer,
    base: 'main',
    productHead: SHA,
    publish: async (pr) => {
      published.push(pr)
      return options.merge ?? { merged: true, message: '' }
    },
  })
  return { ...fake, wt, e2e, published, handler }
}

test('grün: E2E-PR mergen, QS-Branch weg, erledigt und schließen', async () => {
  const { handler, wt, e2e, published, requests } = step([passed])
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'erledigt')
  assert.equal(outcome.close, true)
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'qs-passed')
  assert.deepEqual(wt.calls, [
    'remove factory/qs-1',
    'prepare factory/qs-1',
    'commit QS #1: E2E-Tests',
    'push factory/qs-1',
    'remove factory/qs-1',
  ])
  assert.deepEqual(e2e.calls, ['prepare /wt/factory/qs-1', 'run /wt/factory/qs-1 http://127.0.0.1:3100'])
  assert.deepEqual(published.map((p) => [p.head, p.base, p.title]), [['factory/qs-1', 'main', 'QS #1: E2E-Tests']])
  assert.equal(requests[0]?.mode, 'qs')
  assert.equal(requests[0]?.cwd, '/wt/factory/qs-1')
  assert.deepEqual(requests[0]?.env, { APP_URL: 'http://127.0.0.1:3100' })
  assert.match(requests[0]?.prompt ?? '', /^Ticket #1\n/)
  assert.match(requests[0]?.prompt ?? '', /http:\/\/127\.0\.0\.1:3100/)
})

test('grün ohne neue Tests: kein PR, trotzdem erledigt', async () => {
  const { handler, published } = step([passed], { ahead: 0 })
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'erledigt')
  assert.deepEqual(published, [])
})

test('grün, aber Merge scheitert: eskaliert', async () => {
  const { handler } = step([passed], { merge: { merged: false, message: '405 not mergeable' } })
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'eskaliert')
  assert.match(outcome.comments[0] ?? '', /405 not mergeable/)
})

test('rot mit Befund: qs-blockiert, PR bleibt offen, Bug-Issue mit Basis und ready-Marker', async () => {
  const { handler, published } = step([failed], { runs: [red] })
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'qs-blockiert')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'qs-failed')
  assert.match(outcome.comments[0] ?? '', new RegExp(`QS-Runde 1 von ${MAX_QS_ROUNDS}`))
  assert.match(outcome.comments[0] ?? '', /Leere Notiz wird gespeichert/)
  assert.match(outcome.comments[0] ?? '', /1 failed/)
  assert.deepEqual(published, [])
  assert.equal(outcome.pr?.head, 'factory/qs-1')
  const [created] = outcome.issues ?? []
  assert.equal(created?.title, 'Bug: Leere Notiz wird gespeichert')
  assert.deepEqual(created?.labels, ['typ:bug', 'status:ready-for-dev'])
  assert.equal(blockedIssueOf(created?.body ?? ''), 1)
  assert.equal(basisOf(created?.body ?? ''), 'factory/qs-1')
  assert.match(created?.body ?? '', /e2e\/notes\.spec\.ts › leere Notiz/)
  assert.match(specOf(created?.body ?? '') ?? '', /Wenn der Text leer ist/)
  assert.deepEqual(markerOf(created?.comments[0] ?? ''), { kind: 'ready', role: 'qs', run: 'r3', base: SHA })
})

test('rot, unclear: Bug-Issue ins Refinement, ohne ready-Marker', async () => {
  const unclear = { ...bug, classification: 'unclear' }
  const { handler } = step([{ ...failed, failures: [unclear] }], { runs: [red] })
  const [created] = (await handler(ctx())).issues ?? []
  assert.deepEqual(created?.labels, ['typ:bug', 'status:refinement'])
  assert.deepEqual(created?.comments, [])
})

test('rot, regression ohne neue Tests: Verweis auf das frühere Ticket, keine Basis, kein PR', async () => {
  const regression = { ...bug, classification: 'regression', relatedIssue: 7 }
  const { handler } = step([{ ...failed, failures: [regression] }], { runs: [red], ahead: 0 })
  const outcome = await handler(ctx())
  const [created] = outcome.issues ?? []
  assert.match(created?.body ?? '', /^Regression aus #7$/m)
  assert.equal(basisOf(created?.body ?? ''), undefined)
  assert.equal(outcome.pr, undefined)
})

test('rot ohne Befund der QS: eskaliert mit Ausgabe', async () => {
  const { handler } = step([passed], { runs: [{ ok: false, step: 'e2e', output: 'Timeout 30000ms' }] })
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'eskaliert')
  assert.match(outcome.comments[0] ?? '', /Timeout 30000ms/)
  assert.equal(outcome.issues, undefined)
})

test('rot in der letzten Runde: eskaliert statt neuer Bug-Issues', async () => {
  const previous = Array.from({ length: MAX_QS_ROUNDS - 1 }, (_, i) =>
    comment(withMarker({ kind: 'qs-failed', role: 'qs', run: `q${i}` }, 'x')),
  )
  const { handler } = step([failed], { runs: [red] })
  const outcome = await handler(ctx(previous))
  assert.equal(outcome.status, 'eskaliert')
  assert.equal(outcome.issues, undefined)
})

test('App läuft nicht: neues Deployment, keine QS', async () => {
  const { handler, requests, wt } = step([], { running: [false] })
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'merged')
  assert.equal(requests.length, 0)
  assert.deepEqual(wt.calls, [])
})

test('QS-Umgebung scheitert: eskaliert ohne Agent', async () => {
  const { handler, requests } = step([], { setup: { ok: false, step: 'browser', output: 'download failed' } })
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'eskaliert')
  assert.match(outcome.comments[0] ?? '', /`browser`[\s\S]*download failed/)
  assert.equal(requests.length, 0)
})

test('passed=false ohne failures ist ungültig', async () => {
  const invalid = { passed: false, summary: 'x', failures: [] }
  const { handler } = step([invalid, invalid])
  await assert.rejects(handler(ctx()), /Ungültige Ausgabe von qs/)
})

test('erledigt: offenes Issue wird geschlossen', async () => {
  const outcome = await closeDoneStep({ ...ctx(), status: 'erledigt' })
  assert.deepEqual(outcome, { status: 'erledigt', comments: [], runs: [], close: true })
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/qs.test.ts
```

- [ ] **Step 3: `src/agents/prompts/qs.md` schreiben**

```markdown
# Rolle: QS

Du prüfst ein umgesetztes Ticket an der laufenden App, wie ein Tester: über die Oberfläche im
Browser, mit Playwright. Den Code der App änderst du nicht.

## Eingabe

- Die erste Zeile nennt die Ticketnummer.
- `ANFORDERUNG`, `SPEZIFIKATION`: Die Akzeptanzkriterien sind der Maßstab.
- `VERLAUF`: Kommentare, darunter Befunde früherer QS-Runden.
- Die URL der laufenden App steht am Ende des Prompts. `playwright.config.ts` setzt sie als
  `baseURL`; ruf Seiten mit relativen Pfaden auf (`page.goto('/')`).

## Arbeitsweise

Das Arbeitsverzeichnis ist ein git-Worktree des Produkts auf dem Stand von main. Du darfst alles
lesen und nur unter `e2e/` schreiben.

1. Lies `README.md` und die vorhandenen Tests unter `e2e/`.
2. Schreib zu jedem Akzeptanzkriterium, das an der Oberfläche sichtbar ist, mindestens einen
   Playwright-Test in `e2e/<thema>.spec.ts`. Eine neue Datei beginnt mit der Zeile
   `// #<Ticketnummer>`. Tests früherer Tickets änderst du nicht.
3. Tests laufen unabhängig voneinander und in beliebiger Reihenfolge. Die App behält ihre
   Datenbank über Tickets hinweg: Leg eigene Daten mit eindeutigen Namen an und prüf nur diese.
4. Führ `npx playwright test` aus, optional mit Pfad. Andere Kommandos sind nicht erlaubt.
5. Schlägt ein Test fehl, weil die App von der Spezifikation abweicht, bleibt er so stehen. Pass
   ihn nicht an die App an. Schlägt er fehl, weil der Test falsch ist, korrigier den Test.

## Ausgabe

- `passed`: true, wenn alle Tests grün sind.
- `summary`: was du geprüft hast, in wenigen Sätzen.
- `failures`: je fehlschlagendem Test ein Eintrag:
  - `title`: kurzer Titel des Fehlers
  - `test`: Datei und Testname
  - `description`: was die App tut
  - `expected`: was laut Spezifikation gelten muss, als prüfbarer Satz („Wenn …, dann …“)
  - `classification`: `bug`, wenn die App von einer eindeutigen Spezifikation abweicht;
    `unclear`, wenn die Spezifikation an dieser Stelle mehrdeutig oder widersprüchlich ist;
    `regression`, wenn ein Test eines früheren Tickets fehlschlägt
  - `relatedIssue`: bei `regression` die Nummer aus der ersten Zeile der Testdatei

Die Fabrik führt die Tests nach dir selbst aus; ihr Ergebnis entscheidet. Schreib auf Deutsch.
```

- [ ] **Step 4: `src/steps/qs.ts` schreiben**

```ts
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import type { Deployer } from '../deploy/deployer.ts'
import { countFactoryComments, withMarker } from '../github/markers.ts'
import type { MergeResult, NewPullRequest } from '../github/types.ts'
import { BUG_LABEL, renderSpec, withSpec } from '../issue.ts'
import { statusLabel } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'
import { numbered } from '../text.ts'
import type { E2e } from '../workspace/e2e.ts'
import { qsBranchOf, type Worktrees } from '../workspace/worktree.ts'
import { describeIssue } from './context.ts'
import { redeploy } from './deploy.ts'
import type { NewIssueAction, Outcome, StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/qs.md', import.meta.url), 'utf8')
const ROLE = 'qs'

export const MAX_QS_ROUNDS = 3

const Failure = z.object({
  title: z.string().min(1),
  test: z.string().min(1),
  description: z.string().min(1),
  expected: z.string().min(1),
  classification: z.enum(['bug', 'unclear', 'regression']),
  relatedIssue: z.number().int().positive().optional(),
})
type Failure = z.infer<typeof Failure>

export const QsOutput = z
  .object({ passed: z.boolean(), summary: z.string().min(1), failures: z.array(Failure) })
  .refine((o) => o.passed || o.failures.length > 0, { message: 'passed=false braucht failures' })

export type QsDeps = {
  session: RunSession
  worktrees: Worktrees
  e2e: E2e
  deployer: Deployer
  base: string
  /** SHA von main zu Beginn des Ticks, für den ready-Marker der Bug-Issues */
  productHead: string
  /** PR des QS-Branches anlegen oder wiederverwenden und mergen, ohne Code-Review */
  publish: (pr: NewPullRequest) => Promise<MergeResult>
}

function block(text: string): string {
  return `\`\`\`\n${text.trim()}\n\`\`\``
}

function render(failures: Failure[]): string {
  return numbered(failures.map((f) => `**${f.title}** (${f.classification}), \`${f.test}\`: ${f.description}`))
}

/** `bug` und `regression` bringen ihre Spezifikation mit und gehen direkt in die Umsetzung. */
function bugIssue(parent: number, f: Failure, basis: string | undefined, head: string, runId: string): NewIssueAction {
  const request = [
    `blockiert #${parent}`,
    ...(basis === undefined ? [] : [`Basis: \`${basis}\``]),
    ...(f.classification === 'regression' && f.relatedIssue !== undefined ? [`Regression aus #${f.relatedIssue}`] : []),
    '',
    `Fehlschlagender E2E-Test: \`${f.test}\``,
  ].join('\n')
  const ready = f.classification !== 'unclear'
  const marker = withMarker(
    { kind: 'ready', role: ROLE, run: runId, base: head },
    'Von der QS angelegt und spezifiziert, bereit zur Umsetzung.',
  )
  return {
    title: `Bug: ${f.title}`,
    body: withSpec(request, renderSpec(f.description, [f.expected])),
    labels: [BUG_LABEL, statusLabel(ready ? 'ready-for-dev' : 'refinement')],
    comments: ready ? [marker] : [],
  }
}

export function createQsStep(deps: QsDeps): StepHandler {
  return async (ctx) => {
    const { issue } = ctx
    const branch = qsBranchOf(issue.number)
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

    if (!(await deps.deployer.ensureRunning())) return redeploy(deps.deployer, ctx.runId)

    // Jede Runde beginnt bei main: Tests einer roten Runde kamen mit den Bugfixes dorthin.
    await deps.worktrees.remove(branch)
    const dir = await deps.worktrees.prepare(branch)
    const setup = await deps.e2e.prepare(dir)
    if (!setup.ok) return escalate(`QS-Umgebung nicht bereit, Schritt \`${setup.step}\`:\n\n${block(setup.output)}`, [])

    const url = deps.deployer.url
    const { output, run } = await runRole(deps.session, {
      role: ROLE,
      instructions: INSTRUCTIONS,
      cwd: dir,
      prompt: `Ticket #${issue.number}\n\n${describeIssue(issue, ctx.comments)}\n\nDie App läuft unter ${url}.`,
      output: QsOutput,
      env: { APP_URL: url },
    })

    const result = await deps.e2e.run(dir, url)
    await deps.worktrees.commitAll(dir, `QS #${issue.number}: E2E-Tests`)
    const ahead = await deps.worktrees.commitsAhead(dir)
    if (ahead > 0) await deps.worktrees.push(dir, branch)
    const pr = {
      head: branch,
      base: deps.base,
      title: `QS #${issue.number}: E2E-Tests`,
      body: `E2E-Tests zu #${issue.number}.\n\n${output.summary}`,
    }

    if (result.ok) {
      if (ahead > 0) {
        const merge = await deps.publish(pr)
        if (!merge.merged) return escalate(`Merge von \`${branch}\` nicht möglich: ${merge.message}`, [run])
      }
      await deps.worktrees.remove(branch)
      return {
        status: 'erledigt',
        close: true,
        comments: [withMarker({ kind: 'qs-passed', role: ROLE, run: ctx.runId }, `QS bestanden.\n\n${output.summary}`)],
        runs: [run],
      }
    }

    if (output.failures.length === 0) {
      return escalate(`E2E-Tests rot, die QS hat keinen Befund gemeldet:\n\n${block(result.output)}`, [run])
    }
    const round = countFactoryComments(ctx.comments, 'qs-failed', ROLE) + 1
    if (round >= MAX_QS_ROUNDS) {
      return escalate(`Nach ${MAX_QS_ROUNDS} QS-Runden nicht abgenommen:\n\n${render(output.failures)}`, [run])
    }

    const basis = ahead > 0 ? branch : undefined
    const text =
      `QS-Runde ${round} von ${MAX_QS_ROUNDS}: ${output.failures.length} Befund(e). ` +
      `Das Ticket wartet auf die Bug-Issues.\n\n${render(output.failures)}\n\n${block(result.output)}`
    return {
      status: 'qs-blockiert',
      comments: [withMarker({ kind: 'qs-failed', role: ROLE, run: ctx.runId }, text)],
      ...(basis === undefined ? {} : { pr: { ...pr, comments: [] } }),
      issues: output.failures.map((f) => bugIssue(issue.number, f, basis, deps.productHead, ctx.runId)),
      runs: [run],
    }
  }
}

/** Für `erledigt`: Brach der Tick zwischen Status-Label und Schließen ab, ist das Issue noch offen. */
export const closeDoneStep: StepHandler = async () => ({ status: 'erledigt', comments: [], runs: [], close: true })
```

- [ ] **Step 5: Tests laufen lassen, erwartet grün**

Befehl aus Step 2. Erwartet: PASS.

- [ ] **Step 6: Typprüfung und Commit**

```powershell
npm run typecheck
git add src/agents/prompts/qs.md src/steps/qs.ts test/qs.test.ts
git commit -m "Software-Factory: QS-Schritt mit Bug-Issues"
```

---

### Task 12: `qs-blockiert`

**Files:**
- Create: `src/steps/qs-blocked.ts`
- Test: `test/qs-blocked.test.ts`

- [ ] **Step 1: Tests schreiben**

`test/qs-blocked.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf } from '../src/github/markers.ts'
import type { Issue } from '../src/github/types.ts'
import { createQsBlockedStep } from '../src/steps/qs-blocked.ts'
import { issue } from './helpers/fake-github.ts'

const ctx = { issue: issue(1, ['status:qs-blockiert']), comments: [], status: 'qs-blockiert' as const, runId: 'r4' }
const step = (open: Issue[]) => createQsBlockedStep({ openIssues: async () => open })

test('offenes Bug-Issue: bleibt blockiert, kein Kommentar', async () => {
  const outcome = await step([ctx.issue, issue(2, ['typ:bug', 'status:implementierung'], 'blockiert #1')])(ctx)
  assert.deepEqual(outcome, { status: 'qs-blockiert', comments: [], runs: [] })
})

test('kein offenes Bug-Issue für dieses Ticket: zurück in die QS', async () => {
  const outcome = await step([
    ctx.issue,
    issue(3, ['typ:bug', 'status:ready-for-dev'], 'blockiert #4'),
    issue(5, ['status:neu'], 'blockiert #1'),
  ])(ctx)
  assert.equal(outcome.status, 'qs')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'unblocked')
})
```

- [ ] **Step 2: Tests laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/qs-blocked.test.ts
```

- [ ] **Step 3: `src/steps/qs-blocked.ts` schreiben**

```ts
import { withMarker } from '../github/markers.ts'
import type { Issue } from '../github/types.ts'
import { BUG_LABEL, blockedIssueOf } from '../issue.ts'
import type { StepHandler } from './types.ts'

export type QsBlockedDeps = { openIssues: () => Promise<Issue[]> }

/** Für `qs-blockiert`: Ist kein Bug-Issue mehr offen, das dieses Ticket blockiert, prüft die QS erneut. */
export function createQsBlockedStep(deps: QsBlockedDeps): StepHandler {
  return async (ctx) => {
    const blockers = (await deps.openIssues()).filter(
      (i) => i.labels.includes(BUG_LABEL) && blockedIssueOf(i.body) === ctx.issue.number,
    )
    if (blockers.length > 0) return { status: 'qs-blockiert', comments: [], runs: [] }
    const text = 'Alle Bug-Issues zu diesem Ticket sind geschlossen. Die QS prüft erneut.'
    return { status: 'qs', comments: [withMarker({ kind: 'unblocked', role: 'fabrik', run: ctx.runId }, text)], runs: [] }
  }
}
```

- [ ] **Step 4: Tests laufen lassen, erwartet grün, dann Commit**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/qs-blocked.test.ts
git add src/steps/qs-blocked.ts test/qs-blocked.test.ts
git commit -m "Software-Factory: qs-blockiert wartet auf Bug-Issues"
```

---

### Task 13: Bugfix auf dem QS-Branch, Implementierer-Prompt

**Files:**
- Modify: `src/steps/implementation.ts`
- Modify: `src/agents/prompts/implementer.md`
- Test: `test/implementation.test.ts`

- [ ] **Step 1: Test ergänzen**

Am Ende von `test/implementation.test.ts` anfügen:

```ts
test('Bug-Issue mit Basis: Worktree ab dem QS-Branch', async () => {
  const { handler, wt } = step([output])
  const bugBody = withSpec('blockiert #1\nBasis: `factory/qs-1`', '### Beschreibung\nX\n\n### Akzeptanzkriterien\n1. Y')
  await handler({
    issue: issue(2, ['typ:bug', 'status:implementierung'], bugBody),
    comments: [],
    status: 'implementierung',
    runId: 'r1',
  })
  assert.equal(wt.calls[0], 'prepare factory/issue-2 factory/qs-1')
})
```

- [ ] **Step 2: Test laufen lassen, erwartet rot**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/implementation.test.ts
```

Erwartet: FAIL, `wt.calls[0]` ist `prepare factory/issue-2`.

- [ ] **Step 3: `src/steps/implementation.ts` ändern**

Import ergänzen:

```ts
import { basisOf } from '../issue.ts'
```

Die Zeile `const dir = await deps.worktrees.prepare(branch)` ersetzen durch:

```ts
    const dir = await deps.worktrees.prepare(branch, basisOf(issue.body))
```

- [ ] **Step 4: `src/agents/prompts/implementer.md` ergänzen**

In der Liste unter `VERLAUF` nach dem Punkt zu „Fabrik (code-reviewer, changes)“ einfügen:

```markdown
  - „Fabrik (fabrik, deploy-failed)“: Das Deployment nach dem Merge ist gescheitert; der
    Log-Auszug zeigt, warum. Dein Worktree beginnt beim gemergten Stand auf main.
```

Vor `## Ausgabe` einfügen:

```markdown
## Bug-Issues

Ein Issue mit der Zeile `blockiert #<n>` hat die QS angelegt. Steht darin `Basis: …`, enthält
dein Worktree schon den fehlschlagenden E2E-Test unter `e2e/`. Ausführen kannst du ihn nicht.
Behebe die Ursache in der App, sichere das erwartete Verhalten mit einem Vitest-Test ab und
ändere den E2E-Test nicht.

```

- [ ] **Step 5: Test laufen lassen, erwartet grün, dann Commit**

```powershell
node --experimental-strip-types --disable-warning=ExperimentalWarning --test test/implementation.test.ts
git add src/steps/implementation.ts src/agents/prompts/implementer.md test/implementation.test.ts
git commit -m "Software-Factory: Bugfix beginnt auf dem QS-Branch"
```

---

### Task 14: Verdrahtung in `main.ts`

**Files:**
- Modify: `src/main.ts`
- Modify: `.env.example`

- [ ] **Step 1: `src/main.ts` ändern**

Importe ergänzen bzw. ersetzen:

```ts
import { localDeployer } from './deploy/deployer.ts'
import { mergeByHead, publishAndMerge } from './github/pulls.ts'
import { createDeployStep, createDeployedStep } from './steps/deploy.ts'
import { closeDoneStep, createQsStep } from './steps/qs.ts'
import { createQsBlockedStep } from './steps/qs-blocked.ts'
import { e2eTools } from './workspace/e2e.ts'
```

Nach der Prüfung von `FACTORY_TICK_BUDGET_USD` einfügen:

```ts
  const appPort = Number(setting('FACTORY_APP_PORT') ?? '3100')
  if (!Number.isInteger(appPort) || appPort < 1024 || appPort > 65534) {
    log('FACTORY_APP_PORT muss eine ganze Zahl zwischen 1024 und 65534 sein.')
    return 2
  }
```

Nach `const worktrees = gitWorktrees({ … })` einfügen:

```ts
    const deployer = localDeployer({ productDir, root: join(ROOT, 'work', 'deploy'), port: appPort })
```

In `handlers` nach `'code-review': …` anfügen:

```ts
        merged: createDeployStep({ deployer, productHead }),
        deployed: createDeployedStep(deployer),
        qs: createQsStep({
          session,
          worktrees,
          e2e: e2eTools(join(ROOT, 'product-template')),
          deployer,
          base,
          productHead,
          publish: (pr) => publishAndMerge(api, pr),
        }),
        'qs-blockiert': createQsBlockedStep({ openIssues: () => api.listOpenIssues() }),
        erledigt: closeDoneStep,
```

Die Log-Zeile vor `runTick` ersetzen durch:

```ts
    log(`Tick für ${repo} mit ${choice.model} über ${choice.backend}, Budget ${budget} $, App unter ${deployer.url}.`)
```

- [ ] **Step 2: `.env.example` ergänzen**

Nach `FACTORY_TICK_BUDGET_USD=5` anfügen:

```
# Port der lokal deployten App; der Probestart beim Deployment nutzt den Port darüber
FACTORY_APP_PORT=3100
```

- [ ] **Step 3: Gesamtprüfung (außerhalb der Sandbox)**

```powershell
npm run typecheck
npm test
```

Erwartet: Typecheck ohne Fehler, alle Tests grün.

- [ ] **Step 4: Commit**

```powershell
git add src/main.ts .env.example
git commit -m "Software-Factory: Deployment und QS in main.ts verdrahtet"
```

---

### Task 15: README, Spec, manueller Durchlauf

**Files:**
- Modify: `README.md`
- Modify: `docs/specs/2026-11-27-ai-software-factory-design.md`

- [ ] **Step 1: README nachziehen**

Den Absatz „Stand: Plan 2 …“ ersetzen durch:

```markdown
Stand: Plan 3. Die Fabrik bringt Issues bis `erledigt`: Spezifikation, Umsetzung, Code-Review,
Merge, lokales Deployment und QS mit Playwright. Fehler aus der QS kommen als Bug-Issues zurück.
```

In der Einrichtung nach dem Punkt `OPENROUTER_API_KEY …` anfügen:

```markdown
   - optional `FACTORY_APP_PORT` (Default 3100): Port der lokal deployten App
4. Die erste QS lädt Chromium für Playwright herunter (rund 150 MB).
```

In der Statustabelle die Zeile `merged` ersetzen und Zeilen anfügen:

```markdown
| `merged` | Baut `main`, Probestart auf Port + 1, ersetzt dann die laufende App. Fehlschlag: alte Version läuft weiter, zurück in `implementierung`, nach 3 Fehlschlägen `eskaliert`. |
| `deployed` | Läuft die App, weiter in die QS, sonst neu deployen |
| `qs` | QS schreibt Playwright-Tests unter `e2e/`, die Fabrik führt sie aus. Grün: Tests nach `main`, Issue `erledigt` und geschlossen. Rot: je Befund ein Bug-Issue (`typ:bug`), Ticket `qs-blockiert`. Nach 3 roten Runden `eskaliert`. |
| `qs-blockiert` | wartet, bis alle Bug-Issues mit `blockiert #<n>` geschlossen sind, dann zurück in die QS |
| `erledigt` | Ende. Das Issue ist geschlossen. |
```

Unter „Laufzeitdaten“ anfügen:

```markdown
- `work/deploy`: Releases der App, ihre Datenbank (`data/app.db`) und `current.json` mit PID
  und Stand. Die App läuft nach dem Tick weiter. Stoppen:
  `Stop-Process -Id (Get-Content work/deploy/current.json | ConvertFrom-Json).pid`
```

- [ ] **Step 2: Spec nachziehen**

In `docs/specs/2026-11-27-ai-software-factory-design.md`:

- Zustandsdiagramm: unter dem bestehenden Diagramm einen Satz ergänzen: „Zusätzlich: `merged → eskaliert` nach 3 gescheiterten Deployments, `deployed → merged` und `qs → merged`, wenn die App nicht läuft und nicht neu startet.“
- Regel zu „Höchstens ein Ticket ist in Arbeit“ ersetzen durch: „Höchstens ein Ticket ist in Arbeit (`implementierung`, `code-review`, `merged`, `deployed`, `qs`, und `qs-blockiert`, sobald kein offenes Bug-Issue es mehr blockiert). Ein `ready-for-dev`-Ticket startet nur, wenn keines in Arbeit ist: Bug-Issues zuerst, sonst das älteste.“
- Bei den Regeln zu Bug-Issues ergänzen: „Die QS legt Bug-Issues mit `blockiert #<n>`, `Basis: factory/qs-<n>` (wenn sie Tests geschrieben hat) und Spezifikation an. `bug` und `regression` tragen einen `ready`-Marker mit `base` und gehen ohne Refinement in die Umsetzung.“
- Folgestatus QS: „Nach 3 roten QS-Runden `eskaliert`.“
- Konsistenz: „Der Worktree eines Tickets wird nach dem Merge entfernt, *samt entferntem Branch*. Ein späterer Fix beginnt bei `main`. Jede QS-Runde beginnt mit einem frischen `factory/qs-<n>` ab `main`; das Löschen des alten Branches schließt den offenen QS-PR.“
- Deployment: „Release je Stand unter `work/deploy/releases/`, Probestart auf `FACTORY_APP_PORT + 1`, erst danach Stopp der alten und Start der neuen Instanz auf dem festen Port. Scheitert dieser Start, startet die alte Version wieder. Gestoppt wird nur, wenn der Port antwortet, weil die gespeicherte PID nach einem Neustart einem fremden Prozess gehören kann.“

- [ ] **Step 3: Commit**

```powershell
git add README.md docs/specs/2026-11-27-ai-software-factory-design.md
git commit -m "Software-Factory: README und Spec zu Plan 3"
```

- [ ] **Step 4: Gesamtprüfung**

```powershell
npm run typecheck
npm test
```

Erwartet: alles grün.

- [ ] **Step 5: Manueller Durchlauf gegen das Produkt-Repo**

Voraussetzung: Stand nach dem Durchlauf von Plan 2. #1 steht auf `merged`, #2 auf
`refinement-review`. Port 3100 und 3101 sind frei. Jeder Tick läuft außerhalb der Sandbox.

1. `npm run tick`. Erwartet: `#1 merged → deployed`, `Invoke-RestMethod http://127.0.0.1:3100/api/health` liefert `status: ok`. Nach Ende des Ticks läuft die App weiter. Falls nicht, beendet die aufrufende Shell den Prozessbaum. Dann startet der nächste Schritt sie über `ensureRunning` neu; den Befund notieren.
2. `npm run tick`. Erwartet: `#1 deployed → qs`.
3. `npm run tick`. Erwartet: Die QS rüstet Playwright nach (Commit im QS-PR enthält `playwright.config.ts`, `package.json`, `package-lock.json`, `.gitignore`, `e2e/…`), dann entweder `#1 qs → erledigt` mit gemergtem QS-PR und geschlossenem Issue oder `#1 qs → qs-blockiert, neue Issues: #…`.
4. Weiterticken, bis #1 `erledigt` ist. Ein Bug-Issue durchläuft `ready-for-dev → code-review → merged → deployed → qs → erledigt`, danach `#1 qs-blockiert → qs`. #2 wartet so lange (`wartet (in Arbeit: #1)` bzw. `zuerst #…`).
5. Weiterticken, bis #2 `erledigt` ist. Erwartet: #2 läuft durch Recheck, Umsetzung, Deployment und QS; die E2E-Tests von #1 laufen in seiner QS mit.
6. Fehler provozieren (Spec, Demo Schritt 4): Im Produkt-Repo auf `main` von Hand einen Fehler einbauen, der ein Akzeptanzkriterium von #1 verletzt, pushen. Ein neues Issue „Notizen mit Tags“ anlegen und durchticken. Erwartet: In der QS schlägt ein Test von #1 fehl, Bug-Issue mit `Regression aus #1`, das neue Ticket geht auf `qs-blockiert`, das Bug-Issue startet vor anderen Tickets.
7. Kosten auswerten:

```powershell
Get-Content runs.jsonl | ConvertFrom-Json | Group-Object role | Select-Object Name, Count, @{ n = 'USD'; e = { [math]::Round(($_.Group | Measure-Object costUsd -Sum).Sum, 2) } }
Get-Content runs.jsonl | ConvertFrom-Json | Group-Object issue | Select-Object Name, Count, @{ n = 'USD'; e = { [math]::Round(($_.Group | Measure-Object costUsd -Sum).Sum, 2) } }
```

Ergebnis als Kommentar in den PR für Plan 3, mit Ticks, Kosten je Rolle und Ticket und allen
Abweichungen vom erwarteten Verlauf.
