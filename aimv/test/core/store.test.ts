import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { InsightStore, type MetricRecord, type Publication } from '../../src/core/store.ts';
import { tmpDir } from '../helpers/tmp.ts';

const publication: Publication = {
  definitionFp: 'fp1',
  result: { stufe: 'mittel' },
  text: null,
  rationale: 'weil',
  cutoffHash: 'c1',
  labels: [],
  evaluatedAt: '2026-12-11T09:00:00.000Z',
};

function metric(runId: string, outcome: MetricRecord['outcome']): MetricRecord {
  return {
    at: '2026-12-11T09:00:00.000Z', runId, runKind: 'incremental', view: 'v', insightKey: 'v/a', outcome, reason: 'r',
    llmCalls: 1, tokensIn: 10, tokensOut: 5, costUsd: 0.001, durationMs: 3, provider: 'fake', model: 'fake',
  };
}

test('ensure legt eine STALE-Erkenntnis ohne Ergebnis an und ist idempotent', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  const created = store.ensure('v/a', 'v', 'a', 'fp1');
  assert.equal(created.state, 'STALE');
  assert.equal(created.evaluatedAt, null);
  store.setState('v/a', 'VALID');
  assert.equal(store.ensure('v/a', 'v', 'a', 'fp2').state, 'VALID');
  assert.equal(store.get('v/a')?.definitionFp, 'fp1');
});

test('publish setzt VALID und ersetzt die Abhängigkeiten', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  store.ensure('v/a', 'v', 'a', 'fp1');
  store.publish('v/a', publication, [{ kind: 'select', target: 'tickets', fingerprint: 'f1' }]);
  store.publish('v/a', publication, [{ kind: 'time', target: 'time', fingerprint: '2026-12-11' }]);
  const record = store.get('v/a');
  assert.equal(record?.state, 'VALID');
  assert.deepEqual(record?.result, { stufe: 'mittel' });
  assert.equal(record?.cutoffHash, 'c1');
  assert.deepEqual(store.deps('v/a'), [{ kind: 'time', target: 'time', fingerprint: '2026-12-11' }]);
});

test('fail behält das letzte Ergebnis und zählt Versuche', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  store.ensure('v/a', 'v', 'a', 'fp1');
  store.publish('v/a', publication, []);
  store.fail('v/a', 'kaputt');
  store.fail('v/a', 'wieder kaputt');
  const record = store.get('v/a');
  assert.equal(record?.state, 'FAILED');
  assert.deepEqual(record?.result, { stufe: 'mittel' });
  assert.equal(record?.error, 'wieder kaputt');
  assert.equal(record?.attempts, 2);
});

test('Daten überstehen Schließen und Öffnen', (t) => {
  const file = join(tmpDir(t), 'store.db');
  const first = new InsightStore(file);
  first.ensure('v/a', 'v', 'a', 'fp1');
  first.publish('v/a', publication, []);
  first.close();
  const second = new InsightStore(file);
  t.after(() => second.close());
  assert.deepEqual(second.get('v/a')?.result, { stufe: 'mittel' });
});

test('dynamische Abhängigkeiten exakt oder per Präfix finden', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  store.ensure('v/a', 'v', 'a', 'fp1');
  store.publish('v/a', publication, [
    { kind: 'dynamic', target: 'src|tickets|T-1', fingerprint: 'x' },
    { kind: 'dynamic', target: 'src|tickets|T-10', fingerprint: 'y' },
  ]);
  assert.deepEqual(store.keysByDynamicTarget('src|tickets|T-1', 'exact'), [{ key: 'v/a', target: 'src|tickets|T-1' }]);
  assert.equal(store.keysByDynamicTarget('src|tickets|', 'prefix').length, 2);
});

test('markHintSeen erkennt Wiederholungen', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  assert.equal(store.markHintSeen('e1', '2026-12-11T09:00:00.000Z'), true);
  assert.equal(store.markHintSeen('e1', '2026-12-11T09:00:01.000Z'), false);
});

test('Protokoll, Mitglieder und Metriken', (t) => {
  const store = new InsightStore(join(tmpDir(t), 'store.db'));
  t.after(() => store.close());
  store.log('v/a', 'invalidated', 'Änderung an tickets', '2026-12-11T09:00:00.000Z');
  assert.deepEqual(store.logOf('v/a').map((entry) => entry.reason), ['Änderung an tickets']);
  store.setViewMembers('v', [{ name: 'a', key: 'v/a' }]);
  assert.deepEqual(store.viewMembers('v'), [{ name: 'a', key: 'v/a' }]);
  store.addMetric(metric('r1', 'evaluated'));
  store.addMetric(metric('r2', 'skipped'));
  assert.deepEqual(store.metrics({ runId: 'r1' }).map((m) => m.outcome), ['evaluated']);
  assert.equal(store.metrics({ view: 'v' }).length, 2);
});
