import { z } from 'zod';

const stufe = z.enum(['niedrig', 'mittel', 'hoch']);
const thema = z.enum(['termin', 'ressourcen', 'budget', 'risiko']);

export const terminrisiko = z.object({
  stufe,
  kritische_meilensteine: z.array(z.string()),
  begruendung: z.string(),
});

export const ressourcen = z.object({
  stufe,
  personen: z.array(z.string()),
  auslastung: z.array(z.object({ person: z.string(), wochen: z.number() })),
});

export const empfehlungen = z.object({
  themen: z.array(thema),
  empfehlungen: z.array(z.object({ thema, prioritaet: stufe, text: z.string() })),
});

export const summary = z.object({
  ampel: z.enum(['gruen', 'gelb', 'rot']),
  text: z.string(),
});
