import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapLimit } from '../../src/core/concurrency.ts';
import { changedTargets, dynamicTarget, sameFingerprints, timeBucket } from '../../src/core/inputs.ts';
import { summarize } from '../../src/core/metrics.ts';
import type { DepRecord, MetricRecord } from '../../src/core/store.ts';

test('timeBucket nach Stunde, Tag und ISO-Woche', () => {
  const now = new Date('2026-12-11T09:30:00Z');
  assert.equal(timeBucket(now, 'hour'), '2026-12-11T09');
  assert.equal(timeBucket(now, 'day'), '2026-12-11');
  assert.equal(timeBucket(now, 'week'), '2026-W50');
  assert.equal(timeBucket(new Date('2027-01-01T12:00:00Z'), 'week'), '2026-W53');
});

test('changedTargets nennt geänderte, neue und entfallene Abhängigkeiten', () => {
  const before: DepRecord[] = [
    { kind: 'select', target: 'tickets', fingerprint: 'a' },
    { kind: 'insight', target: 'v/x', fingerprint: 'b' },
    { kind: 'time', target: 'time', fingerprint: '2026-12-11' },
  ];
  const after: DepRecord[] = [
    { kind: 'select', target: 'tickets', fingerprint: 'a2' },
    { kind: 'time', target: 'time', fingerprint: '2026-12-11' },
    { kind: 'select', target: 'risks', fingerprint: 'c' },
  ];
  assert.deepEqual(changedTargets(before, after), ['risks', 'tickets', 'v/x']);
  assert.equal(sameFingerprints(before, [...before].reverse()), true);
  assert.equal(sameFingerprints(before, after), false);
});

test('dynamicTarget setzt Identität, Tabelle und ID zusammen', () => {
  assert.equal(dynamicTarget('sqlite:C:\\x.db', 'tickets', 'T-1'), 'sqlite:C:\\x.db|tickets|T-1');
});

test('summarize zählt Auswertungen, Aufrufe und Kosten', () => {
  const base: Omit<MetricRecord, 'outcome' | 'llmCalls' | 'costUsd'> = {
    at: '', runId: 'r', runKind: 'incremental', view: 'v', insightKey: 'v/a', reason: '',
    tokensIn: 10, tokensOut: 5, durationMs: 2, provider: null, model: null,
  };
  const summary = summarize([
    { ...base, outcome: 'evaluated', llmCalls: 1, costUsd: 0.5 },
    { ...base, outcome: 'cutoff', llmCalls: 2, costUsd: 0.25 },
    { ...base, outcome: 'skipped', llmCalls: 0, costUsd: 0 },
  ]);
  assert.equal(summary.evaluations, 2);
  assert.equal(summary.llmCalls, 3);
  assert.equal(summary.costUsd, 0.75);
  assert.equal(summary.tokensIn, 30);
  assert.deepEqual(summary.byOutcome, { evaluated: 1, cutoff: 1, skipped: 1 });
});

test('mapLimit begrenzt die Parallelität', async () => {
  let running = 0;
  let peak = 0;
  await mapLimit([1, 2, 3, 4, 5], 2, async () => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
  });
  assert.equal(peak, 2);
});
