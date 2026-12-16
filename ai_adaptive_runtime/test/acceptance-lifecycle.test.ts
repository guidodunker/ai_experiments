import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import type { Json } from '../src/json.ts';
import { explain } from '../src/audit/audit.ts';
import { FakeLlm } from '../src/planner/fake.ts';
import { Runtime } from '../src/runtime.ts';
import { fixtures } from '../usecases/order-management/fake.ts';
import { admin, APP, customer, entities, orderRuntime, stock } from './helpers/runtime.ts';
import { SPEC_V2 } from './helpers/spec.ts';

const order = (productId: string, quantity: number) => ({ customerId: 'c1', positions: [{ productId, quantity }] });
const offer = (quantity: number) => ({ positions: [{ productId: 'p1', quantity }] });
const AMBIGUOUS = { issue: { type: 'AMBIGUOUS_SPECIFICATION', reason: 'Unklar, ob der Rabatt je Position oder je Bestellung gilt.' } };

test('AK-17 mehrdeutige Spezifikationen werden erkannt und gemeldet', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', AMBIGUOUS);
  const { runtime } = orderRuntime({ llm });
  const first = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.equal(first.status, 'SPEC_ISSUE');
  assert.match(first.message ?? '', /^AMBIGUOUS_SPECIFICATION \(issue-[0-9a-f]{8}\): Unklar, ob der Rabatt/);
  assert.equal(runtime.audit.get(first.executionId)?.aiInvocations, 1);
  const second = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.deepEqual([second.status, second.mode], ['SPEC_ISSUE', 'NONE']);
  assert.equal(llm.calls('plan:CalculateOffer'), 1);
  const [issue] = runtime.issues.list(APP, 'OPEN');
  assert.deepEqual([issue?.operation, Object.keys(issue?.dependencies ?? {})], ['CalculateOffer', ['operation:CalculateOffer', 'rule:Preisberechnung']]);
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).status, 'SUCCESS');
});

const totalPrice = (value: unknown): number => (value as { totalPrice: number }).totalPrice;

test('AK-07 eine Spezifikationsänderung invalidiert alle betroffenen Pläne', async () => {
  const { runtime } = orderRuntime();
  const created = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
  await runtime.execute(APP, 'CalculateOffer', offer(1), customer);
  await runtime.execute(APP, 'CancelOrder', { orderId: (created.value as { orderId: string }).orderId }, customer);
  const pending = await runtime.execute(APP, 'UpdateCustomer', { customerId: 'c1', name: 'Kim B.' }, admin);
  runtime.approve(pending.planId!);

  const report = runtime.loadSpec(SPEC_V2);
  assert.equal(report.previousVersion, '1.0');
  assert.deepEqual(report.plans.map((plan) => [plan.operation, plan.action, plan.status]), [
    ['CalculateOffer', 'INVALIDATE', 'INVALIDATED'],
    ['CancelOrder', 'INVALIDATE', 'INVALIDATED'],
    ['CreateOrder', 'INVALIDATE', 'INVALIDATED'],
    ['UpdateCustomer', 'CARRY', 'VALIDATED'],
  ]);
  assert.ok(report.plans.filter((plan) => plan.action === 'INVALIDATE').every((plan) => plan.reason === 'geändert: rule:Preisberechnung'));
  assert.equal(runtime.plans.get(created.planId!)?.status, 'INVALIDATED');
  const carried = report.plans.find((plan) => plan.operation === 'UpdateCustomer')!;
  assert.equal(runtime.plans.get(carried.newPlanId!)?.specVersion, '2.0');
});

test('AK-08 nach Aktivierung laufen keine inkompatiblen Pläne mehr', async () => {
  const { runtime, llm } = orderRuntime();
  const before = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.equal(totalPrice(before.value), 114);
  runtime.loadSpec(SPEC_V2);
  const after = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.deepEqual([after.status, after.mode, totalPrice(after.value)], ['SUCCESS', 'INTERPRETIVE', 108]);
  assert.notEqual(after.planId, before.planId);
  assert.equal(runtime.audit.get(after.executionId)?.specVersion, '2.0');
  assert.equal(llm.calls('plan:CalculateOffer'), 2);
  assert.throws(() => runtime.loadSpec(SPEC_V2.replace('version: "2.0"', 'version: "3.0"').replace('    stock: Integer', '')), /nicht kompatibel zu 2\.0/);
  assert.equal(runtime.specs.activeVersion(APP), '2.0');
});

test('AK-15 KI- und Ausführungskosten sind je Anwendung und Operation messbar', async () => {
  const { runtime } = orderRuntime();
  const first = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
  await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
  await runtime.execute(APP, 'CalculateOffer', offer(1), customer);
  const cost = runtime.audit.get(first.executionId)!.costUsd;
  assert.ok(cost > 0);
  const stats = runtime.audit.stats(APP);
  assert.deepEqual(stats.map((row) => row.operation), ['CalculateOffer', 'CreateOrder', 'seed']);
  const createOrder = stats.find((row) => row.operation === 'CreateOrder')!;
  assert.deepEqual([createOrder.executions, createOrder.interpretive, createOrder.cached, createOrder.aiInvocations, createOrder.costUsd], [2, 1, 1, 1, cost]);
  assert.ok(createOrder.tokensIn > 0 && createOrder.durationMs >= 0);
});

test('AK-15 ein Kostenlimit stoppt neue Planungen, gecachte Pläne laufen weiter', async () => {
  const { runtime, llm } = orderRuntime({ runtime: (dbPath, fake) => new Runtime({ dbPath, llm: fake, costLimits: { [APP]: 0.000001 } }) });
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).status, 'SUCCESS');
  const blocked = await runtime.execute(APP, 'CalculateOffer', offer(1), customer);
  assert.equal(blocked.status, 'COST_LIMIT');
  assert.match(blocked.message ?? '', /^Kostenlimit von 0\.000001 USD für OrderManagement erreicht/);
  assert.equal(llm.calls('plan:CalculateOffer'), 0);
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).mode, 'CACHED');
});

test('AK-17 eine neue Spezifikationsversion schließt die Issue und gibt die Operation frei', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', AMBIGUOUS);
  const { runtime } = orderRuntime({ llm });
  const blocked = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  const report = runtime.loadSpec(SPEC_V2);
  assert.equal(report.closedIssues.length, 1);
  assert.equal(runtime.issues.list(APP)[0]?.status, 'CLOSED');
  const result = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.deepEqual([blocked.status, result.status, totalPrice(result.value)], ['SPEC_ISSUE', 'SUCCESS', 108]);
});

test('AK-19 eine Optimierung lässt sich ohne Spezifikationsänderung zurücknehmen', async () => {
  const { runtime, llm } = orderRuntime();
  const first = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).mode, 'CACHED');
  assert.equal(runtime.invalidate(first.planId!).status, 'INVALIDATED');
  const after = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
  assert.deepEqual([after.status, after.mode], ['SUCCESS', 'INTERPRETIVE']);
  assert.notEqual(after.planId, first.planId);
  assert.equal(llm.calls('plan:CreateOrder'), 2);
  assert.equal(runtime.specs.activeVersion(APP), '1.0');
  assert.throws(() => runtime.invalidate(first.planId!), /ist nicht aktiv/);
});

test('AK-21 Pläne lassen sich vor der Freigabe ohne Seiteneffekte testen', async () => {
  const { runtime } = orderRuntime();
  const input = { customerId: 'c1', email: 'kim@neu.example.org' };
  const pending = await runtime.execute(APP, 'UpdateCustomer', input, admin);
  assert.equal(pending.status, 'AWAITING_APPROVAL');
  const before = entities(runtime).snapshot();
  const dry = await runtime.execute(APP, 'UpdateCustomer', input, admin, { dryRun: true });
  assert.deepEqual([dry.status, dry.dryRun, dry.planId], ['SUCCESS', true, pending.planId]);
  assert.deepEqual(dry.value, { id: 'c1', name: 'Kim Berger', email: 'kim@neu.example.org' });
  assert.deepEqual(dry.changes?.map((change) => [change.type, change.id]), [['Customer', 'c1']]);
  assert.equal(entities(runtime).snapshot(), before);
  assert.equal(runtime.plans.get(pending.planId!)?.status, 'PENDING_APPROVAL');
  assert.match(explain(runtime.audit.get(dry.executionId)!), /Probelauf: Änderungen geprüft und verworfen/);

  const dryOrder = await runtime.execute(APP, 'CreateOrder', order('p1', 5), customer, { dryRun: true });
  assert.deepEqual([dryOrder.status, totalPrice(dryOrder.value)], ['SUCCESS', 50]);
  assert.equal(stock(runtime, 'p1'), 100);
  assert.deepEqual(entities(runtime).all('Order'), []);
  assert.equal((runtime.db.prepare('SELECT count(*) AS n FROM outbox').get() as unknown as { n: number }).n, 0);
});

test('load mit replan plant invalidierte Operationen sofort neu', async () => {
  const { runtime, llm } = orderRuntime();
  await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  const report = runtime.loadSpec(SPEC_V2);
  const replanned = await runtime.replan(APP, report.plans.filter((plan) => plan.action === 'INVALIDATE').map((plan) => plan.operation));
  assert.deepEqual(replanned.map(({ operation, result }) => [operation, result.status, result.mode]), [['CalculateOffer', 'PLANNED', 'INTERPRETIVE']]);
  const next = await runtime.execute(APP, 'CalculateOffer', offer(12), customer);
  assert.deepEqual([next.mode, next.planId, totalPrice(next.value)], ['CACHED', replanned[0]?.result.planId, 108]);
  assert.equal(llm.calls('plan:CalculateOffer'), 2);
});

const WAREHOUSE_SPEC = [
  'application: Warehouse',
  'version: "1"',
  'entities:',
  '  Product:',
  '    name: String',
  '    stock: Integer',
  'operations:',
  '  Restock:',
  '    input:',
  '      productId: UUID',
  '      quantity: Integer',
  '    require:',
  '      - The product exists.',
  '    effect:',
  '      - Increase the stock of the product by the quantity.',
  'policies:',
  '  Restock: { roles: [CLERK] }',
  'scenarios:',
  '  RestockAddsStock:',
  '    given:',
  '      Product: [{ id: w1, name: Palette, stock: 1 }]',
  '    when: { operation: Restock, as: CLERK, input: { productId: w1, quantity: 5 } }',
  `    then: { expect: ["Product['w1'].stock == 6"] }`,
].join('\n');

const RESTOCK: Json = {
  operation: 'Restock',
  steps: [
    { load: { entity: 'Product', id: 'input.productId', as: 'product' } },
    { assert: { cond: 'product != null', error: 'PRODUCT_NOT_FOUND' } },
    { update: { entity: 'Product', id: 'product.id', set: { stock: 'product.stock + input.quantity' } } },
  ],
};

test('AK-18 mehrere Fachanwendungen laufen isoliert auf derselben Runtime', async () => {
  const llm = new FakeLlm().register(fixtures).register({ 'plan:Restock': { plan: RESTOCK } });
  const { runtime } = orderRuntime({ llm });
  runtime.loadSpec(WAREHOUSE_SPEC);
  runtime.seed('Warehouse', { Product: [{ id: 'p1', name: 'Palette', stock: 1 }] });
  const clerk = { id: 'lou', roles: ['CLERK'] };

  assert.equal((await runtime.execute('Warehouse', 'Restock', { productId: 'p1', quantity: 5 }, clerk)).status, 'SUCCESS');
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer)).status, 'SUCCESS');
  assert.equal((entities(runtime, 'Warehouse').get('Product', 'p1') as { stock: number }).stock, 6);
  assert.equal(stock(runtime, 'p1'), 98);

  assert.equal((await runtime.execute('Warehouse', 'Restock', { productId: 'p1', quantity: 5 }, customer)).status, 'FORBIDDEN');
  assert.equal((await runtime.execute(APP, 'Restock', { productId: 'p1', quantity: 5 }, clerk)).status, 'INVALID_INPUT');
  assert.deepEqual(runtime.specs.applications(), ['OrderManagement', 'Warehouse']);
  assert.deepEqual(runtime.plans.list('Warehouse').map((plan) => plan.operation), ['Restock']);
  assert.deepEqual(runtime.audit.stats('Warehouse').map((row) => row.operation), ['Restock', 'seed']);
});

test('AK-22 parallele Ausführungen verletzen keine Konsistenzbedingungen', async () => {
  const { runtime, dbPath } = orderRuntime();
  assert.equal((await runtime.execute(APP, 'CreateOrder', order('p2', 10), customer)).status, 'SUCCESS');
  const run = (): Promise<string[]> =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./helpers/order-worker.ts', import.meta.url), { workerData: { dbPath, orders: 8 } });
      worker.once('message', resolve);
      worker.once('error', reject);
    });
  const results = (await Promise.all([run(), run()])).flat();
  assert.equal(results.filter((result) => result === 'SUCCESS').length, 10);
  assert.equal(results.filter((result) => result === 'INSUFFICIENT_STOCK').length, 6);
  assert.equal(stock(runtime, 'p2'), 0);
  assert.equal(entities(runtime).all('Order').length, 11);
});
