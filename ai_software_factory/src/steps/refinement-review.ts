import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import { countFactoryComments, withMarker, type CommentKind } from '../github/markers.ts'
import { specOf } from '../issue.ts'
import type { Status } from '../lifecycle.ts'
import type { RunRecord } from '../runlog.ts'
import { numbered } from '../text.ts'
import { describeIssue, fence } from './context.ts'
import type { Outcome, StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/refinement-reviewer.md', import.meta.url), 'utf8')
const ROLE = 'refinement-reviewer'

export const MAX_REVIEW_ROUNDS = 3

export const ReviewerOutput = z
  .object({
    verdict: z.enum(['ready', 'revise', 'ask']),
    findings: z.array(z.string().min(1)),
    questions: z.array(z.string().min(1)),
  })
  .refine((o) => o.verdict !== 'revise' || o.findings.length > 0, { message: 'revise braucht findings' })
  .refine((o) => o.verdict !== 'ask' || o.questions.length > 0, { message: 'ask braucht questions' })

/** `productHead`: SHA von main beim Review, landet im ready-Marker */
export type RefinementReviewDeps = { session: RunSession; cwd: string; definitionOfReady: string; productHead: string }

export function createRefinementReviewStep(deps: RefinementReviewDeps): StepHandler {
  return async (ctx) => {
    const reply = (status: Status, kind: CommentKind, text: string, runs: RunRecord[]): Outcome => ({
      status,
      comments: [withMarker({ kind, role: ROLE, run: ctx.runId }, text)],
      runs,
    })

    if (specOf(ctx.issue.body) === undefined) {
      return reply('refinement', 'review', 'Keine Spezifikation in der Issue-Beschreibung gefunden. Zurück ins Refinement.', [])
    }

    const { output, run } = await runRole(deps.session, {
      role: ROLE,
      instructions: INSTRUCTIONS,
      cwd: deps.cwd,
      prompt: `${fence('DEFINITION_OF_READY', deps.definitionOfReady)}\n\n${describeIssue(ctx.issue, ctx.comments)}`,
      output: ReviewerOutput,
    })

    switch (output.verdict) {
      case 'ready': {
        const hints = output.findings.length > 0 ? `\n\nHinweise:\n${numbered(output.findings)}` : ''
        const marker = { kind: 'ready' as const, role: ROLE, run: ctx.runId, base: deps.productHead }
        return {
          status: 'ready-for-dev',
          comments: [withMarker(marker, `Definition of Ready erfüllt. Bereit für die Umsetzung.${hints}`)],
          runs: [run],
        }
      }
      case 'ask':
        return reply(
          'wartet-auf-antwort',
          'questions',
          `Rückfragen aus dem Review:\n\n${numbered(output.questions)}\n\nBitte als Kommentar antworten.`,
          [run],
        )
      case 'revise': {
        const round = countFactoryComments(ctx.comments, 'review', ROLE) + 1
        if (round >= MAX_REVIEW_ROUNDS) {
          return reply(
            'eskaliert',
            'escalated',
            `Nach ${MAX_REVIEW_ROUNDS} Review-Runden nicht bereit:\n\n${numbered(output.findings)}\n\n` +
              'Zum Fortsetzen ein anderes Status-Label setzen.',
            [run],
          )
        }
        return reply(
          'refinement',
          'review',
          `Review-Runde ${round} von ${MAX_REVIEW_ROUNDS}, nicht bereit:\n\n${numbered(output.findings)}`,
          [run],
        )
      }
    }
  }
}
