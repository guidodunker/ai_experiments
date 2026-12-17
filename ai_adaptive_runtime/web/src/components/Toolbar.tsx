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
