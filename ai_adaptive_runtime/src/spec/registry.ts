import type { DatabaseSync } from 'node:sqlite';
import { SpecError } from '../errors.ts';
import { inTransaction } from '../state/db.ts';
import { syncSearchIndex } from '../state/search.ts';
import { incompatibilities } from './compat.ts';
import { parseSpec } from './load.ts';
import type { Spec } from './types.ts';

export interface SpecVersionInfo {
  app: string;
  version: string;
  active: boolean;
  loadedAt: string;
}

export class SpecRegistry {
  readonly #db: DatabaseSync;
  readonly #cache = new Map<string, Spec>();

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  load(source: string): Spec {
    const spec = this.check(source);
    inTransaction(this.#db, () => this.activate(spec));
    return spec;
  }

  /** Parst die Spezifikation und prüft sie gegen gespeicherte und aktive Versionen, ohne etwas zu speichern. */
  check(source: string): Spec {
    const spec = parseSpec(source);
    const stored = this.source(spec.application, spec.version);
    if (stored !== undefined && stored !== source) {
      throw new SpecError(`${spec.application} ${spec.version} ist bereits mit anderem Inhalt geladen; neue Version vergeben`);
    }
    const active = this.active(spec.application);
    if (active && active.version !== spec.version) {
      const problems = incompatibilities(active, spec);
      if (problems.length > 0) {
        throw new SpecError(
          `${spec.application} ${spec.version} ist nicht kompatibel zu ${active.version}, Daten werden nicht migriert:\n- ${problems.join('\n- ')}`,
        );
      }
    }
    return spec;
  }

  /** Speichert die Version, falls neu, und aktiviert sie; läuft in der Transaktion des Aufrufers. */
  activate(spec: Spec): void {
    syncSearchIndex(this.#db, spec, this.active(spec.application));
    if (this.source(spec.application, spec.version) === undefined) {
      this.#db
        .prepare('INSERT INTO spec_versions (app, version, source, hashes, active, loaded_at) VALUES (?, ?, ?, ?, 0, ?)')
        .run(spec.application, spec.version, spec.source, JSON.stringify(spec.hashes), new Date().toISOString());
    }
    this.#db.prepare('UPDATE spec_versions SET active = (version = ?) WHERE app = ?').run(spec.version, spec.application);
    this.#cache.set(`${spec.application}@${spec.version}`, spec);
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

  activeVersion(app: string): string | undefined {
    const row = this.#db.prepare('SELECT version FROM spec_versions WHERE app = ? AND active = 1').get(app) as unknown as
      | { version: string }
      | undefined;
    return row?.version;
  }

  applications(): string[] {
    const rows = this.#db.prepare('SELECT DISTINCT app FROM spec_versions ORDER BY app').all() as unknown as { app: string }[];
    return rows.map((row) => row.app);
  }

  versions(): SpecVersionInfo[] {
    const rows = this.#db.prepare('SELECT app, version, active, loaded_at FROM spec_versions ORDER BY app, rowid').all() as unknown as {
      app: string;
      version: string;
      active: number;
      loaded_at: string;
    }[];
    return rows.map((row) => ({ app: row.app, version: row.version, active: row.active === 1, loadedAt: row.loaded_at }));
  }

  source(app: string, version: string): string | undefined {
    const row = this.#db.prepare('SELECT source FROM spec_versions WHERE app = ? AND version = ?').get(app, version) as unknown as
      | { source: string }
      | undefined;
    return row?.source;
  }
}
