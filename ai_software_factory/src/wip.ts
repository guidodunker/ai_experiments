import type { Issue } from './github/types.ts'
import { BUG_LABEL, blockedIssueOf } from './issue.ts'
import { statusOf, type Status } from './lifecycle.ts'

/** Status, in denen ein Ticket den Produktcode oder die laufende App beansprucht */
export const ACTIVE: readonly Status[] = ['implementierung', 'code-review', 'merged', 'deployed', 'qs']

export type Selection = { work: Issue[]; deferred: { issue: Issue; reason: string }[] }

const isBug = (issue: Issue) => issue.labels.includes(BUG_LABEL)

/**
 * Höchstens ein Ticket ist in Arbeit, damit jedes gegen den gemergten und abgenommenen Stand
 * seines Vorgängers entsteht. Ein ready-for-dev-Ticket startet nur, wenn keines aktiv ist:
 * Bug-Issues zuerst, weil ein Ticket in qs-blockiert auf sie wartet, sonst das älteste.
 * qs-blockiert ist aktiv, sobald kein offenes Bug-Issue es mehr blockiert: Im selben Tick geht es
 * zurück in die QS, und kein anderes Ticket darf dazwischen starten.
 */
export function selectWork(issues: Issue[]): Selection {
  const sorted = [...issues].sort((a, b) => a.number - b.number)
  const blocked = (issue: Issue) => sorted.some((b) => isBug(b) && blockedIssueOf(b.body) === issue.number)
  const active = sorted.filter((i) => {
    const status = statusOf(i.labels)
    if (status === 'qs-blockiert') return !blocked(i)
    return status !== undefined && ACTIVE.includes(status)
  })
  const ready = sorted
    .filter((i) => statusOf(i.labels) === 'ready-for-dev')
    .sort((a, b) => Number(isBug(b)) - Number(isBug(a)))
  const next = active.length === 0 ? ready[0] : undefined
  const reason =
    next === undefined ? `in Arbeit: ${active.map((i) => `#${i.number}`).join(', ')}` : `zuerst #${next.number}`
  return {
    work: sorted.filter((i) => statusOf(i.labels) !== 'ready-for-dev' || i === next),
    deferred: ready.filter((i) => i !== next).map((issue) => ({ issue, reason })),
  }
}
