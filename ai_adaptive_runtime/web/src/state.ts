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
