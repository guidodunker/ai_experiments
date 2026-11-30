import type { Mode } from './policy.ts'

export type SessionRequest = {
  mode: Mode
  /** Die Sitzung arbeitet nur hier. */
  cwd: string
  /** Prompt der Rolle, wird an den System-Prompt von Claude Code angehängt */
  instructions: string
  /** Issue und Kontext */
  prompt: string
  /** JSON-Schema des Ergebnisses */
  schema: Record<string, unknown>
  maxTurns: number
  maxBudgetUsd: number
  /** Zusätzliche Umgebung der Sitzung und ihrer Kommandos, z. B. APP_URL für die QS */
  env?: Record<string, string>
}

export type SessionResult = { output: unknown; costUsd: number }

/** In Tests ein Fake, sonst `agentSdkSession`. */
export type RunSession = (request: SessionRequest) => Promise<SessionResult>
