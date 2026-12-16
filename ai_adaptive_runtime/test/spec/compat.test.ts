import assert from 'node:assert/strict';
import { test } from 'node:test';
import { incompatibilities } from '../../src/spec/compat.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const v1 = parseSpec(SPEC_V1);
const next = (from: string, to: string) => parseSpec(SPEC_V1.replace('version: "1.0"', 'version: "1.1"').replace(from, to));

test('neue Entitäten, neue optionale Felder und neue Enum-Werte sind kompatibel', () => {
  assert.deepEqual(incompatibilities(v1, next('  Order:', '  Coupon:\n    code: String\n  Order:')), []);
  assert.deepEqual(incompatibilities(v1, next('    stock: Integer', '    stock: Integer\n    color: String?')), []);
  assert.deepEqual(incompatibilities(v1, next('enum [CREATED, CONFIRMED, CANCELLED]', 'enum [CREATED, CONFIRMED, CANCELLED, SHIPPED]')), []);
  assert.deepEqual(incompatibilities(v1, next('    email: String', '    email: String?')), []);
});

test('entfernte Felder, geänderte Typen und neue Pflichtfelder sind inkompatibel', () => {
  assert.deepEqual(incompatibilities(v1, next('    stock: Integer', '')), ['Product.stock entfernt']);
  assert.deepEqual(incompatibilities(v1, next('    stock: Integer', '    stock: Decimal(2)')), ['Product.stock: Integer → Decimal(2)']);
  assert.deepEqual(incompatibilities(v1, next('    stock: Integer', '    stock: Integer\n    color: String')), ['Product.color ist neu und nicht optional']);
  assert.deepEqual(incompatibilities(v1, next('enum [CREATED, CONFIRMED, CANCELLED]', 'enum [CREATED, CONFIRMED]')), [
    'Order.status: enum [CREATED, CONFIRMED, CANCELLED] → enum [CREATED, CONFIRMED]',
  ]);
});
