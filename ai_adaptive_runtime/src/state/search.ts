import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { isRecord, type Json } from '../json.ts';
import type { Spec } from '../spec/types.ts';

/** Suchbegriffe kürzer als ein Trigramm können den Index nicht nutzen und durchsuchen alle Entitäten des Typs. */
const GRAM = 3;
/** Häufigkeiten werden nur bis hierher gezählt; es geht nur darum, die seltensten Trigramme zu finden. */
const COUNT_CAP = 20_000;

const SQL = {
  insert: 'INSERT OR IGNORE INTO search_index (app, type, trigram, id) VALUES (?, ?, ?, ?)',
  remove: 'DELETE FROM search_index WHERE app = ? AND type = ? AND trigram = ? AND id = ?',
  frequency: 'SELECT count(*) AS n FROM (SELECT 1 FROM search_index WHERE app = ? AND type = ? AND trigram = ? LIMIT ?)',
  candidates: `SELECT a.id FROM search_index a
    JOIN search_index b ON b.app = a.app AND b.type = a.type AND b.trigram = ? AND b.id = a.id
    WHERE a.app = ? AND a.type = ? AND a.trigram = ? ORDER BY a.id`,
  entity: 'SELECT data FROM entities WHERE app = ? AND type = ? AND id = ?',
  all: 'SELECT id, data FROM entities WHERE app = ? AND type = ? ORDER BY id',
} as const;

const statements = new WeakMap<DatabaseSync, Map<string, StatementSync>>();

function statement(db: DatabaseSync, sql: string): StatementSync {
  let cache = statements.get(db);
  if (!cache) statements.set(db, (cache = new Map()));
  let prepared = cache.get(sql);
  if (!prepared) cache.set(sql, (prepared = db.prepare(sql)));
  return prepared;
}

export function trigrams(text: string): Set<string> {
  const chars = Array.from(text.toLowerCase());
  const result = new Set<string>();
  for (let i = 0; i + GRAM <= chars.length; i++) result.add(chars.slice(i, i + GRAM).join(''));
  return result;
}

// Trigrams are collected per field so that none spans two fields.
function entityTrigrams(spec: Spec, type: string, data: Json | null): Set<string> {
  const grams = new Set<string>();
  const fields = spec.search[type];
  if (!fields || !isRecord(data)) return grams;
  for (const field of fields) {
    const value = data[field];
    if (typeof value === 'string') for (const gram of trigrams(value)) grams.add(gram);
  }
  return grams;
}

/** Gleicht die Index-Einträge einer Entität von `before` (null bei einer neuen) auf `after` ab. */
export function indexEntity(db: DatabaseSync, spec: Spec, type: string, id: string, before: Json | null, after: Json): void {
  if (!spec.search[type]) return;
  const old = entityTrigrams(spec, type, before);
  const next = entityTrigrams(spec, type, after);
  const app = spec.application;
  for (const gram of old) if (!next.has(gram)) statement(db, SQL.remove).run(app, type, gram, id);
  for (const gram of next) if (!old.has(gram)) statement(db, SQL.insert).run(app, type, gram, id);
}

/**
 * Gleicht den Index an die Suchfelder von `next` an: Typen mit geänderten Feldern werden neu indexiert, Typen ohne
 * Suchfelder entfernt. Läuft in der Transaktion des Aufrufers.
 */
export function syncSearchIndex(db: DatabaseSync, next: Spec, previous: Spec | undefined): void {
  const app = next.application;
  const indexed = db.prepare('SELECT DISTINCT type FROM search_index WHERE app = ?').all(app) as unknown as { type: string }[];
  for (const { type } of indexed) {
    if (!next.search[type]) db.prepare('DELETE FROM search_index WHERE app = ? AND type = ?').run(app, type);
  }
  for (const [type, fields] of Object.entries(next.search)) {
    if (previous && JSON.stringify(previous.search[type]) === JSON.stringify(fields)) continue;
    db.prepare('DELETE FROM search_index WHERE app = ? AND type = ?').run(app, type);
    for (const row of statement(db, SQL.all).iterate(app, type) as Iterable<{ id: string; data: string }>) {
      indexEntity(db, next, type, row.id, null, JSON.parse(row.data) as Json);
    }
  }
}

/** Entitäten, deren Suchfelder `term` ohne Beachtung von Groß- und Kleinschreibung enthalten, sortiert nach id. */
export function searchEntities(db: DatabaseSync, spec: Spec, type: string, term: string): Json[] {
  const app = spec.application;
  const fields = spec.search[type] ?? [];
  const needle = term.toLowerCase();
  const matches = (data: Record<string, Json>): boolean =>
    fields.some((field) => typeof data[field] === 'string' && (data[field] as string).toLowerCase().includes(needle));

  const grams = [...trigrams(term)];
  if (grams.length === 0) {
    const result: Json[] = [];
    for (const row of statement(db, SQL.all).iterate(app, type) as Iterable<{ id: string; data: string }>) {
      const data = JSON.parse(row.data) as Record<string, Json>;
      if (matches(data)) result.push({ id: row.id, ...data });
    }
    return result;
  }

  // The two rarest trigrams bound the candidates; frequent ones (e.g. "ein") would only add work.
  const ranked = grams
    .map((gram) => ({ gram, n: (statement(db, SQL.frequency).get(app, type, gram, COUNT_CAP) as { n: number }).n }))
    .sort((a, b) => a.n - b.n);
  if (ranked[0]!.n === 0) return [];
  const first = ranked[0]!.gram;
  const second = ranked[1]?.gram ?? first;
  const ids = (statement(db, SQL.candidates).all(second, app, type, first) as unknown as { id: string }[]).map((row) => row.id);

  // The trigrams only narrow the candidates; whether the term really occurs in one field is checked here.
  const result: Json[] = [];
  for (const id of ids) {
    const row = statement(db, SQL.entity).get(app, type, id) as { data: string } | undefined;
    if (!row) continue;
    const data = JSON.parse(row.data) as Record<string, Json>;
    if (matches(data)) result.push({ id, ...data });
  }
  return result;
}
