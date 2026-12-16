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

test('akr: neue Version mit replan, Probelauf, invalidate, issues und stats', () => {
  const db = tempDbPath();
  akr(db, 'load', 'usecases/order-management/spec-v1.yaml');
  akr(db, 'seed', 'usecases/order-management/seed.yaml');
  const offer = ['exec', 'CalculateOffer', '--as', 'CUSTOMER', '--input', '{"positions":[{"productId":"p1","quantity":12}]}'];
  const first = JSON.parse(akr(db, ...offer).out) as { planId: string; value: { totalPrice: number } };
  assert.equal(first.value.totalPrice, 114);

  const load = akr(db, 'load', 'usecases/order-management/spec-v2.yaml', '--replan');
  assert.equal(load.code, 0, load.err);
  assert.match(load.out, /^OrderManagement 2\.0 aktiv$/m);
  assert.match(load.out, new RegExp(`^CalculateOffer\\t${first.planId}\\tinvalidiert\\tgeändert: rule:Preisberechnung$`, 'm'));
  const replanned = /^CalculateOffer\tneu geplant\tPLANNED\t(plan-[0-9a-f]{8})$/m.exec(load.out);
  assert.ok(replanned, load.out);
  const planId = replanned[1]!;

  const second = JSON.parse(akr(db, ...offer).out) as { mode: string; planId: string; value: { totalPrice: number } };
  assert.deepEqual([second.mode, second.planId, second.value.totalPrice], ['CACHED', planId, 108]);

  const dry = akr(db, 'exec', 'CreateOrder', '--as', 'CUSTOMER', '--dry-run', '--input', '{"customerId":"c1","positions":[{"productId":"p1","quantity":2}]}');
  const dryResult = JSON.parse(dry.out) as { status: string; dryRun: boolean; changes: unknown[] };
  assert.deepEqual([dry.code, dryResult.status, dryResult.dryRun, dryResult.changes.length], [0, 'SUCCESS', true, 2]);

  assert.deepEqual(akr(db, 'invalidate', planId), { code: 0, out: `${planId} invalidiert\n`, err: '' });
  assert.match(akr(db, 'plans').out, new RegExp(`^${planId}\\tOrderManagement\\tCalculateOffer\\tv2\\t2\\.0\\tINVALIDATED$`, 'm'));
  assert.equal(akr(db, 'issues').out, '');
  const stats = akr(db, 'stats').out;
  assert.match(stats, /^Anwendung\tOperation\tAusführungen\tInterpretive\tCached\tKI-Aufrufe/);
  assert.match(stats, /^OrderManagement\tCalculateOffer\t3\t2\t1\t2\t/m);
});
