import { randomUUID } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { InvalidOutputError, LimitError } from './agents/errors.ts'
import { lastFactoryMarker, withMarker } from './github/markers.ts'
import type { GitHubApi, Issue } from './github/types.ts'
import { assertTransition, statusLabel, statusOf, withStatus, type Status } from './lifecycle.ts'
import { appendRuns, type RunRecord } from './runlog.ts'
import type { IssueContext, Outcome, StepHandler } from './steps/types.ts'
import { selectWork } from './wip.ts'

export type TickDeps = {
  api: GitHubApi
  handlers: Partial<Record<Status, StepHandler>>
  lockPath: string
  runLogPath: string
  tickBudgetUsd: number
  log: (message: string) => void
  newRunId?: () => string
  now?: () => Date
}

export type TickSummary = { advanced: number; failed: number; spentUsd: number }

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function lock(path: string): Promise<void> {
  try {
    await writeFile(path, `${process.pid}\n`, { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`${path} existiert. Läuft schon ein Tick? Sonst die Datei löschen.`)
    }
    throw error
  }
}

function escalate(ctx: IssueContext, run: RunRecord, reason: string): Outcome {
  const text = `${reason}\n\nZum Fortsetzen ein anderes Status-Label setzen.`
  return {
    status: 'eskaliert',
    comments: [withMarker({ kind: 'escalated', role: 'fabrik', run: ctx.runId }, text)],
    runs: [run],
  }
}

/** Übersetzt Limit- und Ausgabefehler in ein Ergebnis; alles andere wirft weiter. */
async function handle(handler: StepHandler, ctx: IssueContext): Promise<Outcome> {
  try {
    return await handler(ctx)
  } catch (error) {
    if (error instanceof LimitError) {
      const run = { role: error.role || 'fabrik', costUsd: error.costUsd, durationMs: 0, result: `limit:${error.reason}` }
      if (lastFactoryMarker(ctx.comments)?.kind === 'abort') {
        return escalate(ctx, run, `Zweimal in Folge abgebrochen: ${error.reason}.`)
      }
      const text = `abgebrochen: ${error.reason}. Der nächste Tick versucht es erneut.`
      return {
        status: ctx.status,
        comments: [withMarker({ kind: 'abort', role: 'fabrik', run: ctx.runId }, text)],
        runs: [run],
      }
    }
    if (error instanceof InvalidOutputError) {
      const run = { role: error.role || 'fabrik', costUsd: error.costUsd, durationMs: 0, result: 'invalid-output' }
      return escalate(ctx, run, error.message)
    }
    throw error
  }
}

/**
 * Das Status-Label kommt nach allen Inhalten: Bricht der Tick vorher ab, steht das Issue noch im
 * alten Status, und der nächste Tick wiederholt den Schritt. Liefert die Nummern neuer Issues.
 */
async function write(api: GitHubApi, issue: Issue, from: Status, outcome: Outcome): Promise<number[]> {
  for (const body of outcome.comments) await api.addComment(issue.number, body)
  if (outcome.body !== undefined && outcome.body !== issue.body) await api.updateBody(issue.number, outcome.body)
  if (outcome.pr !== undefined) {
    const { comments, ...wanted } = outcome.pr
    const pr = (await api.findPullRequest(wanted.head)) ?? (await api.createPullRequest(wanted))
    for (const body of comments) await api.addComment(pr.number, body)
  }
  const created: number[] = []
  for (const { comments, ...wanted } of outcome.issues ?? []) {
    await api.ensureLabels(wanted.labels)
    const number = await api.createIssue(wanted)
    for (const body of comments) await api.addComment(number, body)
    created.push(number)
  }
  if (outcome.status !== from) {
    await api.ensureLabels([statusLabel(outcome.status)])
    await api.setLabels(issue.number, withStatus(issue.labels, outcome.status))
  }
  if (outcome.close === true) await api.closeIssue(issue.number)
  return created
}

export async function runTick(deps: TickDeps): Promise<TickSummary> {
  await lock(deps.lockPath)
  try {
    return await tickIssues(deps)
  } finally {
    await rm(deps.lockPath, { force: true })
  }
}

async function tickIssues(deps: TickDeps): Promise<TickSummary> {
  const newRunId = deps.newRunId ?? randomUUID
  const now = deps.now ?? (() => new Date())
  const summary: TickSummary = { advanced: 0, failed: 0, spentUsd: 0 }
  const { work, deferred } = selectWork(await deps.api.listOpenIssues())
  for (const { issue, reason } of deferred) deps.log(`#${issue.number}: ready-for-dev, wartet (${reason}).`)

  for (const issue of work) {
    const name = `#${issue.number}`
    if (summary.spentUsd >= deps.tickBudgetUsd) {
      deps.log(`Tick-Budget von ${deps.tickBudgetUsd} $ erreicht, übrige Issues im nächsten Tick.`)
      break
    }
    const status = statusOf(issue.labels)
    if (status === undefined) {
      deps.log(`${name}: Status-Labels unklar (${issue.labels.join(', ')}), übersprungen.`)
      continue
    }
    const handler = deps.handlers[status]
    if (handler === undefined) {
      deps.log(`${name}: ${status}, kein Schritt.`)
      continue
    }

    const runId = newRunId()
    let outcome: Outcome
    try {
      const comments = await deps.api.listComments(issue.number)
      outcome = await handle(handler, { issue, comments, status, runId })
    } catch (error) {
      deps.log(`${name} ${status} gescheitert: ${message(error)}`)
      summary.failed++
      continue
    }

    const cost = outcome.runs.reduce((sum, run) => sum + run.costUsd, 0)
    summary.spentUsd += cost
    assertTransition(status, outcome.status)
    const entries = outcome.runs.map((run) => ({ ...run, time: now().toISOString(), runId, issue: issue.number, status }))
    await appendRuns(deps.runLogPath, entries)

    let created: number[]
    try {
      created = await write(deps.api, issue, status, outcome)
    } catch (error) {
      deps.log(`${name} ${status} → ${outcome.status}: nicht gespeichert: ${message(error)}`)
      summary.failed++
      continue
    }
    if (outcome.status !== status) summary.advanced++
    const spent = cost > 0 ? ` (${cost.toFixed(2)} $)` : ''
    const extra = created.length > 0 ? `, neue Issues: ${created.map((n) => `#${n}`).join(', ')}` : ''
    deps.log(`${name} ${status} → ${outcome.status}${spent}${extra}`)
  }
  return summary
}
