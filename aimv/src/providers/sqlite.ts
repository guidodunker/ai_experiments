import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DataProvider, ProviderFactory, Row } from '../spi/types.ts';

export class SqliteProvider implements DataProvider {
  readonly identity: string;
  readonly #db: DatabaseSync;
  #closed = false;

  constructor(file: string) {
    const absolute = resolve(file);
    this.#db = new DatabaseSync(absolute);
    this.identity = `sqlite:${absolute}`;
  }

  select(query: string): Row[] {
    return this.#db.prepare(query).all() as Row[];
  }

  // Überschätzt eher: Jeder Bezeichner, der wie eine Tabelle heißt, zählt. Das kostet höchstens eine Fingerprint-Prüfung.
  tablesOf(query: string): string[] {
    const words = new Set(query.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? []);
    return this.#tableNames().filter((table) => words.has(table.toLowerCase())).sort();
  }

  rowById(table: string, id: string | number): Row | undefined {
    if (!this.#tableNames().includes(table)) throw new Error(`Unbekannte Tabelle ${table}`);
    return this.#db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(id) as Row | undefined;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#db.close();
  }

  #tableNames(): string[] {
    const rows = this.#db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").all() as { name: string }[];
    return rows.map((row) => row.name);
  }
}

export const sqliteProviderFactory: ProviderFactory = (config, context) => {
  if (typeof config.db !== 'string') throw new Error('sqlite-Quelle braucht "db"');
  return new SqliteProvider(resolve(context.dataDir, config.db));
};
