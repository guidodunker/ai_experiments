import { appendFile } from 'node:fs/promises'
import type { Status } from './lifecycle.ts'

/** Ein Agentenlauf aus Sicht des Handlers */
export type RunRecord = { role: string; costUsd: number; durationMs: number; result: string }

export type RunLogEntry = RunRecord & { time: string; runId: string; issue: number; status: Status }

export async function appendRuns(path: string, entries: RunLogEntry[]): Promise<void> {
  if (entries.length === 0) return
  await appendFile(path, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''), 'utf8')
}
