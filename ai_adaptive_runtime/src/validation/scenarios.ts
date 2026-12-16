import type { CapabilityRegistry } from '../capabilities/registry.ts';
import { describeOutcome, executePlan, precheck, type Outcome } from '../engine/execute.ts';
import { ExecutionError } from '../errors.ts';
import { evaluate } from '../expr/evaluate.ts';
import { parseExpr } from '../expr/parser.ts';
import type { Plan } from '../ir/plan.ts';
import type { Json } from '../json.ts';
import type { ScenarioDef, Spec } from '../spec/types.ts';
import { openDatabase } from '../state/db.ts';
import { EntityStore } from '../state/entities.ts';

export interface ScenarioReport {
  name: string;
  passed: boolean;
  detail: string;
}

export function runScenarios(spec: Spec, operation: string, plan: Plan, registry: CapabilityRegistry): ScenarioReport[] {
  return Object.values(spec.scenarios)
    .filter((scenario) => scenario.when.operation === operation)
    .map((scenario) => runScenario(spec, scenario, plan, registry));
}

export function seedEntities(entities: EntityStore, data: Record<string, Record<string, Json>[]>): void {
  for (const [type, rows] of Object.entries(data)) {
    for (const row of rows) {
      const { id, ...fields } = row;
      if (typeof id !== 'string') throw new ExecutionError(`${type}: Datensatz ohne id`);
      entities.create(type, id, fields);
    }
  }
}

function runScenario(spec: Spec, scenario: ScenarioDef, plan: Plan, registry: CapabilityRegistry): ScenarioReport {
  const db = openDatabase(':memory:');
  try {
    const entities = new EntityStore(db, spec.application, spec);
    try {
      seedEntities(entities, scenario.given);
    } catch (error) {
      return { name: scenario.name, passed: false, detail: `given: ${(error as Error).message}` };
    }
    const before = entities.snapshot();
    const actor = { id: `scenario:${scenario.name}`, roles: [scenario.when.as] };
    const pre = precheck(spec, scenario.when.operation, scenario.when.input, actor);
    const outcome: Outcome = pre.ok ? executePlan(db, spec, plan, pre.input, registry, `scenario:${scenario.name}`) : pre.outcome;

    const problems: string[] = [];
    const expected = scenario.then;
    if (expected.rejected) {
      if (outcome.status !== 'REJECTED') problems.push(`erwartet REJECTED, erhalten ${describeOutcome(outcome)}`);
      else if (expected.error !== undefined && outcome.error !== expected.error) problems.push(`erwartet Fehlercode ${expected.error}, erhalten ${outcome.error}`);
    } else if (outcome.status !== 'SUCCESS') {
      problems.push(`erwartet SUCCESS, erhalten ${describeOutcome(outcome)}`);
    }
    if (expected.unchanged && entities.snapshot() !== before) problems.push('Daten wurden verändert');
    for (const source of expected.expect) {
      try {
        const holds = evaluate(parseExpr(source), { vars: (name) => (name === 'result' ? (outcome.value ?? null) : undefined), entities });
        if (holds !== true) problems.push(`nicht erfüllt: ${source}`);
      } catch (error) {
        problems.push(`${source}: ${(error as Error).message}`);
      }
    }
    return { name: scenario.name, passed: problems.length === 0, detail: problems.length === 0 ? 'ok' : problems.join('; ') };
  } finally {
    db.close();
  }
}
