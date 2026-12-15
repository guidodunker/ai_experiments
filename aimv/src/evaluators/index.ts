import type { EvaluatorFactory } from '../spi/types.ts';
import { compositeEvaluator } from './composite.ts';
import { functionEvaluator } from './function.ts';
import { llmEvaluator } from './llm.ts';
import { rulesEvaluator } from './rules.ts';
import { sqlEvaluator } from './sql.ts';

export const defaultEvaluatorFactories: Record<string, EvaluatorFactory> = {
  function: functionEvaluator,
  sql: sqlEvaluator,
  rules: rulesEvaluator,
  composite: compositeEvaluator,
  llm: llmEvaluator,
};
