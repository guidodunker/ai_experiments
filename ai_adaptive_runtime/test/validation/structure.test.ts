import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { PlanSchema } from '../../src/ir/plan.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { validateStructure } from '../../src/validation/structure.ts';
import { planOf, SPEC_V1 } from '../helpers/spec.ts';

const spec = parseSpec(SPEC_V1);
const registry = builtinCapabilities();
const check = (plan: unknown, operation = 'CreateOrder'): string[] =>
  validateStructure(PlanSchema.parse(plan), spec, operation, registry).errors;

test('die Fixture-Pläne der Bestellverwaltung sind strukturell gültig', () => {
  for (const operation of ['CreateOrder', 'CancelOrder', 'CalculateOffer', 'UpdateCustomer']) {
    assert.deepEqual(validateStructure(planOf(operation), spec, operation, registry).errors, [], operation);
  }
});

test('ermittelt gelesene und geschriebene Entitäten', () => {
  const result = validateStructure(planOf('CreateOrder'), spec, 'CreateOrder', registry);
  assert.deepEqual([...result.reads].sort(), ['Customer', 'Product']);
  assert.deepEqual([...result.writes].sort(), ['Order', 'Product']);
  assert.deepEqual([...result.entityRefs], []);
});

test('meldet unbekannte Capabilities, Argumentfehler und mehrdeutige Schritte', () => {
  const errors = check({
    operation: 'CreateOrder',
    steps: [
      { sql: { statement: 'DELETE FROM entities' } },
      { assert: { cond: 'true', error: 'kaputt' } },
      { let: { name: 'a', expr: '1' }, set: { name: 'a', expr: '2' } },
    ],
  });
  assert.equal(errors.length, 3);
  assert.match(errors[0]!, /^\[0\]: unbekannte Capability sql/);
  assert.match(errors[1]!, /^\[1\] assert: [\s\S]*GROSSBUCHSTABEN/);
  assert.match(errors[2]!, /^\[2\]: ein Schritt braucht genau einen Schlüssel/);
});

test('meldet ungebundene Namen, nicht deklarierte Eingaben und Bindungsfehler', () => {
  const errors = check({
    operation: 'CreateOrder',
    steps: [
      { let: { name: 'total', expr: 'price * 2' } },
      { let: { name: 'x', expr: 'input.coupon' } },
      { let: { name: 'x', expr: '1' } },
      { set: { name: 'y', expr: '1' } },
      { foreach: { in: 'input.positions', as: 'pos', steps: [{ let: { name: 'inner', expr: 'pos.quantity' } }] } },
      { return: { expr: 'inner' } },
      { let: { name: 'z', expr: '1 +' } },
    ],
  });
  assert.deepEqual(errors.slice(0, 5), [
    '[0] let: Name price ist nicht gebunden',
    '[1] let: input.coupon ist nicht deklariert',
    '[2] let: x ist bereits gebunden',
    '[3] set: y ist nicht gebunden',
    '[5] return: Name inner ist nicht gebunden',
  ]);
  assert.match(errors[5]!, /^\[6\] let: Ausdruck erwartet/);
});

test('prüft Entitäten, Felder, Pflichtfelder, Ereignisse, Regeln und Operation', () => {
  const errors = check({
    operation: 'CancelOrder',
    implements: ['rule:Rabatt'],
    steps: [
      { load: { entity: 'Invoice', id: 'input.customerId', as: 'invoice' } },
      { update: { entity: 'Product', id: 'input.customerId', set: { color: "'rot'" } } },
      { create: { entity: 'Order', values: { customer: 'input.customerId' } } },
      { emit: { event: 'OrderShipped' } },
      { load: { entity: 'OrderPosition', id: 'input.customerId', as: 'position' } },
    ],
  });
  assert.deepEqual(errors, [
    'Plan gehört zu CancelOrder, erwartet CreateOrder',
    'implements: Regel rule:Rabatt unbekannt',
    '[0] load: Entität Invoice unbekannt',
    '[1] update: Product.color ist kein Feld',
    '[2] create: Order.positions fehlt',
    '[2] create: Order.totalPrice fehlt',
    '[2] create: Order.status fehlt',
    '[3] emit: Ereignis OrderShipped steht nicht in emits von CreateOrder',
    '[4] load: OrderPosition ist eingebettet und nur über die Besitzer-Entität erreichbar',
  ]);
});

test('Namen aus foreach gelten nur im Durchlauf, verschachtelte Pfade', () => {
  const errors = check({
    operation: 'CreateOrder',
    steps: [{ foreach: { in: 'input.positions', as: 'pos', steps: [{ set: { name: 'pos2', expr: 'pos' } }] } }],
  });
  assert.deepEqual(errors, ['[0].foreach.steps[0] set: pos2 ist nicht gebunden']);
});
