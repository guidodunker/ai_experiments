import { isTrusted, markerOf } from '../github/markers.ts'
import type { StepHandler } from './types.ts'

/** Kein Agent: prüft nur, ob der Mensch nach der letzten Rückfrage geantwortet hat. */
export const waitingStep: StepHandler = async (ctx) => {
  const lastQuestion = ctx.comments.findLastIndex((c) => isTrusted(c) && markerOf(c.body)?.kind === 'questions')
  const answered = ctx.comments
    .slice(lastQuestion + 1)
    .some((c) => isTrusted(c) && markerOf(c.body) === undefined)
  return { status: answered ? 'refinement' : ctx.status, comments: [], runs: [] }
}
