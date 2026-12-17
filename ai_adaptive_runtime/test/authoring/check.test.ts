import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSpec } from '../../src/authoring/check.ts';
import { SpecError } from '../../src/errors.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const LOWERCASE_APP = 'application: shop\nversion: "1"\nentities: {}\noperations: {}\n';

test('eine gültige Spezifikation liefert Anwendung, Operationen und Hashes', () => {
  const result = checkSpec(SPEC_V1);
  assert.deepEqual([result.valid, result.errors, result.application, result.version], [true, [], 'OrderManagement', '1.0']);
  assert.deepEqual(result.operations, ['CreateOrder', 'CancelOrder', 'CalculateOffer', 'UpdateCustomer']);
  assert.equal(result.hashes['rule:Preisberechnung'], parseSpec(SPEC_V1).hashes['rule:Preisberechnung']);
});

test('YAML-Syntaxfehler kommen mit Zeilennummer', () => {
  const result = checkSpec('application: Shop\nentities: [1, 2\nrules: {}\n');
  assert.equal(result.valid, false);
  assert.equal(result.errors[0]?.line, 3);
  assert.match(result.errors[0]?.message ?? '', /Flow sequence/);
  assert.deepEqual([result.application, result.operations, result.hashes], [null, [], {}]);
});

test('Schema- und Referenzfehler kommen einzeln', () => {
  assert.deepEqual(checkSpec(LOWERCASE_APP).errors, [{ message: 'application: Name in PascalCase erwartet' }]);
  const references = checkSpec(SPEC_V1.replace('  UpdateCustomer: { roles: [ADMIN] }', '').replace('    customer: ref Customer', '    customer: ref Kunde'));
  assert.deepEqual(references.errors.map((error) => error.message), [
    'entity Order.customer: Entität Kunde unbekannt',
    'operation UpdateCustomer: keine Policy (Fail Closed)',
  ]);
  assert.equal(checkSpec('').valid, false);
});

test('SpecError führt die Einzelfehler mit', () => {
  assert.throws(
    () => parseSpec(LOWERCASE_APP),
    (error: unknown) => error instanceof SpecError && /^Spezifikation ungültig/.test(error.message) && error.details.length === 1,
  );
});
