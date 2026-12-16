import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { Spec } from '../spec/types.ts';
import { runScenarios } from '../validation/scenarios.ts';
import { validateStructure } from '../validation/structure.ts';
import { computeDependencies } from './dependencies.ts';
import type { StoredPlan } from './store.ts';

export type PlanDecision =
  | { action: 'CARRY'; plan: StoredPlan; status: 'VALIDATED' | 'PENDING_APPROVAL'; dependencies: Record<string, string>; reason: string }
  | { action: 'INVALIDATE'; plan: StoredPlan; reason: string };

/**
 * Entscheidet je Plan der bisher aktiven Version, ob er in `next` weiterläuft. Geänderte Szenarien laufen ohne KI
 * erneut; jede andere geänderte oder neu hinzugekommene Abhängigkeit invalidiert den Plan.
 */
export function migratePlans(next: Spec, plans: StoredPlan[], registry: CapabilityRegistry): PlanDecision[] {
  return plans.map((stored) => decide(next, stored, registry));
}

function decide(next: Spec, stored: StoredPlan, registry: CapabilityRegistry): PlanDecision {
  const invalidate = (reason: string): PlanDecision => ({ action: 'INVALIDATE', plan: stored, reason });
  if (!stored.plan) return invalidate('Plan ohne Inhalt');
  const changed = Object.keys(stored.dependencies).filter((id) => next.hashes[id] !== stored.dependencies[id]);
  const changedCore = changed.filter((id) => !id.startsWith('scenario:'));
  if (changedCore.length > 0) return invalidate(`geändert: ${changedCore.join(', ')}`);

  const structure = validateStructure(stored.plan, next, stored.operation, registry);
  if (structure.errors.length > 0) return invalidate(`Strukturprüfung: ${structure.errors.join('; ')}`);
  const dependencies = computeDependencies(next, stored.plan, structure);
  const added = Object.keys(dependencies).filter((id) => !(id in stored.dependencies));
  const addedCore = added.filter((id) => !id.startsWith('scenario:'));
  if (addedCore.length > 0) return invalidate(`neu: ${addedCore.join(', ')}`);

  const carry = (status: 'VALIDATED' | 'PENDING_APPROVAL', reason: string): PlanDecision => ({
    action: 'CARRY',
    plan: stored,
    status,
    dependencies,
    reason,
  });
  if (changed.length === 0 && added.length === 0) {
    return carry(stored.status === 'PENDING_APPROVAL' ? 'PENDING_APPROVAL' : 'VALIDATED', 'unverändert');
  }
  const reports = runScenarios(next, stored.operation, stored.plan, registry);
  const failed = reports.filter((report) => !report.passed);
  if (failed.length > 0) return invalidate(`Szenarien: ${failed.map((report) => `${report.name}: ${report.detail}`).join('; ')}`);
  if (reports.length === 0) return carry('PENDING_APPROVAL', 'keine Szenarien mehr, Freigabe nötig');
  return carry('VALIDATED', `Szenarien erneut bestanden: ${reports.map((report) => report.name).join(', ')}`);
}
