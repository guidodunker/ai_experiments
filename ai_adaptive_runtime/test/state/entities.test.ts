import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpec } from '../../src/spec/load.ts';
import { inTransaction, openDatabase } from '../../src/state/db.ts';
import { EntityStore } from '../../src/state/entities.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

function store() {
  const spec = parseSpec(SPEC_V1);
  const db = openDatabase(':memory:');
  return { db, spec, entities: new EntityStore(db, 'OrderManagement', spec) };
}

test('legt an, liest und ändert Entitäten mit Änderungsprotokoll', () => {
  const { entities } = store();
  entities.create('Product', 'p1', { name: 'Stift', price: 9.999, stock: 3 });
  assert.deepEqual(entities.get('Product', 'p1'), { id: 'p1', name: 'Stift', price: 10, stock: 3 });
  entities.update('Product', 'p1', { stock: 1 });
  assert.deepEqual(entities.get('Product', 'p1'), { id: 'p1', name: 'Stift', price: 10, stock: 1 });
  assert.deepEqual(
    entities.changes.map((change) => [change.type, change.id, change.before === null ? 'neu' : 'geändert']),
    [['Product', 'p1', 'neu'], ['Product', 'p1', 'geändert']],
  );
  assert.equal(entities.isEntity('Product'), true);
  assert.equal(entities.isEntity('OrderPosition'), false);
});

test('prüft Typen, Pflichtfelder, Referenzen und eingebettete Listen', () => {
  const { entities } = store();
  entities.create('Customer', 'c1', { name: 'Kim', email: 'kim@example.org' });
  entities.create('Product', 'p1', { name: 'Stift', price: 10, stock: 3 });
  assert.throws(() => entities.create('Product', 'p2', { name: 'X', price: 1, stock: 1.5 }), /Product\.stock: Wert 1\.5 passt nicht zu Typ Integer/);
  assert.throws(() => entities.create('Product', 'p3', { name: 'X', price: 1 }), /Product\.stock fehlt/);
  assert.throws(() => entities.create('Product', 'p4', { name: 'X', price: 1, stock: 1, color: 'rot' }), /unbekanntes Feld color/);
  assert.throws(() => entities.create('Product', 'p1', { name: 'X', price: 1, stock: 1 }), /Product p1 existiert bereits/);
  assert.throws(
    () => entities.create('Order', 'o1', { customer: 'c9', positions: [], totalPrice: 0, status: 'CONFIRMED' }),
    /Order\.customer: Customer c9 existiert nicht/,
  );
  assert.throws(
    () => entities.create('Order', 'o2', { customer: 'c1', positions: [{ product: 'p1', quantity: 1 }], totalPrice: 10, status: 'CONFIRMED' }),
    /OrderPosition\.unitPrice fehlt/,
  );
  assert.throws(() => entities.create('Order', 'o3', { customer: 'c1', positions: [], totalPrice: 0, status: 'OPEN' }), /Order\.status/);
  assert.throws(() => entities.create('OrderPosition', 'x', {}), /eingebettet/);
  assert.throws(() => entities.update('Product', 'p9', { stock: 1 }), /Product p9 existiert nicht/);
  assert.throws(() => entities.update('Product', 'p1', { id: 'p2' }), /id ist nicht änderbar/);
});

test('trennt Anwendungen und liefert stabile Schnappschüsse', () => {
  const { db, spec, entities } = store();
  const other = new EntityStore(db, 'Other', spec);
  entities.create('Product', 'p1', { name: 'Stift', price: 10, stock: 3 });
  assert.equal(other.get('Product', 'p1'), null);
  const before = entities.snapshot();
  other.create('Product', 'p1', { name: 'Fremd', price: 1, stock: 1 });
  assert.equal(entities.snapshot(), before);
  assert.equal(entities.all('Product').length, 1);
});

test('inTransaction rollt bei Fehlern zurück', () => {
  const { db, entities } = store();
  assert.throws(() =>
    inTransaction(db, () => {
      entities.create('Product', 'p1', { name: 'Stift', price: 10, stock: 3 });
      throw new Error('Abbruch');
    }),
  /Abbruch/);
  assert.equal(entities.get('Product', 'p1'), null);
});
