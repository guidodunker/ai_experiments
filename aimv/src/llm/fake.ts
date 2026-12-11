import type { DynamicRef, EvalInput, Json, LlmProvider, LlmRequest, LlmResponse } from '../spi/types.ts';

export interface FakeAnswer {
  result: Json;
  text?: string;
  rationale?: string;
  refs?: DynamicRef[];
}

export type FakeFixture = (input: EvalInput) => FakeAnswer;

export interface Tariff {
  inPerMTok: number;
  outPerMTok: number;
}

export interface Hold {
  started: Promise<void>;
  release(): void;
}

export class FakeLlm implements LlmProvider {
  readonly name = 'fake';
  readonly requests: LlmRequest[] = [];
  readonly #tariff: Tariff;
  readonly #fixtures = new Map<string, FakeFixture>();
  readonly #failures = new Map<string, number>();
  readonly #rawAnswers = new Map<string, string[]>();
  readonly #holds = new Map<string, { started: () => void; released: Promise<void> }>();

  constructor(tariff: Tariff = { inPerMTok: 3, outPerMTok: 15 }) {
    this.#tariff = tariff;
  }

  register(fixtures: Record<string, FakeFixture>): void {
    for (const [promptId, fixture] of Object.entries(fixtures)) this.#fixtures.set(promptId, fixture);
  }

  failNext(promptId: string, times = 1): void {
    this.#failures.set(promptId, (this.#failures.get(promptId) ?? 0) + times);
  }

  answerRawNext(promptId: string, ...texts: string[]): void {
    this.#rawAnswers.set(promptId, [...(this.#rawAnswers.get(promptId) ?? []), ...texts]);
  }

  hold(promptId: string): Hold {
    let signalStarted!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { signalStarted = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    this.#holds.set(promptId, { started: signalStarted, released });
    return { started, release };
  }

  callsFor(promptId: string): number {
    return this.requests.filter((request) => request.promptId === promptId).length;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    const hold = this.#holds.get(request.promptId);
    if (hold) {
      this.#holds.delete(request.promptId);
      hold.started();
      await hold.released;
    }
    const failures = this.#failures.get(request.promptId) ?? 0;
    if (failures > 0) {
      this.#failures.set(request.promptId, failures - 1);
      throw new Error(`Fake-LLM: simulierter Fehler für ${request.promptId}`);
    }
    const text = this.#rawAnswers.get(request.promptId)?.shift() ?? JSON.stringify(this.#fixture(request.promptId)(request.input));
    const tokensIn = Math.ceil(request.prompt.length / 4);
    const tokensOut = Math.ceil(text.length / 4);
    const costUsd = (tokensIn * this.#tariff.inPerMTok + tokensOut * this.#tariff.outPerMTok) / 1_000_000;
    return { text, usage: { provider: this.name, model: request.model ?? 'fake', tokensIn, tokensOut, costUsd } };
  }

  #fixture(promptId: string): FakeFixture {
    const fixture = this.#fixtures.get(promptId);
    if (!fixture) throw new Error(`Fake-LLM: keine Fixture für Prompt ${promptId}`);
    return fixture;
  }
}
