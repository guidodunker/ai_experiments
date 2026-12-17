import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activate, previewActivation } from '../../src/authoring/activation.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import type { Runtime } from '../../src/runtime.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';
import { admin, APP, customer, orderRuntime } from '../helpers/runtime.ts';
import { SPEC_V1, SPEC_V2 } from '../helpers/spec.ts';

async function runtimeWithHistory(): Promise<Runtime> {
  const issue = { issue: { type: 'AMBIGUOUS_SPECIFICATION', reason: 'unklar' } };
  const { runtime } = orderRuntime({ llm: new FakeLlm().register(fixtures).queue('plan:CalculateOffer', issue) });
  await runtime.execute(APP, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 1 }] }, customer);
  await runtime.execute(APP, 'UpdateCustomer', { customerId: 'c1', name: 'Kim B.' }, admin);
  await runtime.execute(APP, 'CalculateOffer', { positions: [{ productId: 'p1', quantity: 1 }] }, customer);
  return runtime;
}

const dump = (runtime: Runtime): string =>
  JSON.stringify(['spec_versions', 'plans', 'issues'].map((table) => runtime.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));

test('die Vorschau zeigt Übernahme, Invalidierung und schließende Issues, ohne zu schreiben', async () => {
  const runtime = await runtimeWithHistory();
  const before = dump(runtime);
  const preview = previewActivation(runtime, SPEC_V2);
  assert.deepEqual(
    [preview.application, preview.version, preview.activeVersion, preview.alreadyActive, preview.errors],
    ['OrderManagement', '2.0', '1.0', false, []],
  );
  assert.deepEqual(preview.plans.map((plan) => [plan.operation, plan.action, plan.status]), [
    ['CreateOrder', 'INVALIDATE', 'INVALIDATED'],
    ['UpdateCustomer', 'CARRY', 'PENDING_APPROVAL'],
  ]);
  assert.equal(preview.closingIssues.length, 1);
  assert.equal(dump(runtime), before);
});

test('die Vorschau meldet Fehler und eine schon aktive Version', async () => {
  const runtime = await runtimeWithHistory();
  const incompatible = previewActivation(runtime, SPEC_V2.replace('version: "2.0"', 'version: "3.0"').replace('    stock: Integer', ''));
  assert.match(incompatible.errors[0] ?? '', /nicht kompatibel zu 1\.0[\s\S]*Product\.stock entfernt/);
  assert.deepEqual(incompatible.plans, []);
  assert.match(previewActivation(runtime, SPEC_V1.replace('Ab 10 Stück', 'Ab 20 Stück')).errors[0] ?? '', /bereits mit anderem Inhalt/);
  const broken = previewActivation(runtime, 'x: [');
  assert.deepEqual([broken.application, broken.version], [null, null]);
  assert.match(broken.errors[0] ?? '', /kein gültiges YAML/);
  const same = previewActivation(runtime, SPEC_V1);
  assert.deepEqual([same.alreadyActive, same.errors, same.plans], [true, [], []]);
});

test('Aktivieren lädt die Version und meldet das Ergebnis', async () => {
  const runtime = await runtimeWithHistory();
  const result = activate(runtime, SPEC_V2);
  assert.deepEqual([result.application, result.version, result.previousVersion, result.closedIssues.length], ['OrderManagement', '2.0', '1.0', 1]);
  assert.deepEqual(result.plans.map((plan) => [plan.operation, plan.action]), [
    ['CreateOrder', 'INVALIDATE'],
    ['UpdateCustomer', 'CARRY'],
  ]);
  assert.equal(runtime.specs.activeVersion(APP), '2.0');
});
