import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';
import { llmEvaluator, renderPrompt } from '../../src/evaluators/llm.ts';
import { FakeLlm } from '../../src/llm/fake.ts';
import { EvaluationError } from '../../src/spi/types.ts';
import { context, input } from '../helpers/evaluator.ts';
import { tmpDir } from '../helpers/tmp.ts';

const schemas = { risiko: z.object({ stufe: z.enum(['niedrig', 'hoch']) }) };

function setup(t: Parameters<typeof tmpDir>[0]) {
  const dir = tmpDir(t);
  writeFileSync(join(dir, 'risiko.md'), 'Tickets: {{deps.tickets}}\nFortschritt: {{insights.fortschritt}}\nStand: {{now}}');
  const fake = new FakeLlm();
  fake.register({
    risiko: (i) => ({
      result: { stufe: (i.deps.tickets as unknown[]).length > 1 ? 'hoch' : 'niedrig' },
      rationale: 'gezählt',
      refs: [{ source: 'pm', table: 'tickets', id: 'T-1' }],
    }),
  });
  const ctx = context({ llm: llmEvaluator }, { viewDir: dir, modules: { schemas }, llm: { fake } });
  const built = ctx.build({ type: 'llm', prompt: 'risiko.md', schema: 'risiko' });
  return { fake, built };
}

test('renderPrompt ersetzt Platzhalter und weist unbekannte ab', () => {
  const rendered = renderPrompt('{{deps.a}} {{ insights.b }} {{now}}', input({ a: [1] }, { b: 'x' }));
  assert.equal(rendered, '[\n  1\n] "x" 2026-12-11T09:00:00.000Z');
  assert.throws(() => renderPrompt('{{deps.fehlt}}', input()), /Platzhalter \{\{deps.fehlt\}\} unbekannt/);
});

test('LLM-Auswertung liefert geprüftes Ergebnis, Begründung, Referenzen und Verbrauch', async (t) => {
  const { fake, built } = setup(t);
  const output = await built.evaluator.evaluate(input({ tickets: [{ id: 'T-1' }, { id: 'T-2' }] }, { fortschritt: { prozent: 10 } }));
  assert.deepEqual(output.result, { stufe: 'hoch' });
  assert.equal(output.rationale, 'gezählt');
  assert.deepEqual(output.refs, [{ source: 'pm', table: 'tickets', id: 'T-1' }]);
  assert.equal(output.usage?.length, 1);
  assert.ok((output.usage?.[0]?.costUsd ?? 0) > 0);
  assert.match(fake.requests[0]?.prompt ?? '', /Schema von "result"/);
});

test('eine ungültige Antwort wird einmal mit Fehlerhinweis wiederholt', async (t) => {
  const { fake, built } = setup(t);
  fake.answerRawNext('risiko', '{"result": {"stufe": "unklar"}}');
  const output = await built.evaluator.evaluate(input({ tickets: [] }, { fortschritt: null }));
  assert.deepEqual(output.result, { stufe: 'niedrig' });
  assert.equal(output.usage?.length, 2);
  assert.match(fake.requests[1]?.prompt ?? '', /Deine letzte Antwort war ungültig/);
});

test('zwei ungültige Antworten ergeben einen EvaluationError mit Verbrauch', async (t) => {
  const { fake, built } = setup(t);
  fake.answerRawNext('risiko', 'kein json', '{"result": {}}');
  await assert.rejects(
    built.evaluator.evaluate(input({ tickets: [] }, { fortschritt: null })),
    (error: unknown) => error instanceof EvaluationError && error.usage.length === 2 && /verletzt Schema risiko/.test(error.message),
  );
});

test('Ausfall des Anbieters wird durchgereicht', async (t) => {
  const { fake, built } = setup(t);
  fake.failNext('risiko');
  await assert.rejects(built.evaluator.evaluate(input({ tickets: [] }, { fortschritt: null })), /simulierter Fehler für risiko/);
});

test('hold hält die Antwort bis zur Freigabe zurück', async (t) => {
  const { fake, built } = setup(t);
  const hold = fake.hold('risiko');
  let done = false;
  const pending = built.evaluator.evaluate(input({ tickets: [] }, { fortschritt: null })).then(() => { done = true; });
  await hold.started;
  assert.equal(done, false);
  hold.release();
  await pending;
  assert.equal(done, true);
});
