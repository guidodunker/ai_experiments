import { z } from 'zod';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import { PlannerAnswerSchema, type Plan } from '../ir/plan.ts';
import { computeDependencies } from '../plans/dependencies.ts';
import type { Spec } from '../spec/types.ts';
import { runScenarios, type ScenarioReport } from '../validation/scenarios.ts';
import { validateStructure, type StructureResult } from '../validation/structure.ts';
import type { Llm, LlmUsage } from './llm.ts';
import { buildPlanningRequest, type Correction } from './prompt.ts';

const MAX_ATTEMPTS = 2;

export interface PlanningAttempt {
  errors: string[];
  scenarios: ScenarioReport[];
}

export interface PlanningReport {
  attempts: PlanningAttempt[];
}

export interface PlanningResult {
  status: 'VALIDATED' | 'PENDING_APPROVAL' | 'REJECTED';
  plan: Plan | null;
  dependencies: Record<string, string>;
  report: PlanningReport;
  usage: LlmUsage[];
}

interface CheckedAnswer {
  plan?: Plan;
  structure?: StructureResult;
  errors: string[];
  scenarios: ScenarioReport[];
}

export class Planner {
  readonly #llm: Llm;
  readonly #registry: CapabilityRegistry;

  constructor(llm: Llm, registry: CapabilityRegistry) {
    this.#llm = llm;
    this.#registry = registry;
  }

  async plan(spec: Spec, operation: string): Promise<PlanningResult> {
    const report: PlanningReport = { attempts: [] };
    const usage: LlmUsage[] = [];
    let correction: Correction | undefined;
    let lastPlan: Plan | null = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const response = await this.#llm.complete(buildPlanningRequest(spec, operation, this.#registry, correction));
      usage.push(response.usage);
      const checked = this.#check(spec, operation, response.text);
      report.attempts.push({ errors: checked.errors, scenarios: checked.scenarios });
      lastPlan = checked.plan ?? lastPlan;
      if (checked.errors.length === 0 && checked.plan && checked.structure) {
        return {
          status: checked.scenarios.length === 0 ? 'PENDING_APPROVAL' : 'VALIDATED',
          plan: checked.plan,
          dependencies: computeDependencies(spec, checked.plan, checked.structure),
          report,
          usage,
        };
      }
      correction = { previous: response.text, errors: checked.errors };
    }
    return { status: 'REJECTED', plan: lastPlan, dependencies: {}, report, usage };
  }

  #check(spec: Spec, operation: string, text: string): CheckedAnswer {
    let data: unknown;
    try {
      data = JSON.parse(stripFence(text));
    } catch {
      return { errors: ['Antwort ist kein JSON'], scenarios: [] };
    }
    const parsed = PlannerAnswerSchema.safeParse(data);
    if (!parsed.success) return { errors: [z.prettifyError(parsed.error)], scenarios: [] };
    const plan = parsed.data.plan;
    const structure = validateStructure(plan, spec, operation, this.#registry);
    if (structure.errors.length > 0) return { plan, structure, errors: structure.errors, scenarios: [] };
    const scenarios = runScenarios(spec, operation, plan, this.#registry);
    const errors = scenarios.filter((scenario) => !scenario.passed).map((scenario) => `Szenario ${scenario.name}: ${scenario.detail}`);
    return { plan, structure, errors, scenarios };
  }
}

function stripFence(text: string): string {
  const fenced = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(text);
  return fenced ? fenced[1]! : text;
}
