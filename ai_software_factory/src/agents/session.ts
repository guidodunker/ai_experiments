import { query, type HookCallback, type SDKResultMessage } from '@anthropic-ai/claude-agent-sdk'
import { InvalidOutputError, LimitError } from './errors.ts'
import { decide, describeCall, type Mode } from './policy.ts'
import type { RunSession } from './types.ts'

export type SessionConfig = {
  model: string
  log: (message: string) => void
  /** Umgebung des Claude-Code-Prozesses: ohne Geheimnisse, ggf. mit OpenRouter-Zugang */
  env: Record<string, string | undefined>
}

const TOOLS: Record<Mode, string[]> = {
  read: ['Read', 'Grep', 'Glob'],
  write: ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'],
  qs: ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'],
}

const LIMITS = new Set(['error_max_turns', 'error_max_budget_usd'])

/** Der einzige Ort, der das Agent SDK anfasst. */
export function agentSdkSession(config: SessionConfig): RunSession {
  return async (request) => {
    // Greift bei jedem Tool-Aufruf. canUseTool würde lesende Tools nicht sehen.
    const guard: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PreToolUse') return {}
      const toolInput = (input.tool_input ?? {}) as Record<string, unknown>
      const decision = decide(input.tool_name, toolInput, { mode: request.mode, cwd: request.cwd })
      if (!decision.allow) config.log(`  abgelehnt: ${describeCall(input.tool_name, toolInput)}: ${decision.reason}`)
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: decision.allow ? 'allow' : 'deny',
          permissionDecisionReason: decision.allow ? undefined : decision.reason,
        },
      }
    }

    let result: SDKResultMessage | undefined
    for await (const message of query({
      prompt: request.prompt,
      options: {
        cwd: request.cwd,
        model: config.model,
        tools: TOOLS[request.mode],
        permissionMode: 'dontAsk',
        // Keine Nutzer- oder Projekteinstellungen, kein CLAUDE.md aus dem Produkt-Repo
        settingSources: [],
        systemPrompt: { type: 'preset', preset: 'claude_code', append: request.instructions },
        outputFormat: { type: 'json_schema', schema: request.schema },
        maxTurns: request.maxTurns,
        maxBudgetUsd: request.maxBudgetUsd,
        hooks: { PreToolUse: [{ hooks: [guard], onFailure: 'block' }] },
        env: { ...config.env, ...request.env },
      },
    })) {
      if (message.type === 'result') result = message
    }

    if (result === undefined) throw new Error('Sitzung ohne Ergebnis beendet.')
    const cost = result.total_cost_usd
    if (LIMITS.has(result.subtype)) throw new LimitError(result.subtype, cost)
    if (result.subtype === 'error_max_structured_output_retries') {
      throw new InvalidOutputError('Sitzung lieferte kein gültiges strukturiertes Ergebnis.', cost)
    }
    if (result.subtype !== 'success') throw new Error(`Sitzung abgebrochen: ${result.subtype} (${cost.toFixed(2)} $)`)
    if (result.structured_output === undefined) throw new InvalidOutputError('Sitzung ohne strukturiertes Ergebnis.', cost)
    return { output: result.structured_output, costUsd: cost }
  }
}
