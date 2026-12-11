import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { z } from 'zod';
import { toJson } from '../core/fingerprint.ts';
import { EvaluationError, type EvalInput, type EvalOutput, type EvaluatorFactory, type Usage } from '../spi/types.ts';

const envelopeSchema = z.object({
  result: z.unknown(),
  text: z.string().optional(),
  rationale: z.string().optional(),
  refs: z.array(z.object({ source: z.string(), table: z.string(), id: z.union([z.string(), z.number()]) })).optional(),
});

type Answer = Omit<EvalOutput, 'usage'>;

export function renderPrompt(template: string, input: EvalInput): string {
  return template.replace(/\{\{\s*([a-z]+)(?:\.([\w-]+))?\s*\}\}/g, (match: string, scope: string, name: string | undefined) => {
    if (scope === 'now' && name === undefined) return input.now.toISOString();
    const values = scope === 'deps' ? input.deps : scope === 'insights' ? input.insights : undefined;
    if (!values || name === undefined || !(name in values)) throw new Error(`Platzhalter ${match.replace(/\s+/g, '')} unbekannt`);
    return JSON.stringify(values[name], null, 2);
  });
}

function answerInstruction(jsonSchema: unknown): string {
  return [
    'Antworte ausschließlich mit einem JSON-Objekt, ohne Text davor oder danach:',
    '{"result": <Ergebnis gemäß Schema>, "text": "<optionale Kurzfassung>", "rationale": "<Begründung>", "refs": [{"source": "<Quelle>", "table": "<Tabelle>", "id": "<ID>"}]}',
    '"refs" nennt die Datenobjekte, auf die sich das Ergebnis stützt.',
    'Schema von "result":',
    JSON.stringify(jsonSchema, null, 2),
  ].join('\n');
}

function parseAnswer(text: string, schema: z.ZodType): { ok: true; answer: Answer } | { ok: false; error: string } {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return { ok: false, error: 'kein JSON-Objekt gefunden' };
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    return { ok: false, error: `kein gültiges JSON: ${(error as Error).message}` };
  }
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) return { ok: false, error: z.prettifyError(envelope.error) };
  const result = schema.safeParse(envelope.data.result);
  if (!result.success) return { ok: false, error: z.prettifyError(result.error) };
  return {
    ok: true,
    answer: { result: toJson(result.data), text: envelope.data.text, rationale: envelope.data.rationale, refs: envelope.data.refs },
  };
}

export const llmEvaluator: EvaluatorFactory = (spec, context) => {
  const promptFile = resolve(context.viewDir, String(spec.prompt));
  const template = readFileSync(promptFile, 'utf8');
  const promptId = basename(promptFile, '.md');
  const schemaName = String(spec.schema);
  const schema = context.modules.schemas?.[schemaName];
  if (!(schema instanceof z.ZodType)) throw new Error(`Schema ${schemaName} nicht im schemas-Modul`);
  const providerName = typeof spec.provider === 'string' ? spec.provider : context.defaultLlm;
  const provider = context.llm[providerName];
  if (!provider) throw new Error(`LLM-Anbieter ${providerName} nicht konfiguriert`);
  const model = typeof spec.model === 'string' ? spec.model : undefined;
  const jsonSchema = toJson(z.toJSONSchema(schema));
  return {
    material: { template, schema: jsonSchema, provider: providerName, model: model ?? null },
    evaluator: {
      async evaluate(input) {
        const base = `${renderPrompt(template, input)}\n\n${answerInstruction(jsonSchema)}`;
        const usage: Usage[] = [];
        let prompt = base;
        for (let attempt = 1; ; attempt++) {
          const response = await provider.complete({ promptId, prompt, model, input });
          usage.push(response.usage);
          const parsed = parseAnswer(response.text, schema);
          if (parsed.ok) return { ...parsed.answer, usage };
          if (attempt === 2) throw new EvaluationError(`Antwort verletzt Schema ${schemaName}: ${parsed.error}`, usage);
          prompt = `${base}\n\nDeine letzte Antwort war ungültig: ${parsed.error}\nAntworte erneut, nur mit gültigem JSON.`;
        }
      },
    },
  };
};
