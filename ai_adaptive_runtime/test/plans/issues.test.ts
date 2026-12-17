import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnswerSchema } from '../../src/ir/plan.ts';
import { issueDependencies } from '../../src/plans/dependencies.ts';
import { describeIssue, IssueStore } from '../../src/plans/issues.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { openDatabase } from '../../src/state/db.ts';
import { SPEC_V1, SPEC_V2 } from '../helpers/spec.ts';

const v1 = parseSpec(SPEC_V1);
const v2 = parseSpec(SPEC_V2);

test('der Planer darf statt eines Plans eine Issue melden', () => {
  assert.equal(AnswerSchema.safeParse({ issue: { type: 'AMBIGUOUS_SPECIFICATION', reason: 'unklar' } }).success, true);
  assert.equal(AnswerSchema.safeParse({ issue: { type: 'UNKLAR', reason: 'x' } }).success, false);
  assert.equal(AnswerSchema.safeParse({ issue: { type: 'AMBIGUOUS_SPECIFICATION', reason: '' } }).success, false);
  assert.equal(AnswerSchema.safeParse({ plan: { operation: 'X', steps: [{ return: { expr: '1' } }] } }).success, true);
});

test('Abhängigkeiten einer Issue: Operation und namentlich genannte Regeln', () => {
  assert.deepEqual(Object.keys(issueDependencies(v1, 'CalculateOffer')), ['operation:CalculateOffer', 'rule:Preisberechnung']);
  assert.deepEqual(Object.keys(issueDependencies(v1, 'UpdateCustomer')), ['operation:UpdateCustomer']);
  assert.equal(issueDependencies(v1, 'CalculateOffer')['rule:Preisberechnung'], v1.hashes['rule:Preisberechnung']);
});

test('Issue Store: anlegen, offene finden, bei geänderter Regel schließen', () => {
  const store = new IssueStore(openDatabase(':memory:'));
  const base = { app: 'OrderManagement', specVersion: '1.0', type: 'AMBIGUOUS_SPECIFICATION', reason: 'Rabatt je Position oder je Bestellung?' } as const;
  const offer = store.create({ ...base, operation: 'CalculateOffer', dependencies: issueDependencies(v1, 'CalculateOffer') });
  const customer = store.create({ ...base, operation: 'UpdateCustomer', dependencies: issueDependencies(v1, 'UpdateCustomer') });
  assert.match(offer.id, /^issue-[0-9a-f]{8}$/);
  assert.equal(describeIssue(offer), `AMBIGUOUS_SPECIFICATION (${offer.id}): Rabatt je Position oder je Bestellung?`);
  assert.equal(store.open('OrderManagement', 'CalculateOffer')?.id, offer.id);
  assert.equal(store.open('OrderManagement', 'CreateOrder'), undefined);
  assert.deepEqual(store.closeChanged(v1), []);
  assert.deepEqual(store.closeChanged(v2).map((issue) => [issue.id, issue.status]), [[offer.id, 'CLOSED']]);
  assert.equal(store.open('OrderManagement', 'CalculateOffer'), undefined);
  assert.deepEqual(store.list('OrderManagement', 'OPEN').map((issue) => issue.id), [customer.id]);
  assert.equal(store.list().length, 2);
  assert.equal(store.list('Other').length, 0);
});

test('changedBy ermittelt betroffene Issues, ohne sie zu schließen', () => {
  const store = new IssueStore(openDatabase(':memory:'));
  const offer = store.create({
    app: 'OrderManagement', operation: 'CalculateOffer', specVersion: '1.0', type: 'AMBIGUOUS_SPECIFICATION', reason: 'unklar',
    dependencies: issueDependencies(v1, 'CalculateOffer'),
  });
  assert.deepEqual(store.changedBy(v2).map((issue) => issue.id), [offer.id]);
  assert.equal(store.open('OrderManagement', 'CalculateOffer')?.status, 'OPEN');
});
