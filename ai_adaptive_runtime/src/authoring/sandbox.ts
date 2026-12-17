import type { Plan, SpecIssue } from '../ir/plan.ts';
import type { LlmUsage } from '../planner/llm.ts';
import type { Planner, PlanningAttempt, PlanningResult } from '../planner/planner.ts';
import { parseSpec } from '../spec/load.ts';
import { InvalidRequestError } from './errors.ts';

export interface SandboxResult {
  operation: string;
  status: PlanningResult['status'];
  attempts: PlanningAttempt[];
  plan: Plan | null;
  dependencies: Record<string, string>;
  issue: SpecIssue | null;
  usage: LlmUsage[];
}

/**
 * Lässt die KI eine Operation planen und prüft den Plan gegen die Szenarien in einer Datenbank im Speicher.
 * Der Plan wird nirgends gespeichert; die Runtime-Datenbank bleibt unberührt.
 */
export async function testOperation(planner: Planner, source: string, operation: string): Promise<SandboxResult> {
  const spec = parseSpec(source);
  if (!spec.operations[operation]) throw new InvalidRequestError(`Operation ${operation} ist in der Spezifikation nicht definiert`);
  const result = await planner.plan(spec, operation);
  return {
    operation,
    status: result.status,
    attempts: result.report.attempts,
    plan: result.plan,
    dependencies: result.dependencies,
    issue: result.issue ?? null,
    usage: result.usage,
  };
}
