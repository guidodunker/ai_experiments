import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { Json } from '../../src/json.ts';
import { llmFromEnv } from '../../src/planner/select.ts';
import { Runtime, type ExecutionResult } from '../../src/runtime.ts';

const APP = 'OrderManagement';
const customer = { id: 'kim', roles: ['CUSTOMER'] };
const read = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8');
const order = (quantity: number) => ({ customerId: 'c1', positions: [{ productId: 'p1', quantity }] });

function show(title: string, result: ExecutionResult): void {
  const detail = result.value !== undefined ? JSON.stringify(result.value) : (result.error ?? result.message ?? '');
  console.log(`${title}: ${result.status}, ${result.mode}${result.planId ? `, ${result.planId}` : ''}${detail ? ` → ${detail}` : ''}`);
}

if (existsSync('.env')) process.loadEnvFile('.env');
const llm = await llmFromEnv({ ...process.env, AKR_LLM: process.env.AKR_LLM ?? 'openrouter' });
const dbPath = join(mkdtempSync(join(tmpdir(), 'akr-demo-')), 'akr.db');
const runtime = new Runtime({ dbPath, llm });
console.log(`LLM ${llm.name}, Datenbank ${dbPath}\n`);

const v1 = runtime.loadSpec(read('./spec-v1.yaml'));
console.log(`${v1.spec.application} ${v1.spec.version} geladen`);
runtime.seed(APP, parse(read('./seed.yaml')) as Record<string, Record<string, Json>[]>);
show('Bestellung über 12 Stück', await runtime.execute(APP, 'CreateOrder', order(12), customer));
show('Bestellung über 12 Stück', await runtime.execute(APP, 'CreateOrder', order(12), customer));
show('Bestellung über 500 Stück', await runtime.execute(APP, 'CreateOrder', order(500), customer));

const v2 = runtime.loadSpec(read('./spec-v2.yaml'));
console.log(`\n${v2.spec.application} ${v2.spec.version} geladen`);
for (const plan of v2.plans) {
  console.log(`  ${plan.operation} ${plan.planId}: ${plan.action === 'CARRY' ? 'übernommen' : 'invalidiert'}, ${plan.reason}`);
}
show('Bestellung über 12 Stück', await runtime.execute(APP, 'CreateOrder', order(12), customer));

console.log('\nStatistik');
for (const row of runtime.audit.stats(APP)) {
  console.log(
    `  ${row.operation}: ${row.executions} Ausführungen (${row.interpretive} interpretiv, ${row.cached} gecacht), ${row.aiInvocations} KI-Aufrufe, ${row.tokensIn + row.tokensOut} Tokens, ${row.costUsd.toFixed(4)} USD`,
  );
}
runtime.close();
