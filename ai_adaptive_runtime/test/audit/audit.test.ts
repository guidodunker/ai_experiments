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
