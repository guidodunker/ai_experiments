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

test('AK04: eine Änderung an genau einer Erkenntnis berechnet unabhängige nicht neu', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("UPDATE worklogs SET hours = 16 WHERE ticket_id = 'T-3'");
  projekt.engine.notifyChange({ source: PM, tables: ['worklogs'] });
  const run = await projekt.engine.refresh();
  assert.deepEqual(run.outcomes, {
    'projektstatus/budgetentwicklung': 'cutoff',
    'projektstatus/gesamtrisiko': 'skipped',
    'projektstatus/empfehlungen': 'skipped',
    'projektstatus/management_summary': 'skipped',
  });
  assert.equal(run.llmCalls, 0);
  assert.equal((result(projekt, 'budgetentwicklung') as { stunden: number }).stunden, 80);
});

test('AK05 und AK07: eine Änderung invalidiert mehrere Erkenntnisse, unveränderte Ergebnisse stoppen die Propagierung', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("UPDATE tickets SET status = 'erledigt' WHERE id = 'T-3'");
  const marked = projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-3'] });
  for (const name of ['fortschritt', 'terminrisiko', 'ressourcenengpaesse']) assert.ok(marked.includes(`projektstatus/${name}`), name);
  const run = await projekt.engine.refresh();
  assert.deepEqual(run.outcomes, {
    'projektstatus/fortschritt': 'evaluated',
    'projektstatus/terminrisiko': 'cutoff',
    'projektstatus/ressourcenengpaesse': 'cutoff',
    'projektstatus/gesamtrisiko': 'skipped',
    'projektstatus/empfehlungen': 'skipped',
    'projektstatus/management_summary': 'cutoff',
  });
  assert.equal(run.llmCalls, 3);
  assert.equal((result(projekt, 'fortschritt') as { prozent: number }).prozent, 35.5);
});

test('AK06: transitive Abhängigkeiten werden bis zur Management Summary berücksichtigt', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("UPDATE tickets SET due = '2027-02-15' WHERE id = 'T-5'");
  projekt.exec("UPDATE tickets SET due = '2026-12-20' WHERE id = 'T-3'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-3', 'T-5'] });
  const run = await projekt.engine.refresh();
  assert.equal(run.outcomes['projektstatus/terminrisiko'], 'evaluated');
  assert.equal(run.outcomes['projektstatus/gesamtrisiko'], 'evaluated');
  assert.equal(run.outcomes['projektstatus/empfehlungen'], 'evaluated');
  assert.equal(run.outcomes['projektstatus/management_summary'], 'evaluated');
  assert.equal(run.outcomes['projektstatus/fortschritt'], 'skipped');
  assert.equal(run.outcomes['projektstatus/ressourcenengpaesse'], 'skipped');
  assert.deepEqual((result(projekt, 'terminrisiko') as { kritische_meilensteine: string[] }).kritische_meilensteine, ['M1', 'M2']);
  assert.deepEqual(result(projekt, 'gesamtrisiko'), { stufe: 'hoch' });
  assert.equal((result(projekt, 'management_summary') as { ampel: string }).ampel, 'rot');
});

test('AK08: neue und gelöschte Datenobjekte werden ohne objektbezogene Abhängigkeit erkannt', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  assert.equal(projekt.engine.dependencies('projektstatus', 'terminrisiko').some((dep) => dep.target.endsWith('|T-8')), false);

  projekt.exec(
    "INSERT INTO tickets (id, title, status, estimate, milestone_id, assignee, due) VALUES ('T-8', 'Migration', 'offen', 2, 'M1', 'ben', '2026-12-30')",
  );
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-8'] });
  const added = await projekt.engine.refresh();
  assert.equal(added.outcomes['projektstatus/terminrisiko'], 'evaluated');
  assert.deepEqual((result(projekt, 'terminrisiko') as { kritische_meilensteine: string[] }).kritische_meilensteine, ['M1']);

  projekt.exec("DELETE FROM tickets WHERE id = 'T-8'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-8'] });
  const removed = await projekt.engine.refresh();
  assert.equal(removed.outcomes['projektstatus/terminrisiko'], 'evaluated');
  assert.deepEqual((result(projekt, 'terminrisiko') as { kritische_meilensteine: string[] }).kritische_meilensteine, []);
});

test('AK08: ein Hinweis ohne Tabellen prüft alle Selektionen der Quelle', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("INSERT INTO risks (id, title, probability, impact) VALUES ('RI-3', 'Rechenzentrum fällt aus', 'hoch', 'hoch')");
  projekt.engine.notifyChange({ source: PM });
  const run = await projekt.engine.refresh();
  assert.equal(run.outcomes['projektstatus/empfehlungen'], 'cutoff');
  assert.equal(run.llmCalls, 1);
});

test('AK09: statische und dynamische Abhängigkeiten werden gespeichert und berücksichtigt', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec(
    "INSERT INTO tickets (id, title, status, estimate, milestone_id, assignee, due) VALUES ('T-8', 'Migration', 'offen', 2, 'M1', 'ben', '2026-12-30')",
  );
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-8'] });
  await projekt.engine.refresh();

  const deps = projekt.engine.dependencies('projektstatus', 'terminrisiko');
  assert.deepEqual(deps.filter((dep) => dep.kind !== 'dynamic').map((dep) => `${dep.kind}:${dep.target}`).sort(), [
    'insight:projektstatus/fortschritt',
    'select:milestones',
    'select:tickets',
    'time:time',
  ]);
  assert.ok(deps.some((dep) => dep.kind === 'dynamic' && dep.target.endsWith('|tickets|T-8')));

  projekt.exec("UPDATE tickets SET comment = 'blockiert' WHERE id = 'T-8'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-8'] });
  const dynamic = await projekt.engine.refresh();
  assert.equal(dynamic.outcomes['projektstatus/terminrisiko'], 'cutoff');
  assert.equal(dynamic.outcomes['projektstatus/fortschritt'], 'skipped');
  assert.equal(dynamic.outcomes['projektstatus/ressourcenengpaesse'], 'skipped');
  assert.match(projekt.engine.log('projektstatus', 'terminrisiko').at(-1)?.reason ?? '', /dynamisch tickets:T-8/);

  projekt.exec("UPDATE tickets SET comment = 'egal' WHERE id = 'T-7'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'], ids: ['T-7'] });
  const unrelated = await projekt.engine.refresh();
  assert.equal(unrelated.outcomes['projektstatus/terminrisiko'], 'skipped');
});
