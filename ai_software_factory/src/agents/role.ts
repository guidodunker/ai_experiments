import { z } from 'zod'
import type { RunRecord } from '../runlog.ts'
import { InvalidOutputError, LimitError } from './errors.ts'
import type { Mode } from './policy.ts'
import type { RunSession } from './types.ts'

export type Role = 'refiner' | 'refinement-reviewer' | 'implementer' | 'code-reviewer' | 'qs'

/** Was eine Rolle je Lauf braucht. Kommt aus `workflow.yaml`. */
export type RoleSettings = { instructions: string; maxTurns: number; maxBudgetUsd: number }

/** Sicherheitsgrenze der Tool-Policy, darum nicht in workflow.yaml. */
export const ROLE_MODES: Record<Role, Mode> = {
  refiner: 'read',
  'refinement-reviewer': 'read',
  implementer: 'write',
  'code-reviewer': 'read',
  qs: 'qs',
}

export type RoleRequest<T> = {
  role: Role
  settings: RoleSettings
  cwd: string
  prompt: string
  output: z.ZodType<T>
  env?: Record<string, string>
}

export type RoleResult<T> = { output: T; run: RunRecord }

/**
 * JSON-Schema für `outputFormat`. Ohne `$schema`: zod trägt Draft 2020-12 ein,
 * und Claude Code lehnt das Schema dann als ungültig ab.
 */
export function outputSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>
  return rest
}

const ATTEMPTS = 2

export async function runRole<T>(session: RunSession, request: RoleRequest<T>): Promise<RoleResult<T>> {
  const started = performance.now()
  let cost = 0
  let lastError = ''
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const result = await session({
        cwd: request.cwd,
        instructions: request.settings.instructions,
        prompt: request.prompt,
        schema: outputSchema(request.output),
        mode: ROLE_MODES[request.role],
        maxTurns: request.settings.maxTurns,
        maxBudgetUsd: request.settings.maxBudgetUsd,
        ...(request.env === undefined ? {} : { env: request.env }),
      })
      cost += result.costUsd
      const parsed = request.output.safeParse(result.output)
      if (parsed.success) {
        const durationMs = Math.round(performance.now() - started)
        return { output: parsed.data, run: { role: request.role, costUsd: cost, durationMs, result: 'ok' } }
      }
      lastError = parsed.error.message
    } catch (error) {
      if (error instanceof LimitError) throw new LimitError(error.reason, cost + error.costUsd, request.role)
      if (!(error instanceof InvalidOutputError)) throw error
      cost += error.costUsd
      lastError = error.message
    }
  }
  throw new InvalidOutputError(`Ungültige Ausgabe von ${request.role}: ${lastError}`, cost, request.role)
}
