import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openProjekt, PM } from './helpers/projekt.ts';

const ALLE = ['fortschritt', 'budgetentwicklung', 'terminrisiko', 'ressourcenengpaesse', 'gesamtrisiko', 'empfehlungen', 'management_summary'];

function result(projekt: { engine: { getInsight(view: string, name: string): { result: unknown } } }, name: string): unknown {
  return projekt.engine.getInsight('projektstatus', name).result;
}

test('AK01: Sicht wird deklarativ definiert und initial vollständig berechnet', async (t) => {
  const projekt = await openProjekt(t);
  const run = await projekt.engine.refresh();
  const view = projekt.engine.getView('projektstatus');
  assert.deepEqual(view.insights.map((insight) => insight.name), ALLE);
  assert.ok(view.insights.every((insight) => insight.state === 'VALID' && insight.current));
  assert.equal(run.evaluations, 7);
  assert.equal(run.llmCalls, 4);
  assert.deepEqual(result(projekt, 'fortschritt'), { gesamt: 7, erledigt: 2, prozent: 25.8 });
  assert.deepEqual(result(projekt, 'budgetentwicklung'), { stunden: 76, verbraucht_eur: 7600, anteil: 0.127, ampel: 'gruen' });
  assert.deepEqual(result(projekt, 'terminrisiko'), { stufe: 'niedrig', kritische_meilensteine: [], begruendung: 'Alle Meilensteine im Plan.' });
  assert.deepEqual((result(projekt, 'ressourcenengpaesse') as { personen: string[] }).personen, ['carla']);
  assert.deepEqual(result(projekt, 'gesamtrisiko'), { stufe: 'mittel' });
  assert.deepEqual((result(projekt, 'empfehlungen') as { themen: string[] }).themen, ['ressourcen', 'risiko']);
  assert.equal((result(projekt, 'management_summary') as { ampel: string }).ampel, 'gelb');
});

test('AK02: Erkenntnisse überstehen einen Neustart', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  const before = projekt.engine.getView('projektstatus');
  await projekt.reopen();
  const after = projekt.engine.getView('projektstatus');
  assert.deepEqual(after, before);
  const run = await projekt.engine.refresh();
  assert.equal(run.evaluations, 0);
  assert.equal(run.llmCalls, 0);
});

test('AK03: unveränderte relevante Eingaben lösen keinen KI-Aufruf aus', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();

  const nothing = await projekt.engine.refresh();
  assert.deepEqual(nothing.outcomes, {});

  projekt.exec("UPDATE tickets SET comment = 'Rückfrage beim Fachbereich' WHERE id = 'T-4'");
  const marked = projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-4'] });
  assert.ok(marked.includes('projektstatus/terminrisiko'));
  const run = await projekt.engine.refresh();
  assert.equal(run.llmCalls, 0);
  assert.equal(run.evaluations, 0);
  assert.ok(Object.values(run.outcomes).every((outcome) => outcome === 'skipped'));
  assert.match(projekt.engine.log('projektstatus', 'terminrisiko').at(-1)?.reason ?? '', /Eingaben unverändert/);
});

test('Robustheit: ein mehrfach zugestelltes Ereignis wird nur einmal verarbeitet', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  assert.ok(projekt.engine.notifyChange({ source: PM, tables: ['tickets'], eventId: 'evt-1' }).length > 0);
  assert.deepEqual(projekt.engine.notifyChange({ source: PM, tables: ['tickets'], eventId: 'evt-1' }), []);
});
