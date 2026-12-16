import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Json } from '../json.ts';
import { FakeLlm } from './fake.ts';
import type { Llm } from './llm.ts';
import { OpenRouterLlm } from './openrouter.ts';

export const DEFAULT_MODEL = '~anthropic/claude-sonnet-latest';

/** Wählt das LLM nach AKR_LLM: `fake` (Standard) oder `openrouter`. */
export async function llmFromEnv(env: Record<string, string | undefined>): Promise<Llm> {
  const kind = env.AKR_LLM?.trim() || 'fake';
  if (kind === 'openrouter') {
    const apiKey = env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) throw new Error('OPENROUTER_API_KEY fehlt (siehe .env.example)');
    return new OpenRouterLlm({ apiKey, model: env.AKR_MODEL?.trim() || DEFAULT_MODEL });
  }
  if (kind === 'fake') {
    const modulePath = resolve(env.AKR_FAKE_FIXTURES ?? 'usecases/order-management/fake.ts');
    const module = (await import(pathToFileURL(modulePath).href)) as { fixtures: Record<string, Json> };
    return new FakeLlm().register(module.fixtures);
  }
  throw new Error(`AKR_LLM=${kind} wird nicht unterstützt (fake, openrouter)`);
}
