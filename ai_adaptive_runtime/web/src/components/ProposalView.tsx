import { yaml } from '@codemirror/lang-yaml';
import { MergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { basicSetup, EditorView } from 'codemirror';
import { useEffect, useRef, useState } from 'react';
import type { Proposal } from '../state.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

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

  const [confirming, setConfirming] = useState(false);
  const { check } = proposal;
  const accept = () => {
    if (check.valid) onAccept();
    else setConfirming(true);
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
      {confirming && (
        <ConfirmDialog
          text="Der Vorschlag ist ungültig. Trotzdem übernehmen?"
          confirmLabel="Übernehmen"
          onConfirm={() => {
            setConfirming(false);
            onAccept();
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
