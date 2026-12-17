import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CheckResult } from '../../src/authoring/check.ts';
import type { SandboxResult } from '../../src/authoring/sandbox.ts';
import { describeFailure, initialState, isDirty, messagesForApi, reducer, testStatus, type Action, type EditorState } from '../../web/src/state.ts';

const run = (...actions: Action[]): EditorState => actions.reduce(reducer, initialState);
const usage = [{ model: 'fake', tokensIn: 100, tokensOut: 20, costUsd: 0.01 }];
const valid = (hashes: Record<string, string>, operations = ['Lend']): CheckResult => ({
  valid: true, errors: [], application: 'Library', version: '1', operations, hashes,
});
const reply = (source: string): Action => ({ type: 'chatReplied', reply: { message: 'Vorschlag', proposal: { source, check: valid({}) }, usage } });
const sandbox = (status: SandboxResult['status'], dependencies: Record<string, string> = { 'operation:Lend': 'h1' }): SandboxResult => ({
  operation: 'Lend',
  status,
  attempts: [{ errors: status === 'REJECTED' ? ['Szenario LendBlocked: erwartet REJECTED, erhalten SUCCESS'] : [], scenarios: [] }],
  plan: null,
  dependencies,
  issue: null,
  usage,
});
const checkedWith = (state: EditorState, source: string, hashes: Record<string, string>): EditorState =>
  reducer(reducer(state, { type: 'edit', source }), { type: 'checked', source, result: valid(hashes) });

test('Dokument: laden, bearbeiten, speichern, ungespeichert', () => {
  const opened = run({ type: 'loaded', path: 'lib.yaml', source: 'a', hash: 'h' });
  assert.equal(isDirty(opened.doc), false);
  const edited = reducer(opened, { type: 'edit', source: 'ab' });
  assert.equal(isDirty(edited.doc), true);
  const saved = reducer(edited, { type: 'saved', path: 'lib.yaml', source: 'ab', hash: 'h2' });
  assert.deepEqual([isDirty(saved.doc), saved.doc.savedHash], [false, 'h2']);
  assert.equal(isDirty(run({ type: 'loaded', path: null, source: '', hash: null }).doc), false);
  assert.equal(isDirty(run({ type: 'loaded', path: null, source: 'aus der Runtime', hash: null }).doc), true);
});

test('veraltete Prüfergebnisse werden ignoriert, Operationen bleiben bei Fehlern stehen', () => {
  const state = run({ type: 'edit', source: 'x' }, { type: 'checked', source: 'x', result: valid({}, ['Lend', 'Return']) });
  assert.deepEqual(state.operations, ['Lend', 'Return']);
  const typed = reducer(state, { type: 'edit', source: 'xy' });
  assert.equal(reducer(typed, { type: 'checked', source: 'x', result: valid({}, ['Alt']) }).check, state.check);
  const broken = reducer(typed, { type: 'checked', source: 'xy', result: { ...valid({}), valid: false, errors: [{ message: 'kaputt' }], operations: [] } });
  assert.deepEqual([broken.check?.valid, broken.operations], [false, ['Lend', 'Return']]);
});

test('Vorschlag: Diff-Basis, Übernehmen, Verwerfen, Rückgängig, Wiederherstellen', () => {
  const start = run({ type: 'loaded', path: 'lib.yaml', source: 'v1', hash: 'h' }, { type: 'chatSent', content: 'ändern' }, reply('v2'));
  assert.deepEqual([start.proposal?.base, start.proposal?.source, start.chatPending], ['v1', 'v2', false]);
  assert.equal(reducer(start, { type: 'edit', source: 'getippt' }).doc.source, 'v1');
  assert.equal(reducer(start, { type: 'discard' }).doc.source, 'v1');
  const accepted = reducer(start, { type: 'accept' });
  assert.deepEqual([accepted.doc.source, accepted.proposal, accepted.past], ['v2', null, ['v1']]);
  const undone = reducer(accepted, { type: 'undo' });
  assert.deepEqual([undone.doc.source, undone.future], ['v1', ['v2']]);
  assert.equal(reducer(undone, { type: 'redo' }).doc.source, 'v2');
  assert.equal(reducer(start, { type: 'undo' }), start);
});

test('Chat: Verlauf für die API ohne Fehlermeldungen, erneut senden, Kosten', () => {
  const failed = run({ type: 'chatSent', content: 'Frage' }, { type: 'chatFailed', error: 'KI nicht erreichbar' });
  assert.deepEqual([failed.chat.length, failed.chatPending], [2, false]);
  assert.deepEqual(messagesForApi(failed.chat), [{ role: 'user', content: 'Frage' }]);
  const retried = reducer(failed, { type: 'chatRetry' });
  assert.deepEqual([retried.chat.length, retried.chatPending], [1, true]);
  const answered = reducer(retried, { type: 'chatReplied', reply: { message: 'Antwort', proposal: null, usage } });
  assert.deepEqual(answered.chat.at(-1), { role: 'assistant', content: 'Antwort', proposal: false, costUsd: 0.01, tokens: 120 });
});

test('Tests: Status, Kosten und Markierung nach geänderten Abhängigkeiten', () => {
  const checked = checkedWith(initialState, 's', { 'operation:Lend': 'h1', 'rule:X': 'r1' });
  assert.equal(testStatus(checked, 'Lend'), 'untested');
  const running = reducer(checked, { type: 'testStarted', operation: 'Lend' });
  assert.equal(testStatus(running, 'Lend'), 'running');
  const done = reducer(running, { type: 'testFinished', result: sandbox('VALIDATED') });
  assert.deepEqual([testStatus(done, 'Lend'), done.testCostUsd], ['VALIDATED', 0.01]);
  assert.equal(testStatus(checkedWith(done, 's2', { 'operation:Lend': 'h1', 'rule:X': 'r2' }), 'Lend'), 'VALIDATED');
  assert.equal(testStatus(checkedWith(done, 's3', { 'operation:Lend': 'h2', 'rule:X': 'r1' }), 'Lend'), 'stale');
  assert.equal(testStatus(reducer(running, { type: 'testFailed', operation: 'Lend', error: 'x' }), 'Lend'), 'failed');
});

test('ein abgelehnter Test ohne Abhängigkeiten veraltet bei jeder Änderung der Spec', () => {
  const checked = checkedWith(initialState, 's', { 'operation:Lend': 'h1', 'rule:X': 'r1' });
  const rejected = reducer(reducer(checked, { type: 'testStarted', operation: 'Lend' }), { type: 'testFinished', result: sandbox('REJECTED', {}) });
  assert.equal(testStatus(rejected, 'Lend'), 'REJECTED');
  assert.equal(testStatus(checkedWith(rejected, 's2', { 'operation:Lend': 'h1', 'rule:X': 'r2' }), 'Lend'), 'stale');
});

test('Laden setzt Vorschlag, Verlauf, Prüfung und Tests zurück und behält den Chat', () => {
  const busy = run(
    { type: 'loaded', path: 'a.yaml', source: 'v1', hash: 'h' },
    { type: 'chatSent', content: 'x' },
    reply('v2'),
    { type: 'testStarted', operation: 'Lend' },
  );
  const loaded = reducer(busy, { type: 'loaded', path: 'b.yaml', source: 'w', hash: 'h3' });
  assert.deepEqual([loaded.proposal, loaded.past, loaded.tests, loaded.check, loaded.chat.length], [null, [], {}, null, 2]);
});

test('describeFailure formuliert die Bitte an die KI', () => {
  assert.equal(
    describeFailure(sandbox('REJECTED')),
    'Der Sandbox-Test von Lend ist gescheitert (REJECTED):\n- Szenario LendBlocked: erwartet REJECTED, erhalten SUCCESS\nBitte passe die Spezifikation so an, dass ein Plan die Szenarien besteht.',
  );
  assert.match(describeFailure(sandbox('PENDING_APPROVAL')), /^Für Lend gibt es kein Szenario/);
  assert.match(describeFailure({ ...sandbox('ISSUE'), issue: { type: 'AMBIGUOUS_SPECIFICATION', reason: 'unklar' } }), /AMBIGUOUS_SPECIFICATION: unklar/);
});
