import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { Step } from '../capabilities/types.ts';
import { Rejection } from '../errors.ts';
import type { Plan } from '../ir/plan.ts';
import type { Json } from '../json.ts';
import { inputSchema } from '../spec/input.ts';
import type { Spec } from '../spec/types.ts';
import { EntityStore, type Change } from '../state/entities.ts';
import { isAllowed, violatedInvariants, type Actor } from '../validation/runtime-checks.ts';
import { Interpreter, type Emitted, type TraceEntry } from './interpreter.ts';

export type OutcomeStatus = 'SUCCESS' | 'REJECTED' | 'INVALID_INPUT' | 'FORBIDDEN' | 'INVARIANT_VIOLATED' | 'EXECUTION_ERROR';

export interface Outcome {
  status: OutcomeStatus;
  value?: Json;
  error?: string;
  message?: string;
  violated?: string[];
  /** Der Plan hat keinen Schritt mit Nebenwirkung; er lief ohne Schreibsperre und ohne Invariantenprüfung. */
  readOnly: boolean;
  trace: TraceEntry[];
  /** Nur bei SUCCESS gefüllt; beim Probelauf die geprüften und verworfenen Änderungen. */
  changes: Change[];
  events: Emitted[];
}

export type Precheck = { ok: true; input: Record<string, Json> } | { ok: false; outcome: Outcome };

export interface PlanRunOptions {
  /** Plan ausführen und Invarianten prüfen, dann alle Änderungen verwerfen. */
  dryRun?: boolean;
  /**
   * Läuft nach BEGIN IMMEDIATE, also unter der Schreibsperre: Zwischen dem Nachschlagen des Plans und der Sperre kann
   * ein anderer Prozess eine neue Version aktivieren oder den Plan invalidieren. Eine Meldung bricht vor dem ersten Schritt ab.
   */
  guard?: () => string | undefined;
}

export function precheck(spec: Spec, operationName: string, input: unknown, actor: Actor): Precheck {
  const fail = (status: OutcomeStatus, message: string): Precheck => ({
    ok: false,
    outcome: { status, message, readOnly: false, trace: [], changes: [], events: [] },
  });
  const operation = spec.operations[operationName];
  if (!operation) return fail('INVALID_INPUT', `Operation ${operationName} ist in ${spec.application} ${spec.version} nicht definiert`);
  const parsed = inputSchema(operation).safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', z.prettifyError(parsed.error));
  if (!isAllowed(spec, operationName, actor)) {
    return fail('FORBIDDEN', `Rollen ${actor.roles.join(', ') || '–'} dürfen ${operationName} nicht ausführen`);
  }
  return { ok: true, input: parsed.data };
}

export function executePlan(
  db: DatabaseSync,
  spec: Spec,
  plan: Plan,
  input: Record<string, Json>,
  registry: CapabilityRegistry,
  executionId: string,
  options: PlanRunOptions = {},
): Outcome {
  const entities = new EntityStore(db, spec.application, spec);
  const interpreter = new Interpreter(registry, entities);
  const readOnly = !hasSideEffects(plan.steps, registry);
  const outcome = (status: OutcomeStatus, details: Partial<Outcome> = {}): Outcome => ({
    status,
    readOnly,
    trace: interpreter.trace,
    changes: status === 'SUCCESS' ? entities.changes : [],
    events: status === 'SUCCESS' ? interpreter.events : [],
    ...details,
  });
  // A deferred transaction gives a read-only plan a consistent snapshot (WAL) without blocking writers or other readers.
  db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
  try {
    const blocked = options.guard?.();
    if (blocked !== undefined) {
      db.exec('ROLLBACK');
      return outcome('EXECUTION_ERROR', { message: blocked });
    }
    const value = interpreter.run(plan, input);
    if (readOnly) {
      if (entities.changes.length > 0 || interpreter.events.length > 0) throw new Error('Plan ohne Nebenwirkung hat Daten geändert');
      db.exec('COMMIT');
      return outcome('SUCCESS', { value });
    }
    const violated = violatedInvariants(spec, entities);
    if (violated.length > 0) {
      db.exec('ROLLBACK');
      return outcome('INVARIANT_VIOLATED', { violated });
    }
    if (options.dryRun) {
      db.exec('ROLLBACK');
      return outcome('SUCCESS', { value });
    }
    const insert = db.prepare('INSERT INTO outbox (app, event, payload, execution_id, created_at) VALUES (?, ?, ?, ?, ?)');
    const now = new Date().toISOString();
    for (const event of interpreter.events) insert.run(spec.application, event.event, JSON.stringify(event.payload), executionId, now);
    db.exec('COMMIT');
    return outcome('SUCCESS', { value });
  } catch (error) {
    db.exec('ROLLBACK');
    if (error instanceof Rejection) return outcome('REJECTED', { error: error.code });
    return outcome('EXECUTION_ERROR', { message: (error as Error).message });
  }
}

function hasSideEffects(steps: Step[], registry: CapabilityRegistry): boolean {
  return steps.some((step) => {
    const name = Object.keys(step)[0];
    const capability = name === undefined ? undefined : registry.get(name);
    if (!capability) return true;
    if (capability.sideEffects) return true;
    const parsed = capability.args.safeParse(step[name!]);
    if (!parsed.success) return true;
    const nested = capability.analyze(parsed.data).nested;
    return nested !== undefined && hasSideEffects(nested.steps, registry);
  });
}

export function describeOutcome(outcome: Outcome): string {
  const detail = outcome.error ?? outcome.message ?? outcome.violated?.join(', ');
  return detail ? `${outcome.status} (${detail})` : outcome.status;
}
