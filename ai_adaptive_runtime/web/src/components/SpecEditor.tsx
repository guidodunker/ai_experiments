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
