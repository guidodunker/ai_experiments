import { Fragment, useEffect, useMemo, useState } from 'react';
import type { PlanStatus, StoredPlan } from '../../../src/plans/store.ts';
import type { SpecVersionInfo } from '../../../src/spec/registry.ts';
import { api } from '../api.ts';

interface PlansDialogProps {
  /** Anwendung der Spec im Editor; vorausgewählt, wenn sie in der Runtime geladen ist. */
  application: string | null;
  onClose: () => void;
}

const STATUS: Record<PlanStatus, { label: string; className: string }> = {
  VALIDATED: { label: 'gültig', className: 'ok' },
  PENDING_APPROVAL: { label: 'wartet auf Freigabe', className: 'warn' },
  INVALIDATED: { label: 'invalidiert', className: 'muted' },
  REJECTED: { label: 'abgelehnt', className: 'bad' },
};

export function PlansDialog({ application, onClose }: PlansDialogProps) {
  const [versions, setVersions] = useState<SpecVersionInfo[] | null>(null);
  const [app, setApp] = useState<string | null>(null);
  const [plans, setPlans] = useState<StoredPlan[] | null>(null);
  const [onlyActive, setOnlyActive] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.runtimeSpecs().then((loaded) => {
      setVersions(loaded);
      const apps = [...new Set(loaded.map((version) => version.app))];
      setApp(application !== null && apps.includes(application) ? application : (apps[0] ?? null));
    }, (reason: unknown) => setError((reason as Error).message));
  }, [application]);

  useEffect(() => {
    if (app === null) return;
    setPlans(null);
    api.runtimePlans(app).then(setPlans, (reason: unknown) => setError((reason as Error).message));
  }, [app]);

  const apps = useMemo(() => [...new Set((versions ?? []).map((version) => version.app))], [versions]);
  const activeVersion = versions?.find((version) => version.app === app && version.active)?.version ?? null;

  // Pro Operation verwendet `akr exec` den neuesten gültigen oder freigabepflichtigen Plan der aktiven Version.
  const inUse = useMemo(() => {
    const ids = new Set<string>();
    const seen = new Set<string>();
    for (const plan of [...(plans ?? [])].sort((a, b) => b.version - a.version)) {
      if (plan.specVersion !== activeVersion || seen.has(plan.operation)) continue;
      if (plan.status !== 'VALIDATED' && plan.status !== 'PENDING_APPROVAL') continue;
      seen.add(plan.operation);
      ids.add(plan.id);
    }
    return ids;
  }, [plans, activeVersion]);

  const shown = (plans ?? []).filter((plan) => !onlyActive || plan.specVersion === activeVersion);

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="dialog wide" onClick={(event) => event.stopPropagation()}>
        <h2>Pläne in der Runtime</h2>
        {error && <p className="bad">{error}</p>}
        {versions !== null && apps.length === 0 && <p className="muted">Keine Anwendung in der Runtime geladen.</p>}
        {apps.length > 0 && (
          <p className="plan-filter">
            <select value={app ?? ''} onChange={(event) => setApp(event.target.value)}>
              {apps.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            <label>
              <input type="checkbox" checked={onlyActive} onChange={(event) => setOnlyActive(event.target.checked)} /> nur aktive Version
              {activeVersion !== null && ` (${activeVersion})`}
            </label>
          </p>
        )}
        {app !== null && plans === null && error === null && <p className="muted">lädt …</p>}
        {plans !== null && shown.length === 0 && <p className="muted">Keine Pläne. Pläne entstehen beim ersten Ausführen einer Operation.</p>}
        {shown.length > 0 && (
          <table className="operations">
            <thead>
              <tr>
                <th>Operation</th>
                <th>Plan</th>
                <th>Spec</th>
                <th>Status</th>
                <th>Modell</th>
                <th>erstellt</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((plan) => (
                <Fragment key={plan.id}>
                  <tr className="clickable" onClick={() => setOpen(open === plan.id ? null : plan.id)}>
                    <td>
                      {plan.operation}
                      {inUse.has(plan.id) && <span className="ok"> ● in Verwendung</span>}
                    </td>
                    <td>
                      {plan.id} <span className="muted">v{plan.version}</span>
                    </td>
                    <td>{plan.specVersion}</td>
                    <td className={STATUS[plan.status].className}>{STATUS[plan.status].label}</td>
                    <td className="muted">{plan.model}</td>
                    <td className="muted">{new Date(plan.createdAt).toLocaleString()}</td>
                  </tr>
                  {open === plan.id && (
                    <tr>
                      <td colSpan={6}>
                        <h3>Schritte</h3>
                        <pre>{plan.plan === null ? 'ohne Inhalt' : JSON.stringify(plan.plan, null, 2)}</pre>
                        <h3>Abhängigkeiten</h3>
                        <pre>{Object.keys(plan.dependencies).sort().join('\n') || 'keine'}</pre>
                        <details>
                          <summary>Prüfbericht</summary>
                          <pre>{JSON.stringify(plan.report, null, 2)}</pre>
                        </details>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        <div className="dialog-actions">
          <button onClick={onClose}>Schließen</button>
        </div>
      </div>
    </div>
  );
}
