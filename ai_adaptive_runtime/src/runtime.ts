import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { DatabaseSync } from 'node:sqlite';
import { AuditLog, type AuditEntry, type ExecutionMode, type ResultStatus } from './audit/audit.ts';
import { builtinCapabilities, type CapabilityRegistry } from './capabilities/registry.ts';
import { executePlan, precheck } from './engine/execute.ts';
import type { Json } from './json.ts';
import { LlmUnavailableError, type Llm, type LlmUsage } from './planner/llm.ts';
import { Planner, type PlanningResult } from './planner/planner.ts';
import { issueDependencies } from './plans/dependencies.ts';
import { describeIssue, IssueStore } from './plans/issues.ts';
import { PlanStore, type StoredPlan } from './plans/store.ts';
import { SpecRegistry } from './spec/registry.ts';
import type { Spec } from './spec/types.ts';
import { inTransaction, openDatabase } from './state/db.ts';
import { EntityStore } from './state/entities.ts';
import type { Actor } from './validation/runtime-checks.ts';
import { seedEntities } from './validation/scenarios.ts';

export interface RuntimeOptions {
  dbPath: string;
  llm: Llm;
  registry?: CapabilityRegistry;
}

export interface ExecutionResult {
  executionId: string;
  status: ResultStatus;
  mode: ExecutionMode;
  planId: string | null;
  value?: Json;
  error?: string;
  message?: string;
  violated?: string[];
}

type ResultDetails = Pick<ExecutionResult, 'value' | 'error' | 'message' | 'violated'>;
type Obtained = { plan: StoredPlan } | { result: ResultStatus; message: string };

export class Runtime {
  readonly db: DatabaseSync;
  readonly specs: SpecRegistry;
  readonly plans: PlanStore;
  readonly issues: IssueStore;
  readonly audit: AuditLog;
  readonly registry: CapabilityRegistry;
  readonly #planner: Planner;

  constructor(options: RuntimeOptions) {
    this.db = openDatabase(options.dbPath);
    this.specs = new SpecRegistry(this.db);
    this.plans = new PlanStore(this.db);
    this.issues = new IssueStore(this.db);
    this.audit = new AuditLog(this.db);
    this.registry = options.registry ?? builtinCapabilities();
    this.#planner = new Planner(options.llm, this.registry);
  }

  loadSpec(source: string): Spec {
    return this.specs.load(source);
  }

  seed(app: string, data: Record<string, Record<string, Json>[]>, actor: Actor = { id: 'seed', roles: [] }): void {
    const started = performance.now();
    const spec = this.#spec(app);
    const entities = new EntityStore(this.db, app, spec);
    inTransaction(this.db, () => seedEntities(entities, data));
    const entry = this.#entry(spec, 'seed', actor);
    entry.changes = entities.changes;
    entry.durationMs = Math.round(performance.now() - started);
    this.audit.write(entry);
  }

  approve(planId: string): StoredPlan {
    const stored = this.plans.get(planId);
    if (!stored || stored.status !== 'PENDING_APPROVAL') throw new Error(`Plan ${planId} wartet nicht auf Freigabe`);
    this.plans.setStatus(planId, 'VALIDATED');
    return { ...stored, status: 'VALIDATED' };
  }

  async execute(app: string, operation: string, input: unknown, actor: Actor): Promise<ExecutionResult> {
    const started = performance.now();
    const spec = this.#spec(app);
    const entry = this.#entry(spec, operation, actor);
    const finish = (result: ResultStatus, details: ResultDetails = {}): ExecutionResult => this.#finish(entry, started, result, details);

    const pre = precheck(spec, operation, input, actor);
    if (!pre.ok) {
      entry.validation.input = pre.outcome.status === 'INVALID_INPUT' ? 'FAILED' : 'PASSED';
      entry.validation.policy = pre.outcome.status === 'FORBIDDEN' ? 'FAILED' : 'SKIPPED';
      return finish(pre.outcome.status, { message: pre.outcome.message });
    }
    entry.validation.input = 'PASSED';
    entry.validation.policy = 'PASSED';

    let stored = this.plans.current(app, operation, spec.version);
    if (stored) {
      entry.executionMode = 'CACHED';
    } else {
      const obtained = await this.#obtainPlan(spec, operation, entry);
      if ('result' in obtained) return finish(obtained.result, { message: obtained.message });
      stored = obtained.plan;
    }
    entry.planId = stored.id;
    entry.planVersion = stored.version;
    if (stored.status === 'PENDING_APPROVAL') {
      return finish('AWAITING_APPROVAL', { message: `Plan ${stored.id} wartet auf Freigabe (akr approve ${stored.id})` });
    }
    if (!stored.plan) throw new Error(`Plan ${stored.id} hat keinen Inhalt`);

    const outcome = executePlan(this.db, spec, stored.plan, pre.input, this.registry, entry.id);
    if (outcome.status === 'INVARIANT_VIOLATED') this.plans.setStatus(stored.id, 'INVALIDATED');
    entry.validation.invariants = outcome.status === 'SUCCESS' ? 'PASSED' : outcome.status === 'INVARIANT_VIOLATED' ? 'FAILED' : 'SKIPPED';
    entry.trace = outcome.trace;
    entry.changes = outcome.changes;
    return finish(outcome.status, { value: outcome.value, error: outcome.error, message: outcome.message, violated: outcome.violated });
  }

  close(): void {
    this.db.close();
  }

  async #obtainPlan(spec: Spec, operation: string, entry: AuditEntry): Promise<Obtained> {
    const app = spec.application;
    const open = this.issues.open(app, operation);
    if (open) return { result: 'SPEC_ISSUE', message: describeIssue(open) };
    entry.executionMode = 'INTERPRETIVE';
    let planning: PlanningResult;
    try {
      planning = await this.#planner.plan(spec, operation);
    } catch (error) {
      if (error instanceof LlmUnavailableError) return { result: 'LLM_UNAVAILABLE', message: error.message };
      throw error;
    }
    recordUsage(entry, planning.usage);
    const { status, issue } = planning;
    if (issue) {
      const created = this.issues.create({
        app,
        operation,
        specVersion: spec.version,
        type: issue.type,
        reason: issue.reason,
        dependencies: issueDependencies(spec, operation),
      });
      return { result: 'SPEC_ISSUE', message: describeIssue(created) };
    }
    if (status === 'ISSUE') throw new Error(`Planer meldet für ${operation} eine Issue ohne Inhalt`);
    const stored = this.plans.create({
      app,
      operation,
      specVersion: spec.version,
      plan: planning.plan,
      status,
      dependencies: planning.dependencies,
      report: planning.report,
      model: planning.usage.at(-1)?.model ?? 'unbekannt',
    });
    entry.planId = stored.id;
    entry.planVersion = stored.version;
    if (stored.status === 'REJECTED') {
      return { result: 'PLANNING_FAILED', message: planning.report.attempts.at(-1)?.errors.join('; ') ?? '' };
    }
    return { plan: stored };
  }

  #finish(entry: AuditEntry, started: number, result: ResultStatus, details: ResultDetails = {}): ExecutionResult {
    Object.assign(entry, details, { result, durationMs: Math.round(performance.now() - started) });
    this.audit.write(entry);
    return { executionId: entry.id, status: result, mode: entry.executionMode, planId: entry.planId, ...details };
  }

  #spec(app: string): Spec {
    const spec = this.specs.active(app);
    if (!spec) throw new Error(`Anwendung ${app} ist nicht geladen`);
    return spec;
  }

  #entry(spec: Spec, operation: string, actor: Actor): AuditEntry {
    return {
      id: `exec-${randomUUID()}`,
      application: spec.application,
      specVersion: spec.version,
      operation,
      actor,
      planId: null,
      planVersion: null,
      executionMode: 'NONE',
      aiInvocations: 0,
      tokensIn: 0,
      tokensOut: 0,
      costUsd: 0,
      validation: { input: 'SKIPPED', policy: 'SKIPPED', invariants: 'SKIPPED' },
      result: 'SUCCESS',
      trace: [],
      changes: [],
      durationMs: 0,
      createdAt: new Date().toISOString(),
    };
  }
}

function recordUsage(entry: AuditEntry, usage: LlmUsage[]): void {
  entry.aiInvocations = usage.length;
  entry.tokensIn = usage.reduce((sum, item) => sum + item.tokensIn, 0);
  entry.tokensOut = usage.reduce((sum, item) => sum + item.tokensOut, 0);
  entry.costUsd = usage.reduce((sum, item) => sum + item.costUsd, 0);
}
