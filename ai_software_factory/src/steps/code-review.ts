import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import { countFactoryComments, withMarker } from '../github/markers.ts'
import type { MergeResult } from '../github/types.ts'
import type { RunRecord } from '../runlog.ts'
import { numbered } from '../text.ts'
import { branchOf, type Worktrees } from '../workspace/worktree.ts'
import { describeIssue, fence } from './context.ts'
import type { Outcome, StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/code-reviewer.md', import.meta.url), 'utf8')
const ROLE = 'code-reviewer'

export const MAX_CODE_REVIEW_ROUNDS = 3

const ReviewComment = z.object({
  file: z.string().min(1),
  line: z.number().int().positive().optional(),
  text: z.string().min(1),
})

export const CodeReviewerOutput = z
  .object({ verdict: z.enum(['approve', 'changes']), comments: z.array(ReviewComment) })
  .refine((o) => o.verdict !== 'changes' || o.comments.length > 0, { message: 'changes braucht comments' })

export type CodeReviewDeps = {
  session: RunSession
  worktrees: Worktrees
  base: string
  merge: (head: string, title: string) => Promise<MergeResult>
}

function render(comments: z.infer<typeof ReviewComment>[]): string {
  return numbered(comments.map((c) => `\`${c.file}${c.line === undefined ? '' : `:${c.line}`}\` ${c.text}`))
}

export function createCodeReviewStep(deps: CodeReviewDeps): StepHandler {
  return async (ctx) => {
    const { issue } = ctx
    const branch = branchOf(issue.number)
    const title = `#${issue.number} ${issue.title}`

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

    const requestChanges = (text: string, runs: RunRecord[]): Outcome => {
      const round = countFactoryComments(ctx.comments, 'changes', ROLE) + 1
      if (round >= MAX_CODE_REVIEW_ROUNDS) {
        return escalate(`Nach ${MAX_CODE_REVIEW_ROUNDS} Code-Review-Runden nicht abgenommen:\n\n${text}`, runs)
      }
      const comment = withMarker(
        { kind: 'changes', role: ROLE, run: ctx.runId },
        `Code-Review-Runde ${round} von ${MAX_CODE_REVIEW_ROUNDS}, Änderungen nötig:\n\n${text}`,
      )
      return {
        status: 'implementierung',
        comments: [comment],
        pr: { head: branch, base: deps.base, title, body: `Umsetzung von #${issue.number}.`, comments: [comment] },
        runs,
      }
    }

    const dir = await deps.worktrees.prepare(branch)
    const check = await deps.worktrees.check(dir)
    if (!check.ok) {
      return requestChanges(`Schritt \`${check.step}\` ist fehlgeschlagen:\n\n\`\`\`\n${check.output.trim()}\n\`\`\``, [])
    }

    const { output, run } = await runRole(deps.session, {
      role: ROLE,
      instructions: INSTRUCTIONS,
      cwd: dir,
      prompt: `${describeIssue(issue, ctx.comments)}\n\n${fence('DIFF', await deps.worktrees.diff(dir))}`,
      output: CodeReviewerOutput,
    })
    if (output.verdict === 'changes') return requestChanges(render(output.comments), [run])

    const merge = await deps.merge(branch, title)
    if (!merge.merged) return escalate(`Merge von \`${branch}\` nicht möglich: ${merge.message}`, [run])
    await deps.worktrees.remove(branch)

    const hints = output.comments.length > 0 ? `\n\nHinweise:\n${render(output.comments)}` : ''
    return {
      status: 'merged',
      comments: [
        withMarker(
          { kind: 'merged', role: ROLE, run: ctx.runId },
          `Code-Review bestanden, nach \`${deps.base}\` gemergt.${hints}`,
        ),
      ],
      runs: [run],
    }
  }
}
