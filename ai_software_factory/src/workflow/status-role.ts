import type { Role } from '../agents/role.ts'
import type { Status } from '../lifecycle.ts'
import type { StepHandler } from '../steps/types.ts'

/** Wer an welchem Status arbeitet. `main.ts` und der Graph nutzen dieselbe Tabelle. */
export const STATUS_ROLE: Partial<Record<Status, Role>> = {
  neu: 'refiner',
  refinement: 'refiner',
  'refinement-review': 'refinement-reviewer',
  'ready-for-dev': 'implementer',
  implementierung: 'implementer',
  'code-review': 'code-reviewer',
  qs: 'qs',
}

export function agentHandlers(steps: Record<Role, StepHandler>): Partial<Record<Status, StepHandler>> {
  const handlers: Partial<Record<Status, StepHandler>> = {}
  for (const [status, role] of Object.entries(STATUS_ROLE) as [Status, Role][]) handlers[status] = steps[role]
  return handlers
}
