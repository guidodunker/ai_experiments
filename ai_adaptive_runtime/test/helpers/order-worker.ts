import { parentPort, workerData } from 'node:worker_threads';
import { FakeLlm } from '../../src/planner/fake.ts';
import { Runtime } from '../../src/runtime.ts';
import { fixtures } from '../../usecases/order-management/fake.ts';
import { APP, customer } from './runtime.ts';

const { dbPath, orders } = workerData as { dbPath: string; orders: number };
const runtime = new Runtime({ dbPath, llm: new FakeLlm().register(fixtures) });
const results: string[] = [];
for (let i = 0; i < orders; i++) {
  const result = await runtime.execute(APP, 'CreateOrder', { customerId: 'c1', positions: [{ productId: 'p2', quantity: 1 }] }, customer);
  results.push(result.error ?? result.status);
}
runtime.close();
parentPort!.postMessage(results);
