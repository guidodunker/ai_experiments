import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS entities (
  app TEXT NOT NULL, type TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, version INTEGER NOT NULL,
  PRIMARY KEY (app, type, id)
);
CREATE TABLE IF NOT EXISTS search_index (
  app TEXT NOT NULL, type TEXT NOT NULL, trigram TEXT NOT NULL, id TEXT NOT NULL,
  PRIMARY KEY (app, type, trigram, id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS spec_versions (
  app TEXT NOT NULL, version TEXT NOT NULL, source TEXT NOT NULL, hashes TEXT NOT NULL,
  active INTEGER NOT NULL, loaded_at TEXT NOT NULL,
  PRIMARY KEY (app, version)
);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY, app TEXT NOT NULL, operation TEXT NOT NULL, spec_version TEXT NOT NULL, version INTEGER NOT NULL,
  ir TEXT, status TEXT NOT NULL, dependencies TEXT NOT NULL, report TEXT NOT NULL, model TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY, app TEXT NOT NULL, operation TEXT NOT NULL, spec_version TEXT NOT NULL, type TEXT NOT NULL,
  reason TEXT NOT NULL, dependencies TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, closed_at TEXT
);
CREATE TABLE IF NOT EXISTS outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, app TEXT NOT NULL, event TEXT NOT NULL, payload TEXT NOT NULL,
  execution_id TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY, app TEXT NOT NULL, operation TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL, entry TEXT NOT NULL
);
`;

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA);
  return db;
}

export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
