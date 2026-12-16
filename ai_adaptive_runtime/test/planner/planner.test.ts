import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { LlmUnavailableError } from '../../src/planner/llm.ts';
import { Planner } from '../../src/planner/planner.ts';
import { buildPlanningRequest } from '../../src/planner/prompt.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { createOrderPlan, fixtures } from '../../usecases/order-management/fake.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const spec = parseSpec(SPEC_V1);
const planner = (llm: FakeLlm): Planner => new Planner(llm, builtinCapabilities());

test('ein gültiger Plan mit Szenarien wird VALIDATED', async () => {
  const llm = new FakeLlm().register(fixtures);
  const result = await planner(llm).plan(spec, 'CreateOrder');
  assert.equal(result.status, 'VALIDATED');
  assert.equal(llm.calls('plan:CreateOrder'), 1);
  assert.equal(result.usage.length, 1);
  assert.equal(result.report.attempts[0]?.scenarios.length, 2);
  assert.ok('rule:Preisberechnung' in result.dependencies);
});

test('ohne Szenario wartet der Plan auf Freigabe', async () => {
  const result = await planner(new FakeLlm().register(fixtures)).plan(spec, 'UpdateCustomer');
  assert.equal(result.status, 'PENDING_APPROVAL');
  assert.deepEqual(result.report.attempts[0]?.scenarios, []);
});

test('ein Korrekturversuch erhält die Fehlermeldungen', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CreateOrder', 'kein json');
  const result = await planner(llm).plan(spec, 'CreateOrder');
  assert.equal(result.status, 'VALIDATED');
  assert.equal(llm.calls('plan:CreateOrder'), 2);
  assert.doesNotMatch(llm.requests[0]!.prompt, /## Korrektur/);
  assert.match(llm.requests[1]!.prompt, /## Korrektur[\s\S]*kein json[\s\S]*Antwort ist kein JSON/);
});

test('nach zwei ungültigen Antworten wird der Plan REJECTED', async () => {
  const faulty = { plan: createOrderPlan({ stockCheck: false }) };
  const llm = new FakeLlm().register(fixtures).queue('plan:CreateOrder', faulty, faulty);
  const result = await planner(llm).plan(spec, 'CreateOrder');
  assert.equal(result.status, 'REJECTED');
  assert.equal(llm.calls('plan:CreateOrder'), 2);
  assert.notEqual(result.plan, null);
  assert.deepEqual(result.dependencies, {});
  assert.match(result.report.attempts[1]?.errors[0] ?? '', /^Szenario InsufficientStock: erwartet REJECTED/);
});

test('eine Antwort im Code-Fence wird akzeptiert', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CreateOrder', '```json\n' + JSON.stringify(fixtures['plan:CreateOrder']) + '\n```');
  const result = await planner(llm).plan(spec, 'CreateOrder');
  assert.equal(result.status, 'VALIDATED');
  assert.equal(llm.calls('plan:CreateOrder'), 1);
});

test('Text vor und nach dem JSON wird ignoriert', async () => {
  const answer = JSON.stringify(fixtures['plan:CreateOrder']);
  const llm = new FakeLlm().register(fixtures).queue('plan:CreateOrder', `Hier ist der Plan:\n${answer}\nIch hoffe, das hilft.`);
  const result = await planner(llm).plan(spec, 'CreateOrder');
  assert.equal(result.status, 'VALIDATED');
  assert.equal(llm.calls('plan:CreateOrder'), 1);
});

test('ein KI-Ausfall wird durchgereicht', async () => {
  const llm = new FakeLlm().register(fixtures).failNext('plan:CreateOrder');
  await assert.rejects(planner(llm).plan(spec, 'CreateOrder'), LlmUnavailableError);
});

test('der Prompt enthält Operation, Entitäten, Regeln, Invarianten und Capability-Katalog', () => {
  const request = buildPlanningRequest(spec, 'CreateOrder', builtinCapabilities());
  assert.equal(request.purpose, 'plan:CreateOrder');
  assert.match(request.system, /"plan"/);
  assert.match(request.prompt, /## Operation CreateOrder[\s\S]*All products exist and have enough stock/);
  assert.match(request.prompt, /OrderPosition:[\s\S]*embedded: true/);
  assert.match(request.prompt, /Ab 10 Stück/);
  assert.match(request.prompt, /stock-nonneg/);
  assert.match(request.prompt, /^- foreach: /m);
  assert.doesNotMatch(request.prompt, /InsufficientStock/);
});

test('FakeLlm zählt Aufrufe und berechnet Kosten', async () => {
  const llm = new FakeLlm('fake-b').register({ x: { a: 1 } });
  const response = await llm.complete({ purpose: 'x', system: 's', prompt: 'abcd' });
  assert.equal(response.text, '{"a":1}');
  assert.equal(response.usage.model, 'fake-b');
  assert.equal(response.usage.tokensIn, 2);
  assert.ok(response.usage.costUsd > 0);
  assert.equal(llm.calls(), 1);
  await assert.rejects(llm.complete({ purpose: 'y', system: '', prompt: '' }), /keine Antwort für y/);
});

test('eine Issue der KI ersetzt den Plan, ohne Korrekturversuch', async () => {
  const issue = { type: 'AMBIGUOUS_SPECIFICATION', reason: 'Rabatt je Position oder je Bestellung?' };
  const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', { issue });
  const result = await planner(llm).plan(spec, 'CalculateOffer');
  assert.equal(result.status, 'ISSUE');
  assert.deepEqual(result.issue, issue);
  assert.equal(result.plan, null);
  assert.equal(llm.calls('plan:CalculateOffer'), 1);
});

test('eine ungültige Issue führt zum Korrekturversuch', async () => {
  const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', { issue: { type: 'UNKLAR', reason: 'x' } });
  const result = await planner(llm).plan(spec, 'CalculateOffer');
  assert.equal(result.status, 'VALIDATED');
  assert.equal(llm.calls('plan:CalculateOffer'), 2);
  assert.match(result.report.attempts[0]?.errors[0] ?? '', /issue\.type/);
});

test('der Prompt erlaubt eine Issue statt eines Plans', () => {
  assert.match(buildPlanningRequest(spec, 'CalculateOffer', builtinCapabilities()).system, /\{"issue": \{"type": "AMBIGUOUS_SPECIFICATION"/);
});

test('FakeLlm bevorzugt Antworten für die Spezifikationsversion', async () => {
  const llm = new FakeLlm().register({ 'plan:X': 'allgemein', 'plan:X@2.0': 'für 2.0' });
  assert.equal((await llm.complete({ purpose: 'plan:X', variant: '2.0', system: '', prompt: '' })).text, 'für 2.0');
  assert.equal((await llm.complete({ purpose: 'plan:X', variant: '1.0', system: '', prompt: '' })).text, 'allgemein');
  assert.equal(buildPlanningRequest(spec, 'CreateOrder', builtinCapabilities()).variant, '1.0');
});
