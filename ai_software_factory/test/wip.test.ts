import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectWork } from '../src/wip.ts'
import { issue } from './helpers/fake-github.ts'

const numbers = (list: { number: number }[]) => list.map((i) => i.number)

test('ohne Ticket in Arbeit: nur das älteste ready-for-dev startet', () => {
  const { work, deferred } = selectWork([
    issue(5, ['status:ready-for-dev']),
    issue(2, ['status:ready-for-dev']),
    issue(3, ['status:refinement']),
  ])
  assert.deepEqual(numbers(work), [2, 3])
  assert.deepEqual(numbers(deferred.map((d) => d.issue)), [5])
  assert.equal(deferred[0]?.reason, 'zuerst #2')
})

test('mit Ticket in Arbeit: kein ready-for-dev startet', () => {
  const { work, deferred } = selectWork([
    issue(1, ['status:code-review']),
    issue(2, ['status:ready-for-dev']),
    issue(4, []),
  ])
  assert.deepEqual(numbers(work), [1, 4])
  assert.equal(deferred[0]?.reason, 'in Arbeit: #1')
})

test('Issues mit unklarem Status bleiben in der Arbeitsliste', () => {
  const { work } = selectWork([issue(1, ['status:quatsch'])])
  assert.deepEqual(numbers(work), [1])
})
