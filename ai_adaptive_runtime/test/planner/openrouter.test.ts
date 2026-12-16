import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LlmUnavailableError, type LlmRequest } from '../../src/planner/llm.ts';
import { OpenRouterLlm } from '../../src/planner/openrouter.ts';
import { DEFAULT_MODEL, llmFromEnv } from '../../src/planner/select.ts';

const request: LlmRequest = { purpose: 'plan:X', system: 'System', prompt: 'Prompt' };
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('OpenRouter: Anfrage mit Antwortschema, Antwort mit Tokens und Kosten', async () => {
  const sent: { url: string; init: RequestInit | undefined }[] = [];
  const llm = new OpenRouterLlm({
    apiKey: 'sk-test',
    model: 'anthropic/test',
    fetch: async (input, init) => {
      sent.push({ url: String(input), init });
      return json({ model: 'anthropic/test-1', choices: [{ message: { content: '{"plan":{}}' } }], usage: { prompt_tokens: 120, completion_tokens: 30, cost: 0.0021 } });
    },
  });
  assert.deepEqual(await llm.complete(request), { text: '{"plan":{}}', usage: { model: 'anthropic/test-1', tokensIn: 120, tokensOut: 30, costUsd: 0.0021 } });
  assert.equal(llm.name, 'openrouter:anthropic/test');
  assert.equal(sent[0]?.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal((sent[0]?.init?.headers as Record<string, string>).authorization, 'Bearer sk-test');
  const body = JSON.parse(String(sent[0]?.init?.body)) as {
    model: string;
    messages: { role: string; content: string }[];
    response_format: { type: string; json_schema: { schema: unknown } };
  };
  assert.equal(body.model, 'anthropic/test');
  assert.deepEqual(body.messages, [{ role: 'system', content: 'System' }, { role: 'user', content: 'Prompt' }]);
  assert.equal(body.response_format.type, 'json_schema');
  const schema = JSON.stringify(body.response_format.json_schema.schema);
  assert.ok(schema.includes('"steps"') && schema.includes('AMBIGUOUS_SPECIFICATION'), schema);
});

test('OpenRouter: Netz-, HTTP- und Formatfehler machen das LLM unerreichbar', async () => {
  const withFetch = (fetch: typeof globalThis.fetch) => new OpenRouterLlm({ apiKey: 'k', model: 'm', fetch });
  await assert.rejects(
    withFetch(async () => {
      throw new TypeError('fetch failed');
    }).complete(request),
    (error: unknown) => error instanceof LlmUnavailableError && /nicht erreichbar: fetch failed/.test(error.message),
  );
  await assert.rejects(withFetch(async () => new Response('rate limited', { status: 429 })).complete(request), /HTTP 429: rate limited/);
  await assert.rejects(withFetch(async () => json({ choices: [{ message: { content: null } }] })).complete(request), /ohne Inhalt/);
  await assert.rejects(withFetch(async () => json({ error: 'x' })).complete(request), /Antwort unerwartet/);
});

test('llmFromEnv wählt Fake oder OpenRouter', async () => {
  assert.equal((await llmFromEnv({})).name, 'fake');
  assert.equal((await llmFromEnv({ AKR_LLM: 'openrouter', OPENROUTER_API_KEY: 'k' })).name, `openrouter:${DEFAULT_MODEL}`);
  assert.equal((await llmFromEnv({ AKR_LLM: 'openrouter', OPENROUTER_API_KEY: 'k', AKR_MODEL: 'x/y' })).name, 'openrouter:x/y');
  await assert.rejects(llmFromEnv({ AKR_LLM: 'openrouter' }), /OPENROUTER_API_KEY fehlt/);
  await assert.rejects(llmFromEnv({ AKR_LLM: 'gpt' }), /AKR_LLM=gpt wird nicht unterstützt/);
});
