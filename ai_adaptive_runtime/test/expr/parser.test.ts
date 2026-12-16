import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freeIdentifiers, inputFields, type Expr } from '../../src/expr/ast.ts';
import { parseExpr } from '../../src/expr/parser.ts';
import type { Json } from '../../src/json.ts';

const lit = (value: Json): Expr => ({ kind: 'lit', value });

test('Punkt vor Strich', () => {
  assert.deepEqual(parseExpr('1 + 2 * 3'), {
    kind: 'binary',
    op: '+',
    left: lit(1),
    right: { kind: 'binary', op: '*', left: lit(2), right: lit(3) },
  });
});

test('Vergleich bindet stärker als and, not stärker als and', () => {
  assert.deepEqual(parseExpr('not a == 1 and b'), {
    kind: 'binary',
    op: 'and',
    left: { kind: 'unary', op: 'not', operand: { kind: 'binary', op: '==', left: { kind: 'ident', name: 'a' }, right: lit(1) } },
    right: { kind: 'ident', name: 'b' },
  });
});

test('Feldzugriff, Index, Funktionsaufruf mit Lambda', () => {
  const expr = parseExpr("sum(o.positions, x => x.quantity * x.unitPrice) == Item['p1'].price");
  assert.equal(expr.kind, 'binary');
  assert.deepEqual([...freeIdentifiers(expr)].sort(), ['Item', 'o']);
});

test('Listen, Objekte und Bedingungen', () => {
  assert.deepEqual(parseExpr("{ a: [1, 'x'], b: if true then 1 else 2, c: [] }"), {
    kind: 'object',
    entries: [
      { key: 'a', value: { kind: 'list', items: [lit(1), lit('x')] } },
      { key: 'b', value: { kind: 'cond', test: lit(true), then: lit(1), else: lit(2) } },
      { key: 'c', value: { kind: 'list', items: [] } },
    ],
  });
});

test('inputFields sammelt input.<feld>', () => {
  assert.deepEqual([...inputFields(parseExpr('input.a + count(input.b, x => x.c > input.d)'))].sort(), ['a', 'b', 'd']);
});

test('Fehler nennen Position und Quelle', () => {
  assert.throws(() => parseExpr('1 +'), /Ausdruck erwartet, gefunden Ende an Position 3 in: 1 \+/);
  assert.throws(() => parseExpr('eval(1)'), /Unbekannte Funktion eval/);
  assert.throws(() => parseExpr("'offen"), /nicht geschlossen/);
  assert.throws(() => parseExpr('a b'), /Ende erwartet/);
  assert.throws(() => parseExpr('a # b'), /Unerwartetes Zeichen '#'/);
});
