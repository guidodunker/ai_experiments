import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { describeOutcome, executePlan, precheck, type Outcome, type PlanRunOptions } from '../../src/engine/execute.ts';
import { PlanSchema, type Plan } from '../../src/ir/plan.ts';
import type { Json } from '../../src/json.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { openDatabase } from '../../src/state/db.ts';
import { EntityStore } from '../../src/state/entities.ts';
import type { Actor } from '../../src/validation/runtime-checks.ts';
import { tempDbPath } from '../helpers/runtime.ts';
import { planOf, SPEC_V1 } from '../helpers/spec.ts';

const customer: Actor = { id: 'kim', roles: ['CUSTOMER'] };
const admin: Actor = { id: 'ada', roles: ['ADMIN'] };

function setup() {
  const spec = parseSpec(SPEC_V1);
  const db = openDatabase(':memory:');
  const entities = new EntityStore(db, spec.application, spec);
  entities.create('Customer', 'c1', { name: 'Kim', email: 'kim@example.org' });
  entities.create('Product', 'p1', { name: 'Stift', price: 10, stock: 20 });
  entities.create('Product', 'p2', { name: 'Block', price: 4.99, stock: 5 });
  return { spec, db, entities, registry: builtinCapabilities() };
}

type Setup = ReturnType<typeof setup>;

function exec(ctx: Setup, operation: string, input: Json, actor: Actor = customer, plan: Plan = planOf(operation), options: PlanRunOptions = {}): Outcome {
  const pre = precheck(ctx.spec, operation, input, actor);
  return pre.ok ? executePlan(ctx.db, ctx.spec, plan, pre.input, ctx.registry, 'exec-test', options) : pre.outcome;
}

const stock = (ctx: Setup, id: string): number => (ctx.entities.get('Product', id) as { stock: number }).stock;

test('CreateOrder bucht Bestand, berechnet Rabatt und schreibt die Outbox', () => {
  const ctx = setup();
  const outcome = exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 10 }, { productId: 'p2', quantity: 2 }] });
  assert.equal(outcome.status, 'SUCCESS', describeOutcome(outcome));
  const value = outcome.value as { orderId: string; totalPrice: number };
  assert.equal(value.totalPrice, 104.98);
  assert.equal(stock(ctx, 'p1'), 10);
  assert.equal(stock(ctx, 'p2'), 3);
  const orders = ctx.entities.all('Order') as { id: string; status: string; positions: { unitPrice: number }[] }[];
  assert.deepEqual(orders.map((order) => [order.id, order.status, order.positions.map((p) => p.unitPrice)]), [[value.orderId, 'CONFIRMED', [9.5, 4.99]]]);
  const outbox = ctx.db.prepare('SELECT event, execution_id FROM outbox').all().map((row) => ({ ...row }));
  assert.deepEqual(outbox, [{ event: 'OrderConfirmed', execution_id: 'exec-test' }]);
  assert.deepEqual(outcome.trace.slice(0, 5).map((entry) => `${entry.path} ${entry.step}`), ['0 load', '1 assert', '2 assert', '3 let', '4 foreach']);
  assert.equal(outcome.trace[5]?.path, '4.0');
  assert.equal(outcome.changes.length, 3);
});

test('REJECTED rollt alle Änderungen zurück, auch die der ersten Position', () => {
  const ctx = setup();
  const before = ctx.entities.snapshot();
  const outcome = exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 2 }, { productId: 'p2', quantity: 6 }] });
  assert.equal(outcome.status, 'REJECTED');
  assert.equal(outcome.error, 'INSUFFICIENT_STOCK');
  assert.equal(ctx.entities.snapshot(), before);
  assert.deepEqual(outcome.changes, []);
  assert.equal(ctx.db.prepare('SELECT count(*) AS n FROM outbox').get()?.n, 0);
});

test('Invarianten setzt die Runtime unabhängig vom Plan durch', () => {
  const ctx = setup();
  const plan = PlanSchema.parse({ operation: 'UpdateCustomer', steps: [{ update: { entity: 'Product', id: "'p1'", set: { stock: '-1' } } }] });
  const outcome = exec(ctx, 'UpdateCustomer', { customerId: 'c1' }, admin, plan);
  assert.equal(outcome.status, 'INVARIANT_VIOLATED');
  assert.deepEqual(outcome.violated, ['stock-nonneg']);
  assert.equal(stock(ctx, 'p1'), 20);
});

test('Laufzeitfehler werden zu EXECUTION_ERROR mit Rollback', () => {
  const ctx = setup();
  const plan = PlanSchema.parse({
    operation: 'UpdateCustomer',
    steps: [
      { update: { entity: 'Product', id: "'p1'", set: { stock: '1' } } },
      { let: { name: 'broken', expr: 'input.customerId.length' } },
    ],
  });
  const outcome = exec(ctx, 'UpdateCustomer', { customerId: 'c1' }, admin, plan);
  assert.equal(outcome.status, 'EXECUTION_ERROR');
  assert.match(outcome.message ?? '', /Feldzugriff \.length auf string "c1"/);
  assert.equal(stock(ctx, 'p1'), 20);
});

test('precheck prüft Operation, Eingabe und Policy', () => {
  const ctx = setup();
  const invalid = precheck(ctx.spec, 'CreateOrder', { customerId: 'c1' }, admin);
  assert.equal(invalid.ok ? 'ok' : invalid.outcome.status, 'INVALID_INPUT');
  const forbidden = precheck(ctx.spec, 'CreateOrder', { customerId: 'c1', positions: [] }, admin);
  assert.equal(forbidden.ok ? 'ok' : forbidden.outcome.status, 'FORBIDDEN');
  assert.match(forbidden.ok ? '' : forbidden.outcome.message ?? '', /Rollen ADMIN dürfen CreateOrder nicht ausführen/);
  const unknown = precheck(ctx.spec, 'DeleteAll', {}, customer);
  assert.match(unknown.ok ? '' : unknown.outcome.message ?? '', /DeleteAll ist in OrderManagement 1\.0 nicht definiert/);
  assert.equal(precheck(ctx.spec, 'CreateOrder', { customerId: 'c1', positions: [] }, customer).ok, true);
});

test('CancelOrder gibt Bestand zurück und lässt sich nur einmal ausführen', () => {
  const ctx = setup();
  const created = exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 4 }] });
  const orderId = (created.value as { orderId: string }).orderId;
  const cancelled = exec(ctx, 'CancelOrder', { orderId });
  assert.equal(cancelled.status, 'SUCCESS', describeOutcome(cancelled));
  assert.equal(stock(ctx, 'p1'), 20);
  assert.equal((ctx.entities.get('Order', orderId) as { status: string }).status, 'CANCELLED');
  const again = exec(ctx, 'CancelOrder', { orderId });
  assert.equal(describeOutcome(again), 'REJECTED (ORDER_NOT_CONFIRMED)');
});

test('CalculateOffer rechnet ohne Datenänderung', () => {
  const ctx = setup();
  const before = ctx.entities.snapshot();
  const outcome = exec(ctx, 'CalculateOffer', { positions: [{ productId: 'p1', quantity: 12 }, { productId: 'p2', quantity: 1 }] });
  assert.equal(outcome.status, 'SUCCESS', describeOutcome(outcome));
  assert.equal((outcome.value as { totalPrice: number }).totalPrice, 118.99);
  assert.deepEqual(outcome.changes, []);
  assert.equal(ctx.entities.snapshot(), before);
});

test('lesende Pläne prüfen keine Invarianten, weil sie nichts ändern', () => {
  const ctx = setup();
  ctx.db.exec(`UPDATE entities SET data = json_set(data, '$.stock', -1) WHERE type = 'Product' AND id = 'p2'`);
  const offer = exec(ctx, 'CalculateOffer', { positions: [{ productId: 'p1', quantity: 1 }] });
  assert.deepEqual([offer.status, offer.readOnly], ['SUCCESS', true], describeOutcome(offer));
  const order = exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 1 }] });
  assert.deepEqual([order.status, order.readOnly, order.violated], ['INVARIANT_VIOLATED', false, ['stock-nonneg']]);
});

test('lesende Pläne laufen ohne Schreibsperre', () => {
  const path = tempDbPath();
  const spec = parseSpec(SPEC_V1);
  const db = openDatabase(path);
  new EntityStore(db, spec.application, spec).create('Product', 'p1', { name: 'Stift', price: 10, stock: 20 });
  const writer = openDatabase(path);
  writer.exec('PRAGMA busy_timeout = 0');
  db.exec('PRAGMA busy_timeout = 0');
  writer.exec('BEGIN IMMEDIATE');
  try {
    const ctx = { spec, db, entities: new EntityStore(db, spec.application, spec), registry: builtinCapabilities() };
    const offer = exec(ctx, 'CalculateOffer', { positions: [{ productId: 'p1', quantity: 1 }] });
    assert.equal(offer.status, 'SUCCESS', describeOutcome(offer));
    assert.throws(() => exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [] }), /database is locked/);
  } finally {
    writer.exec('ROLLBACK');
    writer.close();
    db.close();
  }
});

test('ein Probelauf prüft alles und verwirft die Änderungen', () => {
  const ctx = setup();
  const before = ctx.entities.snapshot();
  const outcome = exec(ctx, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 10 }] }, customer, planOf('CreateOrder'), { dryRun: true });
  assert.equal(outcome.status, 'SUCCESS', describeOutcome(outcome));
  assert.equal((outcome.value as { totalPrice: number }).totalPrice, 95);
  assert.deepEqual(outcome.changes.map((change) => change.type), ['Product', 'Order']);
  assert.equal(ctx.entities.snapshot(), before);
  assert.equal(ctx.db.prepare('SELECT count(*) AS n FROM outbox').get()?.n, 0);
});

test('ein Einwand des Wächters bricht vor dem ersten Schritt ab', () => {
  const ctx = setup();
  const before = ctx.entities.snapshot();
  const input = { customerId: 'c1', positions: [{ productId: 'p1', quantity: 1 }] };
  const blocked = exec(ctx, 'CreateOrder', input, customer, planOf('CreateOrder'), { guard: () => 'Spezifikation gewechselt' });
  assert.deepEqual([blocked.status, blocked.message, blocked.trace], ['EXECUTION_ERROR', 'Spezifikation gewechselt', []]);
  assert.equal(ctx.entities.snapshot(), before);
  assert.equal(exec(ctx, 'CreateOrder', input, customer, planOf('CreateOrder'), { guard: () => undefined }).status, 'SUCCESS');
});
