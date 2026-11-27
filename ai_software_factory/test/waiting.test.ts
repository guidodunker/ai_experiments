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
