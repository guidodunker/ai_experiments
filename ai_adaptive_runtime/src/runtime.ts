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
import { migratePlans, type PlanDecision } from './plans/migration.ts';
import { PlanStore, type PlanStatus, type StoredPlan } from './plans/store.ts';
import { SpecRegistry } from './spec/registry.ts';
import type { Spec } from './spec/types.ts';
import { inTransaction, openDatabase } from './state/db.ts';
import { EntityStore, type Change } from './state/entities.ts';
import type { Actor } from './validation/runtime-checks.ts';
import { seedEntities } from './validation/scenarios.ts';

export interface RuntimeOptions {
  dbPath: string;
  llm: Llm;
  registry?: CapabilityRegistry;
  /** Höchstbetrag der KI-Kosten in USD je Anwendung; ist er erreicht, wird nicht mehr geplant. */
  costLimits?: Record<string, number>;
}

export interface ExecuteOptions {
  /** Ausführen und prüfen, aber nichts speichern; läuft auch mit Plänen, die auf Freigabe warten. */
  dryRun?: boolean;
}

export interface ExecutionResult {
  executionId: string;
  status: ResultStatus;
  mode: ExecutionMode;
  planId: string | null;
  dryRun: boolean;
  value?: Json;
  error?: string;
  message?: string;
  violated?: string[];
  /** Nur beim Probelauf: die geprüften und verworfenen Änderungen. */
  changes?: Change[];
}

export interface PlanTransition {
  operation: string;
  planId: string;
  action: PlanDecision['action'];
  status: PlanStatus;
  newPlanId?: string;
  reason: string;
}

export interface LoadReport {
  spec: Spec;
  previousVersion: string | null;
  plans: PlanTransition[];
  closedIssues: string[];
}

type ResultDetails = Pick<ExecutionResult, 'value' | 'error' | 'message' | 'violated' | 'changes'>;
type Obtained = { plan: StoredPlan } | { result: ResultStatus; message: string };

export class Runtime {
  readonly db: DatabaseSync;
  readonly specs: SpecRegistry;
  readonly plans: PlanStore;
  readonly issues: IssueStore;
  readonly audit: AuditLog;
  readonly registry: CapabilityRegistry;
  readonly #planner: Planner;
  readonly #costLimits: Record<string, number>;

  constructor(options: RuntimeOptions) {
    this.db = openDatabase(options.dbPath);
    this.specs = new SpecRegistry(this.db);
    this.plans = new PlanStore(this.db);
    this.issues = new IssueStore(this.db);
    this.audit = new AuditLog(this.db);
    this.registry = options.registry ?? builtinCapabilities();
    this.#planner = new Planner(options.llm, this.registry);
    this.#costLimits = options.costLimits ?? {};
  }

  /**
   * Aktiviert eine Spezifikationsversion. Pläne der bisher aktiven Version werden übernommen oder invalidiert und Issues
   * mit geänderter Operation oder Regel geschlossen, in derselben Transaktion wie die Aktivierung.
   */
  loadSpec(source: string): LoadReport {
    const spec = this.specs.check(source);
    const previous = this.specs.active(spec.application);
    const switching = previous !== undefined && previous.version !== spec.version;
    const decisions = previous && switching ? migratePlans(spec, this.plans.active(spec.application, previous.version), this.registry) : [];
    const report: LoadReport = { spec, previousVersion: previous?.version ?? null, plans: [], closedIssues: [] };
    inTransaction(this.db, () => {
      this.specs.activate(spec);
      report.plans = decisions.map((decision) => this.#applyDecision(spec, decision));
      if (switching) report.closedIssues = this.issues.closeChanged(spec).map((issue) => issue.id);
    });
    return report;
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

  invalidate(planId: string): StoredPlan {
    const stored = this.plans.get(planId);
    if (!stored || (stored.status !== 'VALIDATED' && stored.status !== 'PENDING_APPROVAL')) throw new Error(`Plan ${planId} ist nicht aktiv`);
    this.plans.setStatus(planId, 'INVALIDATED');
    return { ...stored, status: 'INVALIDATED' };
  }

  /** Plant Operationen ohne aktiven Plan sofort statt bei ihrer nächsten Ausführung. */
  async replan(app: string, operations: string[], actor: Actor = { id: 'replan', roles: [] }): Promise<{ operation: string; result: ExecutionResult }[]> {
    const spec = this.#spec(app);
    const results: { operation: string; result: ExecutionResult }[] = [];
    for (const operation of operations) {
      if (this.plans.current(app, operation, spec.version)) continue;
      const started = performance.now();
      const entry = this.#entry(spec, operation, actor);
      const obtained = await this.#obtainPlan(spec, operation, entry);
      const result =
        'result' in obtained ? this.#finish(entry, started, obtained.result, { message: obtained.message }) : this.#finish(entry, started, 'PLANNED');
      results.push({ operation, result });
    }
    return results;
  }

  async execute(app: string, operation: string, input: unknown, actor: Actor, options: ExecuteOptions = {}): Promise<ExecutionResult> {
    const started = performance.now();
    const dryRun = options.dryRun === true;
    const spec = this.#spec(app);
    const entry = this.#entry(spec, operation, actor);
    entry.dryRun = dryRun;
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
    if (stored.status === 'PENDING_APPROVAL' && !dryRun) {
      return finish('AWAITING_APPROVAL', { message: `Plan ${stored.id} wartet auf Freigabe (akr approve ${stored.id})` });
    }
    if (!stored.plan) throw new Error(`Plan ${stored.id} hat keinen Inhalt`);

    const planId = stored.id;
    const runnable = new Set<PlanStatus>(dryRun ? ['VALIDATED', 'PENDING_APPROVAL'] : ['VALIDATED']);
    const guard = (): string | undefined => {
      const active = this.specs.activeVersion(app);
      if (active !== spec.version) return `${app} ${spec.version} ist nicht mehr aktiv (aktiv: ${active ?? 'keine'})`;
      const status = this.plans.get(planId)?.status;
      return status !== undefined && runnable.has(status) ? undefined : `Plan ${planId} ist nicht mehr ausführbar (${status ?? 'gelöscht'})`;
    };
    const outcome = executePlan(this.db, spec, stored.plan, pre.input, this.registry, entry.id, { dryRun, guard });
    if (outcome.status === 'INVARIANT_VIOLATED') this.plans.setStatus(stored.id, 'INVALIDATED');
    entry.validation.invariants =
      outcome.status === 'SUCCESS' && !outcome.readOnly ? 'PASSED' : outcome.status === 'INVARIANT_VIOLATED' ? 'FAILED' : 'SKIPPED';
    entry.trace = outcome.trace;
    entry.changes = outcome.changes;
    return finish(outcome.status, {
      value: outcome.value,
      error: outcome.error,
      message: outcome.message,
      violated: outcome.violated,
      ...(dryRun ? { changes: outcome.changes } : {}),
    });
  }

  close(): void {
    this.db.close();
  }

  async #obtainPlan(spec: Spec, operation: string, entry: AuditEntry): Promise<Obtained> {
    const app = spec.application;
    const open = this.issues.open(app, operation);
    if (open) return { result: 'SPEC_ISSUE', message: describeIssue(open) };
    const limit = this.#costLimits[app];
    if (limit !== undefined) {
      const spent = this.audit.spentUsd(app);
      if (spent >= limit) return { result: 'COST_LIMIT', message: `Kostenlimit von ${limit} USD für ${app} erreicht (verbraucht ${spent.toFixed(6)} USD)` };
    }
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

  #applyDecision(spec: Spec, decision: PlanDecision): PlanTransition {
    const { plan } = decision;
    if (decision.action === 'INVALIDATE') {
      this.plans.setStatus(plan.id, 'INVALIDATED');
      return { operation: plan.operation, planId: plan.id, action: 'INVALIDATE', status: 'INVALIDATED', reason: decision.reason };
    }
    const carried = this.plans.create({
      app: plan.app,
      operation: plan.operation,
      specVersion: spec.version,
      plan: plan.plan,
      status: decision.status,
      dependencies: decision.dependencies,
      report: { carriedFrom: plan.id, reason: decision.reason },
      model: plan.model,
    });
    return { operation: plan.operation, planId: plan.id, action: 'CARRY', status: carried.status, newPlanId: carried.id, reason: decision.reason };
  }

  #finish(entry: AuditEntry, started: number, result: ResultStatus, details: ResultDetails = {}): ExecutionResult {
    Object.assign(entry, details, { result, durationMs: Math.round(performance.now() - started) });
    this.audit.write(entry);
    return { executionId: entry.id, status: result, mode: entry.executionMode, planId: entry.planId, dryRun: entry.dryRun === true, ...details };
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
