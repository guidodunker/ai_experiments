import type { EvalInput, Granularity, Json, Row } from '../spi/types.ts';
import { fingerprint, rowsFingerprint, toJson } from './fingerprint.ts';
import type { InsightDefinition } from './registry.ts';
import type { DepRecord, InsightStore } from './store.ts';

export interface CollectedInputs {
  input: EvalInput;
  fps: DepRecord[];
}

export function collectInputs(definition: InsightDefinition, store: InsightStore, now: Date): CollectedInputs {
  const deps: Record<string, Json> = {};
  const insights: Record<string, Json> = {};
  const fps: DepRecord[] = [];
  for (const dep of definition.deps) {
    if (dep.kind === 'select') {
      const rows = toJson(dep.provider.select(dep.query)) as Json[];
      deps[dep.name] = rows;
      fps.push({ kind: 'select', target: dep.name, fingerprint: rowsFingerprint(rows) });
    } else if (dep.kind === 'insight') {
      const upstream = store.get(dep.key);
      insights[dep.name] = upstream?.result ?? null;
      fps.push({ kind: 'insight', target: dep.key, fingerprint: upstream?.cutoffHash ?? 'none' });
    } else {
      const bucket = timeBucket(now, dep.granularity);
      deps.time = bucket;
      fps.push({ kind: 'time', target: 'time', fingerprint: bucket });
    }
  }
  return { input: { deps, insights, now }, fps };
}

export function timeBucket(now: Date, granularity: Granularity): string {
  if (granularity === 'hour') return now.toISOString().slice(0, 13);
  if (granularity === 'day') return now.toISOString().slice(0, 10);
  const thursday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function depKey(dep: DepRecord): string {
  return `${dep.kind}|${dep.target}`;
}

export function changedTargets(previous: readonly DepRecord[], current: readonly DepRecord[]): string[] {
  const before = new Map(previous.map((dep) => [depKey(dep), dep.fingerprint]));
  const now = new Set(current.map(depKey));
  const changed = new Set<string>();
  for (const dep of current) if (before.get(depKey(dep)) !== dep.fingerprint) changed.add(dep.target);
  for (const dep of previous) if (!now.has(depKey(dep))) changed.add(dep.target);
  return [...changed].sort();
}

export function sameFingerprints(a: readonly DepRecord[], b: readonly DepRecord[]): boolean {
  return changedTargets(a, b).length === 0;
}

export function dynamicTarget(identity: string, table: string, id: string | number): string {
  return `${identity}|${table}|${id}`;
}

export function rowFingerprint(row: Row | undefined): string {
  return row ? fingerprint(toJson(row)) : 'missing';
}
