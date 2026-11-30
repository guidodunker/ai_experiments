import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { runRole } from '../agents/role.ts'
import type { RunSession } from '../agents/types.ts'
import { withMarker } from '../github/markers.ts'
import { renderSpec, withSpec } from '../issue.ts'
import { numbered } from '../text.ts'
import { describeIssue } from './context.ts'
import type { StepHandler } from './types.ts'

const INSTRUCTIONS = readFileSync(new URL('../agents/prompts/refiner.md', import.meta.url), 'utf8')

export const RefinerOutput = z.object({
  description: z.string().min(1),
  acceptanceCriteria: z.array(z.string().min(1)).min(1),
  questions: z.array(z.string().min(1)),
})

export type RefinementDeps = { session: RunSession; cwd: string }

/** Für `neu` und `refinement`. */
export function createRefinementStep(deps: RefinementDeps): StepHandler {
  return async (ctx) => {
    const { output, run } = await runRole(deps.session, {
      role: 'refiner',
      instructions: INSTRUCTIONS,
      cwd: deps.cwd,
      prompt: describeIssue(ctx.issue, ctx.comments),
      output: RefinerOutput,
    })
    const body = withSpec(ctx.issue.body, renderSpec(output.description, output.acceptanceCriteria))
    if (output.questions.length > 0) {
      const text = `Rückfragen zur Anforderung:\n\n${numbered(output.questions)}\n\nBitte als Kommentar antworten.`
      return {
        status: 'wartet-auf-antwort',
        body,
        comments: [withMarker({ kind: 'questions', role: 'refiner', run: ctx.runId }, text)],
        runs: [run],
      }
    }
    return {
      status: 'refinement-review',
      body,
      comments: [
        withMarker(
          { kind: 'spec', role: 'refiner', run: ctx.runId },
          'Spezifikation in der Issue-Beschreibung aktualisiert. Geht ins Review.',
        ),
      ],
      runs: [run],
    }
  }
}
