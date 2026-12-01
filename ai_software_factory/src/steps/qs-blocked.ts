import { withMarker } from '../github/markers.ts'
import type { Issue } from '../github/types.ts'
import { BUG_LABEL, blockedIssueOf } from '../issue.ts'
import type { StepHandler } from './types.ts'

export type QsBlockedDeps = { openIssues: () => Promise<Issue[]> }

/** Für `qs-blockiert`: Ist kein Bug-Issue mehr offen, das dieses Ticket blockiert, prüft die QS erneut. */
export function createQsBlockedStep(deps: QsBlockedDeps): StepHandler {
  return async (ctx) => {
    const blockers = (await deps.openIssues()).filter(
      (i) => i.labels.includes(BUG_LABEL) && blockedIssueOf(i.body) === ctx.issue.number,
    )
    if (blockers.length > 0) return { status: 'qs-blockiert', comments: [], runs: [] }
    const text = 'Alle Bug-Issues zu diesem Ticket sind geschlossen. Die QS prüft erneut.'
    return { status: 'qs', comments: [withMarker({ kind: 'unblocked', role: 'fabrik', run: ctx.runId }, text)], runs: [] }
  }
}
