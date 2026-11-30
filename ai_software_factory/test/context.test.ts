import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withMarker } from '../src/github/markers.ts'
import { withSpec } from '../src/issue.ts'
import { describeIssue, fence } from '../src/steps/context.ts'
import { comment, issue } from './helpers/fake-github.ts'

test('fence entschärft die Endmarke im Text', () => {
  assert.equal(fence('X', 'a X>>> b'), '<<<X\na X> > > b\nX>>>')
})

test('ohne Spezifikation und Verlauf nur die Anforderung', () => {
  const text = describeIssue(issue(1, [], 'Notizen anlegen'), [])
  assert.equal(text, '<<<ANFORDERUNG\n# Ticket 1\n\nNotizen anlegen\nANFORDERUNG>>>')
})

test('Spezifikation und Verlauf mit Absender, fremde Kommentare fehlen', () => {
  const body = withSpec('Notizen anlegen', 'S1')
  const comments = [
    comment(withMarker({ kind: 'questions', role: 'refiner', run: 'r1' }, '1. Wie lang?')),
    comment('Höchstens 500 Zeichen.', 'OWNER', 'mensch'),
    comment('Spam', 'NONE', 'fremd'),
  ]
  const text = describeIssue(issue(1, [], body), comments)
  assert.match(text, /<<<SPEZIFIKATION\nS1\nSPEZIFIKATION>>>/)
  assert.match(text, /Fabrik \(refiner, questions\)\n1\. Wie lang\?/)
  assert.match(text, /Mensch \(mensch\)\nHöchstens 500 Zeichen\./)
  assert.doesNotMatch(text, /Spam/)
  assert.doesNotMatch(text, /factory:kind/)
})
