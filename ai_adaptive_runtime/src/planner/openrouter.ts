import { z } from 'zod';
import { LlmUnavailableError, type Llm, type LlmRequest, type LlmResponse } from './llm.ts';

export interface OpenRouterOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

const CompletionSchema = z.object({
  model: z.string().optional(),
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable().optional() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number(), cost: z.number().optional() }).optional(),
});

export class OpenRouterLlm implements Llm {
  readonly name: string;
  readonly #apiKey: string;
  readonly #model: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #timeoutMs: number;

  constructor(options: OpenRouterOptions) {
    this.name = `openrouter:${options.model}`;
    this.#apiKey = options.apiKey;
    this.#model = options.model;
    this.#baseUrl = options.baseUrl ?? 'https://openrouter.ai/api/v1';
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#timeoutMs = options.timeoutMs ?? 120_000;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const fetcher = this.#fetch;
    let response: Response;
    try {
      response = await fetcher(`${this.#baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.#apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.#model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          // No response_format: a step is an object keyed by its capability name, which JSON Schema can only express
          // with propertyNames, and Anthropic's structured output rejects that (HTTP 400). The prompt, the zod check
          // of the answer and the correction attempt enforce the format instead.
          usage: { include: true },
        }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      throw new LlmUnavailableError(`OpenRouter nicht erreichbar: ${(error as Error).message}`);
    }
    if (!response.ok) {
      throw new LlmUnavailableError(`OpenRouter antwortet mit HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new LlmUnavailableError('OpenRouter-Antwort ist kein JSON');
    }
    const parsed = CompletionSchema.safeParse(body);
    if (!parsed.success) throw new LlmUnavailableError(`OpenRouter-Antwort unerwartet:\n${z.prettifyError(parsed.error)}`);
    const content = parsed.data.choices[0]?.message.content;
    if (!content) throw new LlmUnavailableError('OpenRouter-Antwort ohne Inhalt');
    const usage = parsed.data.usage;
    return {
      text: content,
      usage: {
        model: parsed.data.model ?? this.#model,
        tokensIn: usage?.prompt_tokens ?? 0,
        tokensOut: usage?.completion_tokens ?? 0,
        costUsd: usage?.cost ?? 0,
      },
    };
  }
}
