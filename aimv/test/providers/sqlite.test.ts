import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { SqliteProvider } from '../../src/providers/sqlite.ts';
import { tmpDir } from '../helpers/tmp.ts';

function setup(t: Parameters<typeof tmpDir>[0]): SqliteProvider {
  const file = join(tmpDir(t), 'daten.db');
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE tickets (id TEXT PRIMARY KEY, status TEXT, milestone_id TEXT, comment TEXT);
    CREATE TABLE milestones (id TEXT PRIMARY KEY, due TEXT);
    INSERT INTO tickets VALUES ('T-1', 'offen', 'M1', NULL), ('T-2', 'erledigt', 'M1', 'ok');
    INSERT INTO milestones VALUES ('M1', '2026-12-18');
  `);
  db.close();
  const provider = new SqliteProvider(file);
  t.after(() => provider.close());
  return provider;
}

test('select liefert Zeilen', (t) => {
  const provider = setup(t);
  const rows = provider.select('SELECT id, status FROM tickets ORDER BY id').map((row) => ({ ...row }));
  assert.deepEqual(rows, [{ id: 'T-1', status: 'offen' }, { id: 'T-2', status: 'erledigt' }]);
});

test('tablesOf findet gelesene Tabellen, nicht gleichnamige Spaltenteile', (t) => {
  const provider = setup(t);
  assert.deepEqual(provider.tablesOf('SELECT id, milestone_id FROM tickets'), ['tickets']);
  assert.deepEqual(
    provider.tablesOf('SELECT t.id FROM tickets t JOIN milestones m ON m.id = t.milestone_id'),
    ['milestones', 'tickets'],
  );
});

test('rowById liefert die ganze Zeile oder undefined', (t) => {
  const provider = setup(t);
  assert.deepEqual({ ...provider.rowById('tickets', 'T-2') }, { id: 'T-2', status: 'erledigt', milestone_id: 'M1', comment: 'ok' });
  assert.equal(provider.rowById('tickets', 'T-9'), undefined);
  assert.throws(() => provider.rowById('gibtsnicht', 'x'), /Unbekannte Tabelle gibtsnicht/);
});

test('identity enthält den absoluten Dateipfad', (t) => {
  const provider = setup(t);
  assert.match(provider.identity, /^sqlite:.*daten\.db$/);
});
