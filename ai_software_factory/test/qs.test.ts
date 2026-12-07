import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment, MergeResult, NewPullRequest } from '../src/github/types.ts'
import { basisOf, blockedIssueOf, specOf, withSpec } from '../src/issue.ts'
import { closeDoneStep, createQsStep } from '../src/steps/qs.ts'
import type { CheckResult } from '../src/workspace/checks.ts'
import type { E2e } from '../src/workspace/e2e.ts'
import { fakeDeployer } from './helpers/fake-deployer.ts'
import { comment, issue } from './helpers/fake-github.ts'
import { testRole } from './helpers/role-config.ts'
import { fakeSession } from './helpers/fake-session.ts'
import { fakeWorktrees } from './helpers/fake-worktrees.ts'

const ROLE = testRole('qs')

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

type Options = {
  runs?: CheckResult[]
  setup?: CheckResult
  ahead?: number
  running?: boolean[]
  merge?: MergeResult
  open?: ReturnType<typeof issue>[]
}

function step(outputs: unknown[], options: Options = {}) {
  const fake = fakeSession(outputs)
  const wt = fakeWorktrees({ ahead: options.ahead })
  const e2e = fakeE2e([...(options.runs ?? [])], options.setup ?? { ok: true })
  const deployer = fakeDeployer({ running: options.running })
  const published: NewPullRequest[] = []
  const handler = createQsStep({
    role: ROLE,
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
    openIssues: async () => options.open ?? [],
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

test('grün mit flaky-Befund: erledigt, Bug-Issue ohne Blockade', async () => {
  const flaky = { ...bug, title: 'AK5 liest die Liste ohne zu warten', classification: 'flaky', relatedIssue: 1 }
  const { handler } = step([{ ...passed, failures: [flaky] }])
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'erledigt')
  const [created] = outcome.issues ?? []
  assert.equal(blockedIssueOf(created?.body ?? ''), undefined)
  assert.match(created?.body ?? '', /^Gefunden in der QS von #1$/m)
  assert.equal(basisOf(created?.body ?? ''), undefined)
  assert.match(outcome.comments[0] ?? '', /AK5 liest die Liste ohne zu warten/)
})

test('offene Bug-Issues stehen im Prompt, andere Issues nicht', async () => {
  const open = [
    issue(11, ['typ:bug', 'status:ready-for-dev'], 'blockiert #7\n\nFehlschlagender E2E-Test: `e2e/notizen.spec.ts › AK5`'),
    issue(12, ['status:neu'], 'Export als PDF'),
  ]
  const { handler, requests } = step([passed], { open })
  await handler(ctx())
  const prompt = requests[0]?.prompt ?? ''
  assert.match(prompt, /<<<OFFENE BUG-ISSUES\n#11 Ticket 11\nblockiert #7/)
  assert.doesNotMatch(prompt, /Export als PDF/)
})

test('ohne offene Bug-Issues kein Block im Prompt', async () => {
  const { handler, requests } = step([passed])
  await handler(ctx())
  assert.doesNotMatch(requests[0]?.prompt ?? '', /OFFENE BUG-ISSUES/)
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
  assert.match(outcome.comments[0] ?? '', new RegExp(`QS-Runde 1 von ${ROLE.maxRounds}`))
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

test('rot ohne Befund der QS: neue QS-Runde mit der Ausgabe der Fabrik', async () => {
  const { handler } = step([passed], { runs: [{ ok: false, step: 'e2e', output: 'Timeout 30000ms' }] })
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'qs')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'qs-retry')
  assert.match(outcome.comments[0] ?? '', new RegExp(`QS-Runde 1 von ${ROLE.maxRounds}`))
  assert.match(outcome.comments[0] ?? '', /Timeout 30000ms/)
  assert.equal(outcome.issues, undefined)
  assert.equal(outcome.pr, undefined)
})

test('rot ohne Befund in der letzten Runde: eskaliert, auch gemischt mit roten Runden', async () => {
  const previous = [
    comment(withMarker({ kind: 'qs-retry', role: 'qs', run: 'q1' }, 'x')),
    comment(withMarker({ kind: 'qs-failed', role: 'qs', run: 'q2' }, 'x')),
  ]
  const { handler } = step([passed], { runs: [red] })
  const outcome = await handler(ctx(previous))
  assert.equal(outcome.status, 'eskaliert')
})

test('flaky: Bug-Issue gegen den instabilen Test, direkt in die Umsetzung', async () => {
  const flaky = { ...bug, title: 'AK5 liest die Liste ohne zu warten', classification: 'flaky', relatedIssue: 1 }
  const { handler } = step([{ ...failed, failures: [flaky] }], { runs: [red], ahead: 0 })
  const [created] = (await handler(ctx())).issues ?? []
  assert.match(created?.body ?? '', /^Instabiler E2E-Test aus #1$/m)
  assert.deepEqual(created?.labels, ['typ:bug', 'status:ready-for-dev'])
  assert.equal(markerOf(created?.comments[0] ?? '')?.kind, 'ready')
})

test('rot in der letzten Runde: eskaliert statt neuer Bug-Issues', async () => {
  const previous = Array.from({ length: ROLE.maxRounds - 1 }, (_, i) =>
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
