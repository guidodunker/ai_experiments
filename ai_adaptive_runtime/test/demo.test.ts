import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

test('die Demo läuft mit dem Fake-LLM durch', () => {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'usecases/order-management/demo.ts'], {
    cwd: root,
    env: { ...process.env, AKR_LLM: 'fake' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout;
  assert.match(out, /^Bestellung über 12 Stück: SUCCESS, INTERPRETIVE, plan-[0-9a-f]{8} → \{"orderId":"[0-9a-f-]{36}","totalPrice":114\}$/m);
  assert.match(out, /^Bestellung über 12 Stück: SUCCESS, CACHED, plan-[0-9a-f]{8} → \{"orderId":"[0-9a-f-]{36}","totalPrice":114\}$/m);
  assert.match(out, /^Bestellung über 500 Stück: REJECTED, CACHED, plan-[0-9a-f]{8} → INSUFFICIENT_STOCK$/m);
  assert.match(out, /^OrderManagement 2\.0 geladen\n {2}CreateOrder plan-[0-9a-f]{8}: invalidiert, geändert: rule:Preisberechnung$/m);
  assert.match(out, /^Bestellung über 12 Stück: SUCCESS, INTERPRETIVE, plan-[0-9a-f]{8} → \{"orderId":"[0-9a-f-]{36}","totalPrice":108\}$/m);
  assert.match(out, /^ {2}CreateOrder: 4 Ausführungen \(2 interpretiv, 2 gecacht\), 2 KI-Aufrufe, \d+ Tokens, \d+\.\d{4} USD$/m);
});
