import { stringify } from 'yaml';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { Spec } from '../spec/types.ts';
import type { LlmRequest } from './llm.ts';

const SYSTEM = [
  'Du bist der Planer einer Laufzeitumgebung, die Fachanwendungen direkt aus ihrer Spezifikation ausführt.',
  'Erzeuge für die genannte Operation einen Ausführungsplan und antworte ausschließlich mit JSON der Form',
  '{"plan": {"operation": "<Name>", "implements": ["rule:<Name>"], "steps": [ ... ]}}.',
  'Ist die Spezifikation für diese Operation mehrdeutig, widersprüchlich oder unvollständig, erzeuge keinen Plan, sondern antworte mit',
  '{"issue": {"type": "AMBIGUOUS_SPECIFICATION" | "CONTRADICTORY_SPECIFICATION" | "INCOMPLETE_SPECIFICATION", "reason": "<Begründung>"}}.',
  'Regeln für den Plan:',
  '- Jeder Schritt ist ein Objekt mit genau einem Schlüssel, dem Namen einer Capability aus dem Katalog.',
  '- Der Plan ist parametrisiert: Eingabewerte nur über input.<feld>, nie als konkrete Werte.',
  '- Jede REQUIRE-Bedingung wird vor den Änderungen mit assert geprüft; Fehlercodes in GROSSBUCHSTABEN_MIT_UNTERSTRICH.',
  '- Jede Regel, die der Plan umsetzt, steht in implements als rule:<Name>.',
  '- IDs neuer Entitäten vergibt die Runtime; ref-Felder speichern die ID der referenzierten Entität.',
  '- Eingebettete Entitäten (embedded: true) werden als Liste von Objekten im Feld der Besitzer-Entität geschrieben.',
  '- Das Ergebnis der Operation setzt ein return-Schritt in der unter "returns" beschriebenen Form.',
  '- Ausdrücke sind Zeichenketten in der unten beschriebenen Ausdruckssprache.',
].join('\n');

const EXPRESSIONS = [
  "- Literale: 12, 4.5, 'Text', true, false, null, Listen [a, b], Objekte { feld: ausdruck }",
  '- Namen: input (Eingabe der Operation), mit load, query, let, create oder foreach gebundene Namen, Entitätsnamen (Liste aller Entitäten dieses Typs)',
  "- Zugriff: a.feld, Entitaet['id'], liste[0]; Feldzugriff auf null ist ein Fehler",
  '- Operatoren: + - * / == != < <= > >= and or not, if b then x else y',
  '- Funktionen: sum(liste, x => ...), count(liste), count(liste, x => ...), all(liste, x => ...), any(liste, x => ...), round(zahl, stellen)',
  '- Zeichenketten: lower(text), upper(text), trim(text), length(text), contains(text, teil), startsWith(text, anfang), endsWith(text, ende); null statt Text ist ein Fehler, optionale Felder also vorher mit != null prüfen (and und or werten kurzgeschlossen aus)',
  "- Zeichenketten-Konstanten in einfachen Anführungszeichen, z. B. \"'DONE'\"",
].join('\n');

export interface Correction {
  previous: string;
  errors: string[];
}

export function buildPlanningRequest(spec: Spec, operationName: string, registry: CapabilityRegistry, correction?: Correction): LlmRequest {
  const operation = spec.raw.operations[operationName];
  if (!operation) throw new Error(`Operation ${operationName} unbekannt`);
  const catalog = registry
    .list()
    .map((capability) => `- ${capability.name}: ${capability.description}\n  Beispiel: ${JSON.stringify(capability.example)}`)
    .join('\n');
  const sections = [
    `# Anwendung ${spec.application}, Spezifikation ${spec.version}`,
    `## Operation ${operationName}\n${stringify(operation)}`,
    `## Entitäten (id ist implizit)\n${stringify(spec.raw.entities)}`,
    `## Regeln\n${Object.keys(spec.raw.rules).length === 0 ? 'keine' : stringify(spec.raw.rules)}`,
    `## Invarianten (prüft die Runtime vor jedem Commit)\n${Object.keys(spec.raw.invariants).length === 0 ? 'keine' : stringify(spec.raw.invariants)}`,
    `## Durchsuchbare Felder (Capability search)\n${Object.keys(spec.search).length === 0 ? 'keine' : stringify(spec.search)}`,
    `## Capabilities\n${catalog}`,
    `## Ausdruckssprache\n${EXPRESSIONS}`,
  ];
  if (correction) {
    sections.push(
      `## Korrektur\nDie vorherige Antwort wurde abgelehnt.\n\nVorherige Antwort:\n${correction.previous}\n\nFehler:\n- ${correction.errors.join('\n- ')}`,
    );
  }
  return { purpose: `plan:${operationName}`, variant: spec.version, system: SYSTEM, prompt: sections.join('\n\n') };
}
