import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SpecError } from '../../src/errors.ts';
import { parseFieldType } from '../../src/spec/fieldtypes.ts';
import { inputSchema } from '../../src/spec/input.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

test('lädt die Bestellverwaltung', () => {
  const spec = parseSpec(SPEC_V1);
  assert.equal(spec.application, 'OrderManagement');
  assert.equal(spec.version, '1.0');
  assert.deepEqual(spec.entities.Order?.fields.status?.type, { kind: 'enum', values: ['CREATED', 'CONFIRMED', 'CANCELLED'] });
  assert.equal(spec.entities.OrderPosition?.embedded, true);
  assert.equal('embedded' in (spec.entities.OrderPosition?.fields ?? {}), false);
  assert.deepEqual(spec.entities.Product?.fields.price, { type: { kind: 'decimal', scale: 2 }, optional: false });
  assert.deepEqual(spec.operations.UpdateCustomer?.input.name, { kind: 'field', def: { type: { kind: 'string' }, optional: true } });
  assert.equal(spec.operations.CreateOrder?.input.positions?.kind, 'list');
  assert.deepEqual(spec.operations.CreateOrder?.emits, ['OrderConfirmed']);
  assert.deepEqual(Object.keys(spec.invariants), ['stock-nonneg', 'total-sum']);
  assert.deepEqual(spec.policies.CancelOrder?.roles, ['CUSTOMER', 'ADMIN']);
  assert.deepEqual(Object.keys(spec.scenarios), ['InsufficientStock', 'OrderWithDiscount', 'CancelRestoresStock', 'CancelTwice', 'OfferWithDiscount']);
  assert.equal(spec.scenarios.InsufficientStock?.then.rejected, true);
  assert.match(spec.hashes['rule:Preisberechnung'] ?? '', /^[0-9a-f]{64}$/);
  assert.equal(Object.keys(spec.hashes).length, 4 + 1 + 4 + 2 + 4 + 5);
});

test('ein geänderter Regeltext ändert nur den Hash der Regel', () => {
  const v1 = parseSpec(SPEC_V1);
  const v2 = parseSpec(SPEC_V1.replace('Ab 10 Stück', 'Ab 20 Stück'));
  assert.deepEqual(Object.keys(v1.hashes).filter((id) => v1.hashes[id] !== v2.hashes[id]), ['rule:Preisberechnung']);
});

test('meldet Referenzfehler gesammelt', () => {
  const source = [
    'application: Shop',
    'version: "1"',
    'entities:',
    '  Item:',
    '    owner: ref Person',
    '    tags: Tag[]',
    'operations:',
    '  Buy:',
    '    effect: [Buy it.]',
    'invariants:',
    '  positive: "all(Thing, t => true)"',
  ].join('\n');
  assert.throws(
    () => parseSpec(source),
    (error: Error) => {
      assert.ok(error instanceof SpecError);
      assert.match(error.message, /Item\.owner: Entität Person unbekannt/);
      assert.match(error.message, /Item\.tags: Entität Tag unbekannt/);
      assert.match(error.message, /operation Buy: keine Policy/);
      assert.match(error.message, /invariant positive: Thing ist keine Entität/);
      return true;
    },
  );
});

test('Schemafehler, unbekannte Typen und eingebettete Referenzen', () => {
  assert.throws(() => parseSpec('application: shop\n'), /Spezifikation ungültig/);
  assert.throws(() => parseSpec('a: [b'), /kein gültiges YAML/);
  assert.throws(() => parseFieldType('Money'), /unbekannter Typ Money/);
  assert.throws(() => parseSpec(SPEC_V1.replace('customer: ref Customer', 'customer: ref OrderPosition')), /ref auf eingebettete Entität OrderPosition/);
  assert.throws(() => parseSpec(SPEC_V1.replace('positions: OrderPosition[]', 'positions: Customer[]')), /Liste braucht eine eingebettete Entität/);
});

test('Eingabeschema aus der Operation', () => {
  const schema = inputSchema(parseSpec(SPEC_V1).operations.CreateOrder!);
  assert.equal(schema.safeParse({ customerId: 'c1', positions: [{ productId: 'p1', quantity: 2 }] }).success, true);
  assert.equal(schema.safeParse({ customerId: 'c1', positions: [{ productId: 'p1', quantity: 1.5 }] }).success, false);
  assert.equal(schema.safeParse({ customerId: '', positions: [] }).success, false);
  assert.equal(schema.safeParse({ customerId: 'c1', positions: [], extra: 1 }).success, false);
  const update = inputSchema(parseSpec(SPEC_V1).operations.UpdateCustomer!);
  assert.equal(update.safeParse({ customerId: 'c1' }).success, true);
});
