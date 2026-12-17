import { z } from 'zod';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { Step } from '../capabilities/types.ts';
import { freeIdentifiers, inputFields, type Expr } from '../expr/ast.ts';
import { parseExpr } from '../expr/parser.ts';
import type { Plan } from '../ir/plan.ts';
import type { Spec } from '../spec/types.ts';

export interface StructureResult {
  errors: string[];
  reads: Set<string>;
  writes: Set<string>;
  /** Entitäten, die Ausdrücke direkt über ihren Namen ansprechen (`Item['x']`, `count(Item)`). */
  entityRefs: Set<string>;
  searches: Set<string>;
}

export function validateStructure(plan: Plan, spec: Spec, operationName: string, registry: CapabilityRegistry): StructureResult {
  const result: StructureResult = { errors: [], reads: new Set(), writes: new Set(), entityRefs: new Set(), searches: new Set() };
  const { errors } = result;
  const operation = spec.operations[operationName];
  if (!operation) {
    errors.push(`Operation ${operationName} unbekannt`);
    return result;
  }
  if (plan.operation !== operationName) errors.push(`Plan gehört zu ${plan.operation}, erwartet ${operationName}`);
  for (const rule of plan.implements) {
    if (!rule.startsWith('rule:') || !spec.rules[rule.slice('rule:'.length)]) errors.push(`implements: Regel ${rule} unbekannt`);
  }

  const checkExpression = (source: string, where: string, visible: ReadonlySet<string>): void => {
    let expr: Expr;
    try {
      expr = parseExpr(source);
    } catch (error) {
      errors.push(`${where}: ${(error as Error).message}`);
      return;
    }
    for (const name of freeIdentifiers(expr)) {
      if (name === 'input' || visible.has(name)) continue;
      const entity = spec.entities[name];
      if (entity && !entity.embedded) {
        result.entityRefs.add(name);
        continue;
      }
      errors.push(`${where}: Name ${name} ist nicht gebunden`);
    }
    for (const field of inputFields(expr)) {
      if (!(field in operation.input)) errors.push(`${where}: input.${field} ist nicht deklariert`);
    }
  };

  const visit = (steps: Step[], path: string, inherited: ReadonlySet<string>): void => {
    const visible = new Set(inherited);
    steps.forEach((step, index) => {
      const at = `${path}[${index}]`;
      const keys = Object.keys(step);
      if (keys.length !== 1) {
        errors.push(`${at}: ein Schritt braucht genau einen Schlüssel, gefunden: ${keys.join(', ') || 'keiner'}`);
        return;
      }
      const name = keys[0]!;
      const capability = registry.get(name);
      if (!capability) {
        errors.push(`${at}: unbekannte Capability ${name}`);
        return;
      }
      const parsed = capability.args.safeParse(step[name]);
      if (!parsed.success) {
        errors.push(`${at} ${name}: ${z.prettifyError(parsed.error)}`);
        return;
      }
      const where = `${at} ${name}`;
      const info = capability.analyze(parsed.data);
      for (const message of capability.check?.(parsed.data, spec, operation) ?? []) errors.push(`${where}: ${message}`);
      for (const source of info.expressions) checkExpression(source, where, visible);
      for (const entity of info.reads) result.reads.add(entity);
      for (const entity of info.writes) result.writes.add(entity);
      for (const entity of info.searches ?? []) result.searches.add(entity);
      if (info.assigns !== undefined && !visible.has(info.assigns)) errors.push(`${where}: ${info.assigns} ist nicht gebunden`);
      if (info.binds !== undefined) {
        if (visible.has(info.binds)) errors.push(`${where}: ${info.binds} ist bereits gebunden`);
        visible.add(info.binds);
      }
      if (info.nested) {
        if (visible.has(info.nested.binds)) errors.push(`${where}: ${info.nested.binds} ist bereits gebunden`);
        visit(info.nested.steps, `${at}.${name}.steps`, new Set([...visible, info.nested.binds]));
      }
    });
  };

  visit(plan.steps, '', new Set());
  return result;
}
