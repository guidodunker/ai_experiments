import type { DatabaseSync } from 'node:sqlite';
import { ExecutionError } from '../errors.ts';
import type { EntityReader } from '../expr/evaluate.ts';
import { canonical, isRecord, type Json } from '../json.ts';
import type { Spec } from '../spec/types.ts';
import { normalizeEntity } from './normalize.ts';
import { indexEntity, searchEntities } from './search.ts';

export interface Change {
  type: string;
  id: string;
  before: Json | null;
  after: Json;
}

export class EntityStore implements EntityReader {
  readonly changes: Change[] = [];
  readonly #db: DatabaseSync;
  readonly #app: string;
  readonly #spec: Spec;

  constructor(db: DatabaseSync, app: string, spec: Spec) {
    this.#db = db;
    this.#app = app;
    this.#spec = spec;
  }

  isEntity(name: string): boolean {
    const entity = this.#spec.entities[name];
    return entity !== undefined && !entity.embedded;
  }

  get(type: string, id: string): Json | null {
    const row = this.#db
      .prepare('SELECT data FROM entities WHERE app = ? AND type = ? AND id = ?')
      .get(this.#app, type, id) as unknown as { data: string } | undefined;
    return row ? { id, ...(JSON.parse(row.data) as Record<string, Json>) } : null;
  }

  all(type: string): Json[] {
    const rows = this.#db
      .prepare('SELECT id, data FROM entities WHERE app = ? AND type = ? ORDER BY id')
      .all(this.#app, type) as unknown as { id: string; data: string }[];
    return rows.map((row) => ({ id: row.id, ...(JSON.parse(row.data) as Record<string, Json>) }));
  }

  create(type: string, id: string, data: Record<string, Json>): Json {
    this.#requireRoot(type);
    if (this.get(type, id) !== null) throw new ExecutionError(`${type} ${id} existiert bereits`);
    const normalized = normalizeEntity(this.#spec, type, data, (refType, refId) => this.get(refType, refId) !== null);
    this.#db
      .prepare('INSERT INTO entities (app, type, id, data, version) VALUES (?, ?, ?, ?, 1)')
      .run(this.#app, type, id, JSON.stringify(normalized));
    indexEntity(this.#db, this.#spec, type, id, null, normalized);
    const after = { id, ...normalized };
    this.changes.push({ type, id, before: null, after });
    return after;
  }

  update(type: string, id: string, changes: Record<string, Json>): Json {
    this.#requireRoot(type);
    if ('id' in changes) throw new ExecutionError('id ist nicht änderbar');
    const before = this.get(type, id);
    if (!isRecord(before)) throw new ExecutionError(`${type} ${id} existiert nicht`);
    const current: Record<string, Json> = { ...before };
    delete current.id;
    const normalized = normalizeEntity(this.#spec, type, { ...current, ...changes }, (refType, refId) => this.get(refType, refId) !== null);
    this.#db
      .prepare('UPDATE entities SET data = ?, version = version + 1 WHERE app = ? AND type = ? AND id = ?')
      .run(JSON.stringify(normalized), this.#app, type, id);
    indexEntity(this.#db, this.#spec, type, id, current, normalized);
    const after = { id, ...normalized };
    this.changes.push({ type, id, before, after });
    return after;
  }

  search(type: string, term: string): Json[] {
    this.#requireRoot(type);
    if (!this.#spec.search[type]) throw new ExecutionError(`${type} hat keine durchsuchbaren Felder`);
    return searchEntities(this.#db, this.#spec, type, term);
  }

  snapshot(): string {
    return canonical(this.#db.prepare('SELECT type, id, data FROM entities WHERE app = ? ORDER BY type, id').all(this.#app));
  }

  #requireRoot(type: string): void {
    const entity = this.#spec.entities[type];
    if (!entity) throw new ExecutionError(`Unbekannte Entität ${type}`);
    if (entity.embedded) throw new ExecutionError(`${type} ist eingebettet und wird nur über die Besitzer-Entität gespeichert`);
  }
}
