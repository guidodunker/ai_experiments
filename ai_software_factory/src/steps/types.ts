import type { Comment, Issue, NewPullRequest } from '../github/types.ts'
import type { Status } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'

export type IssueContext = { issue: Issue; comments: Comment[]; status: Status; runId: string }

/** Gibt es zu `head` keinen offenen PR, legt der Tick ihn an; danach kommentiert er ihn mit `comments`. */
export type PullRequestAction = NewPullRequest & { comments: string[] }

/**
 * Was der Tick nach GitHub schreibt: zuerst `comments` (fertig mit Marker), dann `body`,
 * dann die PR-Aktion, zuletzt das Label zu `status`.
 */
export type Outcome = { status: Status; body?: string; comments: string[]; runs: RunRecord[]; pr?: PullRequestAction }

export type StepHandler = (ctx: IssueContext) => Promise<Outcome>
