import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { PlanSchema } from '../../src/ir/plan.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { runScenarios } from '../../src/validation/scenarios.ts';
import { createOrderPlan } from '../../usecases/order-management/fake.ts';
import { planOf, SPEC_V1 } from '../helpers/spec.ts';

const spec = parseSpec(SPEC_V1);
const registry = builtinCapabilities();

test('die Fixture-Pläne bestehen alle Szenarien ihrer Operation', () => {
  const expected: Record<string, string[]> = {
    CreateOrder: ['InsufficientStock', 'OrderWithDiscount'],
    CancelOrder: ['CancelRestoresStock', 'CancelTwice'],
    CalculateOffer: ['OfferWithDiscount'],
    UpdateCustomer: [],
  };
  for (const [operation, names] of Object.entries(expected)) {
    const reports = runScenarios(spec, operation, planOf(operation), registry);
    assert.deepEqual(reports.map((report) => report.name), names, operation);
    assert.deepEqual(reports.filter((report) => !report.passed), [], operation);
  }
});

test('ein Plan ohne Bestandsprüfung fällt durch InsufficientStock', () => {
  const plan = PlanSchema.parse(createOrderPlan({ stockCheck: false }));
  const failed = runScenarios(spec, 'CreateOrder', plan, registry).find((report) => report.name === 'InsufficientStock');
  assert.equal(failed?.passed, false);
  assert.equal(failed?.detail, 'erwartet REJECTED, erhalten INVARIANT_VIOLATED (stock-nonneg)');
});

test('ein Plan mit falschem Rabatt verfehlt die Erwartung', () => {
  const plan = PlanSchema.parse(createOrderPlan({ discount: '0.9' }));
  const failed = runScenarios(spec, 'CreateOrder', plan, registry).find((report) => report.name === 'OrderWithDiscount');
  assert.equal(failed?.passed, false);
  assert.match(failed?.detail ?? '', /nicht erfüllt: all\(Order, o => o\.status == 'CONFIRMED' and o\.totalPrice == 104\.98\)/);
});

test('falsche Ergebnisstruktur wird über result erkannt', () => {
  const plan = PlanSchema.parse({ ...planOf('CalculateOffer'), steps: [...planOf('CalculateOffer').steps.slice(0, -1), { return: { expr: '{ sum: 114 }' } }] });
  const [report] = runScenarios(spec, 'CalculateOffer', plan, registry);
  assert.equal(report?.passed, false);
  assert.match(report?.detail ?? '', /nicht erfüllt: result\.totalPrice == 114|result\.totalPrice == 114: /);
});
