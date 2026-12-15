import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InvalidOutputError } from '../src/agents/errors.ts'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment, MergeResult } from '../src/github/types.ts'
import { withSpec } from '../src/issue.ts'
import { createCodeReviewStep } from '../src/steps/code-review.ts'
import type { CheckResult } from '../src/workspace/checks.ts'
import { comment, issue } from './helpers/fake-github.ts'
import { testRole } from './helpers/role-config.ts'
import { fakeSession } from './helpers/fake-session.ts'
import { fakeWorktrees } from './helpers/fake-worktrees.ts'

const ROLE = testRole('code-reviewer')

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
    role: ROLE,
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
  assert.match(outcome.comments[0] ?? '', new RegExp(`Code-Review-Runde 1 von ${ROLE.maxRounds}`))
  assert.match(outcome.comments[0] ?? '', /`src\/server\/routes\.ts:12` SQL ohne Parameter\./)
  assert.deepEqual(outcome.pr?.comments, outcome.comments)
  assert.equal(outcome.pr?.head, 'factory/issue-1')
  assert.deepEqual(merges, [])
})

test('changes in der letzten Runde: eskaliert', async () => {
  const { handler } = step([changes])
  const previous = Array.from({ length: ROLE.maxRounds - 1 }, (_, i) =>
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
