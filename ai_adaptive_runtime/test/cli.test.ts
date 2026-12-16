import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDbPath } from './helpers/runtime.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

function akr(dbPath: string, ...args: string[]) {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/cli.ts', ...args], {
    cwd: root,
    env: { ...process.env, AKR_DB: dbPath, AKR_LLM: 'fake' },
    encoding: 'utf8',
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

test('akr: laden, seeden, ausführen, Pläne und Audit anzeigen', () => {
  const db = tempDbPath();
  assert.deepEqual(akr(db, 'load', 'usecases/order-management/spec-v1.yaml'), { code: 0, out: 'OrderManagement 1.0 aktiv\n', err: '' });
  assert.equal(akr(db, 'seed', 'usecases/order-management/seed.yaml').code, 0);

  const exec = akr(db, 'exec', 'CreateOrder', '--as', 'CUSTOMER', '--input', '{"customerId":"c1","positions":[{"productId":"p1","quantity":2}]}');
  assert.equal(exec.code, 0, exec.err);
  const result = JSON.parse(exec.out) as { status: string; mode: string; executionId: string; planId: string };
  assert.deepEqual([result.status, result.mode], ['SUCCESS', 'INTERPRETIVE']);

  const plans = akr(db, 'plans');
  assert.match(plans.out, new RegExp(`^${result.planId}\\tOrderManagement\\tCreateOrder\\tv1\\t1\\.0\\tVALIDATED$`, 'm'));

  const audit = akr(db, 'audit', result.executionId);
  assert.match(audit.out, /Ergebnis: SUCCESS/);

  const forbidden = akr(db, 'exec', 'CreateOrder', '--as', 'ADMIN', '--input', '{"customerId":"c1","positions":[]}');
  assert.equal(forbidden.code, 2);
  assert.equal((JSON.parse(forbidden.out) as { status: string }).status, 'FORBIDDEN');
});

test('akr: Fehler und Hilfe', () => {
  const db = tempDbPath();
  const missing = akr(db, 'exec', 'CreateOrder', '--as', 'CUSTOMER');
  assert.equal(missing.code, 1);
  assert.match(missing.err, /Keine Anwendung geladen/);
  assert.equal(akr(db).code, 1);
  assert.match(akr(db, 'help').out, /akr exec <operation>/);
});
