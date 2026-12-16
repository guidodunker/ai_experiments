import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { explain } from '../src/audit/audit.ts';
import { builtinCapabilities } from '../src/capabilities/registry.ts';
import type { Capability } from '../src/capabilities/types.ts';
import { PlanSchema } from '../src/ir/plan.ts';
import type { Json } from '../src/json.ts';
import { FakeLlm } from '../src/planner/fake.ts';
import { Runtime } from '../src/runtime.ts';
import { calculateOfferPlan, createOrderPlan, fixtures } from '../usecases/order-management/fake.ts';
import { admin, APP, customer, entities, orderRuntime, stock, tempDbPath } from './helpers/runtime.ts';

const order = (productId: string, quantity: number) => ({ customerId: 'c1', positions: [{ productId, quantity }] });

const LIBRARY_SPEC = [
  'application: Library',
  'version: "1"',
  'entities:',
  '  Book:',
  '    title: String',
  '    available: Boolean',
  'operations:',
  '  LendBook:',
  '    input:',
  '      bookId: UUID',
  '    require:',
  '      - The book exists and is available.',
  '    effect:',
  '      - Mark the book as not available.',
  'policies:',
  '  LendBook: { roles: [MEMBER] }',
  'scenarios:',
  '  LendAvailableBook:',
  '    given:',
  '      Book: [{ id: b1, title: Momo, available: true }]',
  '    when: { operation: LendBook, as: MEMBER, input: { bookId: b1 } }',
  `    then: { expect: ["Book['b1'].available == false"] }`,
].join('\n');

const LEND_BOOK: Json = {
  operation: 'LendBook',
  steps: [
    { load: { entity: 'Book', id: 'input.bookId', as: 'book' } },
    { assert: { cond: 'book != null and book.available', error: 'BOOK_NOT_AVAILABLE' } },
    { update: { entity: 'Book', id: 'book.id', set: { available: 'false' } } },
  ],
};

describe('Akzeptanzkriterien Plan 1', () => {
  test('AK-01 eine neue Fachanwendung entsteht allein aus ihrer Spezifikation', async () => {
    const runtime = new Runtime({ dbPath: tempDbPath(), llm: new FakeLlm().register({ 'plan:LendBook': { plan: LEND_BOOK } }) });
    runtime.loadSpec(LIBRARY_SPEC);
    runtime.seed('Library', { Book: [{ id: 'b1', title: 'Momo', available: true }] });
    const reader = { id: 'lea', roles: ['MEMBER'] };
    assert.equal((await runtime.execute('Library', 'LendBook', { bookId: 'b1' }, reader)).status, 'SUCCESS');
    const again = await runtime.execute('Library', 'LendBook', { bookId: 'b1' }, reader);
    assert.equal(again.status, 'REJECTED');
    assert.equal(again.error, 'BOOK_NOT_AVAILABLE');
  });

  test('AK-02 Operationen laufen ohne anwendungsspezifischen Code', async () => {
    const { runtime } = orderRuntime();
    assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer)).status, 'SUCCESS');
    const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
    const sources = readdirSync(srcDir, { recursive: true })
      .map(String)
      .filter((file) => file.endsWith('.ts'))
      .map((file) => readFileSync(join(srcDir, file), 'utf8'))
      .join('\n');
    for (const word of ['OrderManagement', 'CreateOrder', 'Product', 'Customer']) assert.equal(sources.includes(word), false, word);
  });

  test('AK-03 für eine unbekannte Operation entsteht ein strukturierter Plan', async () => {
    const { runtime, llm } = orderRuntime();
    const result = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    assert.equal(result.mode, 'INTERPRETIVE');
    const stored = runtime.plans.get(result.planId!);
    assert.equal(stored?.status, 'VALIDATED');
    assert.equal(PlanSchema.safeParse(stored?.plan).success, true);
    assert.equal(llm.calls('plan:CreateOrder'), 1);
  });

  test('AK-04 ein ungültiger Plan verändert keine Daten', async () => {
    const llm = new FakeLlm()
      .register(fixtures)
      .queue('plan:CreateOrder', { plan: createOrderPlan({ stockCheck: false }) }, { plan: { operation: 'CreateOrder', steps: [{ sql: { statement: 'DELETE FROM entities' } }] } });
    const { runtime } = orderRuntime({ llm });
    const before = entities(runtime).snapshot();
    const result = await runtime.execute(APP, 'CreateOrder', order('p1', 500), customer);
    assert.equal(result.status, 'PLANNING_FAILED');
    assert.match(result.message ?? '', /unbekannte Capability sql/);
    assert.equal(runtime.plans.get(result.planId!)?.status, 'REJECTED');
    assert.equal(entities(runtime).snapshot(), before);
  });

  test('AK-05 ein wiederverwendbarer Plan läuft ohne erneuten KI-Aufruf', async () => {
    const { runtime, llm } = orderRuntime();
    const first = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
    const second = await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
    assert.deepEqual([first.mode, second.mode], ['INTERPRETIVE', 'CACHED']);
    assert.equal(second.status, 'SUCCESS');
    assert.equal(llm.calls('plan:CreateOrder'), 1);
    assert.equal(runtime.audit.get(second.executionId)?.aiInvocations, 0);
  });

  test('AK-06 unterschiedliche Eingaben mit demselben parametrisierten Plan', async () => {
    const { runtime } = orderRuntime();
    const a = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    const b = await runtime.execute(APP, 'CreateOrder', { customerId: 'c2', positions: [{ productId: 'p2', quantity: 2 }] }, customer);
    assert.equal(a.planId, b.planId);
    assert.deepEqual([(a.value as { totalPrice: number }).totalPrice, (b.value as { totalPrice: number }).totalPrice], [20, 9.98]);
    assert.deepEqual([stock(runtime, 'p1'), stock(runtime, 'p2')], [98, 18]);
  });

  test('AK-09 Invarianten gelten unabhängig von KI-Entscheidungen', async () => {
    const llm = new FakeLlm()
      .register(fixtures)
      .queue('plan:UpdateCustomer', { plan: { operation: 'UpdateCustomer', steps: [{ update: { entity: 'Product', id: "'p1'", set: { stock: '-5' } } }] } });
    const { runtime } = orderRuntime({ llm });
    const pending = await runtime.execute(APP, 'UpdateCustomer', { customerId: 'c1', name: 'Kim B.' }, admin);
    assert.equal(pending.status, 'AWAITING_APPROVAL');
    runtime.approve(pending.planId!);
    const result = await runtime.execute(APP, 'UpdateCustomer', { customerId: 'c1', name: 'Kim B.' }, admin);
    assert.equal(result.status, 'INVARIANT_VIOLATED');
    assert.deepEqual(result.violated, ['stock-nonneg']);
    assert.equal(stock(runtime, 'p1'), 100);
    assert.equal(runtime.plans.get(pending.planId!)?.status, 'INVALIDATED');
  });

  test('AK-10 fehlerhafte Transaktionen hinterlassen keine inkonsistenten Daten', async () => {
    const { runtime } = orderRuntime();
    const result = await runtime.execute(APP, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p1', quantity: 5 }, { productId: 'p2', quantity: 21 }] }, customer);
    assert.equal(result.status, 'REJECTED');
    assert.equal(result.error, 'INSUFFICIENT_STOCK');
    assert.equal(stock(runtime, 'p1'), 100);
    assert.deepEqual(entities(runtime).all('Order'), []);
  });

  test('AK-11 ein KI-Ausfall verhindert nicht die Ausführung validierter Pläne', async () => {
    const { runtime, llm } = orderRuntime();
    await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer);
    llm.failNext('plan:CreateOrder', 5).failNext('plan:CancelOrder');
    assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).status, 'SUCCESS');
    const cancel = await runtime.execute(APP, 'CancelOrder', { orderId: 'o-unbekannt' }, customer);
    assert.equal(cancel.status, 'LLM_UNAVAILABLE');
  });

  test('AK-12 ein KI-Modell kann ohne Verlust fachlicher Daten ausgetauscht werden', async () => {
    const { runtime, dbPath } = orderRuntime();
    await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    runtime.close();
    const other = new FakeLlm('fake-b').register(fixtures);
    const { runtime: replaced } = orderRuntime({ llm: other, dbPath });
    const result = await replaced.execute(APP, 'CreateOrder', order('p1', 1), customer);
    assert.equal(result.mode, 'CACHED');
    assert.equal(other.calls(), 0);
    assert.equal(stock(replaced, 'p1'), 97);
    assert.equal(entities(replaced).all('Order').length, 2);
  });

  test('AK-13 generierte Pläne können gelöscht und neu erzeugt werden', async () => {
    const { runtime, llm } = orderRuntime();
    await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    const before = entities(runtime).snapshot();
    runtime.plans.deleteAll();
    assert.equal(runtime.plans.list().length, 0);
    assert.equal(entities(runtime).snapshot(), before);
    const result = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    assert.deepEqual([result.status, result.mode], ['SUCCESS', 'INTERPRETIVE']);
    assert.equal(llm.calls('plan:CreateOrder'), 2);
  });

  test('AK-14 jede Ausführung ist auf Spezifikations- und Planversion rückführbar', async () => {
    const { runtime } = orderRuntime();
    const result = await runtime.execute(APP, 'CreateOrder', order('p1', 2), customer);
    const entry = runtime.audit.get(result.executionId)!;
    assert.deepEqual([entry.specVersion, entry.planId, entry.planVersion, entry.executionMode], ['1.0', result.planId, 1, 'INTERPRETIVE']);
    assert.equal(entry.aiInvocations, 1);
    assert.ok(entry.tokensIn > 0);
    const text = explain(entry);
    assert.match(text, new RegExp(`Plan ${result.planId} Version 1, Modus INTERPRETIVE`));
    assert.match(text, /Product p1 geändert: stock 100 → 98/);
    assert.match(text, /Order [0-9a-f-]{36} angelegt/);
  });

  test('AK-16 neue Capabilities werden über ihren Vertrag integriert', async () => {
    const notes: Json[] = [];
    const note: Capability<{ text: string }> = {
      name: 'note',
      version: 1,
      sideEffects: false,
      description: 'Merkt sich einen Text.',
      example: { note: { text: "'hallo'" } },
      args: z.strictObject({ text: z.string().min(1) }),
      analyze: (a) => ({ expressions: [a.text], reads: [], writes: [] }),
      execute: (a, ctx) => {
        notes.push(ctx.evaluate(a.text));
      },
    };
    const offer = calculateOfferPlan();
    const llm = new FakeLlm().register(fixtures).queue('plan:CalculateOffer', {
      plan: { ...offer, steps: [{ note: { text: "'Angebot'" } }, ...offer.steps] },
    });
    const { runtime } = orderRuntime({ llm, runtime: (dbPath, fake) => new Runtime({ dbPath, llm: fake, registry: builtinCapabilities().register(note) }) });
    const result = await runtime.execute(APP, 'CalculateOffer', { positions: [{ productId: 'p1', quantity: 1 }] }, customer);
    assert.equal(result.status, 'SUCCESS');
    assert.equal(notes.at(-1), 'Angebot');
    assert.match(llm.requests[0]!.prompt, /^- note: Merkt sich einen Text\./m);
  });

  test('AK-20 Berechtigungen gelten unabhängig vom Ausführungsmodus', async () => {
    const { runtime, llm } = orderRuntime();
    const before = await runtime.execute(APP, 'CreateOrder', order('p1', 1), admin);
    assert.equal(before.status, 'FORBIDDEN');
    assert.equal(llm.calls(), 0);
    assert.equal((await runtime.execute(APP, 'CreateOrder', order('p1', 1), customer)).mode, 'INTERPRETIVE');
    const after = await runtime.execute(APP, 'CreateOrder', order('p1', 1), admin);
    assert.equal(after.status, 'FORBIDDEN');
    assert.equal(runtime.audit.get(after.executionId)?.validation.policy, 'FAILED');
  });

  test('ADR-07 ohne Szenario braucht ein Plan eine Freigabe', async () => {
    const { runtime, llm } = orderRuntime();
    const input = { customerId: 'c1', email: 'kim@neu.example.org' };
    const first = await runtime.execute(APP, 'UpdateCustomer', input, admin);
    const second = await runtime.execute(APP, 'UpdateCustomer', input, admin);
    assert.deepEqual([first.status, second.status], ['AWAITING_APPROVAL', 'AWAITING_APPROVAL']);
    assert.equal(llm.calls('plan:UpdateCustomer'), 1);
    runtime.approve(first.planId!);
    const approved = await runtime.execute(APP, 'UpdateCustomer', input, admin);
    assert.equal(approved.status, 'SUCCESS');
    assert.deepEqual(approved.value, { id: 'c1', name: 'Kim Berger', email: 'kim@neu.example.org' });
    assert.throws(() => runtime.approve(first.planId!), /wartet nicht auf Freigabe/);
  });
});
