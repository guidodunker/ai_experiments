import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment } from '../src/github/types.ts'
import { withSpec } from '../src/issue.ts'
import type { Status } from '../src/lifecycle.ts'
import { createImplementationStep } from '../src/steps/implementation.ts'
import type { CheckResult } from '../src/workspace/checks.ts'
import { comment, issue } from './helpers/fake-github.ts'
import { testRole } from './helpers/role-config.ts'
import { fakeSession } from './helpers/fake-session.ts'
import { fakeWorktrees } from './helpers/fake-worktrees.ts'

const ROLE = testRole('implementer')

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
    role: ROLE,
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

test('ready-for-dev, Bug-Issue der QS: keine erneute Prüfung, auch wenn main sich geändert hat', async () => {
  const { handler } = step([output])
  const qsReady = comment(withMarker({ kind: 'ready', role: 'qs', run: 'q1', base: '0000000' }, 'bereit'))
  const outcome = await handler(ctx('ready-for-dev', [qsReady]))
  assert.equal(outcome.status, 'code-review')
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
  assert.match(outcome.comments[0] ?? '', new RegExp(`Implementierungsrunde 1 von ${ROLE.maxRounds}`))
  assert.match(outcome.comments[0] ?? '', /`test`[\s\S]*1 failed/)
  assert.equal(wt.calls.some((c) => c.startsWith('commit') || c.startsWith('push')), false)
  assert.equal(outcome.pr, undefined)
  assert.equal(outcome.runs.length, 1)
})

test('Prüfung rot in der letzten Runde: eskaliert', async () => {
  const { handler } = step([output], { checks: [{ ok: false, step: 'build', output: 'x' }] })
  const previous = Array.from({ length: ROLE.maxRounds - 1 }, (_, i) => failedComment(i + 1))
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

test('Prompt enthält Spezifikation und Änderungswünsche aus dem Code-Review', async () => {
  const { handler, requests } = step([output])
  const changes = comment(withMarker({ kind: 'changes', role: 'code-reviewer', run: 'c1' }, '`src/a.ts:3` SQL ohne Parameter'))
  await handler(ctx('implementierung', [changes]))
  const prompt = requests[0]?.prompt ?? ''
  assert.match(prompt, /<<<SPEZIFIKATION/)
  assert.match(prompt, /SQL ohne Parameter/)
  assert.equal(requests[0]?.instructions, 'Anweisungen für implementer')
})
