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

test('zweites ready-for-dev wartet, solange ein Ticket in Arbeit ist', async () => {
  const { gh, deps, lines } = await setup(
    [issue(1, ['status:implementierung']), issue(2, ['status:ready-for-dev'])],
    { implementierung: to('implementierung'), 'ready-for-dev': to('implementierung') },
  )
  await runTick(deps)
  assert.deepEqual(gh.issues[1]?.labels, ['status:ready-for-dev'])
  assert.ok(lines.some((l) => l.includes('#2: ready-for-dev, wartet (in Arbeit: #1).')))
})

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

test('unklares Status-Label: übersprungen', async () => {
  const { gh, deps, lines } = await setup([issue(1, ['status:quatsch'])], { neu: to('refinement-review') })
  await runTick(deps)
  assert.deepEqual(gh.calls, [])
  assert.ok(lines.some((l) => l.includes('#1: Status-Labels unklar')))
})
