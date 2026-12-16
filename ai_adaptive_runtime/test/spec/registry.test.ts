import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpec } from '../../src/spec/load.ts';
import { SpecRegistry } from '../../src/spec/registry.ts';
import { openDatabase } from '../../src/state/db.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

test('lädt, aktiviert und liest Spezifikationen aus der Datenbank', () => {
  const db = openDatabase(':memory:');
  const specs = new SpecRegistry(db);
  assert.equal(specs.active('OrderManagement'), undefined);
  specs.load(SPEC_V1);
  assert.equal(specs.active('OrderManagement')?.version, '1.0');
  assert.equal(new SpecRegistry(db).active('OrderManagement')?.hashes['rule:Preisberechnung'], parseSpec(SPEC_V1).hashes['rule:Preisberechnung']);
  specs.load(SPEC_V1);
  assert.throws(() => specs.load(SPEC_V1.replace('Ab 10 Stück', 'Ab 20 Stück')), /OrderManagement 1\.0 ist bereits mit anderem Inhalt geladen/);
  specs.load(SPEC_V1.replace('version: "1.0"', 'version: "1.1"'));
  assert.equal(specs.active('OrderManagement')?.version, '1.1');
  assert.equal(db.prepare('SELECT count(*) AS n FROM spec_versions WHERE active = 1').get()?.n, 1);
  assert.deepEqual(specs.applications(), ['OrderManagement']);
});
