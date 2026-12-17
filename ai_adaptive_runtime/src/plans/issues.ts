import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { IssueType } from '../ir/plan.ts';
import type { Spec } from '../spec/types.ts';

export type IssueStatus = 'OPEN' | 'CLOSED';

export interface StoredIssue {
  id: string;
  app: string;
  operation: string;
  specVersion: string;
  type: IssueType;
  reason: string;
  dependencies: Record<string, string>;
  status: IssueStatus;
  createdAt: string;
  closedAt: string | null;
}

export type NewIssue = Pick<StoredIssue, 'app' | 'operation' | 'specVersion' | 'type' | 'reason' | 'dependencies'>;

interface IssueRow {
  id: string;
  app: string;
  operation: string;
  spec_version: string;
  type: string;
  reason: string;
  dependencies: string;
  status: string;
  created_at: string;
  closed_at: string | null;
}

function toStoredIssue(row: IssueRow): StoredIssue {
  return {
    id: row.id,
    app: row.app,
    operation: row.operation,
    specVersion: row.spec_version,
    type: row.type as IssueType,
    reason: row.reason,
    dependencies: JSON.parse(row.dependencies) as Record<string, string>,
    status: row.status as IssueStatus,
    createdAt: row.created_at,
    closedAt: row.closed_at,
  };
}

export class IssueStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  create(input: NewIssue): StoredIssue {
    const issue: StoredIssue = { ...input, id: `issue-${randomUUID().slice(0, 8)}`, status: 'OPEN', createdAt: new Date().toISOString(), closedAt: null };
    this.#db
      .prepare('INSERT INTO issues (id, app, operation, spec_version, type, reason, dependencies, status, created_at, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(issue.id, issue.app, issue.operation, issue.specVersion, issue.type, issue.reason, JSON.stringify(issue.dependencies), issue.status, issue.createdAt, issue.closedAt);
    return issue;
  }

  open(app: string, operation: string): StoredIssue | undefined {
    const row = this.#db
      .prepare("SELECT * FROM issues WHERE app = ? AND operation = ? AND status = 'OPEN' ORDER BY rowid DESC LIMIT 1")
      .get(app, operation) as unknown as IssueRow | undefined;
    return row && toStoredIssue(row);
  }

  list(app?: string, status?: IssueStatus): StoredIssue[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (app !== undefined) {
      conditions.push('app = ?');
      params.push(app);
    }
    if (status !== undefined) {
      conditions.push('status = ?');
      params.push(status);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.#db.prepare(`SELECT * FROM issues ${where} ORDER BY rowid`).all(...params) as unknown as IssueRow[];
    return rows.map(toStoredIssue);
  }

  /** Offene Issues der Anwendung, deren Operation oder Regeln sich in `next` geändert haben. */
  changedBy(next: Spec): StoredIssue[] {
    return this.list(next.application, 'OPEN').filter((issue) => Object.entries(issue.dependencies).some(([id, hash]) => next.hashes[id] !== hash));
  }

  /** Schließt die offenen Issues der Anwendung, deren Operation oder Regeln sich in `next` geändert haben. */
  closeChanged(next: Spec): StoredIssue[] {
    const closedAt = new Date().toISOString();
    const changed = this.changedBy(next);
    const update = this.#db.prepare("UPDATE issues SET status = 'CLOSED', closed_at = ? WHERE id = ?");
    for (const issue of changed) update.run(closedAt, issue.id);
    return changed.map((issue) => ({ ...issue, status: 'CLOSED' as const, closedAt }));
  }
}

export function describeIssue(issue: StoredIssue): string {
  return `${issue.type} (${issue.id}): ${issue.reason}`;
}
