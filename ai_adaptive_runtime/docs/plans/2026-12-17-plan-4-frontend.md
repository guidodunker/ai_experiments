# AKR Plan 4: Frontend des Spec-Editors – Implementierungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Browser-Oberfläche des Spec-Editors: links Chat mit der KI, rechts oben die Spezifikation (Editor oder Diff eines Vorschlags), rechts unten Prüfung und Sandbox-Tests je Operation; Öffnen, Speichern und Aktivieren über die API aus Plan 3.

**Architecture:** Design `ai_adaptive_runtime/docs/specs/2026-12-17-akr-spec-editor-design.md`, Layout C. Eigenes Vite-Projekt unter `web/` mit React und CodeMirror 6. Der gesamte Zustand liegt in einem Reducer aus reinen Funktionen (`web/src/state.ts`), den `node:test` ohne Browser prüft. Komponenten zeigen nur an und lösen Aktionen aus; Netzwerkzugriffe bündelt `web/src/api.ts`. Typen der Antworten kommen per `import type` direkt aus `src/authoring/`.

**Tech Stack:** Vite 8, React 19, CodeMirror 6 (`codemirror`, `@codemirror/lang-yaml`, `@codemirror/merge`, `@codemirror/lint`), TypeScript 7 aus dem Wurzelprojekt.

**Vorgänger:** Plan 3, Stand `9866e62`, 143 Tests grün.

---

## Konventionen

- Alle Befehle laufen im Verzeichnis `C:\workspace\tests\ai_experiments\ai_adaptive_runtime`.
- Branch `main` im Repo `ai_experiments` (ausdrücklicher Wunsch, kein Feature-Branch). Commit-Messages: `AKR: <kurz, deutsch>`, eine Zeile, keine Trailer. Kein Push.
- `web/` hat eine eigene `package.json` und eigene `node_modules`; Installation mit `npm --prefix web install`. `npm test` im Wurzelprojekt braucht sie nicht, weil der getestete Reducer nur Typen aus `src/` importiert.
- `web/src/state.ts` benutzt kein DOM: Das Wurzelprojekt prüft ihn mit `lib: es2023`.
- Relative Importe enden auf `.ts`/`.tsx`; reine Typ-Importe mit `import type`. Bezeichner Englisch, Texte der Oberfläche Deutsch. Kommentare nur für das *Warum*.
- Typprüfung nach Task 4: `npm run typecheck` prüft Wurzelprojekt und `web/`.

## Dateistruktur

| Datei | Verantwortung |
|---|---|
| `web/src/state.ts` | Zustand und Reducer: Dokument, Vorschlag, Verlauf, Chat, Prüfung, Tests, Hinweise; Hilfsfunktionen |
| `web/package.json`, `web/tsconfig.json`, `web/vite.config.ts`, `web/index.html`, `web/src/vite-env.d.ts` | Vite-Projekt, Proxy `/api` auf Port 4800 |
| `web/src/api.ts` | Aufrufe der API, `ApiError` |
| `web/src/App.tsx`, `web/src/main.tsx`, `web/src/styles.css` | Verdrahtung, Effekte (Prüfung, Warnung beim Verlassen), Layout |
| `web/src/components/Toolbar.tsx` | Neu, Öffnen, Speichern, Speichern unter, Aktivieren, Dateiname |
| `web/src/components/Chat.tsx` | Verlauf, Eingabe, Erneut senden |
| `web/src/components/SpecEditor.tsx` | CodeMirror mit YAML, Fehlermarkierung, Rückgängig der Übernahmen |
| `web/src/components/ProposalView.tsx` | Diff des Vorschlags, Übernehmen, Verwerfen |
| `web/src/components/ResultsPanel.tsx` | Prüfergebnis, Operationen mit Testen, Details, An KI geben |
| `web/src/components/OpenDialog.tsx`, `ActivationDialog.tsx` | Öffnen aus Datei oder Runtime; Vorschau und Aktivierung |
| `scripts/web-dev.ts` | `npm run web`: API-Server und Vite zusammen |
| `test/web/state.test.ts` | Tests des Reducers |

---

### Task 1: Zustand und Reducer

**Files:**
- Create: `web/src/state.ts`
- Test: `test/web/state.test.ts`

- [ ] **Step 1: Failing Test schreiben**

`test/web/state.test.ts`:

```ts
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
```

- [ ] **Step 2: Test laufen lassen**

Run: `npm run test:one -- test/web/state.test.ts`
Expected: FAIL, `Cannot find module …/web/src/state.ts`.

- [ ] **Step 3: Implementieren**

`web/src/state.ts`:

```ts
import type { AssistantReply, ChatMessage } from '../../src/authoring/assistant.ts';
import type { CheckResult } from '../../src/authoring/check.ts';
import type { SandboxResult } from '../../src/authoring/sandbox.ts';
import type { LlmUsage } from '../../src/planner/llm.ts';

export interface DocumentState {
  path: string | null;
  source: string;
  /** Text beim letzten Speichern oder Öffnen einer Datei; `null` bei einem Entwurf, der noch nie gespeichert wurde. */
  savedSource: string | null;
  savedHash: string | null;
}

export interface ChatEntry {
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
  proposal?: boolean;
  costUsd?: number;
  tokens?: number;
}

export interface Proposal {
  source: string;
  /** Text des Editors, als der Vorschlag kam; linke Seite des Diffs. */
  base: string;
  check: CheckResult;
}

export type TestEntry =
  | { state: 'running'; hashes: Record<string, string> }
  | { state: 'done'; result: SandboxResult; basis: Record<string, string> }
  | { state: 'failed'; error: string };

export type TestStatus = 'untested' | 'running' | 'stale' | 'failed' | SandboxResult['status'];

export interface Notice {
  kind: 'error' | 'info';
  text: string;
}

export interface EditorState {
  doc: DocumentState;
  proposal: Proposal | null;
  /** Übernommene Fassungen für Rückgängig und Wiederherstellen. */
  past: string[];
  future: string[];
  chat: ChatEntry[];
  chatPending: boolean;
  check: CheckResult | null;
  /** Operationen der letzten gültigen Prüfung; bleiben stehen, solange der Text ungültig ist. */
  operations: string[];
  tests: Record<string, TestEntry>;
  testCostUsd: number;
  notice: Notice | null;
}

export type Action =
  | { type: 'edit'; source: string }
  | { type: 'loaded'; path: string | null; source: string; hash: string | null }
  | { type: 'saved'; path: string; source: string; hash: string }
  | { type: 'checked'; source: string; result: CheckResult }
  | { type: 'chatSent'; content: string }
  | { type: 'chatRetry' }
  | { type: 'chatReplied'; reply: AssistantReply }
  | { type: 'chatFailed'; error: string }
  | { type: 'accept' }
  | { type: 'discard' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'testStarted'; operation: string }
  | { type: 'testFinished'; result: SandboxResult }
  | { type: 'testFailed'; operation: string; error: string }
  | { type: 'notice'; notice: Notice | null };

export const initialState: EditorState = {
  doc: { path: null, source: '', savedSource: null, savedHash: null },
  proposal: null,
  past: [],
  future: [],
  chat: [],
  chatPending: false,
  check: null,
  operations: [],
  tests: {},
  testCostUsd: 0,
  notice: null,
};

export function reducer(state: EditorState, action: Action): EditorState {
  switch (action.type) {
    case 'edit':
      if (state.proposal || action.source === state.doc.source) return state;
      return { ...state, doc: { ...state.doc, source: action.source } };
    case 'loaded':
      return {
        ...state,
        doc: { path: action.path, source: action.source, savedSource: action.hash === null ? null : action.source, savedHash: action.hash },
        proposal: null,
        past: [],
        future: [],
        check: null,
        operations: [],
        tests: {},
      };
    case 'saved':
      return { ...state, doc: { path: action.path, source: state.doc.source, savedSource: action.source, savedHash: action.hash } };
    case 'checked':
      if (action.source !== state.doc.source) return state;
      return { ...state, check: action.result, operations: action.result.valid ? action.result.operations : state.operations };
    case 'chatSent':
      return { ...state, chat: [...state.chat, { role: 'user', content: action.content }], chatPending: true };
    case 'chatRetry':
      return { ...state, chat: withoutTrailingErrors(state.chat), chatPending: true };
    case 'chatReplied': {
      const { reply } = action;
      const entry: ChatEntry = {
        role: 'assistant',
        content: reply.message,
        proposal: reply.proposal !== null,
        costUsd: usageCost(reply.usage),
        tokens: reply.usage.reduce((sum, item) => sum + item.tokensIn + item.tokensOut, 0),
      };
      const proposal = reply.proposal ? { source: reply.proposal.source, base: state.doc.source, check: reply.proposal.check } : state.proposal;
      return { ...state, chat: [...state.chat, entry], chatPending: false, proposal };
    }
    case 'chatFailed':
      return { ...state, chat: [...state.chat, { role: 'assistant', content: action.error, error: true }], chatPending: false };
    case 'accept':
      if (!state.proposal) return state;
      return { ...state, doc: { ...state.doc, source: state.proposal.source }, proposal: null, past: [...state.past, state.doc.source], future: [] };
    case 'discard':
      return { ...state, proposal: null };
    case 'undo': {
      const previous = state.past.at(-1);
      if (state.proposal || previous === undefined) return state;
      return { ...state, doc: { ...state.doc, source: previous }, past: state.past.slice(0, -1), future: [state.doc.source, ...state.future] };
    }
    case 'redo': {
      const next = state.future[0];
      if (state.proposal || next === undefined) return state;
      return { ...state, doc: { ...state.doc, source: next }, past: [...state.past, state.doc.source], future: state.future.slice(1) };
    }
    case 'testStarted':
      return { ...state, tests: { ...state.tests, [action.operation]: { state: 'running', hashes: state.check?.hashes ?? {} } } };
    case 'testFinished': {
      const { result } = action;
      const running = state.tests[result.operation];
      // Without a plan there are no dependencies; then any change of the spec makes the result stale.
      const basis = Object.keys(result.dependencies).length > 0 ? result.dependencies : running?.state === 'running' ? running.hashes : {};
      return {
        ...state,
        tests: { ...state.tests, [result.operation]: { state: 'done', result, basis } },
        testCostUsd: state.testCostUsd + usageCost(result.usage),
      };
    }
    case 'testFailed':
      return { ...state, tests: { ...state.tests, [action.operation]: { state: 'failed', error: action.error } } };
    case 'notice':
      return { ...state, notice: action.notice };
  }
}

export function isDirty(doc: DocumentState): boolean {
  return doc.savedSource === null ? doc.source.trim() !== '' : doc.source !== doc.savedSource;
}

export function messagesForApi(chat: ChatEntry[]): ChatMessage[] {
  return chat.filter((entry) => !entry.error).map(({ role, content }) => ({ role, content }));
}

export function testStatus(state: EditorState, operation: string): TestStatus {
  const entry = state.tests[operation];
  if (!entry) return 'untested';
  if (entry.state === 'running') return 'running';
  if (entry.state === 'failed') return 'failed';
  const hashes = state.check?.valid ? state.check.hashes : null;
  if (hashes && Object.entries(entry.basis).some(([id, hash]) => hashes[id] !== hash)) return 'stale';
  return entry.result.status;
}

export function usageCost(usage: LlmUsage[]): number {
  return usage.reduce((sum, item) => sum + item.costUsd, 0);
}

/** Text für das Eingabefeld des Chats, wenn ein Sandbox-Test nicht bestanden hat. */
export function describeFailure(result: SandboxResult): string {
  if (result.status === 'PENDING_APPROVAL') {
    return `Für ${result.operation} gibt es kein Szenario. Bitte ergänze Szenarien für den Erfolg und für eine Ablehnung.`;
  }
  if (result.issue) return `Die KI meldet für ${result.operation} ${result.issue.type}: ${result.issue.reason}\nBitte kläre das in der Spezifikation.`;
  const errors = result.attempts.at(-1)?.errors ?? [];
  return [
    `Der Sandbox-Test von ${result.operation} ist gescheitert (${result.status}):`,
    ...errors.map((error) => `- ${error}`),
    'Bitte passe die Spezifikation so an, dass ein Plan die Szenarien besteht.',
  ].join('\n');
}

function withoutTrailingErrors(chat: ChatEntry[]): ChatEntry[] {
  let end = chat.length;
  while (end > 0 && chat[end - 1]!.error) end--;
  return chat.slice(0, end);
}
```

- [ ] **Step 4: Tests und Typprüfung**

Run: `npm run test:one -- test/web/state.test.ts`
Expected: PASS, 8 Tests.

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0 (das Wurzelprojekt prüft `web/src/state.ts` über den Test mit).

- [ ] **Step 5: Commit**

```bash
git add web/src/state.ts test/web/state.test.ts
git commit -m "AKR: Zustand des Spec-Editors als Reducer"
```

---

### Task 2: Vite-Projekt

**Files:**
- Create: `web/package.json`, `web/tsconfig.json`, `web/vite.config.ts`, `web/index.html`, `web/src/vite-env.d.ts`, `web/src/main.tsx`, `web/src/App.tsx` (vorläufig)
- Modify: `.gitignore`

- [ ] **Step 1: Projekt anlegen**

`web/package.json`:

```json
{
  "name": "akr-spec-editor",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  },
  "dependencies": {
    "@codemirror/lang-yaml": "^6.1.2",
    "@codemirror/lint": "^6.8.0",
    "@codemirror/merge": "^6.10.0",
    "@codemirror/state": "^6.5.0",
    "@codemirror/view": "^6.38.0",
    "codemirror": "^6.0.2",
    "react": "^19.2.8",
    "react-dom": "^19.2.8"
  },
  "devDependencies": {
    "@types/react": "^19.2.18",
    "@types/react-dom": "^19.2.4",
    "@vitejs/plugin-react": "^6.1.0",
    "vite": "^8.2.2"
  }
}
```

`web/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023", "dom", "dom.iterable"],
    "module": "esnext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "types": ["node", "vite/client"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "verbatimModuleSyntax": true,
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["src", "vite.config.ts"]
}
```

`node` steht in `types`, weil `import type` aus `../src/authoring/` die Quellen der Runtime mitprüft; deren Typen kommen aus den `node_modules` des Wurzelprojekts.

`web/vite.config.ts`:

```ts
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4800' },
  },
});
```

`web/index.html`:

```html
<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>AKR Spec-Editor</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`web/src/vite-env.d.ts`:

```ts
/// <reference types="vite/client" />
```

`web/src/main.tsx`:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

`web/src/App.tsx` (vorläufig, Task 3 ersetzt die Datei):

```tsx
export function App() {
  return <p>AKR Spec-Editor</p>;
}
```

`web/src/styles.css` (vorläufig, Task 3 ersetzt die Datei):

```css
body {
  font-family: system-ui, sans-serif;
}
```

In `.gitignore` ersetzen:

```
.superpowers/
```

durch:

```
.superpowers/
web/dist/
```

- [ ] **Step 2: Installieren und bauen**

Run: `npm --prefix web install`
Expected: `added … packages`, keine Fehler.

Run: `npm --prefix web run build`
Expected: `✓ built in …`, Ordner `web/dist/` mit `index.html` und `assets/`.

Run: `npx tsc -p web`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 3: Commit**

```bash
git add web/package.json web/package-lock.json web/tsconfig.json web/vite.config.ts web/index.html web/src/vite-env.d.ts web/src/main.tsx web/src/App.tsx web/src/styles.css .gitignore
git commit -m "AKR: Vite-Projekt für den Spec-Editor"
```

---

### Task 3: Oberfläche

**Files:**
- Create: `web/src/api.ts`, `web/src/components/Toolbar.tsx`, `Chat.tsx`, `SpecEditor.tsx`, `ProposalView.tsx`, `ResultsPanel.tsx`, `OpenDialog.tsx`, `ActivationDialog.tsx`
- Modify: `web/src/App.tsx`, `web/src/styles.css`

Für die Oberfläche gibt es keine automatischen Tests (Design: nur der Reducer). Die Prüfung erfolgt durch Typprüfung, Build und in Task 4 von Hand.

- [ ] **Step 1: API-Client**

`web/src/api.ts`:

```ts
import type { ActivationPreview, ActivationResult } from '../../src/authoring/activation.ts';
import type { AssistantReply, ChatMessage } from '../../src/authoring/assistant.ts';
import type { CheckResult } from '../../src/authoring/check.ts';
import type { SpecFile, SpecFileInfo } from '../../src/authoring/files.ts';
import type { SandboxResult } from '../../src/authoring/sandbox.ts';
import type { SpecVersionInfo } from '../../src/spec/registry.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.error === 'string' ? body.error : `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {});
  return data as T;
}

const query = (params: Record<string, string>): string => new URLSearchParams(params).toString();

export const api = {
  files: () => request<SpecFileInfo[]>('GET', '/api/files'),
  readFile: (path: string) => request<SpecFile>('GET', `/api/files/content?${query({ path })}`),
  saveFile: (path: string, source: string, baseHash: string | null) => request<SpecFile>('PUT', '/api/files/content', { path, source, baseHash }),
  runtimeSpecs: () => request<SpecVersionInfo[]>('GET', '/api/runtime/specs'),
  runtimeSource: (app: string, version: string) =>
    request<{ app: string; version: string; source: string }>('GET', `/api/runtime/specs/source?${query({ app, version })}`),
  check: (source: string) => request<CheckResult>('POST', '/api/check', { source }),
  chat: (messages: ChatMessage[], source: string) => request<AssistantReply>('POST', '/api/chat', { messages, source }),
  test: (source: string, operation: string) => request<SandboxResult>('POST', '/api/sandbox/test', { source, operation }),
  preview: (source: string) => request<ActivationPreview>('POST', '/api/activation/preview', { source }),
  activate: (source: string) => request<ActivationResult>('POST', '/api/activation', { source }),
};
```

- [ ] **Step 2: Komponenten**

`web/src/components/Toolbar.tsx`:

```tsx
interface ToolbarProps {
  path: string | null;
  dirty: boolean;
  canActivate: boolean;
  onNew: () => void;
  onOpen: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onActivate: () => void;
}

export function Toolbar({ path, dirty, canActivate, onNew, onOpen, onSave, onSaveAs, onActivate }: ToolbarProps) {
  return (
    <header className="toolbar">
      <strong>AKR Spec-Editor</strong>
      <button onClick={onNew}>Neu</button>
      <button onClick={onOpen}>Öffnen …</button>
      <button onClick={onSave}>Speichern</button>
      <button onClick={onSaveAs}>Speichern unter …</button>
      <button
        onClick={onActivate}
        disabled={!canActivate}
        title={canActivate ? 'Vorschau und Aktivierung in der Runtime' : 'Nur für gespeicherte, gültige Spezifikationen ohne offenen Vorschlag'}
      >
        In Runtime aktivieren …
      </button>
      <span className="grow" />
      <span className="file">
        {path ?? 'ungespeichert'}
        {dirty ? ' ●' : ''}
      </span>
    </header>
  );
}
```

`web/src/components/Chat.tsx`:

```tsx
import { useEffect, useRef } from 'react';
import type { ChatEntry } from '../state.ts';

interface ChatProps {
  entries: ChatEntry[];
  pending: boolean;
  draft: string;
  onDraft: (text: string) => void;
  onSend: (text: string) => void;
  onRetry: () => void;
}

export function Chat({ entries, pending, draft, onDraft, onSend, onRetry }: ChatProps) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries.length, pending]);

  const submit = () => {
    const text = draft.trim();
    if (text && !pending) onSend(text);
  };

  return (
    <aside className="chat">
      <div className="messages">
        {entries.length === 0 && (
          <p className="hint">
            Beschreibe, was die Spezifikation leisten oder was sich ändern soll, zum Beispiel: „Füge eine Operation zum Stornieren hinzu.“
          </p>
        )}
        {entries.map((entry, index) => (
          <div key={index} className={`message ${entry.role}${entry.error ? ' error' : ''}`}>
            <div className="content">{entry.content}</div>
            {entry.role === 'assistant' && !entry.error && (
              <div className="meta">
                {entry.proposal ? 'Vorschlag rechts · ' : ''}
                {entry.tokens} Tokens · {(entry.costUsd ?? 0).toFixed(4)} USD
              </div>
            )}
            {entry.error && index === entries.length - 1 && (
              <button onClick={onRetry} disabled={pending}>
                Erneut senden
              </button>
            )}
          </div>
        ))}
        {pending && <div className="message assistant pending">Die KI arbeitet …</div>}
        <div ref={end} />
      </div>
      <div className="composer">
        <textarea
          value={draft}
          rows={4}
          placeholder="Nachricht an die KI (Enter sendet, Umschalt+Enter für eine neue Zeile)"
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <button className="primary" onClick={submit} disabled={pending || draft.trim() === ''}>
          Senden
        </button>
      </div>
    </aside>
  );
}
```

`web/src/components/SpecEditor.tsx`:

```tsx
import { yaml } from '@codemirror/lang-yaml';
import { lintGutter, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { basicSetup, EditorView } from 'codemirror';
import { useEffect, useRef } from 'react';
import type { CheckResult } from '../../../src/authoring/check.ts';

interface SpecEditorProps {
  source: string;
  check: CheckResult | null;
  canUndo: boolean;
  canRedo: boolean;
  onChange: (source: string) => void;
  onUndo: () => void;
  onRedo: () => void;
}

export function SpecEditor({ source, check, canUndo, canRedo, onChange, onUndo, onRedo }: SpecEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const changeHandler = useRef(onChange);
  changeHandler.current = onChange;

  // The view is created once; later source changes arrive through the next effect.
  useEffect(() => {
    const editor = new EditorView({
      doc: source,
      parent: host.current!,
      extensions: [
        basicSetup,
        yaml(),
        lintGutter(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) changeHandler.current(update.state.doc.toString());
        }),
      ],
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== source) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: source } });
    }
  }, [source]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const doc = editor.state.doc;
    const diagnostics: Diagnostic[] = (check?.errors ?? []).flatMap((error) => {
      if (error.line === undefined || error.line > doc.lines) return [];
      const line = doc.line(error.line);
      return [{ from: line.from, to: line.to, severity: 'error', message: error.message }];
    });
    editor.dispatch(setDiagnostics(editor.state, diagnostics));
  }, [check]);

  return (
    <div className="editor-pane">
      <div className="pane-bar">
        <span>Spezifikation</span>
        <span className="grow" />
        <button onClick={onUndo} disabled={!canUndo} title="Letzte übernommene Fassung zurücknehmen">
          Übernahme rückgängig
        </button>
        <button onClick={onRedo} disabled={!canRedo}>
          Wiederherstellen
        </button>
      </div>
      <div className="editor-host" ref={host} />
    </div>
  );
}
```

`web/src/components/ProposalView.tsx`:

```tsx
import { yaml } from '@codemirror/lang-yaml';
import { MergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { basicSetup, EditorView } from 'codemirror';
import { useEffect, useRef } from 'react';
import type { Proposal } from '../state.ts';

interface ProposalViewProps {
  proposal: Proposal;
  onAccept: () => void;
  onDiscard: () => void;
}

export function ProposalView({ proposal, onAccept, onDiscard }: ProposalViewProps) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const readOnly = [basicSetup, yaml(), EditorState.readOnly.of(true), EditorView.editable.of(false)];
    const merge = new MergeView({
      a: { doc: proposal.base, extensions: readOnly },
      b: { doc: proposal.source, extensions: readOnly },
      parent: host.current!,
      collapseUnchanged: { margin: 3, minSize: 6 },
    });
    return () => merge.destroy();
  }, [proposal]);

  const { check } = proposal;
  const accept = () => {
    if (check.valid || window.confirm('Der Vorschlag ist ungültig. Trotzdem übernehmen?')) onAccept();
  };

  return (
    <div className="editor-pane proposal">
      <div className="pane-bar">
        <span>Vorschlag der KI</span>
        <span className={check.valid ? 'ok' : 'bad'}>{check.valid ? 'gültig' : `${check.errors.length} Fehler`}</span>
        <span className="grow" />
        <button onClick={onDiscard}>Verwerfen</button>
        <button className="primary" onClick={accept}>
          Übernehmen
        </button>
      </div>
      {!check.valid && (
        <ul className="errors">
          {check.errors.map((error, index) => (
            <li key={index}>
              {error.line === undefined ? '' : `Zeile ${error.line}: `}
              {error.message}
            </li>
          ))}
        </ul>
      )}
      <div className="merge-labels">
        <span>bisher</span>
        <span>Vorschlag</span>
      </div>
      <div className="editor-host" ref={host} />
    </div>
  );
}
```

`web/src/components/ResultsPanel.tsx`:

```tsx
import { Fragment, useState } from 'react';
import { describeFailure, testStatus, usageCost, type EditorState, type TestEntry, type TestStatus } from '../state.ts';

const LABEL: Record<TestStatus, string> = {
  untested: 'ungetestet',
  running: 'läuft …',
  stale: 'ungetestet (geändert)',
  failed: 'Fehler',
  VALIDATED: 'bestanden',
  PENDING_APPROVAL: 'ohne Szenario',
  REJECTED: 'nicht bestanden',
  ISSUE: 'Issue',
};

const TONE: Record<TestStatus, string> = {
  untested: 'muted',
  running: 'muted',
  stale: 'warn',
  failed: 'bad',
  VALIDATED: 'ok',
  PENDING_APPROVAL: 'warn',
  REJECTED: 'bad',
  ISSUE: 'warn',
};

interface ResultsPanelProps {
  state: EditorState;
  testingAll: boolean;
  onTest: (operation: string) => void;
  onTestAll: () => void;
  onAbort: () => void;
  onAskAssistant: (text: string) => void;
}

export function ResultsPanel({ state, testingAll, onTest, onTestAll, onAbort, onAskAssistant }: ResultsPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const { check } = state;
  const canTest = check?.valid === true && !state.proposal;

  return (
    <div className={`results${collapsed ? ' collapsed' : ''}`}>
      <div className="pane-bar">
        <button className="link" onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? '▸' : '▾'} Prüfung und Tests
        </button>
        <span className={check === null ? 'muted' : check.valid ? 'ok' : 'bad'}>
          {check === null ? '…' : check.valid ? 'gültig' : `${check.errors.length} Fehler`}
        </span>
        <span className="grow" />
        <span className="muted">Testkosten {state.testCostUsd.toFixed(4)} USD</span>
        {testingAll ? (
          <button onClick={onAbort}>Abbrechen</button>
        ) : (
          <button onClick={onTestAll} disabled={!canTest || state.operations.length === 0}>
            Alle testen
          </button>
        )}
      </div>
      {!collapsed && (
        <div className="results-body">
          {check && !check.valid && (
            <ul className="errors">
              {check.errors.map((error, index) => (
                <li key={index}>
                  {error.line === undefined ? '' : `Zeile ${error.line}: `}
                  {error.message}
                </li>
              ))}
            </ul>
          )}
          {state.operations.length === 0 && <p className="muted">Noch keine Operationen.</p>}
          <table className="operations">
            <tbody>
              {state.operations.map((operation) => {
                const status = testStatus(state, operation);
                const entry = state.tests[operation];
                return (
                  <Fragment key={operation}>
                    <tr>
                      <td>
                        <button
                          className="link"
                          onClick={() => setExpanded(expanded === operation ? null : operation)}
                          disabled={!entry || entry.state === 'running'}
                        >
                          {operation}
                        </button>
                      </td>
                      <td className={TONE[status]}>{LABEL[status]}</td>
                      <td className="muted">{entry?.state === 'done' ? `${usageCost(entry.result.usage).toFixed(4)} USD` : ''}</td>
                      <td>
                        <button onClick={() => onTest(operation)} disabled={!canTest || status === 'running' || testingAll}>
                          Testen
                        </button>
                      </td>
                    </tr>
                    {expanded === operation && entry && entry.state !== 'running' && (
                      <tr>
                        <td colSpan={4}>
                          <TestDetails entry={entry} onAskAssistant={onAskAssistant} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function TestDetails({ entry, onAskAssistant }: { entry: Exclude<TestEntry, { state: 'running' }>; onAskAssistant: (text: string) => void }) {
  if (entry.state === 'failed') return <p className="bad">{entry.error}</p>;
  const { result } = entry;
  return (
    <div className="details">
      {result.issue && (
        <p className="warn">
          {result.issue.type}: {result.issue.reason}
        </p>
      )}
      {result.attempts.map((attempt, index) => (
        <div key={index}>
          <div className="muted">Versuch {index + 1}</div>
          <ul>
            {attempt.scenarios.map((scenario) => (
              <li key={scenario.name} className={scenario.passed ? 'ok' : 'bad'}>
                {scenario.passed ? '✓' : '✗'} {scenario.name}
                {scenario.passed ? '' : `: ${scenario.detail}`}
              </li>
            ))}
            {attempt.errors
              .filter((error) => !error.startsWith('Szenario '))
              .map((error, errorIndex) => (
                <li key={errorIndex} className="bad">
                  {error}
                </li>
              ))}
          </ul>
        </div>
      ))}
      {result.status !== 'VALIDATED' && <button onClick={() => onAskAssistant(describeFailure(result))}>An KI geben</button>}
      {result.plan && (
        <details>
          <summary>Plan</summary>
          <pre>{JSON.stringify(result.plan, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}
```

`web/src/components/OpenDialog.tsx`:

```tsx
import { useEffect, useState } from 'react';
import type { SpecFileInfo } from '../../../src/authoring/files.ts';
import type { SpecVersionInfo } from '../../../src/spec/registry.ts';
import { api } from '../api.ts';

interface OpenDialogProps {
  onClose: () => void;
  onOpenFile: (path: string) => Promise<void>;
  onOpenRuntime: (app: string, version: string) => Promise<void>;
  onError: (error: unknown) => void;
}

export function OpenDialog({ onClose, onOpenFile, onOpenRuntime, onError }: OpenDialogProps) {
  const [files, setFiles] = useState<SpecFileInfo[] | null>(null);
  const [versions, setVersions] = useState<SpecVersionInfo[] | null>(null);

  useEffect(() => {
    api.files().then(setFiles, onError);
    api.runtimeSpecs().then(setVersions, onError);
  }, [onError]);

  const choose = (open: () => Promise<void>) => {
    open().then(onClose, onError);
  };

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="dialog" onClick={(event) => event.stopPropagation()}>
        <h2>Spezifikation öffnen</h2>
        <h3>Dateien</h3>
        {files === null ? (
          <p className="muted">lädt …</p>
        ) : files.length === 0 ? (
          <p className="muted">keine Spezifikationen im Spec-Ordner</p>
        ) : (
          <ul className="choices">
            {files.map((file) => (
              <li key={file.path}>
                <button className="link" onClick={() => choose(() => onOpenFile(file.path))}>
                  {file.path}
                </button>{' '}
                <span className="muted">
                  {file.application} {file.version}
                </span>
              </li>
            ))}
          </ul>
        )}
        <h3>Runtime</h3>
        <p className="muted">Eine gespeicherte Version öffnet sich als neuer, ungespeicherter Entwurf.</p>
        {versions === null ? (
          <p className="muted">lädt …</p>
        ) : versions.length === 0 ? (
          <p className="muted">keine Versionen in der Runtime-Datenbank</p>
        ) : (
          <ul className="choices">
            {versions.map((version) => (
              <li key={`${version.app}@${version.version}`}>
                <button className="link" onClick={() => choose(() => onOpenRuntime(version.app, version.version))}>
                  {version.app} {version.version}
                </button>{' '}
                {version.active && <span className="ok">aktiv</span>}
              </li>
            ))}
          </ul>
        )}
        <div className="dialog-actions">
          <button onClick={onClose}>Abbrechen</button>
        </div>
      </div>
    </div>
  );
}
```

`web/src/components/ActivationDialog.tsx`:

```tsx
import { useEffect, useState } from 'react';
import type { ActivationPreview, ActivationResult } from '../../../src/authoring/activation.ts';
import { api } from '../api.ts';

interface ActivationDialogProps {
  source: string;
  onClose: () => void;
}

export function ActivationDialog({ source, onClose }: ActivationDialogProps) {
  const [preview, setPreview] = useState<ActivationPreview | null>(null);
  const [result, setResult] = useState<ActivationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.preview(source).then(setPreview, (reason: unknown) => setError((reason as Error).message));
  }, [source]);

  const activate = () => {
    setBusy(true);
    api
      .activate(source)
      .then(setResult, (reason: unknown) => setError((reason as Error).message))
      .finally(() => setBusy(false));
  };
  const blocked = preview === null || preview.errors.length > 0 || preview.alreadyActive;

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="dialog" onClick={(event) => event.stopPropagation()}>
        <h2>In Runtime aktivieren</h2>
        {error && <p className="bad">{error}</p>}
        {preview === null && error === null && <p className="muted">Vorschau wird berechnet …</p>}
        {preview && !result && (
          <>
            <p>
              {preview.application} {preview.version}
              {preview.activeVersion ? ` ersetzt die aktive Version ${preview.activeVersion}.` : ' wird die erste aktive Version.'}
            </p>
            {preview.alreadyActive && <p className="muted">Diese Version ist bereits aktiv; Aktivieren ändert nichts.</p>}
            {preview.errors.map((message, index) => (
              <pre key={index} className="bad">
                {message}
              </pre>
            ))}
            {preview.plans.length > 0 && (
              <table className="operations">
                <tbody>
                  {preview.plans.map((plan) => (
                    <tr key={plan.planId}>
                      <td>{plan.operation}</td>
                      <td className={plan.action === 'CARRY' ? 'ok' : 'warn'}>{plan.action === 'CARRY' ? 'übernommen' : 'invalidiert'}</td>
                      <td className="muted">{plan.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {preview.closingIssues.length > 0 && <p>Geschlossen werden die Issues {preview.closingIssues.join(', ')}.</p>}
          </>
        )}
        {result && (
          <p className="ok">
            {result.application} {result.version} ist aktiv. {result.plans.filter((plan) => plan.action === 'INVALIDATE').length} Pläne invalidiert,{' '}
            {result.closedIssues.length} Issues geschlossen.
          </p>
        )}
        <div className="dialog-actions">
          <button onClick={onClose}>{result ? 'Schließen' : 'Abbrechen'}</button>
          {!result && (
            <button className="primary" onClick={activate} disabled={blocked || busy}>
              Aktivieren
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: App und Layout**

`web/src/App.tsx` ersetzen durch:

```tsx
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { api, ApiError } from './api.ts';
import { ActivationDialog } from './components/ActivationDialog.tsx';
import { Chat } from './components/Chat.tsx';
import { OpenDialog } from './components/OpenDialog.tsx';
import { ProposalView } from './components/ProposalView.tsx';
import { ResultsPanel } from './components/ResultsPanel.tsx';
import { SpecEditor } from './components/SpecEditor.tsx';
import { Toolbar } from './components/Toolbar.tsx';
import { initialState, isDirty, messagesForApi, reducer, type ChatEntry } from './state.ts';

const CHECK_DELAY_MS = 400;

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [dialog, setDialog] = useState<'open' | 'activate' | null>(null);
  const [draft, setDraft] = useState('');
  const [testingAll, setTestingAll] = useState(false);
  const abortTests = useRef(false);
  const dirty = isDirty(state.doc);

  const fail = useCallback((error: unknown) => {
    dispatch({ type: 'notice', notice: { kind: 'error', text: (error as Error).message } });
  }, []);

  useEffect(() => {
    const source = state.doc.source;
    const timer = setTimeout(() => {
      api.check(source).then((result) => dispatch({ type: 'checked', source, result }), fail);
    }, CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [state.doc.source, fail]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const ask = (chat: ChatEntry[]) => {
    api.chat(messagesForApi(chat), state.doc.source).then(
      (reply) => dispatch({ type: 'chatReplied', reply }),
      (error: unknown) => dispatch({ type: 'chatFailed', error: (error as Error).message }),
    );
  };
  const send = (content: string) => {
    dispatch({ type: 'chatSent', content });
    setDraft('');
    ask([...state.chat, { role: 'user', content }]);
  };
  const retry = () => {
    dispatch({ type: 'chatRetry' });
    ask(state.chat);
  };

  const runTest = async (operation: string) => {
    dispatch({ type: 'testStarted', operation });
    try {
      dispatch({ type: 'testFinished', result: await api.test(state.doc.source, operation) });
    } catch (error) {
      dispatch({ type: 'testFailed', operation, error: (error as Error).message });
    }
  };
  const testAll = async () => {
    abortTests.current = false;
    setTestingAll(true);
    for (const operation of state.operations) {
      if (abortTests.current) break;
      await runTest(operation);
    }
    setTestingAll(false);
  };

  const save = async (path: string, baseHash: string | null) => {
    const source = state.doc.source;
    try {
      const saved = await api.saveFile(path, source, baseHash);
      dispatch({ type: 'saved', path, source, hash: saved.hash });
      dispatch({ type: 'notice', notice: { kind: 'info', text: `${path} gespeichert` } });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const currentHash = typeof error.body.currentHash === 'string' ? error.body.currentHash : null;
        if (window.confirm(`${error.message}. Überschreiben?`)) await save(path, currentHash);
        return;
      }
      fail(error);
    }
  };
  const saveAs = () => {
    const path = window.prompt('Pfad unterhalb des Spec-Ordners, z. B. raumbuchung/spec-v1.yaml', state.doc.path ?? '');
    if (path) void save(path, null);
  };
  const confirmDiscard = () => !dirty || window.confirm('Ungespeicherte Änderungen verwerfen?');

  const openFile = async (path: string) => {
    const file = await api.readFile(path);
    dispatch({ type: 'loaded', path, source: file.source, hash: file.hash });
  };
  const openRuntime = async (app: string, version: string) => {
    const stored = await api.runtimeSource(app, version);
    dispatch({ type: 'loaded', path: null, source: stored.source, hash: null });
  };

  const canActivate = !dirty && state.doc.path !== null && state.check?.valid === true && state.proposal === null;

  return (
    <div className="app">
      <Toolbar
        path={state.doc.path}
        dirty={dirty}
        canActivate={canActivate}
        onNew={() => confirmDiscard() && dispatch({ type: 'loaded', path: null, source: '', hash: null })}
        onOpen={() => confirmDiscard() && setDialog('open')}
        onSave={() => (state.doc.path === null ? saveAs() : void save(state.doc.path, state.doc.savedHash))}
        onSaveAs={saveAs}
        onActivate={() => setDialog('activate')}
      />
      {state.notice && (
        <div className={`notice ${state.notice.kind}`}>
          <span>{state.notice.text}</span>
          <button className="link" onClick={() => dispatch({ type: 'notice', notice: null })}>
            ×
          </button>
        </div>
      )}
      <main className="workspace">
        <Chat entries={state.chat} pending={state.chatPending} draft={draft} onDraft={setDraft} onSend={send} onRetry={retry} />
        <section className="spec">
          {state.proposal ? (
            <ProposalView proposal={state.proposal} onAccept={() => dispatch({ type: 'accept' })} onDiscard={() => dispatch({ type: 'discard' })} />
          ) : (
            <SpecEditor
              source={state.doc.source}
              check={state.check}
              canUndo={state.past.length > 0}
              canRedo={state.future.length > 0}
              onChange={(source) => dispatch({ type: 'edit', source })}
              onUndo={() => dispatch({ type: 'undo' })}
              onRedo={() => dispatch({ type: 'redo' })}
            />
          )}
          <ResultsPanel
            state={state}
            testingAll={testingAll}
            onTest={(operation) => void runTest(operation)}
            onTestAll={() => void testAll()}
            onAbort={() => {
              abortTests.current = true;
            }}
            onAskAssistant={setDraft}
          />
        </section>
      </main>
      {dialog === 'open' && <OpenDialog onClose={() => setDialog(null)} onOpenFile={openFile} onOpenRuntime={openRuntime} onError={fail} />}
      {dialog === 'activate' && <ActivationDialog source={state.doc.source} onClose={() => setDialog(null)} />}
    </div>
  );
}
```

`web/src/styles.css` ersetzen durch:

```css
:root {
  --bg: #f6f7f9;
  --panel: #ffffff;
  --border: #d9dde3;
  --text: #1d2330;
  --muted: #6b7280;
  --accent: #2f6fdb;
  --ok: #1f8a4c;
  --warn: #b7791f;
  --bad: #c0392b;
  --user: #e7f0ff;
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  font-size: 14px;
  color: var(--text);
  background: var(--bg);
}

* {
  box-sizing: border-box;
}

html,
body,
#root {
  height: 100%;
  margin: 0;
}

button {
  font: inherit;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--panel);
  color: var(--text);
  cursor: pointer;
}

button:disabled {
  opacity: 0.5;
  cursor: default;
}

button.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}

button.link {
  border: 0;
  background: none;
  padding: 0;
  color: var(--accent);
}

.grow {
  flex: 1;
}

.muted {
  color: var(--muted);
}

.ok {
  color: var(--ok);
}

.warn {
  color: var(--warn);
}

.bad {
  color: var(--bad);
}

.app {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--panel);
  border-bottom: 1px solid var(--border);
}

.toolbar .file {
  font-family: ui-monospace, monospace;
  color: var(--muted);
}

.notice {
  display: flex;
  justify-content: space-between;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
}

.notice.error {
  background: #fdecea;
  color: var(--bad);
}

.notice.info {
  background: #eaf6ee;
  color: var(--ok);
}

.workspace {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(320px, 36%) 1fr;
  min-height: 0;
}

.chat {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--border);
  background: var(--panel);
}

.messages {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
}

.hint {
  color: var(--muted);
}

.message {
  margin-bottom: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg);
}

.message.user {
  background: var(--user);
  margin-left: 24px;
}

.message.assistant {
  margin-right: 24px;
}

.message.error {
  background: #fdecea;
  color: var(--bad);
}

.message.pending {
  color: var(--muted);
  font-style: italic;
}

.message .content {
  white-space: pre-wrap;
}

.message .meta {
  margin-top: 4px;
  font-size: 12px;
  color: var(--muted);
}

.composer {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border-top: 1px solid var(--border);
}

.composer textarea {
  font: inherit;
  resize: vertical;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.composer button {
  align-self: flex-end;
}

.spec {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}

.editor-pane {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--panel);
}

.pane-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.editor-host {
  flex: 1;
  overflow: auto;
  min-height: 0;
}

.editor-host .cm-editor {
  height: 100%;
}

.merge-labels {
  display: grid;
  grid-template-columns: 1fr 1fr;
  padding: 2px 10px;
  font-size: 12px;
  color: var(--muted);
}

.errors {
  margin: 0;
  padding: 6px 10px 6px 28px;
  color: var(--bad);
}

.results {
  display: flex;
  flex-direction: column;
  height: 34%;
  min-height: 0;
  border-top: 1px solid var(--border);
  background: var(--panel);
}

.results.collapsed {
  height: auto;
}

.results-body {
  flex: 1;
  overflow-y: auto;
  padding: 6px 10px;
}

.operations {
  width: 100%;
  border-collapse: collapse;
}

.operations td {
  padding: 4px 6px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}

.details ul {
  margin: 4px 0;
}

.details pre {
  max-height: 240px;
  overflow: auto;
  background: var(--bg);
  padding: 6px;
}

.backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.3);
}

.dialog {
  width: min(640px, 92vw);
  max-height: 80vh;
  overflow-y: auto;
  padding: 16px 20px;
  border-radius: 10px;
  background: var(--panel);
}

.dialog h2 {
  margin-top: 0;
}

.dialog pre {
  white-space: pre-wrap;
}

.choices {
  padding-left: 18px;
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
```

- [ ] **Step 4: Typprüfung und Build**

Run: `npx tsc -p web`
Expected: keine Ausgabe, Exit-Code 0.

Run: `npm --prefix web run build`
Expected: `✓ built in …`.

Run: `npm test`
Expected: PASS, 151 Tests.

- [ ] **Step 5: Commit**

```bash
git add web/src
git commit -m "AKR: Oberfläche des Spec-Editors"
```

---

### Task 4: Start, Skripte, Dokumentation, Prüfung von Hand

**Files:**
- Create: `scripts/web-dev.ts`
- Modify: `package.json`, `tsconfig.json`, `README.md`

- [ ] **Step 1: Startskript**

`scripts/web-dev.ts`:

```ts
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const vite = join(root, 'web', 'node_modules', 'vite', 'bin', 'vite.js');
if (!existsSync(vite)) {
  console.error('Frontend-Abhängigkeiten fehlen: npm --prefix web install');
  process.exit(1);
}

const children: ChildProcess[] = [
  spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/server/main.ts'], { cwd: root, stdio: 'inherit' }),
  spawn(process.execPath, [vite], { cwd: join(root, 'web'), stdio: 'inherit' }),
];
const stop = (code: number): void => {
  for (const child of children) child.kill();
  process.exit(code);
};
for (const child of children) child.once('exit', (code) => stop(code ?? 0));
process.once('SIGINT', () => stop(0));
```

Endet einer der beiden Prozesse, beendet das Skript auch den anderen, damit kein Server verwaist weiterläuft.

- [ ] **Step 2: Skripte und Typprüfung**

In `package.json` ersetzen:

```json
    "typecheck": "tsc",
```

durch:

```json
    "typecheck": "tsc && tsc -p web",
```

und ersetzen:

```json
    "web:api": "node --experimental-strip-types --disable-warning=ExperimentalWarning src/server/main.ts"
```

durch:

```json
    "web:api": "node --experimental-strip-types --disable-warning=ExperimentalWarning src/server/main.ts",
    "web": "node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/web-dev.ts",
    "web:build": "npm --prefix web run build"
```

In `tsconfig.json` ersetzen:

```json
  "include": ["src/**/*.ts", "test/**/*.ts", "usecases/**/*.ts"]
```

durch:

```json
  "include": ["src/**/*.ts", "test/**/*.ts", "usecases/**/*.ts", "scripts/**/*.ts"]
```

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

- [ ] **Step 3: README**

In `README.md` ersetzen:

````md
## Spec-Editor (API)

```bash
npm run web:api
```

Startet die API des Spec-Editors auf `http://127.0.0.1:4800` (`AKR_WEB_PORT`).
````

durch:

````md
## Spec-Editor

```bash
npm --prefix web install
npm run web
```

Öffnet den Editor unter `http://localhost:5173`: links der Chat mit der KI, rechts oben die Spezifikation, rechts unten Prüfung und Sandbox-Tests je Operation. Vorschläge der KI erscheinen als Diff und werden erst mit „Übernehmen“ zur aktuellen Fassung. „Testen“ lässt die KI eine Operation planen und prüft den Plan gegen die Szenarien, ohne die Runtime-Datenbank zu berühren; jeder Test ist ein KI-Aufruf. Gespeichert wird als Datei, „In Runtime aktivieren …“ lädt eine gespeicherte, gültige Fassung als neue Version nach einer Vorschau.

`npm run web:build` baut das Frontend nach `web/dist`; danach liefert `npm run web:api` Editor und API zusammen unter `http://127.0.0.1:4800` aus.

### API

```bash
npm run web:api
```

Startet nur die API auf `http://127.0.0.1:4800` (`AKR_WEB_PORT`).
````

- [ ] **Step 4: Gesamtprüfung**

Run: `npm test`
Expected: PASS, 151 Tests (143 bisher, Plan 4 zusätzlich 8).

Run: `npm run typecheck`
Expected: keine Ausgabe, Exit-Code 0.

Run: `npm run web:build`
Expected: `✓ built in …`.

- [ ] **Step 5: Von Hand prüfen**

Run: `npm run web` (mit `.env`), Browser auf `http://localhost:5173`:

1. „Öffnen …“ → `order-management/spec-v1.yaml`: Editor zeigt das YAML, unten „gültig“ und vier Operationen „ungetestet“.
2. Im Editor `version: "1.0"` zu `version: 1.0"` ändern: rote Markierung in der Zeile, unten ein YAML-Fehler mit Zeile; zurück ändern.
3. Chat: „Erhöhe die Version auf 1.1“ → Diff mit einer geänderten Zeile, „Übernehmen“ → Editor zeigt 1.1, Dateiname mit ●; „Übernahme rückgängig“ → 1.0.
4. „Testen“ bei `CalculateOffer` → nach einigen Sekunden „bestanden“, Kosten in der Zeile; Zeile aufklappen zeigt das Szenario `OfferWithDiscount` und den Plan.
5. „Speichern unter …“ → `probe/spec.yaml`; „In Runtime aktivieren …“ → Vorschau, „Aktivieren“ → Erfolgsmeldung.

Danach `usecases/probe/` löschen. Abweichungen sind Befunde: beheben (superpowers:systematic-debugging), nicht übergehen.

- [ ] **Step 6: Commit**

```bash
git add scripts/web-dev.ts package.json tsconfig.json README.md
git commit -m "AKR: Start des Spec-Editors mit npm run web"
```
