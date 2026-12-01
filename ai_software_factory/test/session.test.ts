import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { query } from '@anthropic-ai/claude-agent-sdk'
import { LimitError } from '../src/agents/errors.ts'
import { agentSdkSession } from '../src/agents/session.ts'
import type { SessionRequest } from '../src/agents/types.ts'

const request: SessionRequest = {
  mode: 'read',
  cwd: '/w',
  instructions: 'x',
  prompt: 'y',
  schema: {},
  maxTurns: 1,
  maxBudgetUsd: 0.5,
}

/** Liefert `messages` und wirft danach `error`, wie das SDK bei einem Fehlerergebnis. */
function fakeQuery(messages: unknown[], error?: Error): typeof query {
  return (() =>
    (async function* () {
      yield* messages
      if (error !== undefined) throw error
    })()) as unknown as typeof query
}

const session = (messages: unknown[], error?: Error) =>
  agentSdkSession({ model: 'm', log: () => {}, env: {}, query: fakeQuery(messages, error) })

test('Budget erreicht und SDK wirft danach: LimitError mit Kosten', async () => {
  const result = { type: 'result', subtype: 'error_max_budget_usd', total_cost_usd: 0.52 }
  const error = new Error('Claude Code returned an error result: Reached maximum budget ($0.5)')
  await assert.rejects(session([result], error)(request), (e: unknown) => {
    assert.ok(e instanceof LimitError)
    assert.equal(e.reason, 'error_max_budget_usd')
    assert.equal(e.costUsd, 0.52)
    return true
  })
})

test('Fehler ohne Ergebnis wird weitergereicht', async () => {
  await assert.rejects(session([], new Error('spawn ENOENT'))(request), /spawn ENOENT/)
})

test('Erfolg: strukturiertes Ergebnis und Kosten', async () => {
  const result = { type: 'result', subtype: 'success', total_cost_usd: 0.1, structured_output: { a: 1 } }
  assert.deepEqual(await session([result])(request), { output: { a: 1 }, costUsd: 0.1 })
})
