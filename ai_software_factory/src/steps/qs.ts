import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import type { Deployer } from '../deploy/deployer.ts'
import { countFactoryComments, withMarker } from '../github/markers.ts'
import type { Issue, MergeResult, NewPullRequest } from '../github/types.ts'
import { BUG_LABEL, renderSpec, requestOf, withSpec } from '../issue.ts'
import { statusLabel } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'
import { numbered } from '../text.ts'
import type { E2e } from '../workspace/e2e.ts'
import { qsBranchOf, type Worktrees } from '../workspace/worktree.ts'
import { describeIssue, fence } from './context.ts'
import { redeploy } from './deploy.ts'
import type { NewIssueAction, Outcome, StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/qs.md', import.meta.url), 'utf8')
const ROLE = 'qs'

export const MAX_QS_ROUNDS = 3

const Failure = z.object({
  title: z.string().min(1),
  test: z.string().min(1),
  description: z.string().min(1),
  expected: z.string().min(1),
  classification: z.enum(['bug', 'unclear', 'regression', 'flaky']),
  relatedIssue: z.number().int().positive().optional(),
})
type Failure = z.infer<typeof Failure>

export const QsOutput = z
  .object({ passed: z.boolean(), summary: z.string().min(1), failures: z.array(Failure) })
  .refine((o) => o.passed || o.failures.length > 0, { message: 'passed=false braucht failures' })

export type QsDeps = {
  session: RunSession
  worktrees: Worktrees
  e2e: E2e
  deployer: Deployer
  base: string
  /** SHA von main zu Beginn des Ticks, für den ready-Marker der Bug-Issues */
  productHead: string
  /** PR des QS-Branches anlegen oder wiederverwenden und mergen, ohne Code-Review */
  publish: (pr: NewPullRequest) => Promise<MergeResult>
  openIssues: () => Promise<Issue[]>
}

/** Damit die QS einen bekannten Befund nicht ein zweites Mal als Bug-Issue meldet */
function knownBugs(issues: Issue[]): string {
  const bugs = issues.filter((i) => i.labels.includes(BUG_LABEL))
  if (bugs.length === 0) return ''
  const lines = bugs.map((i) => `#${i.number} ${i.title}\n${requestOf(i.body)}`)
  return `\n\n${fence('OFFENE BUG-ISSUES', lines.join('\n\n'))}`
}

function block(text: string): string {
  return `\`\`\`\n${text.trim()}\n\`\`\``
}

function render(failures: Failure[]): string {
  return numbered(failures.map((f) => `**${f.title}** (${f.classification}), \`${f.test}\`: ${f.description}`))
}

function origin(f: Failure): string[] {
  const from = f.relatedIssue === undefined ? '' : ` aus #${f.relatedIssue}`
  if (f.classification === 'flaky') return [`Instabiler E2E-Test${from}`]
  if (f.classification === 'regression' && from !== '') return [`Regression${from}`]
  return []
}

/**
 * Nur `unclear` braucht das Refinement; alle anderen bringen ihre Spezifikation mit.
 * Ohne `blocks` hält das Bug-Issue das Ticket nicht auf, etwa ein instabiler Test bei grünem Lauf.
 */
function bugIssue(
  parent: number,
  f: Failure,
  link: { blocks: boolean; basis?: string },
  head: string,
  runId: string,
): NewIssueAction {
  const request = [
    link.blocks ? `blockiert #${parent}` : `Gefunden in der QS von #${parent}`,
    ...(link.basis === undefined ? [] : [`Basis: \`${link.basis}\``]),
    ...origin(f),
    '',
    `Fehlschlagender E2E-Test: \`${f.test}\``,
  ].join('\n')
  const ready = f.classification !== 'unclear'
  const marker = withMarker(
    { kind: 'ready', role: ROLE, run: runId, base: head },
    'Von der QS angelegt und spezifiziert, bereit zur Umsetzung.',
  )
  return {
    title: `Bug: ${f.title}`,
    body: withSpec(request, renderSpec(f.description, [f.expected])),
    labels: [BUG_LABEL, statusLabel(ready ? 'ready-for-dev' : 'refinement')],
    comments: ready ? [marker] : [],
  }
}

export function createQsStep(deps: QsDeps): StepHandler {
  return async (ctx) => {
    const { issue } = ctx
    const branch = qsBranchOf(issue.number)
    const escalate = (reason: string, runs: RunRecord[]): Outcome => ({
      status: 'eskaliert',
      comments: [
        withMarker(
          { kind: 'escalated', role: ROLE, run: ctx.runId },
          `${reason}\n\nZum Fortsetzen ein anderes Status-Label setzen.`,
        ),
      ],
      runs,
    })

    if (!(await deps.deployer.ensureRunning())) return redeploy(deps.deployer, ctx.runId)

    // Jede Runde beginnt bei main: Tests einer roten Runde kamen mit den Bugfixes dorthin.
    await deps.worktrees.remove(branch)
    const dir = await deps.worktrees.prepare(branch)
    const setup = await deps.e2e.prepare(dir)
    if (!setup.ok) return escalate(`QS-Umgebung nicht bereit, Schritt \`${setup.step}\`:\n\n${block(setup.output)}`, [])

    const url = deps.deployer.url
    const { output, run } = await runRole(deps.session, {
      role: ROLE,
      instructions: INSTRUCTIONS,
      cwd: dir,
      prompt:
        `Ticket #${issue.number}\n\n${describeIssue(issue, ctx.comments)}` +
        `${knownBugs(await deps.openIssues())}\n\nDie App läuft unter ${url}.`,
      output: QsOutput,
      env: { APP_URL: url },
    })

    const result = await deps.e2e.run(dir, url)
    await deps.worktrees.commitAll(dir, `QS #${issue.number}: E2E-Tests`)
    const ahead = await deps.worktrees.commitsAhead(dir)
    if (ahead > 0) await deps.worktrees.push(dir, branch)
    const pr = {
      head: branch,
      base: deps.base,
      title: `QS #${issue.number}: E2E-Tests`,
      body: `E2E-Tests zu #${issue.number}.\n\n${output.summary}`,
    }

    if (result.ok) {
      if (ahead > 0) {
        const merge = await deps.publish(pr)
        if (!merge.merged) return escalate(`Merge von \`${branch}\` nicht möglich: ${merge.message}`, [run])
      }
      await deps.worktrees.remove(branch)
      const findings =
        output.failures.length === 0 ? '' : `\n\nBefunde ohne Einfluss auf dieses Ticket:\n${render(output.failures)}`
      const issues = output.failures.map((f) => bugIssue(issue.number, f, { blocks: false }, deps.productHead, ctx.runId))
      return {
        status: 'erledigt',
        close: true,
        comments: [
          withMarker({ kind: 'qs-passed', role: ROLE, run: ctx.runId }, `QS bestanden.\n\n${output.summary}${findings}`),
        ],
        ...(issues.length === 0 ? {} : { issues }),
        runs: [run],
      }
    }

    const round =
      countFactoryComments(ctx.comments, 'qs-failed', ROLE) + countFactoryComments(ctx.comments, 'qs-retry', ROLE) + 1
    if (output.failures.length === 0) {
      const reason = `Die QS meldete grün, der Lauf der Fabrik ist rot:\n\n${block(result.output)}`
      if (round >= MAX_QS_ROUNDS) return escalate(`Nach ${MAX_QS_ROUNDS} QS-Runden nicht abgenommen. ${reason}`, [run])
      // Meist ein instabiler Test; die nächste Runde sieht diese Ausgabe im Verlauf und stuft ein.
      const text = `QS-Runde ${round} von ${MAX_QS_ROUNDS}: ${reason}\n\nDie nächste QS-Runde prüft die Ursache.`
      return { status: 'qs', comments: [withMarker({ kind: 'qs-retry', role: ROLE, run: ctx.runId }, text)], runs: [run] }
    }
    if (round >= MAX_QS_ROUNDS) {
      return escalate(`Nach ${MAX_QS_ROUNDS} QS-Runden nicht abgenommen:\n\n${render(output.failures)}`, [run])
    }

    const basis = ahead > 0 ? branch : undefined
    const text =
      `QS-Runde ${round} von ${MAX_QS_ROUNDS}: ${output.failures.length} Befund(e). ` +
      `Das Ticket wartet auf die Bug-Issues.\n\n${render(output.failures)}\n\n${block(result.output)}`
    return {
      status: 'qs-blockiert',
      comments: [withMarker({ kind: 'qs-failed', role: ROLE, run: ctx.runId }, text)],
      ...(basis === undefined ? {} : { pr: { ...pr, comments: [] } }),
      issues: output.failures.map((f) =>
        bugIssue(issue.number, f, { blocks: true, ...(basis === undefined ? {} : { basis }) }, deps.productHead, ctx.runId),
      ),
      runs: [run],
    }
  }
}

/** Für `erledigt`: Brach der Tick zwischen Status-Label und Schließen ab, ist das Issue noch offen. */
export const closeDoneStep: StepHandler = async () => ({ status: 'erledigt', comments: [], runs: [], close: true })
