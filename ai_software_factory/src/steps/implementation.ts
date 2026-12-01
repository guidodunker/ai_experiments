import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import { countFactoryComments, lastMarker, withMarker } from '../github/markers.ts'
import type { Comment } from '../github/types.ts'
import { basisOf } from '../issue.ts'
import type { RunRecord } from '../runlog.ts'
import { branchOf, type Worktrees } from '../workspace/worktree.ts'
import { describeIssue } from './context.ts'
import type { Outcome, StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/implementer.md', import.meta.url), 'utf8')
const ROLE = 'implementer'

export const MAX_IMPLEMENTATION_ROUNDS = 3

export const ImplementerOutput = z.object({
  summary: z.string().min(1),
  testsRun: z.array(z.string().min(1)),
})

/** `productHead`: SHA von main zu Beginn des Ticks */
export type ImplementationDeps = { session: RunSession; worktrees: Worktrees; base: string; productHead: string }

/** Für `ready-for-dev` und `implementierung`. */
export function createImplementationStep(deps: ImplementationDeps): StepHandler {
  return async (ctx) => {
    const { issue } = ctx
    if (ctx.status === 'ready-for-dev') {
      const ready = lastMarker(ctx.comments, 'ready')
      // Bug-Issues der QS hängen an einem konkreten fehlschlagenden Test, nicht am Stand der Spezifikation.
      if (ready?.role !== 'qs' && ready?.base !== deps.productHead) {
        const text =
          `Das Produkt hat sich seit dem Review geändert (Stand ${ready?.base ?? 'unbekannt'}, ` +
          `jetzt ${deps.productHead}). Die Spezifikation wird gegen den aktuellen Stand geprüft.`
        return {
          status: 'refinement-review',
          comments: [withMarker({ kind: 'recheck', role: 'fabrik', run: ctx.runId }, text)],
          runs: [],
        }
      }
    }

    const branch = branchOf(issue.number)
    const dir = await deps.worktrees.prepare(branch, basisOf(issue.body))
    const { output, run } = await runRole(deps.session, {
      role: ROLE,
      instructions: INSTRUCTIONS,
      cwd: dir,
      prompt: describeIssue(issue, ctx.comments),
      output: ImplementerOutput,
    })

    const check = await deps.worktrees.check(dir)
    if (!check.ok) {
      const reason = `Schritt \`${check.step}\` ist fehlgeschlagen:\n\n\`\`\`\n${check.output.trim()}\n\`\`\``
      return failed(ctx.comments, ctx.runId, run, reason)
    }
    await deps.worktrees.commitAll(dir, `#${issue.number}: ${issue.title}`)
    if ((await deps.worktrees.commitsAhead(dir)) === 0) {
      return failed(ctx.comments, ctx.runId, run, 'Keine Änderung gegenüber dem Produkt.')
    }
    await deps.worktrees.push(dir, branch)

    const tests = output.testsRun.length > 0 ? `\n\nPrüfungen:\n${output.testsRun.map((t) => `- ${t}`).join('\n')}` : ''
    const text = `Umgesetzt auf \`${branch}\`. Geht ins Code-Review.\n\n${output.summary}${tests}`
    return {
      status: 'code-review',
      comments: [withMarker({ kind: 'implemented', role: ROLE, run: ctx.runId }, text)],
      pr: {
        head: branch,
        base: deps.base,
        title: `#${issue.number} ${issue.title}`,
        body: `Umsetzung von #${issue.number}.\n\n${output.summary}`,
        comments: [],
      },
      runs: [run],
    }
  }
}

function failed(comments: Comment[], runId: string, run: RunRecord, reason: string): Outcome {
  const round = countFactoryComments(comments, 'failed', ROLE) + 1
  if (round >= MAX_IMPLEMENTATION_ROUNDS) {
    const text =
      `Nach ${MAX_IMPLEMENTATION_ROUNDS} Implementierungsrunden nicht grün:\n\n${reason}\n\n` +
      'Zum Fortsetzen ein anderes Status-Label setzen.'
    return { status: 'eskaliert', comments: [withMarker({ kind: 'escalated', role: ROLE, run: runId }, text)], runs: [run] }
  }
  const text = `Implementierungsrunde ${round} von ${MAX_IMPLEMENTATION_ROUNDS} nicht grün:\n\n${reason}`
  return { status: 'implementierung', comments: [withMarker({ kind: 'failed', role: ROLE, run: runId }, text)], runs: [run] }
}
