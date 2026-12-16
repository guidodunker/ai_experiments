import { z } from 'zod';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import { IssueAnswerSchema, PlannerAnswerSchema, type Plan, type SpecIssue } from '../ir/plan.ts';
import { isRecord } from '../json.ts';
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
  status: 'VALIDATED' | 'PENDING_APPROVAL' | 'REJECTED' | 'ISSUE';
  plan: Plan | null;
  dependencies: Record<string, string>;
  report: PlanningReport;
  usage: LlmUsage[];
  /** Nur bei ISSUE: die begründete Meldung der KI statt eines Plans. */
  issue?: SpecIssue;
}

interface CheckedAnswer {
  plan?: Plan;
  issue?: SpecIssue;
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
      if (checked.issue) return { status: 'ISSUE', plan: null, dependencies: {}, report, usage, issue: checked.issue };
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
      data = JSON.parse(extractJson(text));
    } catch {
      return { errors: ['Antwort ist kein JSON'], scenarios: [] };
    }
    if (isRecord(data) && 'issue' in data) {
      const answer = IssueAnswerSchema.safeParse(data);
      return answer.success ? { issue: answer.data.issue, errors: [], scenarios: [] } : { errors: [z.prettifyError(answer.error)], scenarios: [] };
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

// Models without enforced output format wrap the JSON in a code fence or in explanatory prose.
function extractJson(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/.exec(text);
  if (fenced) return fenced[1]!;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}
