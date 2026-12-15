import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf } from '../src/github/markers.ts'
import { SPEC_HEADING, specOf, withSpec } from '../src/issue.ts'
import { createRefinementStep } from '../src/steps/refinement.ts'
import { testRole } from './helpers/role-config.ts'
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
  const outcome = await createRefinementStep({ session, cwd: '/w', role: testRole('refiner') })(ctx())
  assert.equal(outcome.status, 'refinement-review')
  assert.ok((outcome.body ?? '').startsWith(`Notizen anlegen\n\n${SPEC_HEADING}`))
  assert.match(specOf(outcome.body ?? '') ?? '', /1\. Wenn ich eine Notiz speichere/)
  assert.equal(outcome.comments.length, 1)
  assert.deepEqual(markerOf(outcome.comments[0] ?? ''), { kind: 'spec', role: 'refiner', run: 'r1' })
  assert.equal(outcome.runs[0]?.role, 'refiner')
})

test('mit Rückfragen: Fragen als Kommentar, wartet auf Antwort', async () => {
  const { session } = fakeSession([output(['Sollen Notizen Titel haben?'])])
  const outcome = await createRefinementStep({ session, cwd: '/w', role: testRole('refiner') })(ctx())
  assert.equal(outcome.status, 'wartet-auf-antwort')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'questions')
  assert.match(outcome.comments[0] ?? '', /1\. Sollen Notizen Titel haben\?/)
  assert.ok(specOf(outcome.body ?? '') !== undefined)
})

test('Prompt enthält Anforderung, bisherige Spezifikation und Antwort des Menschen', async () => {
  const { session, requests } = fakeSession([output()])
  const body = withSpec('Notizen anlegen', 'alte Fassung')
  await createRefinementStep({ session, cwd: '/w', role: testRole('refiner') })(ctx(body, [comment('Ja, mit Titel.')]))
  const prompt = requests[0]?.prompt ?? ''
  assert.match(prompt, /Notizen anlegen/)
  assert.match(prompt, /alte Fassung/)
  assert.match(prompt, /Ja, mit Titel\./)
  assert.equal(requests[0]?.instructions, 'Anweisungen für refiner')
  assert.equal(requests[0]?.maxTurns, 10)
  assert.equal(requests[0]?.cwd, '/w')
})

test('vorhandene Spezifikation wird ersetzt, nicht verdoppelt', async () => {
  const { session } = fakeSession([output()])
  const outcome = await createRefinementStep({ session, cwd: '/w', role: testRole('refiner') })(ctx(withSpec('Notizen anlegen', 'alt')))
  assert.equal((outcome.body ?? '').split(SPEC_HEADING).length, 2)
  assert.doesNotMatch(outcome.body ?? '', /\balt\b/)
})
