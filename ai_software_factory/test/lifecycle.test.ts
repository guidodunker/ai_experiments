import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertTransition, nextStatuses, statusOf, withStatus, type Status } from '../src/lifecycle.ts'

const allowed: [Status, Status][] = [
  ['neu', 'refinement-review'],
  ['neu', 'wartet-auf-antwort'],
  ['neu', 'eskaliert'],
  ['refinement', 'refinement-review'],
  ['refinement', 'wartet-auf-antwort'],
  ['refinement-review', 'ready-for-dev'],
  ['refinement-review', 'refinement'],
  ['refinement-review', 'wartet-auf-antwort'],
  ['refinement-review', 'eskaliert'],
  ['wartet-auf-antwort', 'refinement'],
  ['ready-for-dev', 'refinement-review'],
  ['ready-for-dev', 'code-review'],
  ['ready-for-dev', 'implementierung'],
  ['implementierung', 'code-review'],
  ['code-review', 'merged'],
  ['code-review', 'implementierung'],
  ['merged', 'deployed'],
  ['merged', 'implementierung'],
  ['merged', 'eskaliert'],
  ['deployed', 'merged'],
  ['qs', 'merged'],
  ['qs', 'eskaliert'],
  ['deployed', 'qs'],
  ['qs', 'erledigt'],
  ['qs', 'qs-blockiert'],
  ['qs-blockiert', 'qs'],
]

const forbidden: [Status, Status][] = [
  ['neu', 'ready-for-dev'],
  ['wartet-auf-antwort', 'ready-for-dev'],
  ['wartet-auf-antwort', 'eskaliert'],
  ['refinement', 'ready-for-dev'],
  ['erledigt', 'qs'],
  ['eskaliert', 'refinement'],
  ['deployed', 'erledigt'],
]

for (const [from, to] of allowed) {
  test(`erlaubt: ${from} → ${to}`, () => assert.doesNotThrow(() => assertTransition(from, to)))
}

for (const [from, to] of forbidden) {
  test(`verboten: ${from} → ${to}`, () => assert.throws(() => assertTransition(from, to), /nicht erlaubt/))
}

test('Bleiben im selben Status ist immer erlaubt', () => {
  assert.doesNotThrow(() => assertTransition('refinement', 'refinement'))
})

test('statusOf: ohne Status-Label gilt neu', () => {
  assert.equal(statusOf([]), 'neu')
  assert.equal(statusOf(['typ:bug']), 'neu')
})

test('statusOf: bekanntes Label', () => {
  assert.equal(statusOf(['typ:bug', 'status:ready-for-dev']), 'ready-for-dev')
})

test('statusOf: unbekanntes oder doppeltes Status-Label ist unklar', () => {
  assert.equal(statusOf(['status:irgendwas']), undefined)
  assert.equal(statusOf(['status:neu', 'status:qs']), undefined)
})

test('withStatus ersetzt nur das Status-Label', () => {
  assert.deepEqual(withStatus(['typ:bug', 'status:neu'], 'refinement-review'), ['typ:bug', 'status:refinement-review'])
})

test('nextStatuses liefert die erlaubten Folgestatus', () => {
  assert.deepEqual(nextStatuses('qs-blockiert'), ['qs'])
  assert.deepEqual(nextStatuses('erledigt'), [])
})
