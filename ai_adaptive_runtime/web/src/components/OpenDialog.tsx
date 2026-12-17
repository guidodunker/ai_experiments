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
