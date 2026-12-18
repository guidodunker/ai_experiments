import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SpecAssistant } from '../../src/authoring/assistant.ts';
import { SpecFiles } from '../../src/authoring/files.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { Planner } from '../../src/planner/planner.ts';
import { Runtime } from '../../src/runtime.ts';
import { createEditorServer } from '../../src/server/app.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';
import { tempDbPath } from '../helpers/runtime.ts';
import { SPEC_V1, SPEC_V2 } from '../helpers/spec.ts';

// Antworten der API werden in den Tests feldweise geprüft; ein eigener Typ je Endpunkt brächte hier nichts.
type Body = any;

async function startServer(options: { llm?: FakeLlm; staticDir?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'akr-web-'));
  mkdirSync(join(root, 'shop'));
  writeFileSync(join(root, 'shop', 'spec-v1.yaml'), SPEC_V1);
  const llm = options.llm ?? new FakeLlm().register(fixtures);
  const runtime = new Runtime({ dbPath: tempDbPath(), llm });
  const server = createEditorServer({
    files: new SpecFiles(root),
    runtime,
    assistant: new SpecAssistant(llm),
    planner: new Planner(llm, runtime.registry),
    staticDir: options.staticDir,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Body }> => {
    const response = await fetch(base + path, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const close = async (): Promise<void> => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.close();
  };
  return { base, call, close, runtime };
}

test('Dateien: auflisten, lesen, speichern, Konflikt, ungültige Pfade', async () => {
  const s = await startServer();
  try {
    assert.deepEqual((await s.call('GET', '/api/files')).body, [{ path: 'shop/spec-v1.yaml', application: 'OrderManagement', version: '1.0' }]);
    const file = await s.call('GET', '/api/files/content?path=shop%2Fspec-v1.yaml');
    assert.deepEqual([file.status, file.body.source], [200, SPEC_V1]);
    const saved = await s.call('PUT', '/api/files/content', { path: 'shop/spec-v1.yaml', source: `${SPEC_V1}# geändert\n`, baseHash: file.body.hash });
    assert.equal(saved.status, 200);
    const conflict = await s.call('PUT', '/api/files/content', { path: 'shop/spec-v1.yaml', source: 'y', baseHash: file.body.hash });
    assert.deepEqual([conflict.status, conflict.body.currentHash], [409, saved.body.hash]);
    assert.equal((await s.call('GET', '/api/files/content?path=..%2Fx.yaml')).status, 400);
    assert.equal((await s.call('GET', '/api/files/content?path=fehlt.yaml')).status, 404);
    assert.equal((await s.call('GET', '/api/files/content')).status, 400);
  } finally {
    await s.close();
  }
});

test('Prüfen, Chat und Sandbox', async () => {
  const bumped = SPEC_V1.replace('version: "1.0"', 'version: "1.1"');
  const llm = new FakeLlm().register(fixtures).queue('chat', { message: 'Version erhöht.', spec: bumped });
  const s = await startServer({ llm });
  try {
    assert.equal((await s.call('POST', '/api/check', { source: SPEC_V1 })).body.valid, true);
    const broken = await s.call('POST', '/api/check', { source: 'a: [1' });
    assert.deepEqual([broken.status, broken.body.valid], [200, false]);

    const chat = await s.call('POST', '/api/chat', { messages: [{ role: 'user', content: 'Version 1.1' }], source: SPEC_V1 });
    assert.deepEqual([chat.status, chat.body.message, chat.body.proposal.check.version], [200, 'Version erhöht.', '1.1']);
    assert.equal((await s.call('POST', '/api/chat', { messages: 'x', source: SPEC_V1 })).status, 400);

    const tested = await s.call('POST', '/api/sandbox/test', { source: SPEC_V1, operation: 'CalculateOffer' });
    assert.deepEqual([tested.status, tested.body.status], [200, 'VALIDATED']);
    const invalid = await s.call('POST', '/api/sandbox/test', { source: 'application: shop', operation: 'X' });
    assert.equal(invalid.status, 400);
    assert.ok(Array.isArray(invalid.body.details) && invalid.body.details.length > 0);
    assert.equal((await s.call('POST', '/api/sandbox/test', { source: SPEC_V1, operation: 'Gibtsnicht' })).status, 400);
    llm.failNext('plan:CreateOrder');
    const unavailable = await s.call('POST', '/api/sandbox/test', { source: SPEC_V1, operation: 'CreateOrder' });
    assert.deepEqual([unavailable.status, typeof unavailable.body.error], [502, 'string']);
  } finally {
    await s.close();
  }
});

test('Runtime: Versionen, Text einer Version, Vorschau, Aktivieren', async () => {
  const s = await startServer();
  try {
    assert.deepEqual((await s.call('GET', '/api/runtime/specs')).body, []);
    const activated = await s.call('POST', '/api/activation', { source: SPEC_V1 });
    assert.deepEqual([activated.status, activated.body.version, activated.body.previousVersion], [200, '1.0', null]);
    const versions = (await s.call('GET', '/api/runtime/specs')).body as { app: string; version: string; active: boolean }[];
    assert.deepEqual(versions.map((version) => [version.app, version.version, version.active]), [['OrderManagement', '1.0', true]]);
    assert.equal((await s.call('GET', '/api/runtime/specs/source?app=OrderManagement&version=1.0')).body.source, SPEC_V1);
    assert.equal((await s.call('GET', '/api/runtime/specs/source?app=OrderManagement&version=9')).status, 404);
    const preview = await s.call('POST', '/api/activation/preview', { source: SPEC_V2 });
    assert.deepEqual([preview.status, preview.body.activeVersion, preview.body.errors], [200, '1.0', []]);
    const incompatible = SPEC_V2.replace('version: "2.0"', 'version: "3.0"').replace('    stock: Integer', '');
    assert.equal((await s.call('POST', '/api/activation', { source: incompatible })).status, 400);
  } finally {
    await s.close();
  }
});

test('Runtime: gespeicherte Pläne einer Anwendung', async () => {
  const s = await startServer();
  try {
    const stored = s.runtime.plans.create({
      app: 'OrderManagement', operation: 'CreateOrder', specVersion: '1.0', plan: null, status: 'VALIDATED',
      dependencies: { 'operation:CreateOrder': 'abc' }, report: {}, model: 'fake',
    });
    s.runtime.plans.create({
      app: 'Other', operation: 'X', specVersion: '1', plan: null, status: 'VALIDATED', dependencies: {}, report: {}, model: 'fake',
    });
    const plans = (await s.call('GET', '/api/runtime/plans?app=OrderManagement')).body as { id: string; operation: string; dependencies: unknown }[];
    assert.deepEqual(plans.map((plan) => [plan.id, plan.operation]), [[stored.id, 'CreateOrder']]);
    assert.deepEqual(plans[0]!.dependencies, { 'operation:CreateOrder': 'abc' });
    assert.equal((await s.call('GET', '/api/runtime/plans')).status, 400);
  } finally {
    await s.close();
  }
});

test('unbekannte Endpunkte, kaputtes JSON und statische Dateien', async () => {
  const staticDir = mkdtempSync(join(tmpdir(), 'akr-static-'));
  mkdirSync(join(staticDir, 'assets'));
  writeFileSync(join(staticDir, 'index.html'), '<h1>AKR</h1>');
  writeFileSync(join(staticDir, 'assets', 'app.js'), 'console.log(1)');
  const s = await startServer({ staticDir });
  try {
    assert.equal((await s.call('GET', '/api/gibtsnicht')).status, 404);
    assert.equal((await s.call('DELETE', '/api/files')).status, 404);
    const raw = await fetch(`${s.base}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{kaputt' });
    assert.equal(raw.status, 400);
    const index = await fetch(`${s.base}/`);
    assert.deepEqual([index.status, await index.text()], [200, '<h1>AKR</h1>']);
    const script = await fetch(`${s.base}/assets/app.js`);
    assert.match(script.headers.get('content-type') ?? '', /javascript/);
    assert.equal(await (await fetch(`${s.base}/irgendwo/tief`)).text(), '<h1>AKR</h1>');
    assert.equal(await (await fetch(`${s.base}/..%2F..%2Fpackage.json`)).text(), '<h1>AKR</h1>');
  } finally {
    await s.close();
  }
});
