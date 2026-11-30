import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Jede Schemaänderung ist ein neuer Eintrag am Ende. Bestehende Einträge nie ändern: Sie liefen schon. */
const MIGRATIONS: string[] = []

export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
  const row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined
  if (row === undefined) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run()
  for (let version = row?.version ?? 0; version < MIGRATIONS.length; version++) {
    db.exec(MIGRATIONS[version] ?? '')
    db.prepare('UPDATE schema_version SET version = ?').run(version + 1)
  }
  return db
}
