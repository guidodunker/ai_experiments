import { z } from 'zod';
import { canonicalJson, toJson } from '../core/fingerprint.ts';
import type { EvaluatorFactory } from '../spi/types.ts';

const conditionSchema = z.object({
  path: z.string(),
  op: z.enum(['eq', 'ne', 'in', 'gt', 'gte', 'lt', 'lte']),
  value: z.unknown(),
});

const rulesSpecSchema = z.object({
  rules: z.array(
    z.object({
      match: z.enum(['all', 'any']).default('all'),
      if: z.array(conditionSchema).min(1),
      then: z.unknown(),
    }),
  ),
  default: z.unknown(),
});

type Condition = z.infer<typeof conditionSchema>;

export const rulesEvaluator: EvaluatorFactory = (spec) => {
  const parsed = rulesSpecSchema.safeParse(spec);
  if (!parsed.success) throw new Error(`rules-Evaluator ungültig: ${z.prettifyError(parsed.error)}`);
  const { rules, default: fallback } = parsed.data;
  return {
    material: toJson({ rules, default: fallback }),
    evaluator: {
      async evaluate(input) {
        const scope = { deps: input.deps, insights: input.insights };
        for (const rule of rules) {
          const results = rule.if.map((condition) => holds(condition, lookup(scope, condition.path)));
          if (rule.match === 'all' ? results.every(Boolean) : results.some(Boolean)) return { result: toJson(rule.then) };
        }
        return { result: toJson(fallback) };
      },
    },
  };
};

function lookup(scope: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((value, key) => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), scope);
}

function holds(condition: Condition, actual: unknown): boolean {
  const { op, value } = condition;
  switch (op) {
    case 'eq':
      return canonicalJson(actual) === canonicalJson(value);
    case 'ne':
      return canonicalJson(actual) !== canonicalJson(value);
    case 'in':
      return Array.isArray(value) && value.some((candidate) => canonicalJson(candidate) === canonicalJson(actual));
    case 'gt':
      return typeof actual === 'number' && typeof value === 'number' && actual > value;
    case 'gte':
      return typeof actual === 'number' && typeof value === 'number' && actual >= value;
    case 'lt':
      return typeof actual === 'number' && typeof value === 'number' && actual < value;
    case 'lte':
      return typeof actual === 'number' && typeof value === 'number' && actual <= value;
  }
}
