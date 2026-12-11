import { toJson } from '../core/fingerprint.ts';
import type { EvalInput, EvaluatorFactory } from '../spi/types.ts';

type InsightFunction = (input: EvalInput) => unknown;

export const functionEvaluator: EvaluatorFactory = (spec, context) => {
  const name = String(spec.name);
  const candidate = context.modules.functions?.[name];
  if (typeof candidate !== 'function') throw new Error(`Funktion ${name} nicht im functions-Modul`);
  const fn = candidate as InsightFunction;
  return {
    material: { source: fn.toString() },
    evaluator: {
      async evaluate(input) {
        return { result: toJson(await fn(input)) };
      },
    },
  };
};
