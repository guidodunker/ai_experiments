import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { computeDependencies } from '../../src/plans/dependencies.ts';
import { PlanStore, type NewPlan } from '../../src/plans/store.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { openDatabase } from '../../src/state/db.ts';
import { validateStructure } from '../../src/validation/structure.ts';
import { planOf, SPEC_V1 } from '../helpers/spec.ts';

const spec = parseSpec(SPEC_V1);
const registry = builtinCapabilities();
const dependencies = (operation: string): Record<string, string> => {
  const plan = planOf(operation);
  return computeDependencies(spec, plan, validateStructure(plan, spec, operation, registry));
};

test('Abhängigkeiten der Fixture-Pläne', () => {
  assert.deepEqual(Object.keys(dependencies('CreateOrder')), [
    'entity:Customer', 'entity:Order', 'entity:OrderPosition', 'entity:Product',
    'operation:CreateOrder', 'rule:Preisberechnung', 'scenario:InsufficientStock', 'scenario:OrderWithDiscount',
  ]);
  assert.deepEqual(Object.keys(dependencies('CalculateOffer')), [
    'entity:Product', 'operation:CalculateOffer', 'rule:Preisberechnung', 'scenario:OfferWithDiscount',
  ]);
  assert.deepEqual(Object.keys(dependencies('CancelOrder')), [
    'entity:Order', 'entity:OrderPosition', 'entity:Product',
    'operation:CancelOrder', 'rule:Preisberechnung', 'scenario:CancelRestoresStock', 'scenario:CancelTwice',
  ]);
  assert.deepEqual(Object.keys(dependencies('UpdateCustomer')), ['entity:Customer', 'operation:UpdateCustomer']);
  for (const [id, hash] of Object.entries(dependencies('CreateOrder'))) assert.equal(hash, spec.hashes[id], id);
});

test('Plan Store: Versionen, aktueller Plan, Status, Löschen', () => {
  const store = new PlanStore(openDatabase(':memory:'));
  const base: NewPlan = {
    app: 'OrderManagement', operation: 'CreateOrder', specVersion: '1.0', plan: planOf('CreateOrder'),
    status: 'VALIDATED', dependencies: { 'operation:CreateOrder': 'h' }, report: { attempts: [] }, model: 'fake',
  };
  const first = store.create(base);
  assert.equal(first.version, 1);
  assert.match(first.id, /^plan-[0-9a-f]{8}$/);
  const rejected = store.create({ ...base, status: 'REJECTED', plan: null });
  assert.equal(rejected.version, 2);
  assert.equal(store.current('OrderManagement', 'CreateOrder', '1.0')?.id, first.id);
  assert.equal(store.current('OrderManagement', 'CreateOrder', '1.1'), undefined);
  assert.deepEqual(store.get(first.id), first);
  assert.equal(store.get(rejected.id)?.plan, null);
  store.setStatus(first.id, 'INVALIDATED');
  assert.equal(store.current('OrderManagement', 'CreateOrder', '1.0'), undefined);
  assert.throws(() => store.setStatus('plan-unknown', 'VALIDATED'), /Plan plan-unknown unbekannt/);
  assert.equal(store.list('OrderManagement').length, 2);
  assert.equal(store.list('Other').length, 0);
  store.deleteAll();
  assert.equal(store.list().length, 0);
});

test('Plan Store: je Operation der aktuelle aktive Plan einer Version', () => {
  const store = new PlanStore(openDatabase(':memory:'));
  const base: NewPlan = {
    app: 'OrderManagement', operation: 'CreateOrder', specVersion: '1.0', plan: planOf('CreateOrder'),
    status: 'VALIDATED', dependencies: {}, report: {}, model: 'fake',
  };
  store.create(base);
  const newer = store.create(base);
  const pending = store.create({ ...base, operation: 'UpdateCustomer', plan: planOf('UpdateCustomer'), status: 'PENDING_APPROVAL' });
  store.create({ ...base, operation: 'CancelOrder', status: 'INVALIDATED' });
  store.create({ ...base, specVersion: '2.0' });
  assert.deepEqual(store.active('OrderManagement', '1.0').map((plan) => plan.id), [newer.id, pending.id]);
});
