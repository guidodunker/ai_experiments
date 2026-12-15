import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { compositeEvaluator } from '../../src/evaluators/composite.ts';
import { functionEvaluator } from '../../src/evaluators/function.ts';
import { rulesEvaluator } from '../../src/evaluators/rules.ts';
import { sqlEvaluator } from '../../src/evaluators/sql.ts';
import { SqliteProvider } from '../../src/providers/sqlite.ts';
import type { EvalInput } from '../../src/spi/types.ts';
import { context, input } from '../helpers/evaluator.ts';
import { tmpDir } from '../helpers/tmp.ts';

const factories = { function: functionEvaluator, sql: sqlEvaluator, rules: rulesEvaluator, composite: compositeEvaluator };

function provider(t: Parameters<typeof tmpDir>[0]): SqliteProvider {
  const file = join(tmpDir(t), 'daten.db');
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE tickets (id TEXT, estimate REAL); INSERT INTO tickets VALUES ('T-1', 3), ('T-2', 5);");
  db.close();
  const p = new SqliteProvider(file);
  t.after(() => p.close());
  return p;
}

test('function ruft die Funktion aus dem Modul auf und nimmt ihren Quelltext ins Material', async () => {
  const verdoppeln = (i: EvalInput) => ({ wert: (i.deps.zahl as number) * 2 });
  const ctx = context(factories, { modules: { functions: { verdoppeln } } });
  const built = ctx.build({ type: 'function', name: 'verdoppeln' });
  assert.deepEqual((await built.evaluator.evaluate(input({ zahl: 21 }))).result, { wert: 42 });
  assert.match(JSON.stringify(built.material), /\* 2/);
});

test('function ohne passende Funktion wird abgewiesen', () => {
  const ctx = context(factories, { modules: { functions: {} } });
  assert.throws(() => ctx.build({ type: 'function', name: 'fehlt' }), /Funktion fehlt nicht im functions-Modul/);
});

test('sql liefert die erste Zeile oder alle Zeilen', async (t) => {
  const ctx = context(factories, { sources: { pm: provider(t) } });
  const row = ctx.build({ type: 'sql', source: 'pm', query: 'SELECT SUM(estimate) AS summe FROM tickets' });
  assert.deepEqual((await row.evaluator.evaluate(input())).result, { summe: 8 });
  const rows = ctx.build({ type: 'sql', source: 'pm', mode: 'rows', query: 'SELECT id FROM tickets ORDER BY id' });
  assert.deepEqual((await rows.evaluator.evaluate(input())).result, { rows: [{ id: 'T-1' }, { id: 'T-2' }] });
});

test('rules nimmt die erste passende Regel, sonst default', async () => {
  const ctx = context(factories);
  const built = ctx.build({
    type: 'rules',
    rules: [
      { match: 'any', if: [{ path: 'insights.termin.stufe', op: 'eq', value: 'hoch' }, { path: 'deps.anteil', op: 'gte', value: 1 }], then: { stufe: 'hoch' } },
      { if: [{ path: 'insights.termin.stufe', op: 'in', value: ['mittel'] }], then: { stufe: 'mittel' } },
    ],
    default: { stufe: 'niedrig' },
  });
  const evaluate = async (stufe: string, anteil: number) =>
    (await built.evaluator.evaluate(input({ anteil }, { termin: { stufe } }))).result;
  assert.deepEqual(await evaluate('hoch', 0.1), { stufe: 'hoch' });
  assert.deepEqual(await evaluate('niedrig', 1.2), { stufe: 'hoch' });
  assert.deepEqual(await evaluate('mittel', 0.1), { stufe: 'mittel' });
  assert.deepEqual(await evaluate('niedrig', 0.1), { stufe: 'niedrig' });
});

test('rules mit ungültiger Definition wird abgewiesen', () => {
  const ctx = context(factories);
  assert.throws(() => ctx.build({ type: 'rules', rules: [{ if: [{ path: 'a', op: 'like', value: 1 }], then: 1 }] }), /rules-Evaluator ungültig/);
});

test('composite reicht das Ergebnis als deps.prev weiter', async (t) => {
  const ctx = context(factories, {
    sources: { pm: provider(t) },
    modules: { functions: { zaehlen: (i: EvalInput) => ({ anzahl: ((i.deps.prev as { rows: unknown[] }).rows).length }) } },
  });
  const built = ctx.build({
    type: 'composite',
    steps: [{ type: 'sql', source: 'pm', mode: 'rows', query: 'SELECT id FROM tickets' }, { type: 'function', name: 'zaehlen' }],
  });
  assert.deepEqual((await built.evaluator.evaluate(input())).result, { anzahl: 2 });
});
