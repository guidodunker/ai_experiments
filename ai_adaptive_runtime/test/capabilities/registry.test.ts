import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { PlanSchema, stepParts } from '../../src/ir/plan.ts';

test('die eingebauten Capabilities haben Vertrag und gültiges Beispiel', () => {
  const registry = builtinCapabilities();
  assert.deepEqual(
    registry.list().map((capability) => capability.name),
    ['load', 'query', 'search', 'let', 'set', 'append', 'assert', 'foreach', 'create', 'update', 'emit', 'return'],
  );
  for (const capability of registry.list()) {
    const [name, args] = stepParts(capability.example as Record<string, unknown>);
    assert.equal(name, capability.name);
    assert.equal(capability.args.safeParse(args).success, true, capability.name);
    assert.equal(capability.version, 1);
  }
  assert.deepEqual(
    registry.list().filter((capability) => capability.sideEffects).map((capability) => capability.name),
    ['create', 'update', 'emit'],
  );
});

test('doppelte Registrierung ist ein Fehler', () => {
  const registry = builtinCapabilities();
  assert.throws(() => registry.register(registry.get('load')!), /load ist bereits registriert/);
});

test('Plan-Schema und Schrittzerlegung', () => {
  const plan = PlanSchema.parse({ operation: 'X', steps: [{ return: { expr: '1' } }] });
  assert.deepEqual(plan.implements, []);
  assert.throws(() => PlanSchema.parse({ operation: 'X', steps: [] }));
  assert.throws(() => PlanSchema.parse({ operation: 'X', steps: [{ return: { expr: '1' } }], extra: 1 }));
  assert.throws(() => stepParts({ a: 1, b: 2 }), /genau einen Schlüssel/);
});
