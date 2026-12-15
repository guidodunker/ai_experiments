import type { FakeFixture } from '../../src/llm/fake.ts';

interface Milestone {
  id: string;
  due: string;
}

interface Ticket {
  id: string;
  status: string;
  due: string;
  milestone_id: string;
}

interface Load {
  person: string;
  capacity_h_week: number;
  offene_stunden: number;
}

interface Risk {
  title: string;
  probability: string;
  impact: string;
}

function stufeFor(count: number): 'niedrig' | 'mittel' | 'hoch' {
  return count === 0 ? 'niedrig' : count === 1 ? 'mittel' : 'hoch';
}

// Bildet die Regeln der Prompts deterministisch nach, damit Tests und Nachweis reproduzierbar sind.
export const fixtures: Record<string, FakeFixture> = {
  terminrisiko(input) {
    const milestones = input.deps.milestones as unknown as Milestone[];
    const tickets = input.deps.tickets as unknown as Ticket[];
    const today = input.now.toISOString().slice(0, 10);
    const causes = new Map<string, string[]>();
    for (const milestone of milestones) {
      const late = tickets.filter(
        (ticket) => ticket.milestone_id === milestone.id && ticket.status !== 'erledigt' && (ticket.due > milestone.due || milestone.due < today),
      );
      if (late.length > 0) causes.set(milestone.id, late.map((ticket) => ticket.id));
    }
    const kritische = [...causes.keys()].sort();
    return {
      result: {
        stufe: stufeFor(kritische.length),
        kritische_meilensteine: kritische,
        begruendung: kritische.length === 0 ? 'Alle Meilensteine im Plan.' : `Kritisch: ${kritische.join(', ')}`,
      },
      refs: [...causes.values()].flat().sort().map((id) => ({ source: 'pm', table: 'tickets', id })),
    };
  },

  ressourcen(input) {
    const rows = (input.deps.prev as unknown as { rows: Load[] }).rows;
    const auslastung = rows.map((row) => ({ person: row.person, wochen: Math.round((row.offene_stunden / row.capacity_h_week) * 10) / 10 }));
    const personen = auslastung.filter((entry) => entry.wochen > 4).map((entry) => entry.person).sort();
    return { result: { stufe: stufeFor(personen.length), personen, auslastung } };
  },

  empfehlungen(input) {
    const gesamt = input.insights.gesamtrisiko as unknown as { stufe: string };
    const termin = input.insights.terminrisiko as unknown as { stufe: string; kritische_meilensteine: string[] };
    const ressourcen = input.insights.ressourcenengpaesse as unknown as { stufe: string; personen: string[] };
    const risks = input.deps.risks as unknown as Risk[];
    const prioritaet = gesamt.stufe === 'hoch' ? 'hoch' : 'mittel';
    const empfehlungen: { thema: string; prioritaet: string; text: string }[] = [];
    if (termin.stufe !== 'niedrig') {
      empfehlungen.push({ thema: 'termin', prioritaet, text: `Meilensteine ${termin.kritische_meilensteine.join(', ')} neu planen` });
    }
    if (ressourcen.stufe !== 'niedrig') {
      empfehlungen.push({ thema: 'ressourcen', prioritaet, text: `Entlastung für ${ressourcen.personen.join(', ')} schaffen` });
    }
    for (const risk of risks) {
      if (risk.impact === 'hoch' && risk.probability !== 'niedrig') {
        empfehlungen.push({ thema: 'risiko', prioritaet, text: `Maßnahme zu „${risk.title}" festlegen` });
      }
    }
    const themen = [...new Set(empfehlungen.map((entry) => entry.thema))].sort();
    return { result: { themen, empfehlungen } };
  },

  summary(input) {
    const gesamt = input.insights.gesamtrisiko as unknown as { stufe: string };
    const fortschritt = input.insights.fortschritt as unknown as { prozent: number };
    const empfehlungen = input.insights.empfehlungen as unknown as { themen: string[] };
    const ampel = gesamt.stufe === 'hoch' ? 'rot' : gesamt.stufe === 'mittel' ? 'gelb' : 'gruen';
    return {
      result: {
        ampel,
        text: `Fortschritt ${fortschritt.prozent} %, Gesamtrisiko ${gesamt.stufe}. Handlungsfelder: ${empfehlungen.themen.join(', ') || 'keine'}.`,
      },
    };
  },
};
