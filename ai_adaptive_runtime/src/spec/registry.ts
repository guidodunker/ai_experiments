import type { DatabaseSync } from 'node:sqlite';
import { SpecError } from '../errors.ts';
import { inTransaction } from '../state/db.ts';
import { parseSpec } from './load.ts';
import type { Spec } from './types.ts';

export class SpecRegistry {
  readonly #db: DatabaseSync;
  readonly #cache = new Map<string, Spec>();

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  load(source: string): Spec {
    const spec = parseSpec(source);
    const existing = this.#db
      .prepare('SELECT source FROM spec_versions WHERE app = ? AND version = ?')
      .get(spec.application, spec.version) as unknown as { source: string } | undefined;
    if (existing && existing.source !== source) {
      throw new SpecError(`${spec.application} ${spec.version} ist bereits mit anderem Inhalt geladen; neue Version vergeben`);
    }
    inTransaction(this.#db, () => {
      if (!existing) {
        this.#db
          .prepare('INSERT INTO spec_versions (app, version, source, hashes, active, loaded_at) VALUES (?, ?, ?, ?, 0, ?)')
          .run(spec.application, spec.version, source, JSON.stringify(spec.hashes), new Date().toISOString());
      }
      this.#db.prepare('UPDATE spec_versions SET active = (version = ?) WHERE app = ?').run(spec.version, spec.application);
    });
    this.#cache.set(`${spec.application}@${spec.version}`, spec);
    return spec;
  }

  active(app: string): Spec | undefined {
    const row = this.#db
      .prepare('SELECT version, source FROM spec_versions WHERE app = ? AND active = 1')
      .get(app) as unknown as { version: string; source: string } | undefined;
    if (!row) return undefined;
    const key = `${app}@${row.version}`;
    let spec = this.#cache.get(key);
    if (!spec) {
      spec = parseSpec(row.source);
      this.#cache.set(key, spec);
    }
    return spec;
  }

  applications(): string[] {
    const rows = this.#db.prepare('SELECT DISTINCT app FROM spec_versions ORDER BY app').all() as unknown as { app: string }[];
    return rows.map((row) => row.app);
  }
}
