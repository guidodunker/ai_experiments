import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeLlm } from '../src/planner/fake.ts';
import { fixtures } from '../usecases/order-management/fake.ts';
import { APP, customer, orderRuntime } from './helpers/runtime.ts';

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
