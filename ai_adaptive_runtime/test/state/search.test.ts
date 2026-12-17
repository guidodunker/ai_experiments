import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinCapabilities } from '../../src/capabilities/registry.ts';
import { executePlan } from '../../src/engine/execute.ts';
import { PlanSchema } from '../../src/ir/plan.ts';
import { computeDependencies } from '../../src/plans/dependencies.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { SpecRegistry } from '../../src/spec/registry.ts';
import { openDatabase } from '../../src/state/db.ts';
import { EntityStore } from '../../src/state/entities.ts';
import { trigrams } from '../../src/state/search.ts';
import { validateStructure } from '../../src/validation/structure.ts';

const library = (version: string, search: string) => `application: Library
version: "${version}"
entities:
  Book:
    title: String
    text: String?
    status: enum [ACTIVE, ARCHIVED]
operations:
  SearchBooks:
    input:
      term: String
    effect:
      - Return all books whose title or text contains the term.
    returns: "{ hits }"
policies:
  SearchBooks: { roles: [READER] }
${search}`;

const V1 = library('1', 'search:\n  Book: [title, text]\n');
const ids = (items: unknown[]) => items.map((item) => (item as { id: string }).id);

function setup(source = V1) {
  const db = openDatabase(':memory:');
  const spec = parseSpec(source);
  new SpecRegistry(db).load(source);
  const entities = new EntityStore(db, spec.application, spec);
  entities.create('Book', 'b1', { title: 'Räuber Hotzenplotz', text: 'Kasperl und Seppel', status: 'ACTIVE' });
  entities.create('Book', 'b2', { title: 'Momo', text: null, status: 'ACTIVE' });
  entities.create('Book', 'b3', { title: 'Die unendliche Geschichte', text: 'Momo kommt nicht vor', status: 'ARCHIVED' });
  return { db, spec, entities };
}

const indexRows = (db: ReturnType<typeof openDatabase>) => (db.prepare('SELECT count(*) AS n FROM search_index').get() as { n: number }).n;

test('trigrams: klein geschrieben, ohne Doppelte, Umlaute als ein Zeichen', () => {
  assert.deepEqual([...trigrams('MoMo')], ['mom', 'omo']);
  assert.deepEqual([...trigrams('Bär')], ['bär']);
  assert.deepEqual([...trigrams('ab')], []);
});

test('search findet Teilzeichenketten in allen Suchfeldern, ohne Groß- und Kleinschreibung', () => {
  const { entities } = setup();
  assert.deepEqual(ids(entities.search('Book', 'HOTZEN')), ['b1']);
  assert.deepEqual(ids(entities.search('Book', 'momo')), ['b2', 'b3']);
  assert.deepEqual(ids(entities.search('Book', 'seppel')), ['b1']);
  assert.deepEqual(ids(entities.search('Book', 'räuber')), ['b1']);
  assert.deepEqual(ids(entities.search('Book', 'archived')), [], 'status ist kein Suchfeld');
  assert.deepEqual(ids(entities.search('Book', 'mo')), ['b2', 'b3'], 'kurze Begriffe ohne Index');
  assert.deepEqual(ids(entities.search('Book', '')), ['b1', 'b2', 'b3']);
});

test('search: Trigramme über Feldgrenzen sind kein Treffer', () => {
  const { entities } = setup();
  assert.deepEqual(ids(entities.search('Book', 'plotzkasperl')), []);
  assert.deepEqual(ids(entities.search('Book', 'tz ka')), []);
});

test('update pflegt den Index nach', () => {
  const { entities } = setup();
  entities.update('Book', 'b2', { title: 'Krabat' });
  assert.deepEqual(ids(entities.search('Book', 'momo')), ['b3']);
  assert.deepEqual(ids(entities.search('Book', 'krabat')), ['b2']);
});

test('ohne Suchfelder kein Index und keine Suche', () => {
  const { db, entities } = setup(library('1', ''));
  assert.equal(indexRows(db), 0);
  assert.throws(() => entities.search('Book', 'momo'), /Book hat keine durchsuchbaren Felder/);
});

test('Aktivieren baut den Index für geänderte Suchfelder neu auf und entfernt ihn ohne Suchfelder', () => {
  const { db } = setup(library('1', ''));
  const registry = new SpecRegistry(db);
  const v2 = parseSpec(library('2', 'search:\n  Book: [title]\n'));
  registry.load(v2.source);
  const store = new EntityStore(db, v2.application, v2);
  assert.deepEqual(ids(store.search('Book', 'momo')), ['b2'], 'nur der Titel');
  const v3 = parseSpec(library('3', 'search:\n  Book: [title, text]\n'));
  registry.load(v3.source);
  assert.deepEqual(ids(new EntityStore(db, v3.application, v3).search('Book', 'momo')), ['b2', 'b3']);
  registry.load(library('4', ''));
  assert.equal(indexRows(db), 0);
});

test('Spec: Suchfelder müssen String-Felder einer nicht eingebetteten Entität sein', () => {
  assert.throws(() => parseSpec(library('1', 'search:\n  Book: [status]\n')), /search Book\.status: nur String-Felder/);
  assert.throws(() => parseSpec(library('1', 'search:\n  Book: [isbn]\n')), /search Book\.isbn: Feld unbekannt/);
  assert.throws(() => parseSpec(library('1', 'search:\n  Shelf: [name]\n')), /search Shelf: Entität unbekannt/);
  assert.equal(parseSpec(V1).hashes['search:Book']?.length, 64);
});

test('Capability search: Plan liest über den Index und hängt von den Suchfeldern ab', () => {
  const { db, spec } = setup();
  const registry = builtinCapabilities();
  const plan = PlanSchema.parse({
    operation: 'SearchBooks',
    steps: [{ search: { entity: 'Book', term: 'input.term', as: 'hits' } }, { return: { expr: '{ hits: hits }' } }],
  });
  const structure = validateStructure(plan, spec, 'SearchBooks', registry);
  assert.deepEqual(structure.errors, []);
  assert.ok('search:Book' in computeDependencies(spec, plan, structure));
  const outcome = executePlan(db, spec, plan, { term: 'Momo' }, registry, 'search-test');
  assert.deepEqual([outcome.status, outcome.readOnly], ['SUCCESS', true]);
  assert.deepEqual(ids((outcome.value as { hits: unknown[] }).hits), ['b2', 'b3']);
  const without = parseSpec(library('1', ''));
  assert.match(validateStructure(plan, without, 'SearchBooks', registry).errors.join(), /Book hat keine durchsuchbaren Felder/);
});
