import type { Comment, Issue } from '../github/types.ts'
import type { Status } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'

export type IssueContext = { issue: Issue; comments: Comment[]; status: Status; runId: string }

/**
 * Was der Tick nach GitHub schreibt: zuerst `comments` (fertig mit Marker), dann `body`,
 * zuletzt das Label zu `status`.
 */
export type Outcome = { status: Status; body?: string; comments: string[]; runs: RunRecord[] }

export type StepHandler = (ctx: IssueContext) => Promise<Outcome>
