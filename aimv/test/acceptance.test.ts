import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Engine } from '../src/core/engine.ts';
import { copyUsecase, openProjekt, PM } from './helpers/projekt.ts';
import { tmpDir } from './helpers/tmp.ts';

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

test('AK11: deterministische und KI-basierte Evaluatoren in einer Sicht', async (t) => {
  const projekt = await openProjekt(t);
  const types = [...projekt.engine.registry.insights.values()].map((definition) => definition.evaluatorType).sort();
  assert.deepEqual(types, ['composite', 'function', 'llm', 'llm', 'llm', 'rules', 'sql']);
  await projekt.engine.refresh();
  assert.ok(projekt.engine.getView('projektstatus').insights.every((insight) => insight.current));
});

test('AK13: fehlgeschlagene KI-Auswertung behält das letzte Ergebnis als nicht aktuell', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  const previous = result(projekt, 'terminrisiko');

  projekt.exec("UPDATE tickets SET status = 'erledigt' WHERE id = 'T-3'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'] });
  projekt.fake.failNext('terminrisiko');
  const failed = await projekt.engine.refresh();
  const termin = projekt.engine.getInsight('projektstatus', 'terminrisiko');
  assert.equal(failed.outcomes['projektstatus/terminrisiko'], 'failed');
  assert.equal(termin.state, 'FAILED');
  assert.equal(termin.current, false);
  assert.deepEqual(termin.result, previous);
  assert.match(termin.error ?? '', /simulierter Fehler/);
  assert.equal(failed.outcomes['projektstatus/gesamtrisiko'], 'blocked');
  assert.equal(projekt.engine.getInsight('projektstatus', 'gesamtrisiko').current, false);
  assert.equal(projekt.engine.getInsight('projektstatus', 'ressourcenengpaesse').state, 'VALID');

  const retried = await projekt.engine.refresh();
  assert.equal(retried.outcomes['projektstatus/terminrisiko'], 'cutoff');
  assert.ok(projekt.engine.getView('projektstatus').insights.every((insight) => insight.current));
});

test('AK13: Schemaverletzung nach Korrekturversuch ergibt FAILED mit erfasstem Verbrauch', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  const previous = result(projekt, 'management_summary');
  projekt.fake.answerRawNext('summary', '{"result": {"ampel": "blau", "text": "x"}}', 'keine Antwort');
  const run = await projekt.engine.recompute('projektstatus', 'management_summary');
  assert.equal(run.outcomes['projektstatus/management_summary'], 'failed');
  assert.equal(run.llmCalls, 2);
  const summary = projekt.engine.getInsight('projektstatus', 'management_summary');
  assert.equal(summary.state, 'FAILED');
  assert.deepEqual(summary.result, previous);
});

test('AK14: Änderung während der Auswertung führt nicht zu einem fälschlich aktuellen Ergebnis', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.exec("UPDATE tickets SET status = 'erledigt' WHERE id = 'T-3'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'] });

  const hold = projekt.fake.hold('terminrisiko');
  const running = projekt.engine.refresh();
  await hold.started;
  projekt.exec("UPDATE tickets SET due = '2027-02-15' WHERE id = 'T-5'");
  projekt.engine.notifyChange({ source: PM, tables: ['tickets'] });
  hold.release();
  const run = await running;

  const termin = projekt.engine.metricRecords({ runId: run.runId, insightKey: 'projektstatus/terminrisiko' }).map((m) => m.outcome);
  assert.deepEqual(termin, ['discarded', 'evaluated']);
  const insight = projekt.engine.getInsight('projektstatus', 'terminrisiko');
  assert.equal(insight.current, true);
  assert.deepEqual((insight.result as { kritische_meilensteine: string[] }).kritische_meilensteine, ['M2']);
});

test('AK15: zyklische Abhängigkeiten werden verständlich abgewiesen', async (t) => {
  const dir = tmpDir(t);
  const view = join(dir, 'zyklus.yaml');
  writeFileSync(
    view,
    [
      'view: zyklus',
      'insights:',
      '  gesamtrisiko:',
      '    evaluator: { type: rules, rules: [], default: 1 }',
      '    deps: [{ insight: empfehlungen }]',
      '  empfehlungen:',
      '    evaluator: { type: rules, rules: [], default: 2 }',
      '    deps: [{ insight: gesamtrisiko }]',
      '',
    ].join('\n'),
  );
  await assert.rejects(
    Engine.open({ views: [view], storePath: join(dir, 'store.db'), dataDir: dir }),
    /Zyklische Abhängigkeit: zyklus\/gesamtrisiko → zyklus\/empfehlungen → zyklus\/gesamtrisiko/,
  );
});

test('AK16: geänderte Erkenntnisdefinition invalidiert gezielt', async (t) => {
  const copy = copyUsecase(t, 'projektstatus');
  const projekt = await openProjekt(t, copy);
  await projekt.engine.refresh();
  appendFileSync(join(copy.dir, 'projektstatus', 'prompts', 'empfehlungen.md'), '\nFormuliere jede Empfehlung als Imperativ.\n');
  await projekt.reopen();

  const states = Object.fromEntries(projekt.engine.getView('projektstatus').insights.map((insight) => [insight.name, insight.state]));
  assert.deepEqual(states, {
    fortschritt: 'VALID',
    budgetentwicklung: 'VALID',
    terminrisiko: 'VALID',
    ressourcenengpaesse: 'VALID',
    gesamtrisiko: 'VALID',
    empfehlungen: 'STALE',
    management_summary: 'STALE',
  });
  const run = await projekt.engine.refresh();
  assert.deepEqual(run.outcomes, { 'projektstatus/empfehlungen': 'cutoff', 'projektstatus/management_summary': 'skipped' });
  assert.equal(run.llmCalls, 1);
  assert.match(projekt.engine.log('projektstatus', 'empfehlungen').at(-1)?.reason ?? '', /Definition geändert/);
});

test('AK19: vollständige Neuberechnung kann explizit ausgelöst werden', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  const run = await projekt.engine.refresh({ full: true });
  assert.equal(run.runKind, 'full');
  assert.equal(run.evaluations, 7);
  assert.equal(run.llmCalls, 4);
  assert.ok(Object.values(run.outcomes).every((outcome) => outcome === 'cutoff'));
});

test('AK20: KI-Aufrufe, Tokens, Laufzeiten und Kosten werden erfasst', async (t) => {
  const projekt = await openProjekt(t);
  const run = await projekt.engine.refresh();
  assert.equal(run.llmCalls, 4);
  assert.ok(run.tokensIn > 0 && run.tokensOut > 0);
  assert.ok(run.costUsd > 0);
  assert.ok(run.durationMs >= 0);
  const termin = projekt.engine.metricRecords({ runId: run.runId, insightKey: 'projektstatus/terminrisiko' });
  assert.equal(termin.length, 1);
  assert.equal(termin[0]?.provider, 'fake');
  assert.equal(termin[0]?.llmCalls, 1);
  const fortschritt = projekt.engine.metricRecords({ runId: run.runId, insightKey: 'projektstatus/fortschritt' });
  assert.equal(fortschritt[0]?.llmCalls, 0);
  assert.equal(projekt.engine.metrics({ view: 'projektstatus' }).llmCalls, 4);
});

test('F09: zeitabhängige Erkenntnisse werden ohne Datenänderung aktualisiert', async (t) => {
  const projekt = await openProjekt(t);
  await projekt.engine.refresh();
  projekt.setNow(new Date('2026-12-19T09:00:00Z'));
  const marked = projekt.engine.checkTime();
  assert.ok(marked.includes('projektstatus/terminrisiko'));
  assert.match(projekt.engine.log('projektstatus', 'terminrisiko').at(-1)?.reason ?? '', /Zeitraum 2026-12-11 → 2026-12-19/);
  const run = await projekt.engine.refresh();
  assert.equal(run.outcomes['projektstatus/terminrisiko'], 'evaluated');
  assert.deepEqual((result(projekt, 'terminrisiko') as { kritische_meilensteine: string[] }).kritische_meilensteine, ['M1']);
});
