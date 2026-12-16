import type { DatabaseSync } from 'node:sqlite';
import type { OutcomeStatus } from '../engine/execute.ts';
import type { TraceEntry } from '../engine/interpreter.ts';
import { canonical, isRecord, type Json } from '../json.ts';
import type { Change } from '../state/entities.ts';
import type { Actor } from '../validation/runtime-checks.ts';

export type ExecutionMode = 'INTERPRETIVE' | 'CACHED' | 'NONE';
export type ResultStatus =
  | OutcomeStatus
  | 'AWAITING_APPROVAL'
  | 'PLANNING_FAILED'
  | 'LLM_UNAVAILABLE'
  | 'SPEC_ISSUE'
  | 'COST_LIMIT'
  | 'PLANNED';
export type CheckResult = 'PASSED' | 'FAILED' | 'SKIPPED';

export interface AuditEntry {
  id: string;
  application: string;
  specVersion: string;
  operation: string;
  actor: Actor;
  planId: string | null;
  planVersion: number | null;
  executionMode: ExecutionMode;
  /** Probelauf: Änderungen wurden geprüft und verworfen. */
  dryRun?: boolean;
  aiInvocations: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  validation: { input: CheckResult; policy: CheckResult; invariants: CheckResult };
  result: ResultStatus;
  value?: Json;
  error?: string;
  message?: string;
  violated?: string[];
  trace: TraceEntry[];
  changes: Change[];
  durationMs: number;
  createdAt: string;
}

export interface OperationStats {
  app: string;
  operation: string;
  executions: number;
  interpretive: number;
  cached: number;
  aiInvocations: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  durationMs: number;
}

const STATS_SELECT = `SELECT app, operation, count(*) AS executions,
  sum(json_extract(entry, '$.executionMode') = 'INTERPRETIVE') AS interpretive,
  sum(json_extract(entry, '$.executionMode') = 'CACHED') AS cached,
  sum(json_extract(entry, '$.aiInvocations')) AS aiInvocations,
  sum(json_extract(entry, '$.tokensIn')) AS tokensIn,
  sum(json_extract(entry, '$.tokensOut')) AS tokensOut,
  sum(json_extract(entry, '$.costUsd')) AS costUsd,
  sum(json_extract(entry, '$.durationMs')) AS durationMs
FROM audit`;

export class AuditLog {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  write(entry: AuditEntry): void {
    this.#db
      .prepare('INSERT INTO audit (id, app, operation, result, created_at, entry) VALUES (?, ?, ?, ?, ?, ?)')
      .run(entry.id, entry.application, entry.operation, entry.result, entry.createdAt, JSON.stringify(entry));
  }

  get(id: string): AuditEntry | undefined {
    const row = this.#db.prepare('SELECT entry FROM audit WHERE id = ?').get(id) as unknown as { entry: string } | undefined;
    return row ? (JSON.parse(row.entry) as AuditEntry) : undefined;
  }

  list(app?: string, limit = 50): AuditEntry[] {
    const rows =
      app === undefined
        ? this.#db.prepare('SELECT entry FROM audit ORDER BY rowid DESC LIMIT ?').all(limit)
        : this.#db.prepare('SELECT entry FROM audit WHERE app = ? ORDER BY rowid DESC LIMIT ?').all(app, limit);
    return (rows as unknown as { entry: string }[]).map((row) => JSON.parse(row.entry) as AuditEntry);
  }

  /** Summe der KI-Kosten aller Ausführungen und Planungen einer Anwendung. */
  spentUsd(app: string): number {
    const row = this.#db
      .prepare("SELECT coalesce(sum(json_extract(entry, '$.costUsd')), 0) AS spent FROM audit WHERE app = ?")
      .get(app) as unknown as { spent: number };
    return row.spent;
  }

  stats(app?: string): OperationStats[] {
    const rows =
      app === undefined
        ? this.#db.prepare(`${STATS_SELECT} GROUP BY app, operation ORDER BY app, operation`).all()
        : this.#db.prepare(`${STATS_SELECT} WHERE app = ? GROUP BY app, operation ORDER BY app, operation`).all(app);
    return rows.map((row) => ({ ...row }) as unknown as OperationStats);
  }
}

export function explain(entry: AuditEntry): string {
  const detail = entry.error ?? entry.message ?? entry.violated?.join(', ');
  const lines = [
    `Ausführung ${entry.id} am ${entry.createdAt}`,
    `Anwendung ${entry.application} ${entry.specVersion}, Operation ${entry.operation}`,
    `Actor ${entry.actor.id} mit Rollen ${entry.actor.roles.join(', ') || '–'}`,
    entry.planId
      ? `Plan ${entry.planId} Version ${entry.planVersion}, Modus ${entry.executionMode}, KI-Aufrufe ${entry.aiInvocations}`
      : `Kein Plan, Modus ${entry.executionMode}, KI-Aufrufe ${entry.aiInvocations}`,
  ];
  if (entry.dryRun) lines.push('Probelauf: Änderungen geprüft und verworfen');
  lines.push(
    `Prüfungen: Eingabe ${entry.validation.input}, Policy ${entry.validation.policy}, Invarianten ${entry.validation.invariants}`,
    `Ergebnis: ${entry.result}${detail ? ` (${detail})` : ''}`,
  );
  if (entry.trace.length > 0) lines.push(`Schritte: ${entry.trace.map((step) => `${step.path} ${step.step}`).join(', ')}`);
  if (entry.changes.length === 0) {
    lines.push('Änderungen: keine');
  } else {
    lines.push('Änderungen:');
    for (const change of entry.changes) lines.push(`  ${describeChange(change)}`);
  }
  return lines.join('\n');
}

function describeChange(change: Change): string {
  if (change.before === null) return `${change.type} ${change.id} angelegt`;
  const before = isRecord(change.before) ? change.before : {};
  const after = isRecord(change.after) ? change.after : {};
  const fields = Object.keys(after)
    .filter((field) => canonical(before[field]) !== canonical(after[field]))
    .map((field) => `${field} ${JSON.stringify(before[field] ?? null)} → ${JSON.stringify(after[field])}`);
  return `${change.type} ${change.id} geändert: ${fields.join(', ') || 'ohne Feldänderung'}`;
}
