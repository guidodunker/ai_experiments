import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { computeDependencies } from '../../src/plans/dependencies.ts';
import { migratePlans } from '../../src/plans/migration.ts';
import type { PlanStatus, StoredPlan } from '../../src/plans/store.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { validateStructure } from '../../src/validation/structure.ts';
import { planOf, SPEC_V1, SPEC_V2 } from '../helpers/spec.ts';

const registry = builtinCapabilities();
const v1 = parseSpec(SPEC_V1);
const v2 = parseSpec(SPEC_V2);
const bump = (from = 'application:', to = from) => parseSpec(SPEC_V1.replace('version: "1.0"', 'version: "1.1"').replace(from, to));

function storedPlan(operation: string, status: PlanStatus = 'VALIDATED'): StoredPlan {
  const plan = planOf(operation);
  return {
    id: `plan-${operation}`,
    app: v1.application,
    operation,
    specVersion: v1.version,
    version: 1,
    plan,
    status,
    dependencies: computeDependencies(v1, plan, validateStructure(plan, v1, operation, registry)),
    report: {},
    model: 'fake',
    createdAt: '2026-12-16T00:00:00.000Z',
  };
}

test('spec-v2 ändert nur Preisberechnung und die Szenarien mit Preisen', () => {
  const changed = Object.keys(v1.hashes).filter((id) => v2.hashes[id] !== v1.hashes[id]);
  assert.deepEqual(changed.sort(), ['rule:Preisberechnung', 'scenario:OfferWithDiscount', 'scenario:OrderWithDiscount']);
  assert.deepEqual(Object.keys(v2.hashes).sort(), Object.keys(v1.hashes).sort());
  assert.equal(v2.version, '2.0');
});

test('v2 invalidiert alle Pläne, die von Preisberechnung abhängen', () => {
  const decisions = migratePlans(
    v2,
    [storedPlan('CreateOrder'), storedPlan('CalculateOffer'), storedPlan('CancelOrder'), storedPlan('UpdateCustomer', 'PENDING_APPROVAL')],
    registry,
  );
  assert.deepEqual(decisions.map((decision) => [decision.plan.operation, decision.action, decision.reason]), [
    ['CreateOrder', 'INVALIDATE', 'geändert: rule:Preisberechnung'],
    ['CalculateOffer', 'INVALIDATE', 'geändert: rule:Preisberechnung'],
    ['CancelOrder', 'INVALIDATE', 'geändert: rule:Preisberechnung'],
    ['UpdateCustomer', 'CARRY', 'unverändert'],
  ]);
  const carried = decisions[3]!;
  assert.equal(carried.action === 'CARRY' ? carried.status : undefined, 'PENDING_APPROVAL');
});

test('ohne geänderte Abhängigkeit wird ein Plan unverändert übernommen', () => {
  const stored = storedPlan('CreateOrder');
  const [decision] = migratePlans(bump(), [stored], registry);
  assert.deepEqual(decision, { action: 'CARRY', plan: stored, status: 'VALIDATED', dependencies: stored.dependencies, reason: 'unverändert' });
});

test('geänderte Szenarien laufen ohne KI erneut', () => {
  const [passing] = migratePlans(bump('"result.totalPrice == 114"', '"result.totalPrice > 100"'), [storedPlan('CalculateOffer')], registry);
  assert.deepEqual([passing?.action, passing?.reason], ['CARRY', 'Szenarien erneut bestanden: OfferWithDiscount']);
  const [failing] = migratePlans(bump('"result.totalPrice == 114"', '"result.totalPrice == 1"'), [storedPlan('CalculateOffer')], registry);
  assert.deepEqual([failing?.action, failing?.reason], ['INVALIDATE', 'Szenarien: OfferWithDiscount: nicht erfüllt: result.totalPrice == 1']);
});

test('ein neues Szenario macht einen wartenden Plan gültig', () => {
  const scenario = [
    '  RenameCustomer:',
    '    given:',
    '      Customer: [{ id: c1, name: Kim, email: kim@example.org }]',
    "    when: { operation: UpdateCustomer, as: ADMIN, input: { customerId: c1, name: 'Kim B.' } }",
    `    then: { expect: ["Customer['c1'].name == 'Kim B.'"] }`,
  ].join('\n');
  const next = parseSpec(`${SPEC_V1.replace('version: "1.0"', 'version: "1.1"').trimEnd()}\n${scenario}\n`);
  const [decision] = migratePlans(next, [storedPlan('UpdateCustomer', 'PENDING_APPROVAL')], registry);
  assert.deepEqual(
    [decision?.action, decision?.action === 'CARRY' ? decision.status : undefined, decision?.reason],
    ['CARRY', 'VALIDATED', 'Szenarien erneut bestanden: RenameCustomer'],
  );
});

test('eine neue Regel für eine geschriebene Entität invalidiert den Plan', () => {
  const next = bump('  Preisberechnung:', '  Lagerregel:\n    appliesTo: [Product]\n    text: Der Bestand wird nie negativ.\n  Preisberechnung:');
  const decisions = migratePlans(next, [storedPlan('CreateOrder'), storedPlan('UpdateCustomer')], registry);
  assert.deepEqual(decisions.map((decision) => [decision.action, decision.reason]), [
    ['INVALIDATE', 'neu: rule:Lagerregel'],
    ['CARRY', 'unverändert'],
  ]);
});
