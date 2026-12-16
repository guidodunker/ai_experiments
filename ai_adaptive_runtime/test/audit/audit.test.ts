import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuditLog, explain, type AuditEntry } from '../../src/audit/audit.ts';
import { openDatabase } from '../../src/state/db.ts';

const entry: AuditEntry = {
  id: 'exec-1',
  application: 'Shop',
  specVersion: '1',
  operation: 'Reserve',
  actor: { id: 'kim', roles: ['MEMBER'] },
  planId: 'plan-1',
  planVersion: 2,
  executionMode: 'CACHED',
  aiInvocations: 0,
  tokensIn: 0,
  tokensOut: 0,
  costUsd: 0,
  validation: { input: 'PASSED', policy: 'PASSED', invariants: 'PASSED' },
  result: 'SUCCESS',
  value: { ok: true },
  trace: [{ path: '0', step: 'load' }, { path: '1', step: 'update' }],
  changes: [
    { type: 'Item', id: 'i1', before: { id: 'i1', stock: 3, name: 'A' }, after: { id: 'i1', stock: 2, name: 'A' } },
    { type: 'Ticket', id: 't1', before: null, after: { id: 't1' } },
  ],
  durationMs: 4,
  createdAt: '2026-12-16T10:00:00.000Z',
};

test('schreibt, liest und listet Audit-Einträge', () => {
  const audit = new AuditLog(openDatabase(':memory:'));
  audit.write(entry);
  audit.write({ ...entry, id: 'exec-2', application: 'Other' });
  assert.deepEqual(audit.get('exec-1'), entry);
  assert.equal(audit.get('exec-9'), undefined);
  assert.deepEqual(audit.list().map((item) => item.id), ['exec-2', 'exec-1']);
  assert.deepEqual(audit.list('Shop').map((item) => item.id), ['exec-1']);
});

test('erklärt eine Ausführung aus den gespeicherten Fakten', () => {
  assert.equal(
    explain(entry),
    [
      'Ausführung exec-1 am 2026-12-16T10:00:00.000Z',
      'Anwendung Shop 1, Operation Reserve',
      'Actor kim mit Rollen MEMBER',
      'Plan plan-1 Version 2, Modus CACHED, KI-Aufrufe 0',
      'Prüfungen: Eingabe PASSED, Policy PASSED, Invarianten PASSED',
      'Ergebnis: SUCCESS',
      'Schritte: 0 load, 1 update',
      'Änderungen:',
      '  Item i1 geändert: stock 3 → 2',
      '  Ticket t1 angelegt',
    ].join('\n'),
  );
  assert.match(explain({ ...entry, planId: null, planVersion: null, result: 'FORBIDDEN', message: 'nein', trace: [], changes: [] }), /Kein Plan[\s\S]*Ergebnis: FORBIDDEN \(nein\)[\s\S]*Änderungen: keine/);
});

test('ein Probelauf wird in der Erklärung genannt', () => {
  assert.match(explain({ ...entry, dryRun: true }), /Modus CACHED, KI-Aufrufe 0\nProbelauf: Änderungen geprüft und verworfen\nPrüfungen/);
  assert.doesNotMatch(explain(entry), /Probelauf/);
});

test('Kosten und Statistik je Anwendung und Operation', () => {
  const audit = new AuditLog(openDatabase(':memory:'));
  const run = (id: string, application: string, operation: string, executionMode: AuditEntry['executionMode'], costUsd: number, durationMs: number): AuditEntry => {
    const planned = executionMode === 'INTERPRETIVE';
    return { ...entry, id, application, operation, executionMode, aiInvocations: planned ? 1 : 0, tokensIn: planned ? 100 : 0, tokensOut: planned ? 40 : 0, costUsd, durationMs };
  };
  audit.write(run('e1', 'Shop', 'Reserve', 'INTERPRETIVE', 0.25, 30));
  audit.write(run('e2', 'Shop', 'Reserve', 'CACHED', 0, 5));
  audit.write(run('e3', 'Shop', 'Cancel', 'INTERPRETIVE', 0.5, 20));
  audit.write(run('e4', 'Other', 'Reserve', 'INTERPRETIVE', 1, 10));
  assert.equal(audit.spentUsd('Shop'), 0.75);
  assert.equal(audit.spentUsd('Leer'), 0);
  assert.deepEqual(audit.stats('Shop'), [
    { app: 'Shop', operation: 'Cancel', executions: 1, interpretive: 1, cached: 0, aiInvocations: 1, tokensIn: 100, tokensOut: 40, costUsd: 0.5, durationMs: 20 },
    { app: 'Shop', operation: 'Reserve', executions: 2, interpretive: 1, cached: 1, aiInvocations: 1, tokensIn: 100, tokensOut: 40, costUsd: 0.25, durationMs: 35 },
  ]);
  assert.deepEqual(audit.stats().map((row) => row.app), ['Other', 'Shop', 'Shop']);
});
