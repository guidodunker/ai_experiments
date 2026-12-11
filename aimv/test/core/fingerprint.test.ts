import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalJson, fingerprint, pick, rowsFingerprint, toJson } from '../../src/core/fingerprint.ts';

test('canonicalJson sortiert Schlüssel rekursiv', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } }), '{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}');
});

test('canonicalJson macht undefined zu null', () => {
  assert.equal(canonicalJson({ a: undefined }), '{"a":null}');
});

test('fingerprint ist stabil gegenüber Schlüsselreihenfolge', () => {
  assert.equal(fingerprint({ a: 1, b: 2 }), fingerprint({ b: 2, a: 1 }));
  assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }));
});

test('rowsFingerprint ist unabhängig von der Zeilenreihenfolge und erkennt neue Zeilen', () => {
  const rows = [{ id: 'T-1', status: 'offen' }, { id: 'T-2', status: 'erledigt' }];
  assert.equal(rowsFingerprint(rows), rowsFingerprint([...rows].reverse()));
  assert.notEqual(rowsFingerprint(rows), rowsFingerprint([...rows, { id: 'T-3', status: 'offen' }]));
});

test('pick wählt Felder eines Objekts, ohne Felder bleibt der Wert ganz', () => {
  assert.deepEqual(pick({ a: 1, b: 2, c: 3 }, ['a', 'c']), { a: 1, c: 3 });
  assert.deepEqual(pick({ a: 1 }, undefined), { a: 1 });
  assert.equal(pick(5, ['a']), 5);
});

test('toJson macht Werte zu reinem JSON', () => {
  assert.deepEqual(toJson({ b: 1, a: undefined }), { a: null, b: 1 });
});
