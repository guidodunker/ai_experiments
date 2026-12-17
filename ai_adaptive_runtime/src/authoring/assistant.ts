import { z } from 'zod';
import { extractJson } from '../planner/answer.ts';
import type { Llm, LlmUsage } from '../planner/llm.ts';
import { buildChatRequest, type ChatCorrection, type ChatMessage } from './assistant-prompt.ts';
import { checkSpec, type CheckResult } from './check.ts';
import { InvalidRequestError } from './errors.ts';

export type { ChatMessage } from './assistant-prompt.ts';

const MAX_ATTEMPTS = 2;

const AnswerSchema = z.strictObject({ message: z.string().min(1), spec: z.string().nullable() });

export interface AssistantReply {
  message: string;
  proposal: { source: string; check: CheckResult } | null;
  usage: LlmUsage[];
}

type Parsed = { ok: true; message: string; spec: string | null } | { ok: false; json: boolean; error: string };

export class SpecAssistant {
  readonly #llm: Llm;

  constructor(llm: Llm) {
    this.#llm = llm;
  }

  async reply(messages: ChatMessage[], source: string): Promise<AssistantReply> {
    if (messages.at(-1)?.role !== 'user') throw new InvalidRequestError('Die letzte Nachricht muss vom Nutzer kommen');
    const current = checkSpec(source);
    const usage: LlmUsage[] = [];
    let correction: ChatCorrection | undefined;
    let invalidProposal: AssistantReply | undefined;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const response = await this.#llm.complete(buildChatRequest(messages, source, current, correction));
      usage.push(response.usage);
      const answer = parseAnswer(response.text);
      // Models tend to ask clarifying questions in plain prose despite the JSON instruction; asking again would only
      // double cost and latency. In the correction round prose stays a failure, so an earlier invalid proposal survives.
      if (!answer.ok && !answer.json && correction === undefined) return { message: response.text.trim(), proposal: null, usage };
      if (!answer.ok) {
        correction = { previous: response.text, errors: [answer.error] };
        continue;
      }
      if (answer.spec === null || answer.spec.trim() === source.trim()) return { message: answer.message, proposal: null, usage };
      const check = checkSpec(answer.spec);
      const reply: AssistantReply = { message: answer.message, proposal: { source: answer.spec, check }, usage };
      if (check.valid) return reply;
      invalidProposal = reply;
      correction = { previous: response.text, errors: check.errors.map((error) => error.message) };
    }
    if (invalidProposal) return { ...invalidProposal, usage };
    return { message: `Die Antwort der KI war nicht verwertbar: ${correction?.errors.join('; ') ?? ''}`, proposal: null, usage };
  }
}

function parseAnswer(text: string): Parsed {
  let data: unknown;
  try {
    data = JSON.parse(extractJson(text));
  } catch {
    return { ok: false, json: false, error: 'Antwort ist kein JSON' };
  }
  const parsed = AnswerSchema.safeParse(data);
  return parsed.success ? { ok: true, message: parsed.data.message, spec: parsed.data.spec } : { ok: false, json: true, error: z.prettifyError(parsed.error) };
}
