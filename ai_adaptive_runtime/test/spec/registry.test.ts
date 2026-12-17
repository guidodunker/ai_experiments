import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpec } from '../../src/spec/load.ts';
import { SpecRegistry } from '../../src/spec/registry.ts';
import { inTransaction, openDatabase } from '../../src/state/db.ts';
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

test('eine inkompatible Version wird abgelehnt und nicht aktiviert', () => {
  const specs = new SpecRegistry(openDatabase(':memory:'));
  specs.load(SPEC_V1);
  assert.throws(
    () => specs.load(SPEC_V1.replace('version: "1.0"', 'version: "1.1"').replace('    stock: Integer', '')),
    /OrderManagement 1\.1 ist nicht kompatibel zu 1\.0[\s\S]*Product\.stock entfernt/,
  );
  assert.equal(specs.activeVersion('OrderManagement'), '1.0');
});

test('check speichert nichts, activate läuft in der Transaktion des Aufrufers', () => {
  const db = openDatabase(':memory:');
  const specs = new SpecRegistry(db);
  const spec = specs.check(SPEC_V1);
  assert.equal(specs.activeVersion('OrderManagement'), undefined);
  inTransaction(db, () => specs.activate(spec));
  assert.equal(specs.activeVersion('OrderManagement'), '1.0');
  assert.throws(() => inTransaction(db, () => {
    specs.activate(specs.check(SPEC_V1.replace('version: "1.0"', 'version: "1.1"')));
    throw new Error('Abbruch');
  }), /Abbruch/);
  assert.equal(specs.activeVersion('OrderManagement'), '1.0');
});

test('listet gespeicherte Versionen und liefert ihren Text', () => {
  const specs = new SpecRegistry(openDatabase(':memory:'));
  specs.load(SPEC_V1);
  specs.load(SPEC_V1.replace('version: "1.0"', 'version: "1.1"'));
  assert.deepEqual(specs.versions().map((version) => [version.app, version.version, version.active]), [
    ['OrderManagement', '1.0', false],
    ['OrderManagement', '1.1', true],
  ]);
  assert.match(specs.versions()[0]!.loadedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(specs.source('OrderManagement', '1.0'), SPEC_V1);
  assert.equal(specs.source('OrderManagement', '9'), undefined);
});
