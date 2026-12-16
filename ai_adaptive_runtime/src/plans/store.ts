import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Plan } from '../ir/plan.ts';

export type PlanStatus = 'VALIDATED' | 'PENDING_APPROVAL' | 'REJECTED' | 'INVALIDATED';

export interface StoredPlan {
  id: string;
  app: string;
  operation: string;
  specVersion: string;
  version: number;
  plan: Plan | null;
  status: PlanStatus;
  dependencies: Record<string, string>;
  report: unknown;
  model: string;
  createdAt: string;
}

export type NewPlan = Omit<StoredPlan, 'id' | 'version' | 'createdAt'>;

interface PlanRow {
  id: string;
  app: string;
  operation: string;
  spec_version: string;
  version: number;
  ir: string | null;
  status: string;
  dependencies: string;
  report: string;
  model: string;
  created_at: string;
}

function toStoredPlan(row: PlanRow): StoredPlan {
  return {
    id: row.id,
    app: row.app,
    operation: row.operation,
    specVersion: row.spec_version,
    version: row.version,
    plan: row.ir === null ? null : (JSON.parse(row.ir) as Plan),
    status: row.status as PlanStatus,
    dependencies: JSON.parse(row.dependencies) as Record<string, string>,
    report: JSON.parse(row.report) as unknown,
    model: row.model,
    createdAt: row.created_at,
  };
}

export class PlanStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  create(input: NewPlan): StoredPlan {
    const { latest } = this.#db
      .prepare('SELECT coalesce(max(version), 0) AS latest FROM plans WHERE app = ? AND operation = ?')
      .get(input.app, input.operation) as unknown as { latest: number };
    const stored: StoredPlan = { ...input, id: `plan-${randomUUID().slice(0, 8)}`, version: latest + 1, createdAt: new Date().toISOString() };
    this.#db
      .prepare('INSERT INTO plans (id, app, operation, spec_version, version, ir, status, dependencies, report, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        stored.id,
        stored.app,
        stored.operation,
        stored.specVersion,
        stored.version,
        stored.plan === null ? null : JSON.stringify(stored.plan),
        stored.status,
        JSON.stringify(stored.dependencies),
        JSON.stringify(stored.report),
        stored.model,
        stored.createdAt,
      );
    return stored;
  }

  current(app: string, operation: string, specVersion: string): StoredPlan | undefined {
    const row = this.#db
      .prepare(
        "SELECT * FROM plans WHERE app = ? AND operation = ? AND spec_version = ? AND status IN ('VALIDATED', 'PENDING_APPROVAL') ORDER BY version DESC LIMIT 1",
      )
      .get(app, operation, specVersion) as unknown as PlanRow | undefined;
    return row && toStoredPlan(row);
  }

  /** Je Operation der aktuelle Plan einer Spezifikationsversion mit Status VALIDATED oder PENDING_APPROVAL. */
  active(app: string, specVersion: string): StoredPlan[] {
    const rows = this.#db
      .prepare(
        "SELECT * FROM plans WHERE app = ? AND spec_version = ? AND status IN ('VALIDATED', 'PENDING_APPROVAL') ORDER BY operation, version DESC",
      )
      .all(app, specVersion) as unknown as PlanRow[];
    const seen = new Set<string>();
    return rows.filter((row) => !seen.has(row.operation) && seen.add(row.operation)).map(toStoredPlan);
  }

  get(id: string): StoredPlan | undefined {
    const row = this.#db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as unknown as PlanRow | undefined;
    return row && toStoredPlan(row);
  }

  list(app?: string): StoredPlan[] {
    const rows =
      app === undefined
        ? this.#db.prepare('SELECT * FROM plans ORDER BY app, operation, version').all()
        : this.#db.prepare('SELECT * FROM plans WHERE app = ? ORDER BY operation, version').all(app);
    return (rows as unknown as PlanRow[]).map(toStoredPlan);
  }

  setStatus(id: string, status: PlanStatus): void {
    const result = this.#db.prepare('UPDATE plans SET status = ? WHERE id = ?').run(status, id);
    if (Number(result.changes) === 0) throw new Error(`Plan ${id} unbekannt`);
  }

  deleteAll(): void {
    this.#db.exec('DELETE FROM plans');
  }
}
