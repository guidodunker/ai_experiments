import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidRequestError } from '../../src/authoring/errors.ts';
import { testOperation } from '../../src/authoring/sandbox.ts';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { SpecError } from '../../src/errors.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { LlmUnavailableError } from '../../src/planner/llm.ts';
import { Planner } from '../../src/planner/planner.ts';
import { createOrderPlan, fixtures } from '../../usecases/order-management/fake.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const planner = (llm: FakeLlm): Planner => new Planner(llm, builtinCapabilities());

test('testet eine Operation gegen ihre Szenarien', async () => {
  const result = await testOperation(planner(new FakeLlm().register(fixtures)), SPEC_V1, 'CreateOrder');
  assert.equal(result.status, 'VALIDATED');
  assert.deepEqual(result.attempts[0]?.scenarios.map((scenario) => [scenario.name, scenario.passed]), [
    ['InsufficientStock', true],
    ['OrderWithDiscount', true],
  ]);
  assert.equal(result.plan?.operation, 'CreateOrder');
  assert.ok('rule:Preisberechnung' in result.dependencies);
  assert.deepEqual([result.issue, result.usage.length], [null, 1]);
});

test('ein Plan, der ein Szenario verfehlt, wird REJECTED mit Grund', async () => {
  const faulty = { plan: createOrderPlan({ discount: '0.9' }) };
  const result = await testOperation(planner(new FakeLlm().register(fixtures).queue('plan:CreateOrder', faulty, faulty)), SPEC_V1, 'CreateOrder');
  assert.equal(result.status, 'REJECTED');
  const failed = result.attempts[1]?.scenarios.find((scenario) => !scenario.passed);
  assert.equal(failed?.name, 'OrderWithDiscount');
  assert.match(failed?.detail ?? '', /104\.98/);
  assert.equal(result.usage.length, 2);
});

test('Issue, unbekannte Operation, ungültige Spec, KI-Ausfall', async () => {
  const issue = { type: 'AMBIGUOUS_SPECIFICATION', reason: 'unklar' };
  const reported = await testOperation(planner(new FakeLlm().register(fixtures).queue('plan:CalculateOffer', { issue })), SPEC_V1, 'CalculateOffer');
  assert.deepEqual([reported.status, reported.issue, reported.plan], ['ISSUE', issue, null]);
  const llm = new FakeLlm().register(fixtures).failNext('plan:CreateOrder');
  await assert.rejects(testOperation(planner(llm), SPEC_V1, 'Gibtsnicht'), InvalidRequestError);
  await assert.rejects(testOperation(planner(llm), 'application: shop', 'CreateOrder'), SpecError);
  await assert.rejects(testOperation(planner(llm), SPEC_V1, 'CreateOrder'), LlmUnavailableError);
});
