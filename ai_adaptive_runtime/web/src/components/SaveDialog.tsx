import { useState } from 'react';

interface SaveDialogProps {
  initialPath: string;
  /** Text eines Konflikts beim letzten Versuch; dann bietet der Dialog das Überschreiben an. */
  conflict: string | null;
  onSave: (path: string) => void;
  onOverwrite: () => void;
  onClose: () => void;
}

export function SaveDialog({ initialPath, conflict, onSave, onOverwrite, onClose }: SaveDialogProps) {
  const [path, setPath] = useState(initialPath);
  const trimmed = path.trim();
  const problem = trimmed === '' ? null : !trimmed.endsWith('.yaml') ? 'Der Pfad muss auf .yaml enden.' : trimmed.includes('\\') ? 'Bitte / statt \\ verwenden.' : null;

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="dialog" onClick={(event) => event.stopPropagation()}>
        <h2>Speichern unter</h2>
        {conflict ? (
          <p>{conflict}. Überschreiben?</p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (trimmed !== '' && problem === null) onSave(trimmed);
            }}
          >
            <p className="muted">Pfad unterhalb des Spec-Ordners, z. B. raumbuchung/spec-v1.yaml</p>
            <input className="path-input" autoFocus value={path} onChange={(event) => setPath(event.target.value)} />
            {problem && <p className="error-text">{problem}</p>}
          </form>
        )}
        <div className="dialog-actions">
          <button onClick={onClose}>Abbrechen</button>
          {conflict ? (
            <button onClick={onOverwrite}>Überschreiben</button>
          ) : (
            <button disabled={trimmed === '' || problem !== null} onClick={() => onSave(trimmed)}>
              Speichern
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
