import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  countFactoryComments,
  isTrusted,
  lastFactoryMarker,
  lastMarker,
  markerOf,
  stripMarker,
  withMarker,
} from '../src/github/markers.ts'
import type { Comment } from '../src/github/types.ts'

const c = (body: string, association = 'OWNER'): Comment => ({
  body,
  createdAt: '2026-11-27T10:00:00Z',
  login: 'owner',
  association,
})

test('withMarker und markerOf sind umkehrbar', () => {
  const body = withMarker({ kind: 'questions', role: 'refiner', run: 'abc-123' }, '1. Frage?')
  assert.deepEqual(markerOf(body), { kind: 'questions', role: 'refiner', run: 'abc-123' })
  assert.equal(stripMarker(body), '1. Frage?')
})

test('markerOf: ohne Marker oder mit unbekannter Art undefined', () => {
  assert.equal(markerOf('Antwort vom Menschen'), undefined)
  assert.equal(markerOf('<!-- factory:kind=foo role=refiner run=1 -->\nx'), undefined)
})

test('isTrusted: nur Owner, Member, Collaborator', () => {
  assert.equal(isTrusted(c('x', 'OWNER')), true)
  assert.equal(isTrusted(c('x', 'COLLABORATOR')), true)
  assert.equal(isTrusted(c('x', 'NONE')), false)
})

test('lastFactoryMarker ignoriert fremde und unmarkierte Kommentare', () => {
  const comments = [
    c(withMarker({ kind: 'review', role: 'refinement-reviewer', run: '1' }, 'a')),
    c('Antwort'),
    c(withMarker({ kind: 'abort', role: 'fabrik', run: '2' }, 'b'), 'NONE'),
  ]
  assert.equal(lastFactoryMarker(comments)?.kind, 'review')
})

test('countFactoryComments zählt Art und Rolle', () => {
  const comments = [
    c(withMarker({ kind: 'review', role: 'refinement-reviewer', run: '1' }, 'a')),
    c(withMarker({ kind: 'review', role: 'refinement-reviewer', run: '2' }, 'b')),
    c(withMarker({ kind: 'questions', role: 'refinement-reviewer', run: '3' }, 'c')),
    c(withMarker({ kind: 'review', role: 'refinement-reviewer', run: '4' }, 'd'), 'NONE'),
  ]
  assert.equal(countFactoryComments(comments, 'review', 'refinement-reviewer'), 2)
})

test('base wird geschrieben und gelesen', () => {
  const body = withMarker({ kind: 'ready', role: 'refinement-reviewer', run: 'r1', base: 'abc1234' }, 'bereit')
  assert.deepEqual(markerOf(body), { kind: 'ready', role: 'refinement-reviewer', run: 'r1', base: 'abc1234' })
  const empty = withMarker({ kind: 'ready', role: 'refinement-reviewer', run: 'r1', base: 'none' }, 'bereit')
  assert.equal(markerOf(empty)?.base, 'none')
})

test('ohne base kein base-Feld', () => {
  assert.equal('base' in (markerOf(withMarker({ kind: 'spec', role: 'refiner', run: '1' }, 'x')) ?? {}), false)
})

test('neue Arten für Implementierung und Review', () => {
  for (const kind of ['recheck', 'failed', 'implemented', 'changes', 'merged'] as const) {
    assert.equal(markerOf(withMarker({ kind, role: 'fabrik', run: '1' }, 'x'))?.kind, kind)
  }
})

test('lastMarker: letzter vertrauenswürdiger Marker einer Art', () => {
  const comments = [
    c(withMarker({ kind: 'ready', role: 'refinement-reviewer', run: '1', base: 'aaaaaaa' }, 'a')),
    c(withMarker({ kind: 'recheck', role: 'fabrik', run: '2' }, 'b')),
    c(withMarker({ kind: 'ready', role: 'refinement-reviewer', run: '3', base: 'bbbbbbb' }, 'c')),
    c(withMarker({ kind: 'ready', role: 'refinement-reviewer', run: '4', base: 'ccccccc' }, 'd'), 'NONE'),
  ]
  assert.equal(lastMarker(comments, 'ready')?.base, 'bbbbbbb')
  assert.equal(lastMarker(comments, 'merged'), undefined)
})

test('Arten für Deployment und QS, auch mit Bindestrich', () => {
  for (const kind of ['deployed', 'deploy-failed', 'redeploy', 'qs-passed', 'qs-failed', 'qs-retry', 'unblocked'] as const) {
    assert.equal(markerOf(withMarker({ kind, role: 'fabrik', run: '1' }, 'x'))?.kind, kind)
  }
})
