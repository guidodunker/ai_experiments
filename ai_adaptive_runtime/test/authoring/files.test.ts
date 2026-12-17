import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConflictError, InvalidRequestError, NotFoundError } from '../../src/authoring/errors.ts';
import { contentHash, SpecFiles } from '../../src/authoring/files.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'akr-files-'));
  mkdirSync(join(root, 'shop'));
  writeFileSync(join(root, 'shop', 'spec-v1.yaml'), SPEC_V1);
  writeFileSync(join(root, 'shop', 'seed.yaml'), 'Customer: []\n');
  writeFileSync(join(root, 'kaputt.yaml'), 'a: [1\n');
  writeFileSync(join(root, 'notiz.txt'), 'x');
  return { root, files: new SpecFiles(root) };
}

test('listet nur YAML-Dateien mit application auf oberster Ebene', () => {
  const { files } = workspace();
  assert.deepEqual(files.list(), [{ path: 'shop/spec-v1.yaml', application: 'OrderManagement', version: '1.0' }]);
  assert.deepEqual(new SpecFiles(join(tmpdir(), 'akr-gibt-es-nicht')).list(), []);
});

test('liest mit Hash und lehnt Pfade außerhalb des Ordners ab', () => {
  const { files } = workspace();
  assert.deepEqual(files.read('shop/spec-v1.yaml'), { path: 'shop/spec-v1.yaml', source: SPEC_V1, hash: contentHash(SPEC_V1) });
  for (const path of ['../x.yaml', '/etc/x.yaml', 'C:/x.yaml', 'shop\\x.yaml', 'shop/../../x.yaml', 'shop/notiz.txt', '']) {
    assert.throws(() => files.read(path), InvalidRequestError, path);
  }
  assert.throws(() => files.read('shop/fehlt.yaml'), NotFoundError);
});

test('schreibt neu, überschreibt mit passendem Hash, meldet Konflikte', () => {
  const { root, files } = workspace();
  const created = files.write('neu/raum.yaml', 'application: Raum\n', null);
  assert.equal(readFileSync(join(root, 'neu', 'raum.yaml'), 'utf8'), 'application: Raum\n');
  assert.equal(created.hash, contentHash('application: Raum\n'));
  assert.throws(
    () => files.write('neu/raum.yaml', 'x', null),
    (error: unknown) => error instanceof ConflictError && error.currentHash === created.hash && /existiert bereits/.test(error.message),
  );
  const updated = files.write('neu/raum.yaml', 'application: Raum2\n', created.hash);
  assert.throws(() => files.write('neu/raum.yaml', 'y', created.hash), /wurde inzwischen geändert/);
  assert.equal(files.read('neu/raum.yaml').hash, updated.hash);
  assert.throws(() => files.write('fehlt.yaml', 'x', 'abc'), (error: unknown) => error instanceof ConflictError && error.currentHash === null);
});
