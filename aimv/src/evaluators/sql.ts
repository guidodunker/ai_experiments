import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { toJson } from '../core/fingerprint.ts';
import type { EvaluatorFactory, Json } from '../spi/types.ts';

export const sqlEvaluator: EvaluatorFactory = (spec, context) => {
  const sourceName = String(spec.source);
  const provider = context.sources[sourceName];
  if (!provider) throw new Error(`sql-Evaluator: unbekannte Quelle ${sourceName}`);
  const queryRef = String(spec.query);
  const query = queryRef.trim().toLowerCase().endsWith('.sql') ? readFileSync(resolve(context.viewDir, queryRef), 'utf8') : queryRef;
  const mode = spec.mode === 'rows' ? 'rows' : 'row';
  return {
    material: { query, mode },
    evaluator: {
      async evaluate() {
        const rows = toJson(provider.select(query)) as Json[];
        return { result: mode === 'rows' ? { rows } : (rows[0] ?? null) };
      },
    },
  };
};
