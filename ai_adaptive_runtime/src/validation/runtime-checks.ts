import { evaluate, type EntityReader } from '../expr/evaluate.ts';
import type { Spec } from '../spec/types.ts';

export interface Actor {
  id: string;
  roles: string[];
}

export function isAllowed(spec: Spec, operation: string, actor: Actor): boolean {
  const policy = spec.policies[operation];
  return policy !== undefined && actor.roles.some((role) => policy.roles.includes(role));
}

export function violatedInvariants(spec: Spec, entities: EntityReader): string[] {
  const violated: string[] = [];
  for (const invariant of Object.values(spec.invariants)) {
    try {
      if (evaluate(invariant.expr, { vars: () => undefined, entities }) !== true) violated.push(invariant.name);
    } catch {
      // An invariant that cannot be evaluated counts as violated (fail closed).
      violated.push(invariant.name);
    }
  }
  return violated;
}
