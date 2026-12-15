import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Role } from '../src/agents/role.ts'
import type { StepHandler } from '../src/steps/types.ts'
import { ROLES } from '../src/workflow/config.ts'
import { STATUS_ROLE, agentHandlers } from '../src/workflow/status-role.ts'

test('jede Rolle arbeitet an mindestens einem Status', () => {
  const used = new Set(Object.values(STATUS_ROLE))
  for (const role of ROLES) assert.ok(used.has(role), role)
})

test('agentHandlers: jeder Agent-Status bekommt den Schritt seiner Rolle', () => {
  const steps = Object.fromEntries(
    ROLES.map((role) => [role, (async () => ({ status: 'eskaliert', comments: [], runs: [] })) as StepHandler]),
  ) as Record<Role, StepHandler>
  const handlers = agentHandlers(steps)
  assert.equal(handlers.neu, steps.refiner)
  assert.equal(handlers.refinement, steps.refiner)
  assert.equal(handlers['ready-for-dev'], steps.implementer)
  assert.equal(handlers.qs, steps.qs)
  assert.equal(handlers.merged, undefined)
  assert.deepEqual(Object.keys(handlers).sort(), Object.keys(STATUS_ROLE).sort())
})
