import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { api, ApiError } from './api.ts';
import { ActivationDialog } from './components/ActivationDialog.tsx';
import { Chat } from './components/Chat.tsx';
import { ConfirmDialog } from './components/ConfirmDialog.tsx';
import { OpenDialog } from './components/OpenDialog.tsx';
import { PlansDialog } from './components/PlansDialog.tsx';
import { ProposalView } from './components/ProposalView.tsx';
import { ResultsPanel } from './components/ResultsPanel.tsx';
import { SaveDialog } from './components/SaveDialog.tsx';
import { SpecEditor } from './components/SpecEditor.tsx';
import { Toolbar } from './components/Toolbar.tsx';
import { initialState, isDirty, messagesForApi, reducer, type ChatEntry } from './state.ts';

const CHECK_DELAY_MS = 400;

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [dialog, setDialog] = useState<'open' | 'activate' | 'plans' | null>(null);
  const [discarding, setDiscarding] = useState<(() => void) | null>(null);
  const [saving, setSaving] = useState<{ path: string; conflict: string | null; currentHash: string | null } | null>(null);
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
      setSaving(null);
      dispatch({ type: 'saved', path, source, hash: saved.hash });
      dispatch({ type: 'notice', notice: { kind: 'info', text: `${path} gespeichert` } });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const currentHash = typeof error.body.currentHash === 'string' ? error.body.currentHash : null;
        setSaving({ path, conflict: error.message, currentHash });
        return;
      }
      setSaving(null);
      fail(error);
    }
  };
  const saveAs = () => setSaving({ path: state.doc.path ?? '', conflict: null, currentHash: null });
  const discardThen = (action: () => void) => {
    if (dirty) setDiscarding(() => action);
    else action();
  };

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
        onNew={() => discardThen(() => dispatch({ type: 'loaded', path: null, source: '', hash: null }))}
        onOpen={() => discardThen(() => setDialog('open'))}
        onSave={() => (state.doc.path === null ? saveAs() : void save(state.doc.path, state.doc.savedHash))}
        onSaveAs={saveAs}
        onActivate={() => setDialog('activate')}
        onPlans={() => setDialog('plans')}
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
      {dialog === 'plans' && <PlansDialog application={state.check?.application ?? null} onClose={() => setDialog(null)} />}
      {discarding && (
        <ConfirmDialog
          text="Ungespeicherte Änderungen verwerfen?"
          confirmLabel="Verwerfen"
          onConfirm={() => {
            setDiscarding(null);
            discarding();
          }}
          onClose={() => setDiscarding(null)}
        />
      )}
      {saving && (
        <SaveDialog
          initialPath={saving.path}
          conflict={saving.conflict}
          onSave={(path) => void save(path, null)}
          onOverwrite={() => void save(saving.path, saving.currentHash)}
          onClose={() => setSaving(null)}
        />
      )}
    </div>
  );
}
