import type { DynamicRef, EvalInput, EvalOutput, EvaluatorFactory, EvaluatorSpec, Usage } from '../spi/types.ts';

export const compositeEvaluator: EvaluatorFactory = (spec, context) => {
  if (!Array.isArray(spec.steps) || spec.steps.length === 0) throw new Error('composite-Evaluator braucht "steps"');
  const steps = (spec.steps as EvaluatorSpec[]).map((step) => context.build(step));
  return {
    material: steps.map((step) => step.material),
    evaluator: {
      async evaluate(input) {
        let current: EvalInput = input;
        let output: EvalOutput = { result: null };
        const usage: Usage[] = [];
        const refs: DynamicRef[] = [];
        for (const step of steps) {
          output = await step.evaluator.evaluate(current);
          usage.push(...(output.usage ?? []));
          refs.push(...(output.refs ?? []));
          current = { ...current, deps: { ...current.deps, prev: output.result } };
        }
        return { ...output, usage, refs };
      },
    },
  };
};
