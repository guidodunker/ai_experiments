import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpecAssistant } from '../authoring/assistant.ts';
import { SpecFiles } from '../authoring/files.ts';
import { Planner } from '../planner/planner.ts';
import { llmFromEnv } from '../planner/select.ts';
import { Runtime } from '../runtime.ts';
import { createEditorServer } from './app.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
const plannerLlm = await llmFromEnv(env);
const chatLlm = await llmFromEnv({ ...env, AKR_MODEL: env.AKR_CHAT_MODEL?.trim() || env.AKR_MODEL });
const runtime = new Runtime({ dbPath: env.AKR_DB ?? 'data/akr.db', llm: plannerLlm });
const server = createEditorServer({
  files: new SpecFiles(resolve(env.AKR_SPEC_DIR ?? 'usecases')),
  runtime,
  assistant: new SpecAssistant(chatLlm),
  planner: new Planner(plannerLlm, runtime.registry),
  staticDir: fileURLToPath(new URL('../../web/dist', import.meta.url)),
});
server.listen(Number(env.AKR_WEB_PORT ?? 4800), '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo;
  console.log(`AKR Spec-Editor API auf http://127.0.0.1:${port} (Planer ${plannerLlm.name}, Chat ${chatLlm.name})`);
});
