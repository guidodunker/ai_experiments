import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SPEC_HEADING, renderSpec, requestOf, specOf, withSpec } from '../src/issue.ts'

test('ohne Spezifikation: alles ist Anforderung', () => {
  assert.equal(requestOf('Notizen anlegen'), 'Notizen anlegen')
  assert.equal(specOf('Notizen anlegen'), undefined)
})

test('withSpec hängt die Spezifikation an und ersetzt eine vorhandene', () => {
  const once = withSpec('Notizen anlegen', 'S1')
  assert.equal(once, `Notizen anlegen\n\n${SPEC_HEADING}\n\nS1\n`)
  const twice = withSpec(once, 'S2')
  assert.equal(twice, `Notizen anlegen\n\n${SPEC_HEADING}\n\nS2\n`)
  assert.equal(requestOf(twice), 'Notizen anlegen')
  assert.equal(specOf(twice), 'S2')
})

test('renderSpec: Beschreibung und nummerierte Akzeptanzkriterien', () => {
  assert.equal(
    renderSpec('Man kann Notizen anlegen.', ['Wenn A, dann B.', 'Wenn C, dann D.']),
    '### Beschreibung\nMan kann Notizen anlegen.\n\n### Akzeptanzkriterien\n1. Wenn A, dann B.\n2. Wenn C, dann D.',
  )
})
