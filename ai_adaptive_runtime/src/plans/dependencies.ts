import type { Plan } from '../ir/plan.ts';
import type { Spec } from '../spec/types.ts';

export interface PlanFootprint {
  reads: ReadonlySet<string>;
  writes: ReadonlySet<string>;
  entityRefs: ReadonlySet<string>;
}

/**
 * Element-ID → Hash aller Spezifikationselemente, von denen ein Plan abhängt. Regeln zählen auch dann,
 * wenn der Plan sie nicht deklariert, aber eine Entität aus ihrem appliesTo schreibt.
 */
export function computeDependencies(spec: Spec, plan: Plan, footprint: PlanFootprint): Record<string, string> {
  const touched = withEmbedded(spec, new Set([...footprint.reads, ...footprint.writes, ...footprint.entityRefs]));
  const written = withEmbedded(spec, new Set(footprint.writes));
  const ids = new Set<string>([`operation:${plan.operation}`, ...plan.implements]);
  for (const entity of touched) ids.add(`entity:${entity}`);
  for (const rule of Object.values(spec.rules)) {
    if (rule.appliesTo.some((entity) => written.has(entity))) ids.add(`rule:${rule.name}`);
  }
  for (const scenario of Object.values(spec.scenarios)) {
    if (scenario.when.operation === plan.operation) ids.add(`scenario:${scenario.name}`);
  }
  const result: Record<string, string> = {};
  for (const id of [...ids].sort()) result[id] = spec.hashes[id] ?? '';
  return result;
}

// Embedded entities are stored inside their owner, so touching the owner touches them too.
function withEmbedded(spec: Spec, entities: Set<string>): Set<string> {
  for (const name of entities) {
    for (const field of Object.values(spec.entities[name]?.fields ?? {})) {
      if (field.type.kind === 'list') entities.add(field.type.entity);
    }
  }
  return entities;
}
