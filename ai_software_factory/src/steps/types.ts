import type { Comment, Issue, NewIssue, NewPullRequest } from '../github/types.ts'
import type { Status } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'

export type IssueContext = { issue: Issue; comments: Comment[]; status: Status; runId: string }

/** Gibt es zu `head` keinen offenen PR, legt der Tick ihn an; danach kommentiert er ihn mit `comments`. */
export type PullRequestAction = NewPullRequest & { comments: string[] }

/** Der Tick legt das Issue an und kommentiert es danach mit `comments`. */
export type NewIssueAction = NewIssue & { comments: string[] }

/**
 * Was der Tick nach GitHub schreibt: zuerst `comments` (fertig mit Marker), dann `body`,
 * die PR-Aktion und neue Issues, dann das Label zu `status`, mit `close` zuletzt das Schließen.
 */
export type Outcome = {
  status: Status
  body?: string
  comments: string[]
  runs: RunRecord[]
  pr?: PullRequestAction
  issues?: NewIssueAction[]
  close?: boolean
}

export type StepHandler = (ctx: IssueContext) => Promise<Outcome>
