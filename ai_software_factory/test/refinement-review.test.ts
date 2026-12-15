import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment } from '../src/github/types.ts'
import { withSpec } from '../src/issue.ts'
import { InvalidOutputError } from '../src/agents/errors.ts'
import { createRefinementReviewStep } from '../src/steps/refinement-review.ts'
import { comment, issue } from './helpers/fake-github.ts'
import { testRole } from './helpers/role-config.ts'
import { fakeSession } from './helpers/fake-session.ts'

const ROLE = testRole('refinement-reviewer')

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
  return {
    ...fake,
    handler: createRefinementReviewStep({
    role: ROLE,
      session: fake.session,
      cwd: '/w',
      definitionOfReady: DOR,
      productHead: 'abc1234',
    }),
  }
}

const reviewComment = (n: number) =>
  comment(withMarker({ kind: 'review', role: 'refinement-reviewer', run: `x${n}` }, `Runde ${n}`))

test('ready: bereit für die Umsetzung', async () => {
  const { handler } = step([{ verdict: 'ready', findings: [], questions: [] }])
  const outcome = await handler(ctx())
  assert.equal(outcome.status, 'ready-for-dev')
  assert.deepEqual(markerOf(outcome.comments[0] ?? ''), {
    kind: 'ready',
    role: 'refinement-reviewer',
    run: 'r9',
    base: 'abc1234',
  })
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
  assert.match(outcome.comments[0] ?? '', new RegExp(`Review-Runde 1 von ${ROLE.maxRounds}`))
  assert.match(outcome.comments[0] ?? '', /nicht beobachtbar/)
})

test('revise in der letzten Runde: eskaliert', async () => {
  const { handler } = step([{ verdict: 'revise', findings: ['(5) zu groß'], questions: [] }])
  const previous = Array.from({ length: ROLE.maxRounds - 1 }, (_, i) => reviewComment(i + 1))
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
  assert.equal(requests[0]?.instructions, 'Anweisungen für refinement-reviewer')
})
