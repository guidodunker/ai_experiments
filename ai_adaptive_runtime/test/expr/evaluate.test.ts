import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate, roundTo, type EntityReader } from '../../src/expr/evaluate.ts';
import { parseExpr } from '../../src/expr/parser.ts';
import type { Json } from '../../src/json.ts';

const items: Json[] = [
  { id: 'i1', price: 10, stock: 3 },
  { id: 'i2', price: 4.99, stock: 0 },
];
const reader: EntityReader = {
  isEntity: (name) => name === 'Item',
  all: () => items,
  get: (_type, id) => items.find((item) => (item as { id: string }).id === id) ?? null,
};
const run = (source: string, vars: Record<string, Json> = {}): Json =>
  evaluate(parseExpr(source), { vars: (name) => vars[name], entities: reader });

test('Arithmetik, Zeichenketten und Zahlenvergleich mit Toleranz', () => {
  assert.equal(run('1 + 2 * 3'), 7);
  assert.equal(run('10 / 4'), 2.5);
  assert.equal(run('-2 + 5'), 3);
  assert.equal(run("'a' + 'b'"), 'ab');
  assert.equal(run('0.1 + 0.2 == 0.3'), true);
  assert.equal(run("'b' > 'a'"), true);
});

test('Entitäten als Liste und per ID', () => {
  assert.equal(run("Item['i1'].stock"), 3);
  assert.equal(run("Item['x']"), null);
  assert.equal(run('count(Item)'), 2);
  assert.equal(run('all(Item, i => i.stock >= 0)'), true);
  assert.equal(run('any(Item, i => i.stock > 5)'), false);
  assert.equal(run('count(Item, i => i.stock == 0)'), 1);
  assert.equal(run('round(sum(Item, i => i.price), 2)'), 14.99);
});

test('Variablen, Objekte, Listen und fehlende Felder', () => {
  assert.equal(run('x.a', { x: { a: 1 } }), 1);
  assert.equal(run('x.missing', { x: {} }), null);
  assert.equal(run('l[1]', { l: [5, 6] }), 6);
  assert.deepEqual(run('{ n: x.a, l: [x.a, 2] }', { x: { a: 1 } }), { n: 1, l: [1, 2] });
  assert.equal(run('x == null', { x: null }), true);
});

test('Bedingungen und Kurzschluss', () => {
  assert.equal(run("if x > 1 then 'gross' else 'klein'", { x: 2 }), 'gross');
  assert.equal(run('not (true and false)'), true);
  assert.equal(run('false and x.a', { x: null }), false);
  assert.equal(run('true or x.a', { x: null }), true);
});

test('Rundung kaufmännisch', () => {
  assert.equal(run('round(9.505, 2)'), 9.51);
  assert.equal(run('round(10 * 0.95, 2)'), 9.5);
  assert.equal(roundTo(2.675, 2), 2.68);
});

test('Fehler', () => {
  assert.throws(() => run('x.a', { x: null }), /Feldzugriff \.a auf null/);
  assert.throws(() => run('1 / 0'), /Division durch 0/);
  assert.throws(() => run('unbekannt'), /Unbekannter Name unbekannt/);
  assert.throws(() => run("1 + 'a'"), /Zahl erwartet/);
  assert.throws(() => run('x => x'), /Lambda nur als Argument/);
  assert.throws(() => run('if 1 then 2 else 3'), /Wahrheitswert erwartet/);
  assert.throws(() => run('sum(Item, 1)'), /Lambda x => \.\.\./);
  assert.throws(() => run('1 < true'), /Vergleich < nur zwischen Zahlen oder Zeichenketten/);
});
