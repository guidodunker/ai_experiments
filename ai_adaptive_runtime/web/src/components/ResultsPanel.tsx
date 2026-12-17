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
