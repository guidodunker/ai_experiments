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
