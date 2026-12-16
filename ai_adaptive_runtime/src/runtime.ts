import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { DatabaseSync } from 'node:sqlite';
import { AuditLog, type AuditEntry, type ExecutionMode, type ResultStatus } from './audit/audit.ts';
import { builtinCapabilities, type CapabilityRegistry } from './capabilities/registry.ts';
import { executePlan, precheck } from './engine/execute.ts';
import type { Json } from './json.ts';
import { LlmUnavailableError, type Llm } from './planner/llm.ts';
import { Planner, type PlanningResult } from './planner/planner.ts';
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

export class Runtime {
  readonly db: DatabaseSync;
  readonly specs: SpecRegistry;
  readonly plans: PlanStore;
  readonly audit: AuditLog;
  readonly registry: CapabilityRegistry;
  readonly #planner: Planner;

  constructor(options: RuntimeOptions) {
    this.db = openDatabase(options.dbPath);
    this.specs = new SpecRegistry(this.db);
    this.plans = new PlanStore(this.db);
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
    const finish = (result: ResultStatus, details: ResultDetails = {}): ExecutionResult => {
      Object.assign(entry, details, { result, durationMs: Math.round(performance.now() - started) });
      this.audit.write(entry);
      return { executionId: entry.id, status: result, mode: entry.executionMode, planId: entry.planId, ...details };
    };

    const pre = precheck(spec, operation, input, actor);
    if (!pre.ok) {
      entry.validation.input = pre.outcome.status === 'INVALID_INPUT' ? 'FAILED' : 'PASSED';
      entry.validation.policy = pre.outcome.status === 'FORBIDDEN' ? 'FAILED' : 'SKIPPED';
      return finish(pre.outcome.status, { message: pre.outcome.message });
    }
    entry.validation.input = 'PASSED';
    entry.validation.policy = 'PASSED';

    let stored = this.plans.current(app, operation, spec.version);
    entry.executionMode = 'CACHED';
    if (!stored) {
      entry.executionMode = 'INTERPRETIVE';
      let planning: PlanningResult;
      try {
        planning = await this.#planner.plan(spec, operation);
      } catch (error) {
        if (error instanceof LlmUnavailableError) return finish('LLM_UNAVAILABLE', { message: error.message });
        throw error;
      }
      entry.aiInvocations = planning.usage.length;
      entry.tokensIn = planning.usage.reduce((sum, usage) => sum + usage.tokensIn, 0);
      entry.tokensOut = planning.usage.reduce((sum, usage) => sum + usage.tokensOut, 0);
      entry.costUsd = planning.usage.reduce((sum, usage) => sum + usage.costUsd, 0);
      stored = this.plans.create({
        app,
        operation,
        specVersion: spec.version,
        plan: planning.plan,
        status: planning.status,
        dependencies: planning.dependencies,
        report: planning.report,
        model: planning.usage.at(-1)?.model ?? 'unbekannt',
      });
      entry.planId = stored.id;
      entry.planVersion = stored.version;
      if (stored.status === 'REJECTED') {
        return finish('PLANNING_FAILED', { message: planning.report.attempts.at(-1)?.errors.join('; ') ?? '' });
      }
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
