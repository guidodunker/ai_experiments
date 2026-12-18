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
            {preview.errors.length > 0 ? (
              <p>{preview.application ? `${preview.application} ${preview.version}` : 'Die Spec'} kann nicht aktiviert werden:</p>
            ) : (
              <p>
                {preview.application} {preview.version}
                {preview.activeVersion ? ` ersetzt die aktive Version ${preview.activeVersion}.` : ' wird die erste aktive Version.'}
              </p>
            )}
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
