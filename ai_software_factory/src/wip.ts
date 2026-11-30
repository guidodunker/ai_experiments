import type { Issue } from './github/types.ts'
import { statusOf, type Status } from './lifecycle.ts'

/** Status, in denen ein Ticket den Produktcode verändert. Plan 3 ergänzt merged, deployed und qs. */
export const ACTIVE: readonly Status[] = ['implementierung', 'code-review']

export type Selection = { work: Issue[]; deferred: { issue: Issue; reason: string }[] }

/**
 * Höchstens ein Ticket ist in Arbeit, damit jedes gegen den gemergten Stand seines Vorgängers
 * entsteht. Ein ready-for-dev-Ticket startet nur, wenn keines aktiv ist, und dann nur das älteste.
 */
export function selectWork(issues: Issue[]): Selection {
  const sorted = [...issues].sort((a, b) => a.number - b.number)
  const active = sorted.filter((i) => {
    const status = statusOf(i.labels)
    return status !== undefined && ACTIVE.includes(status)
  })
  const ready = sorted.filter((i) => statusOf(i.labels) === 'ready-for-dev')
  const next = active.length === 0 ? ready[0] : undefined
  const reason =
    next === undefined ? `in Arbeit: ${active.map((i) => `#${i.number}`).join(', ')}` : `zuerst #${next.number}`
  return {
    work: sorted.filter((i) => statusOf(i.labels) !== 'ready-for-dev' || i === next),
    deferred: ready.filter((i) => i !== next).map((issue) => ({ issue, reason })),
  }
}
