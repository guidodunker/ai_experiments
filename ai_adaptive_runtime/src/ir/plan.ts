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

export function stepParts(step: Step): [string, unknown] {
  const keys = Object.keys(step);
  if (keys.length !== 1) throw new ExecutionError(`Ein Schritt braucht genau einen Schlüssel, gefunden: ${keys.join(', ') || 'keiner'}`);
  const name = keys[0]!;
  return [name, step[name]];
}
