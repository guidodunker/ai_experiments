import type { MetricRecord, Outcome } from './store.ts';

export interface MetricSummary {
  /** Erkenntnisse, für die ein Evaluator lief. */
  evaluations: number;
  llmCalls: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  /** Summe der Einzeldauern; bei paralleler Auswertung größer als die Wanduhrzeit. */
  durationMs: number;
  byOutcome: Partial<Record<Outcome, number>>;
}

const EVALUATOR_RAN: readonly Outcome[] = ['evaluated', 'cutoff', 'failed', 'discarded'];

export function summarize(records: readonly MetricRecord[]): MetricSummary {
  const summary: MetricSummary = { evaluations: 0, llmCalls: 0, tokensIn: 0, tokensOut: 0, costUsd: 0, durationMs: 0, byOutcome: {} };
  for (const record of records) {
    if (EVALUATOR_RAN.includes(record.outcome)) summary.evaluations++;
    summary.llmCalls += record.llmCalls;
    summary.tokensIn += record.tokensIn;
    summary.tokensOut += record.tokensOut;
    summary.costUsd += record.costUsd;
    summary.durationMs += record.durationMs;
    summary.byOutcome[record.outcome] = (summary.byOutcome[record.outcome] ?? 0) + 1;
  }
  return summary;
}
