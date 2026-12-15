import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CycleError, InsightGraph } from '../../src/core/graph.ts';

const nodes = [
  { key: 'v/fortschritt', deps: [] },
  { key: 'v/termin', deps: ['v/fortschritt'] },
  { key: 'v/budget', deps: [] },
  { key: 'v/gesamt', deps: ['v/termin', 'v/budget'] },
  { key: 'v/summary', deps: ['v/gesamt', 'v/fortschritt'] },
];

test('Ebenen folgen der Abhängigkeitsreihenfolge', () => {
  const graph = new InsightGraph(nodes);
  assert.deepEqual(graph.levels, [['v/fortschritt', 'v/budget'], ['v/termin'], ['v/gesamt'], ['v/summary']]);
});

test('Nachfolger und Vorgänger transitiv', () => {
  const graph = new InsightGraph(nodes);
  assert.deepEqual([...graph.descendants(['v/termin'])].sort(), ['v/gesamt', 'v/summary']);
  assert.deepEqual([...graph.ancestors(['v/gesamt'])].sort(), ['v/budget', 'v/fortschritt', 'v/termin']);
  assert.deepEqual(graph.dependentsOf('v/fortschritt').sort(), ['v/summary', 'v/termin']);
});

test('Zyklus wird mit Pfad abgewiesen', () => {
  assert.throws(
    () => new InsightGraph([{ key: 'v/a', deps: ['v/b'] }, { key: 'v/b', deps: ['v/a'] }]),
    (error: unknown) => error instanceof CycleError && error.message === 'Zyklische Abhängigkeit: v/a → v/b → v/a',
  );
});

test('Selbstbezug ist ein Zyklus', () => {
  assert.throws(() => new InsightGraph([{ key: 'v/a', deps: ['v/a'] }]), /Zyklische Abhängigkeit: v\/a → v\/a/);
});

test('Unbekannte Abhängigkeit wird abgewiesen', () => {
  assert.throws(() => new InsightGraph([{ key: 'v/a', deps: ['v/x'] }]), /v\/a hängt von unbekannter Erkenntnis v\/x ab/);
});
