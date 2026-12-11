import type { EvalInput, EvaluatorContext, EvaluatorFactory, Json } from '../../src/spi/types.ts';

export const NOW = new Date('2026-12-11T09:00:00Z');

export function input(deps: Record<string, Json> = {}, insights: Record<string, Json> = {}): EvalInput {
  return { deps, insights, now: NOW };
}

export function context(factories: Record<string, EvaluatorFactory>, overrides: Partial<EvaluatorContext> = {}): EvaluatorContext {
  const ctx: EvaluatorContext = {
    view: 'test',
    viewDir: '.',
    modules: {},
    sources: {},
    llm: {},
    defaultLlm: 'fake',
    build(spec) {
      const factory = factories[spec.type];
      if (!factory) throw new Error(`unbekannter Evaluator-Typ ${spec.type}`);
      return factory(spec, ctx);
    },
    ...overrides,
  };
  return ctx;
}
