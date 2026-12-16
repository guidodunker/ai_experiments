import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonical, hashOf, isRecord } from '../src/json.ts';

test('canonical sortiert Schlüssel rekursiv und lässt undefined weg', () => {
  assert.equal(
    canonical({ b: 1, a: { d: [2, { y: 1, x: 0 }], c: null, u: undefined } }),
    '{"a":{"c":null,"d":[2,{"x":0,"y":1}]},"b":1}',
  );
});

test('hashOf ist unabhängig von der Schlüsselreihenfolge', () => {
  assert.equal(hashOf({ a: 1, b: 2 }), hashOf({ b: 2, a: 1 }));
  assert.notEqual(hashOf({ a: 1 }), hashOf({ a: 2 }));
  assert.match(hashOf('x'), /^[0-9a-f]{64}$/);
});

test('isRecord erkennt nur Objekte', () => {
  assert.equal(isRecord({}), true);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord('a'), false);
});
