export interface LlmRequest {
  /** Zweck des Aufrufs, z. B. `plan:<Operation>`; das Fake-LLM wählt seine Antwort danach. */
  purpose: string;
  /** Spezifikationsversion; das Fake-LLM bevorzugt Antworten unter `<purpose>@<variant>`. */
  variant?: string;
  system: string;
  prompt: string;
}

export interface LlmUsage {
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface LlmResponse {
  text: string;
  usage: LlmUsage;
}

export interface Llm {
  readonly name: string;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export class LlmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}
