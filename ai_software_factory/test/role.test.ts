import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { InvalidOutputError, LimitError } from '../src/agents/errors.ts'
import { ROLE_LIMITS, runRole } from '../src/agents/role.ts'
import { fakeSession } from './helpers/fake-session.ts'

const Out = z.object({ answer: z.string() })
const request = { role: 'refiner' as const, instructions: 'Du bist …', cwd: '/w', prompt: 'Issue', output: Out }

test('gültige Ausgabe: Ergebnis und Laufdaten', async () => {
  const { session, requests } = fakeSession([{ answer: '42' }])
  const { output, run } = await runRole(session, request)
  assert.deepEqual(output, { answer: '42' })
  assert.equal(run.role, 'refiner')
  assert.equal(run.costUsd, 0.1)
  assert.equal(run.result, 'ok')
  assert.equal(requests[0]?.mode, 'read')
  assert.equal(requests[0]?.maxTurns, ROLE_LIMITS.refiner.maxTurns)
  assert.equal(requests[0]?.maxBudgetUsd, ROLE_LIMITS.refiner.maxBudgetUsd)
  assert.equal('$schema' in (requests[0]?.schema ?? {}), false)
})

test('ungültig, dann gültig: ein Retry, Kosten summiert', async () => {
  const { session, requests } = fakeSession([{ falsch: 1 }, { answer: 'ok' }])
  const { output, run } = await runRole(session, request)
  assert.equal(output.answer, 'ok')
  assert.equal(requests.length, 2)
  assert.equal(run.costUsd, 0.2)
})

test('zweimal ungültig: InvalidOutputError mit Rolle und Kosten', async () => {
  const { session } = fakeSession([{ falsch: 1 }, { falsch: 2 }])
  await assert.rejects(runRole(session, request), (error: unknown) => {
    assert.ok(error instanceof InvalidOutputError)
    assert.equal(error.role, 'refiner')
    assert.equal(error.costUsd, 0.2)
    return true
  })
})

test('InvalidOutputError der Sitzung zählt als ungültige Ausgabe', async () => {
  const { session } = fakeSession([new InvalidOutputError('kein Ergebnis', 0.3), { answer: 'ok' }])
  const { run } = await runRole(session, request)
  assert.equal(run.costUsd, 0.4)
})

test('LimitError wird mit Rolle weitergereicht, ohne Retry', async () => {
  const { session, requests } = fakeSession([new LimitError('error_max_turns', 0.5)])
  await assert.rejects(runRole(session, request), (error: unknown) => {
    assert.ok(error instanceof LimitError)
    assert.equal(error.role, 'refiner')
    assert.equal(error.reason, 'error_max_turns')
    assert.equal(error.costUsd, 0.5)
    return true
  })
  assert.equal(requests.length, 1)
})

test('implementer läuft im Modus write, code-reviewer im Modus read', async () => {
  const { session, requests } = fakeSession([{ answer: 'a' }, { answer: 'b' }])
  await runRole(session, { ...request, role: 'implementer' })
  await runRole(session, { ...request, role: 'code-reviewer' })
  assert.equal(requests[0]?.mode, 'write')
  assert.equal(requests[0]?.maxBudgetUsd, ROLE_LIMITS.implementer.maxBudgetUsd)
  assert.equal(requests[1]?.mode, 'read')
})

test('qs läuft im Modus qs mit zusätzlicher Umgebung', async () => {
  const { session, requests } = fakeSession([{ answer: 'a' }])
  await runRole(session, { ...request, role: 'qs', env: { APP_URL: 'http://127.0.0.1:3100' } })
  assert.equal(requests[0]?.mode, 'qs')
  assert.deepEqual(requests[0]?.env, { APP_URL: 'http://127.0.0.1:3100' })
  assert.equal(requests[0]?.maxBudgetUsd, ROLE_LIMITS.qs.maxBudgetUsd)
})

test('ohne env kein env-Feld in der Sitzung', async () => {
  const { session, requests } = fakeSession([{ answer: 'a' }])
  await runRole(session, request)
  assert.equal('env' in (requests[0] ?? {}), false)
})
