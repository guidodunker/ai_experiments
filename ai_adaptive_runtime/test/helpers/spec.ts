import { readFileSync } from 'node:fs';
import { PlanSchema, type Plan } from '../../src/ir/plan.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';

export const SPEC_V1 = readFileSync(new URL('../../usecases/order-management/spec-v1.yaml', import.meta.url), 'utf8');
export const SPEC_V2 = readFileSync(new URL('../../usecases/order-management/spec-v2.yaml', import.meta.url), 'utf8');

export function planOf(operation: string): Plan {
  return PlanSchema.parse((fixtures[`plan:${operation}`] as { plan: unknown }).plan);
}
