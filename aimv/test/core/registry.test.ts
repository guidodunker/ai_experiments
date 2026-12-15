import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { Registry, type RegistryOptions } from '../../src/core/registry.ts';
import { defaultEvaluatorFactories } from '../../src/evaluators/index.ts';
import { defaultProviderFactories } from '../../src/providers/index.ts';
import { tmpDir } from '../helpers/tmp.ts';

const BASE_VIEW = `
view: basis
modules: { functions: functions.ts }
sources:
  pm: { provider: sqlite, db: daten.db }
insights:
  summe:
    evaluator: { type: sql, source: pm, query: "SELECT SUM(estimate) AS summe FROM tickets" }
    deps:
      - select: { as: tickets, source: pm, query: "SELECT id, estimate FROM tickets" }
    cutoff: { fields: [summe] }
  doppelt:
    evaluator: { type: function, name: doppelt }
    deps:
      - insight: summe
      - time: { granularity: day }
`;

function setup(t: TestContext): { dir: string; options: RegistryOptions; write(name: string, yaml: string): string } {
  const dir = tmpDir(t);
  const db = new DatabaseSync(join(dir, 'daten.db'));
  db.exec("CREATE TABLE tickets (id TEXT PRIMARY KEY, estimate REAL); INSERT INTO tickets VALUES ('T-1', 3);");
  db.close();
  writeFileSync(join(dir, 'functions.ts'), 'export function doppelt(input) { return input.insights.summe.summe * 2; }\n');
  const options: RegistryOptions = {
    dataDir: dir,
    llm: {},
    defaultLlm: 'fake',
    providerFactories: defaultProviderFactories,
    evaluatorFactories: defaultEvaluatorFactories,
  };
  return {
    dir,
    options,
    write(name, yaml) {
      const file = join(dir, name);
      writeFileSync(file, yaml);
      return file;
    },
  };
}

test('lädt eine Sicht und löst Abhängigkeiten, Tabellen und Schlüssel auf', async (t) => {
  const { options, write } = setup(t);
  const registry = await Registry.load([write('basis.yaml', BASE_VIEW)], options);
  t.after(() => registry.close());
  const doppelt = registry.insight('basis/doppelt');
  assert.deepEqual(doppelt.deps.map((d) => `${d.kind}:${d.name}`), ['insight:summe', 'time:time']);
  const summe = registry.insight('basis/summe');
  const select = summe.deps[0];
  assert.equal(select?.kind, 'select');
  assert.deepEqual(select?.kind === 'select' ? select.tables : [], ['tickets']);
  assert.deepEqual(registry.graph.levels, [['basis/summe'], ['basis/doppelt']]);
  assert.equal(registry.keyOf('basis', 'doppelt'), 'basis/doppelt');
  assert.match(summe.definitionFp, /^[0-9a-f]{64}$/);
});

test('Definitions-Fingerprint ändert sich mit der Abfrage', async (t) => {
  const { options, write } = setup(t);
  const first = await Registry.load([write('a.yaml', BASE_VIEW)], options);
  const second = await Registry.load([write('b.yaml', BASE_VIEW.replace('SUM(estimate)', 'TOTAL(estimate)'))], options);
  t.after(() => { first.close(); second.close(); });
  assert.notEqual(first.insight('basis/summe').definitionFp, second.insight('basis/summe').definitionFp);
  assert.equal(first.insight('basis/doppelt').definitionFp, second.insight('basis/doppelt').definitionFp);
});

test('Zyklus wird mit Pfad abgewiesen', async (t) => {
  const { options, write } = setup(t);
  const file = write('zyklus.yaml', `
view: zyklus
insights:
  a:
    evaluator: { type: rules, rules: [], default: 1 }
    deps: [{ insight: b }]
  b:
    evaluator: { type: rules, rules: [], default: 2 }
    deps: [{ insight: a }]
`);
  await assert.rejects(Registry.load([file], options), /Zyklische Abhängigkeit: zyklus\/a → zyklus\/b → zyklus\/a/);
});

test('unbekannte Erkenntnis und unbekannte Quelle werden benannt', async (t) => {
  const { options, write } = setup(t);
  await assert.rejects(
    Registry.load([write('x.yaml', 'view: x\ninsights:\n  a:\n    evaluator: { type: rules, rules: [], default: 1 }\n    deps: [{ insight: fehlt }]\n')], options),
    /Sicht x, Erkenntnis a: hängt von unbekannter Erkenntnis fehlt ab/,
  );
  await assert.rejects(
    Registry.load([write('y.yaml', 'view: y\ninsights:\n  a:\n    evaluator: { type: rules, rules: [], default: 1 }\n    deps: [{ select: { source: nix, query: "SELECT 1" } }]\n')], options),
    /Sicht y, Erkenntnis a: unbekannte Quelle nix/,
  );
});

test('ungültige Sichtdefinition wird mit Datei abgewiesen', async (t) => {
  const { options, write } = setup(t);
  await assert.rejects(Registry.load([write('kaputt.yaml', 'view: Kaputt\ninsights: {}\n')], options), /Sichtdefinition .*kaputt\.yaml ungültig/);
});

test('use verweist auf die Erkenntnis einer anderen Sicht', async (t) => {
  const { options, write } = setup(t);
  const basis = write('basis.yaml', BASE_VIEW);
  const portfolio = write('portfolio.yaml', `
view: portfolio
insights:
  summe: { use: basis/summe }
  doppelt_summe:
    evaluator: { type: rules, rules: [], default: 0 }
    deps: [{ insight: summe }]
`);
  const registry = await Registry.load([basis, portfolio], options);
  t.after(() => registry.close());
  assert.equal(registry.keyOf('portfolio', 'summe'), 'basis/summe');
  assert.deepEqual(registry.graph.depsOf('portfolio/doppelt_summe'), ['basis/summe']);
  assert.equal(registry.insights.has('portfolio/summe'), false);
});
