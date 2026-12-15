import { DatabaseSync } from 'node:sqlite';
import type { InsightState, Json } from '../spi/types.ts';

export type DepKind = 'select' | 'insight' | 'time' | 'dynamic';
export type Outcome = 'evaluated' | 'cutoff' | 'skipped' | 'failed' | 'discarded' | 'blocked';
export type RunKind = 'incremental' | 'full';

export interface DepRecord {
  kind: DepKind;
  target: string;
  fingerprint: string;
}

export interface InsightRecord {
  key: string;
  view: string;
  name: string;
  definitionFp: string;
  state: InsightState;
  result: Json | null;
  text: string | null;
  rationale: string | null;
  cutoffHash: string | null;
  labels: string[];
  evaluatedAt: string | null;
  error: string | null;
  attempts: number;
}

export interface Publication {
  definitionFp: string;
  result: Json;
  text: string | null;
  rationale: string | null;
  cutoffHash: string;
  labels: string[];
  evaluatedAt: string;
}

export interface LogEntry {
  at: string;
  insightKey: string;
  event: string;
  reason: string;
}

export interface MetricRecord {
  at: string;
  runId: string;
  runKind: RunKind;
  view: string;
  insightKey: string;
  outcome: Outcome;
  reason: string;
  llmCalls: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  durationMs: number;
  provider: string | null;
  model: string | null;
}

export interface MetricFilter {
  runId?: string;
  view?: string;
  insightKey?: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS insight (
  key TEXT PRIMARY KEY,
  view TEXT NOT NULL,
  name TEXT NOT NULL,
  definition_fp TEXT NOT NULL,
  state TEXT NOT NULL,
  result TEXT,
  text TEXT,
  rationale TEXT,
  cutoff_hash TEXT,
  labels TEXT NOT NULL DEFAULT '[]',
  evaluated_at TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS dependency (
  insight_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (insight_key, kind, target)
);
CREATE INDEX IF NOT EXISTS dependency_target ON dependency (target);
CREATE TABLE IF NOT EXISTS view_member (
  view TEXT NOT NULL,
  name TEXT NOT NULL,
  insight_key TEXT NOT NULL,
  PRIMARY KEY (view, name)
);
CREATE TABLE IF NOT EXISTS event_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  insight_key TEXT NOT NULL,
  event TEXT NOT NULL,
  reason TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS metric (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  run_id TEXT NOT NULL,
  run_kind TEXT NOT NULL,
  view TEXT NOT NULL,
  insight_key TEXT NOT NULL,
  outcome TEXT NOT NULL,
  reason TEXT NOT NULL,
  llm_calls INTEGER NOT NULL,
  tokens_in INTEGER NOT NULL,
  tokens_out INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  duration_ms REAL NOT NULL,
  provider TEXT,
  model TEXT
);
CREATE TABLE IF NOT EXISTS seen_hint (
  event_id TEXT PRIMARY KEY,
  at TEXT NOT NULL
);
`;

type DbRow = Record<string, unknown>;

export class InsightStore {
  readonly #db: DatabaseSync;
  #closed = false;

  constructor(file: string) {
    this.#db = new DatabaseSync(file);
    this.#db.exec(SCHEMA);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#db.close();
  }

  get(key: string): InsightRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM insight WHERE key = ?').get(key) as DbRow | undefined;
    return row ? toInsight(row) : undefined;
  }

  all(): InsightRecord[] {
    return (this.#db.prepare('SELECT * FROM insight ORDER BY key').all() as DbRow[]).map(toInsight);
  }

  ensure(key: string, view: string, name: string, definitionFp: string): InsightRecord {
    this.#db
      .prepare("INSERT OR IGNORE INTO insight (key, view, name, definition_fp, state) VALUES (?, ?, ?, ?, 'STALE')")
      .run(key, view, name, definitionFp);
    const record = this.get(key);
    if (!record) throw new Error(`Erkenntnis ${key} konnte nicht angelegt werden`);
    return record;
  }

  setState(key: string, state: InsightState): void {
    this.#db.prepare('UPDATE insight SET state = ? WHERE key = ?').run(state, key);
  }

  publish(key: string, publication: Publication, deps: readonly DepRecord[]): void {
    this.#transaction(() => {
      this.#db
        .prepare(
          `UPDATE insight SET definition_fp = ?, state = 'VALID', result = ?, text = ?, rationale = ?, cutoff_hash = ?,
             labels = ?, evaluated_at = ?, error = NULL, attempts = 0 WHERE key = ?`,
        )
        .run(
          publication.definitionFp,
          JSON.stringify(publication.result),
          publication.text,
          publication.rationale,
          publication.cutoffHash,
          JSON.stringify(publication.labels),
          publication.evaluatedAt,
          key,
        );
      this.#db.prepare('DELETE FROM dependency WHERE insight_key = ?').run(key);
      const insert = this.#db.prepare('INSERT INTO dependency (insight_key, kind, target, fingerprint) VALUES (?, ?, ?, ?)');
      for (const dep of deps) insert.run(key, dep.kind, dep.target, dep.fingerprint);
    });
  }

  fail(key: string, error: string): void {
    this.#db.prepare("UPDATE insight SET state = 'FAILED', error = ?, attempts = attempts + 1 WHERE key = ?").run(error, key);
  }

  deps(key: string): DepRecord[] {
    const rows = this.#db
      .prepare('SELECT kind, target, fingerprint FROM dependency WHERE insight_key = ? ORDER BY kind, target')
      .all(key) as DbRow[];
    return rows.map((row) => ({ kind: String(row.kind) as DepKind, target: String(row.target), fingerprint: String(row.fingerprint) }));
  }

  keysByDynamicTarget(target: string, mode: 'exact' | 'prefix'): { key: string; target: string }[] {
    const rows = (
      mode === 'exact'
        ? this.#db.prepare("SELECT insight_key, target FROM dependency WHERE kind = 'dynamic' AND target = ?").all(target)
        : this.#db
            .prepare("SELECT insight_key, target FROM dependency WHERE kind = 'dynamic' AND substr(target, 1, ?) = ?")
            .all(target.length, target)
    ) as DbRow[];
    return rows.map((row) => ({ key: String(row.insight_key), target: String(row.target) }));
  }

  markHintSeen(eventId: string, at: string): boolean {
    const result = this.#db.prepare('INSERT OR IGNORE INTO seen_hint (event_id, at) VALUES (?, ?)').run(eventId, at);
    return Number(result.changes) === 1;
  }

  log(key: string, event: string, reason: string, at: string): void {
    this.#db.prepare('INSERT INTO event_log (at, insight_key, event, reason) VALUES (?, ?, ?, ?)').run(at, key, event, reason);
  }

  logOf(key: string): LogEntry[] {
    const rows = this.#db.prepare('SELECT at, insight_key, event, reason FROM event_log WHERE insight_key = ? ORDER BY id').all(key) as DbRow[];
    return rows.map((row) => ({ at: String(row.at), insightKey: String(row.insight_key), event: String(row.event), reason: String(row.reason) }));
  }

  addMetric(metric: MetricRecord): void {
    this.#db
      .prepare(
        `INSERT INTO metric (at, run_id, run_kind, view, insight_key, outcome, reason, llm_calls, tokens_in, tokens_out,
           cost_usd, duration_ms, provider, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        metric.at, metric.runId, metric.runKind, metric.view, metric.insightKey, metric.outcome, metric.reason,
        metric.llmCalls, metric.tokensIn, metric.tokensOut, metric.costUsd, metric.durationMs, metric.provider, metric.model,
      );
  }

  metrics(filter: MetricFilter = {}): MetricRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter.runId !== undefined) { clauses.push('run_id = ?'); params.push(filter.runId); }
    if (filter.view !== undefined) { clauses.push('view = ?'); params.push(filter.view); }
    if (filter.insightKey !== undefined) { clauses.push('insight_key = ?'); params.push(filter.insightKey); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.#db.prepare(`SELECT * FROM metric ${where} ORDER BY id`).all(...params) as DbRow[];
    return rows.map((row) => ({
      at: String(row.at),
      runId: String(row.run_id),
      runKind: String(row.run_kind) as RunKind,
      view: String(row.view),
      insightKey: String(row.insight_key),
      outcome: String(row.outcome) as Outcome,
      reason: String(row.reason),
      llmCalls: Number(row.llm_calls),
      tokensIn: Number(row.tokens_in),
      tokensOut: Number(row.tokens_out),
      costUsd: Number(row.cost_usd),
      durationMs: Number(row.duration_ms),
      provider: nullableString(row.provider),
      model: nullableString(row.model),
    }));
  }

  setViewMembers(view: string, members: readonly { name: string; key: string }[]): void {
    this.#transaction(() => {
      this.#db.prepare('DELETE FROM view_member WHERE view = ?').run(view);
      const insert = this.#db.prepare('INSERT INTO view_member (view, name, insight_key) VALUES (?, ?, ?)');
      for (const member of members) insert.run(view, member.name, member.key);
    });
  }

  viewMembers(view: string): { name: string; key: string }[] {
    const rows = this.#db.prepare('SELECT name, insight_key FROM view_member WHERE view = ? ORDER BY name').all(view) as DbRow[];
    return rows.map((row) => ({ name: String(row.name), key: String(row.insight_key) }));
  }

  #transaction(work: () => void): void {
    this.#db.exec('BEGIN');
    try {
      work();
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function toInsight(row: DbRow): InsightRecord {
  return {
    key: String(row.key),
    view: String(row.view),
    name: String(row.name),
    definitionFp: String(row.definition_fp),
    state: String(row.state) as InsightState,
    result: row.result === null ? null : (JSON.parse(String(row.result)) as Json),
    text: nullableString(row.text),
    rationale: nullableString(row.rationale),
    cutoffHash: nullableString(row.cutoff_hash),
    labels: JSON.parse(String(row.labels)) as string[],
    evaluatedAt: nullableString(row.evaluated_at),
    error: nullableString(row.error),
    attempts: Number(row.attempts),
  };
}
