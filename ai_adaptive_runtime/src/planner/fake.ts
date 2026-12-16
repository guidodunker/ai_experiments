import type { Json } from '../json.ts';
import { LlmUnavailableError, type Llm, type LlmRequest, type LlmResponse } from './llm.ts';

/** Deterministisches LLM für Tests: Antworten je Zweck, Zeichenketten werden roh geliefert. */
export class FakeLlm implements Llm {
  readonly name: string;
  readonly requests: LlmRequest[] = [];
  readonly #fixtures = new Map<string, Json>();
  readonly #queued = new Map<string, (Json | string)[]>();
  readonly #failures = new Map<string, number>();

  constructor(name = 'fake') {
    this.name = name;
  }

  register(fixtures: Record<string, Json>): this {
    for (const [purpose, answer] of Object.entries(fixtures)) this.#fixtures.set(purpose, answer);
    return this;
  }

  queue(purpose: string, ...answers: (Json | string)[]): this {
    this.#queued.set(purpose, [...(this.#queued.get(purpose) ?? []), ...answers]);
    return this;
  }

  failNext(purpose: string, times = 1): this {
    this.#failures.set(purpose, (this.#failures.get(purpose) ?? 0) + times);
    return this;
  }

  calls(purpose?: string): number {
    return purpose === undefined ? this.requests.length : this.requests.filter((request) => request.purpose === purpose).length;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    const failures = this.#failures.get(request.purpose) ?? 0;
    if (failures > 0) {
      this.#failures.set(request.purpose, failures - 1);
      throw new LlmUnavailableError(`Fake-LLM: simulierter Ausfall für ${request.purpose}`);
    }
    const queued = this.#queued.get(request.purpose);
    const answer = queued && queued.length > 0 ? queued.shift() : this.#fixture(request);
    if (answer === undefined) throw new Error(`Fake-LLM: keine Antwort für ${request.purpose}`);
    const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
    const tokensIn = Math.ceil((request.system.length + request.prompt.length) / 4);
    const tokensOut = Math.ceil(text.length / 4);
    return { text, usage: { model: this.name, tokensIn, tokensOut, costUsd: (tokensIn * 3 + tokensOut * 15) / 1_000_000 } };
  }

  #fixture(request: LlmRequest): Json | undefined {
    const specific = request.variant === undefined ? undefined : this.#fixtures.get(`${request.purpose}@${request.variant}`);
    return specific ?? this.#fixtures.get(request.purpose);
  }
}
