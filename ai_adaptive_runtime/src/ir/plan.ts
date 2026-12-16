import { z } from 'zod';
import type { Step } from '../capabilities/types.ts';
import { ExecutionError } from '../errors.ts';

export const PlanSchema = z.strictObject({
  operation: z.string().min(1),
  implements: z.array(z.string()).default([]),
  steps: z.array(z.record(z.string(), z.unknown())).min(1),
});

export type Plan = z.infer<typeof PlanSchema>;

export const PlannerAnswerSchema = z.strictObject({ plan: PlanSchema });

export const ISSUE_TYPES = ['AMBIGUOUS_SPECIFICATION', 'CONTRADICTORY_SPECIFICATION', 'INCOMPLETE_SPECIFICATION'] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export const IssueSchema = z.strictObject({ type: z.enum(ISSUE_TYPES), reason: z.string().min(1) });
export type SpecIssue = z.infer<typeof IssueSchema>;

export const IssueAnswerSchema = z.strictObject({ issue: IssueSchema });

/** Antwort des Planers: ein Plan oder eine begründete Specification Issue. */
export const AnswerSchema = z.union([PlannerAnswerSchema, IssueAnswerSchema]);

export function stepParts(step: Step): [string, unknown] {
  const keys = Object.keys(step);
  if (keys.length !== 1) throw new ExecutionError(`Ein Schritt braucht genau einen Schlüssel, gefunden: ${keys.join(', ') || 'keiner'}`);
  const name = keys[0]!;
  return [name, step[name]];
}
