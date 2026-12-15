import type { EvalInput, Json } from '../../src/spi/types.ts';

interface Worklog {
  hours: number;
}

interface Budget {
  total_eur: number;
  rate_eur: number;
}

export function budgetentwicklung(input: EvalInput): Json {
  const worklogs = input.deps.worklogs as unknown as Worklog[];
  const budget = (input.deps.budget as unknown as Budget[])[0];
  if (!budget) throw new Error('Kein Budget hinterlegt');
  const stunden = worklogs.reduce((sum, worklog) => sum + worklog.hours, 0);
  const verbraucht_eur = stunden * budget.rate_eur;
  const anteil = Math.round((verbraucht_eur / budget.total_eur) * 1000) / 1000;
  const ampel = anteil < 0.8 ? 'gruen' : anteil < 1 ? 'gelb' : 'rot';
  return { stunden, verbraucht_eur, anteil, ampel };
}
