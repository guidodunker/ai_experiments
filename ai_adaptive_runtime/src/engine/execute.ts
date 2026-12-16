import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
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
  const fail = (status: OutcomeStatus, message: string): Precheck => ({ ok: false, outcome: { status, message, trace: [], changes: [], events: [] } });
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
  const outcome = (status: OutcomeStatus, details: Partial<Outcome> = {}): Outcome => ({
    status,
    trace: interpreter.trace,
    changes: status === 'SUCCESS' ? entities.changes : [],
    events: status === 'SUCCESS' ? interpreter.events : [],
    ...details,
  });
  db.exec('BEGIN IMMEDIATE');
  try {
    const blocked = options.guard?.();
    if (blocked !== undefined) {
      db.exec('ROLLBACK');
      return outcome('EXECUTION_ERROR', { message: blocked });
    }
    const value = interpreter.run(plan, input);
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

export function describeOutcome(outcome: Outcome): string {
  const detail = outcome.error ?? outcome.message ?? outcome.violated?.join(', ');
  return detail ? `${outcome.status} (${detail})` : outcome.status;
}
