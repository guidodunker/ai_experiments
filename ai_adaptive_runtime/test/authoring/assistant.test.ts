import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIBRARY_EXAMPLE } from '../../src/authoring/assistant-prompt.ts';
import { SpecAssistant, type ChatMessage } from '../../src/authoring/assistant.ts';
import { InvalidRequestError } from '../../src/authoring/errors.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { LlmUnavailableError } from '../../src/planner/llm.ts';
import { parseSpec } from '../../src/spec/load.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const ask = (content: string): ChatMessage[] => [{ role: 'user', content }];
const BUMPED = SPEC_V1.replace('version: "1.0"', 'version: "1.1"');
const NO_POLICY = SPEC_V1.replace('  UpdateCustomer: { roles: [ADMIN] }', '');

test('ein gültiger Vorschlag kommt mit Prüfergebnis', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'Version erhöht.', spec: BUMPED });
  const reply = await new SpecAssistant(llm).reply(ask('Erhöhe die Version auf 1.1'), SPEC_V1);
  assert.equal(reply.message, 'Version erhöht.');
  assert.equal(reply.proposal?.source, BUMPED);
  assert.deepEqual([reply.proposal?.check.valid, reply.proposal?.check.version], [true, '1.1']);
  assert.equal(reply.usage.length, 1);
});

test('eine Antwort ohne Änderung hat keinen Vorschlag', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'Welche Rolle darf stornieren?', spec: null }, { message: 'Unverändert.', spec: SPEC_V1 });
  const assistant = new SpecAssistant(llm);
  assert.equal((await assistant.reply(ask('Füge Stornieren hinzu'), SPEC_V1)).proposal, null);
  assert.equal((await assistant.reply(ask('Ist alles da?'), SPEC_V1)).proposal, null);
});

test('ein ungültiger Vorschlag wird einmal mit den Fehlern korrigiert', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'Erster Versuch', spec: NO_POLICY }, { message: 'Korrigiert', spec: BUMPED });
  const reply = await new SpecAssistant(llm).reply(ask('Ändere etwas'), SPEC_V1);
  assert.deepEqual([reply.message, reply.proposal?.check.valid, reply.usage.length], ['Korrigiert', true, 2]);
  assert.match(llm.requests[1]!.prompt, /## Korrektur[\s\S]*operation UpdateCustomer: keine Policy/);
});

test('bleibt der Vorschlag ungültig, kommt er mit den Fehlern', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'A', spec: NO_POLICY }, 'kein json');
  const reply = await new SpecAssistant(llm).reply(ask('Ändere etwas'), SPEC_V1);
  assert.equal(reply.message, 'A');
  assert.equal(reply.proposal?.check.valid, false);
  assert.deepEqual(reply.proposal?.check.errors.map((error) => error.message), ['operation UpdateCustomer: keine Policy (Fail Closed)']);
  assert.equal(reply.usage.length, 2);
});

test('zwei unbrauchbare Antworten ergeben eine Meldung ohne Vorschlag', async () => {
  const llm = new FakeLlm().queue('chat', { message: '', spec: null }, 'kein json');
  const reply = await new SpecAssistant(llm).reply(ask('Hallo'), SPEC_V1);
  assert.equal(reply.proposal, null);
  assert.match(reply.message, /^Die Antwort der KI war nicht verwertbar: /);
  assert.equal(reply.usage.length, 2);
});

test('freier Text statt JSON gilt als Nachricht ohne Vorschlag, ohne Korrekturversuch', async () => {
  const question = 'Bevor ich das umsetze: Soll auch ADMIN zurückgeben dürfen? Etwa { roles: [CUSTOMER, ADMIN] }?';
  const llm = new FakeLlm().queue('chat', question);
  const reply = await new SpecAssistant(llm).reply(ask('Füge eine Rückgabe hinzu'), SPEC_V1);
  assert.deepEqual([reply.message, reply.proposal, reply.usage.length], [question, null, 1]);
});

test('der Prompt verlangt JSON auch für Rückfragen und erlaubt neue Enum-Werte', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'ok', spec: null });
  await new SpecAssistant(llm).reply(ask('Hallo'), SPEC_V1);
  assert.match(llm.requests[0]!.system, /Auch Rückfragen und Erklärungen stehen in diesem JSON/);
  assert.match(llm.requests[0]!.system, /einem enum neue Werte anzuhängen ist erlaubt/);
});

test('der Prompt enthält Format, aktuelle Spec, Prüfergebnis, Verlauf und die neue Nachricht', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'ok', spec: null });
  const messages: ChatMessage[] = [
    { role: 'user', content: 'Erste Frage' },
    { role: 'assistant', content: 'Erste Antwort' },
    { role: 'user', content: 'Zweite Frage' },
  ];
  await new SpecAssistant(llm).reply(messages, NO_POLICY);
  const request = llm.requests[0]!;
  assert.equal(request.purpose, 'chat');
  assert.match(request.system, /"spec": "<vollständige Spezifikation als YAML>"/);
  assert.match(request.system, /Typen: String, Integer, Boolean, UUID, Decimal\(n\)/);
  assert.match(request.system, /application: Library/);
  assert.doesNotMatch(request.system, /OrderManagement|Preisberechnung|Product|Customer/);
  assert.match(request.prompt, /## Aktuelle Spezifikation\n```yaml\napplication: OrderManagement/);
  assert.match(request.prompt, /## Prüfergebnis\nungültig:\n- operation UpdateCustomer: keine Policy/);
  assert.match(request.prompt, /## Bisheriger Verlauf\nNutzer: Erste Frage\n\nAssistent: Erste Antwort\n\n## Neue Nachricht\nZweite Frage$/);
});

test('eine leere Spec und das Beispiel im Prompt', async () => {
  const llm = new FakeLlm().queue('chat', { message: 'ok', spec: null });
  await new SpecAssistant(llm).reply(ask('Lege eine Raumbuchung an'), '');
  assert.match(llm.requests[0]!.prompt, /## Aktuelle Spezifikation\n\(leer, neue Spezifikation\)\n\n## Prüfergebnis\n–/);
  assert.equal(parseSpec(LIBRARY_EXAMPLE).application, 'Library');
});

test('ungültige Verläufe und KI-Ausfall', async () => {
  const assistant = new SpecAssistant(new FakeLlm().failNext('chat'));
  await assert.rejects(assistant.reply([], SPEC_V1), InvalidRequestError);
  await assert.rejects(assistant.reply([{ role: 'assistant', content: 'x' }], SPEC_V1), InvalidRequestError);
  await assert.rejects(assistant.reply(ask('Hallo'), SPEC_V1), LlmUnavailableError);
});
