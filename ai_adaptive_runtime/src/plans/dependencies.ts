import type { Plan } from '../ir/plan.ts';
import type { Spec } from '../spec/types.ts';

export interface PlanFootprint {
  reads: ReadonlySet<string>;
  writes: ReadonlySet<string>;
  entityRefs: ReadonlySet<string>;
  searches?: ReadonlySet<string>;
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
  for (const entity of footprint.searches ?? []) ids.add(`search:${entity}`);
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


/** Eine Specification Issue hängt an ihrer Operation und an den Regeln, die der Text der Operation namentlich nennt. */
export function issueDependencies(spec: Spec, operation: string): Record<string, string> {
  const def = spec.operations[operation];
  const text = def ? [...def.require, ...def.effect, def.returns ?? ''].join('\n') : '';
  const ids = [`operation:${operation}`];
  for (const rule of Object.keys(spec.rules)) if (new RegExp(`\\b${rule}\\b`).test(text)) ids.push(`rule:${rule}`);
  const result: Record<string, string> = {};
  for (const id of ids.sort()) result[id] = spec.hashes[id] ?? '';
  return result;
}
