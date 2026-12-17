import { SpecError } from '../errors.ts';
import { migratePlans, type PlanDecision } from '../plans/migration.ts';
import type { PlanTransition, Runtime } from '../runtime.ts';
import { parseSpec } from '../spec/load.ts';
import type { Spec } from '../spec/types.ts';

export interface PlanPreview {
  operation: string;
  planId: string;
  action: PlanDecision['action'];
  status: 'VALIDATED' | 'PENDING_APPROVAL' | 'INVALIDATED';
  reason: string;
}

export interface ActivationPreview {
  application: string | null;
  version: string | null;
  activeVersion: string | null;
  /** Dieselbe Version mit demselben Inhalt ist schon aktiv; Aktivieren ändert nichts. */
  alreadyActive: boolean;
  errors: string[];
  plans: PlanPreview[];
  closingIssues: string[];
}

export interface ActivationResult {
  application: string;
  version: string;
  previousVersion: string | null;
  plans: PlanTransition[];
  closedIssues: string[];
}

/** Ermittelt, was `Runtime.loadSpec` bewirken würde, ohne etwas zu speichern. */
export function previewActivation(runtime: Runtime, source: string): ActivationPreview {
  const failed = (errors: string[]): ActivationPreview => ({
    application: null, version: null, activeVersion: null, alreadyActive: false, errors, plans: [], closingIssues: [],
  });
  let spec: Spec;
  try {
    spec = parseSpec(source);
  } catch (error) {
    if (error instanceof SpecError) return failed([error.message]);
    throw error;
  }
  const activeVersion = runtime.specs.activeVersion(spec.application) ?? null;
  const base: ActivationPreview = {
    application: spec.application,
    version: spec.version,
    activeVersion,
    alreadyActive: activeVersion === spec.version,
    errors: [],
    plans: [],
    closingIssues: [],
  };
  try {
    runtime.specs.check(source);
  } catch (error) {
    if (error instanceof SpecError) return { ...base, alreadyActive: false, errors: [error.message] };
    throw error;
  }
  if (activeVersion === null || base.alreadyActive) return base;
  const decisions = migratePlans(spec, runtime.plans.active(spec.application, activeVersion), runtime.registry);
  return {
    ...base,
    plans: decisions.map((decision) => ({
      operation: decision.plan.operation,
      planId: decision.plan.id,
      action: decision.action,
      status: decision.action === 'CARRY' ? decision.status : 'INVALIDATED',
      reason: decision.reason,
    })),
    closingIssues: runtime.issues.changedBy(spec).map((issue) => issue.id),
  };
}

export function activate(runtime: Runtime, source: string): ActivationResult {
  const report = runtime.loadSpec(source);
  return {
    application: report.spec.application,
    version: report.spec.version,
    previousVersion: report.previousVersion,
    plans: report.plans,
    closedIssues: report.closedIssues,
  };
}
