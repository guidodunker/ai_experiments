export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type InsightState = 'VALID' | 'STALE' | 'EVALUATING' | 'FAILED';
export type Granularity = 'hour' | 'day' | 'week';
export type Row = Record<string, unknown>;

export interface DataProvider {
  readonly identity: string;
  select(query: string): Row[];
  tablesOf(query: string): string[];
  rowById(table: string, id: string | number): Row | undefined;
  close?(): void;
}

export interface ChangeHint {
  /** `<view>.<alias>` einer Quelle oder die Identität eines Providers. */
  source: string;
  tables?: string[];
  ids?: (string | number)[];
  eventId?: string;
}

export interface DynamicRef {
  source: string;
  table: string;
  id: string | number;
}

export interface Usage {
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface EvalInput {
  deps: Record<string, Json>;
  insights: Record<string, Json>;
  now: Date;
}

export interface EvalOutput {
  result: Json;
  text?: string;
  rationale?: string;
  refs?: DynamicRef[];
  usage?: Usage[];
}

export interface Evaluator {
  evaluate(input: EvalInput): Promise<EvalOutput>;
}

/** Fehlgeschlagene Auswertung, die bereits KI-Kosten verursacht hat. */
export class EvaluationError extends Error {
  readonly usage: Usage[];

  constructor(message: string, usage: Usage[]) {
    super(message);
    this.usage = usage;
  }
}

export interface LlmRequest {
  promptId: string;
  prompt: string;
  model?: string;
  input: EvalInput;
}

export interface LlmResponse {
  text: string;
  usage: Usage;
}

export interface LlmProvider {
  readonly name: string;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export interface EvaluatorSpec {
  type: string;
  version?: number;
  [key: string]: unknown;
}

export type ViewModules = Record<string, Record<string, unknown>>;

export interface BuiltEvaluator {
  evaluator: Evaluator;
  /** Alles, was das Verhalten bestimmt und nicht in der Spezifikation selbst steht, etwa Prompt-Text oder Funktionsquelltext. */
  material: Json;
}

export interface EvaluatorContext {
  view: string;
  viewDir: string;
  modules: ViewModules;
  sources: Record<string, DataProvider>;
  llm: Record<string, LlmProvider>;
  defaultLlm: string;
  build(spec: EvaluatorSpec): BuiltEvaluator;
}

export type EvaluatorFactory = (spec: EvaluatorSpec, context: EvaluatorContext) => BuiltEvaluator;

export interface ProviderContext {
  dataDir: string;
}

export type ProviderFactory = (config: Record<string, unknown>, context: ProviderContext) => DataProvider;
