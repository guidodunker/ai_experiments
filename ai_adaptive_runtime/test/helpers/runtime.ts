import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { Json } from '../../src/json.ts';
import { FakeLlm } from '../../src/planner/fake.ts';
import { Runtime } from '../../src/runtime.ts';
import { EntityStore } from '../../src/state/entities.ts';
import type { Actor } from '../../src/validation/runtime-checks.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';
import { SPEC_V1 } from './spec.ts';

export const APP = 'OrderManagement';
export const SEED = parse(readFileSync(new URL('../../usecases/order-management/seed.yaml', import.meta.url), 'utf8')) as Record<string, Record<string, Json>[]>;
export const customer: Actor = { id: 'kim', roles: ['CUSTOMER'] };
export const admin: Actor = { id: 'ada', roles: ['ADMIN'] };

export function tempDbPath(): string {
  return join(mkdtempSync(join(tmpdir(), 'akr-')), 'akr.db');
}

/** Runtime mit geladener Spezifikation v1; frische Datenbanken werden mit seed.yaml befüllt. */
export function orderRuntime(options: { llm?: FakeLlm; dbPath?: string; runtime?: (dbPath: string, llm: FakeLlm) => Runtime } = {}) {
  const llm = options.llm ?? new FakeLlm().register(fixtures);
  const dbPath = options.dbPath ?? tempDbPath();
  const runtime = options.runtime ? options.runtime(dbPath, llm) : new Runtime({ dbPath, llm });
  runtime.loadSpec(SPEC_V1);
  if (!options.dbPath) runtime.seed(APP, SEED);
  return { runtime, llm, dbPath };
}

export function entities(runtime: Runtime, app = APP): EntityStore {
  return new EntityStore(runtime.db, app, runtime.specs.active(app)!);
}

export function stock(runtime: Runtime, productId: string): number {
  return (entities(runtime).get('Product', productId) as { stock: number }).stock;
}
