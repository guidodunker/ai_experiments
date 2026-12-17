import type { LlmRequest } from '../planner/llm.ts';
import type { CheckResult } from './check.ts';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatCorrection {
  previous: string;
  errors: string[];
}

export const LIBRARY_EXAMPLE = `application: Library
version: "1"

entities:
  Book:
    title: String
    available: Boolean
  Member:
    name: String
    blocked: Boolean
  Loan:
    book: ref Book
    member: ref Member
    status: enum [OPEN, RETURNED]

rules:
  Ausleihgrenze:
    appliesTo: [Loan]
    text: Ein Mitglied darf höchstens 3 offene Ausleihen haben.

operations:
  LendBook:
    input:
      bookId: UUID
      memberId: UUID
    require:
      - The book exists and is available.
      - The member exists and is not blocked.
      - The member stays within rule Ausleihgrenze.
    effect:
      - Create an open loan for the book and the member.
      - Mark the book as not available.
    emits: [BookLent]
    returns: "{ loanId }"
  ReturnBook:
    input:
      loanId: UUID
    require:
      - The loan exists and is open.
    effect:
      - Set the loan status to RETURNED.
      - Mark the book as available.
    returns: "{ loanId, status }"

invariants:
  max-open-loans: "all(Member, m => count(Loan, l => l.member == m.id and l.status == 'OPEN') <= 3)"

policies:
  LendBook: { roles: [LIBRARIAN] }
  ReturnBook: { roles: [LIBRARIAN] }

search:
  Book: [title]

scenarios:
  LendAvailableBook:
    given:
      Book: [{ id: b1, title: Momo, available: true }]
      Member: [{ id: m1, name: Lea, blocked: false }]
    when: { operation: LendBook, as: LIBRARIAN, input: { bookId: b1, memberId: m1 } }
    then:
      expect:
        - "Book['b1'].available == false"
        - "count(Loan, l => l.status == 'OPEN') == 1"
  LendToBlockedMember:
    given:
      Book: [{ id: b1, title: Momo, available: true }]
      Member: [{ id: m1, name: Lea, blocked: true }]
    when: { operation: LendBook, as: LIBRARIAN, input: { bookId: b1, memberId: m1 } }
    then: { rejected: true, unchanged: true }
  ReturnOpenLoan:
    given:
      Book: [{ id: b1, title: Momo, available: false }]
      Member: [{ id: m1, name: Lea, blocked: false }]
      Loan: [{ id: l1, book: b1, member: m1, status: OPEN }]
    when: { operation: ReturnBook, as: LIBRARIAN, input: { loanId: l1 } }
    then:
      expect:
        - "Book['b1'].available == true"
        - "Loan['l1'].status == 'RETURNED'"
  ReturnTwice:
    given:
      Book: [{ id: b1, title: Momo, available: true }]
      Member: [{ id: m1, name: Lea, blocked: false }]
      Loan: [{ id: l1, book: b1, member: m1, status: RETURNED }]
    when: { operation: ReturnBook, as: LIBRARIAN, input: { loanId: l1 } }
    then: { rejected: true, unchanged: true }
`;

const SYSTEM = `Du hilfst, Spezifikationen für die Adaptive KI-Runtime (AKR) zu schreiben und zu ändern. Die Runtime führt eine Fachanwendung direkt aus ihrer Spezifikation aus: Eine KI erzeugt je Operation einen Ausführungsplan, die Runtime prüft ihn gegen die Szenarien und setzt Eingabeschema, Policies und Invarianten selbst durch.

Antworte ausschließlich mit JSON der Form {"message": "<Antwort an den Nutzer>", "spec": "<vollständige Spezifikation als YAML>"}.
- "spec" enthält immer die vollständige neue Fassung, nie einen Ausschnitt.
- Ändert deine Antwort nichts (Frage, Rückfrage, Erklärung), ist "spec" null.
- "message" erklärt kurz, was du geändert hast und warum, oder stellt die Rückfrage.
- Auch Rückfragen und Erklärungen stehen in diesem JSON, nie als freier Text.

Format der Spezifikation (YAML):
- application: Name in PascalCase. version: Text in Anführungszeichen.
- entities: Name in PascalCase, darunter Felder in camelCase mit Typ. Das Feld id ist implizit und wird nicht deklariert. embedded: true markiert eine Entität, die nur als Liste in einer anderen gespeichert wird.
  Typen: String, Integer, Boolean, UUID, Decimal(n), enum [A, B], ref <Entität> (nicht auf eingebettete Entitäten), <Entität>[] (nur für eingebettete Entitäten); Suffix ? für optionale Felder.
- rules: Name in PascalCase mit appliesTo: [Entitäten] und text in natürlicher Sprache. Regeln beschreiben fachliche Berechnungen und Entscheidungen.
- operations: Name in PascalCase mit
  input: Feld: Typ, oder eine Liste von Objekten als [{ feld: Typ }]
  require: Vorbedingungen in natürlicher Sprache
  effect: Wirkungen in natürlicher Sprache, mindestens eine; Regeln werden namentlich genannt ("according to rule Name")
  emits: Eventnamen (optional), returns: Beschreibung des Ergebnisses (optional)
- invariants: Name in kebab-case, Wert ist ein Ausdruck, der nach jeder Änderung gelten muss.
- policies: für jede Operation genau ein Eintrag { roles: [ROLLE] }; fehlt er, lehnt die Runtime die Spezifikation ab.
- scenarios: Name in PascalCase mit
  given: Entität mit einer Liste von Datensätzen, jeder mit id
  when: { operation, as: ROLLE, input: { ... } }
  then: für Ablehnungen { rejected: true, unchanged: true }, optional error: FEHLERCODE; sonst { expect: [Ausdrücke] }. Das Ergebnis der Operation steht im Ausdruck unter result.
- search (optional): Entität mit einer Liste ihrer String-Felder, die eine Textsuche über einen Index durchsucht, z. B. Book: [title, text]. Die Suche findet Teilzeichenketten ohne Beachtung von Groß- und Kleinschreibung in einem der Felder. Sucht eine Operation Text in vielen Datensätzen, die Felder hier eintragen.

Ausdruckssprache (Invarianten und expect):
- Literale 12, 4.5, 'Text', true, false, null, Listen [a, b], Objekte { feld: ausdruck }
- Ein Entitätsname steht für die Liste aller Entitäten dieses Typs, Entitaet['id'] für eine einzelne.
- a.feld, + - * /, == != < <= > >=, and, or, not, if b then x else y
- sum(liste, x => ...), count(liste), count(liste, x => ...), all(liste, x => ...), any(liste, x => ...), round(zahl, stellen)
- lower(text), upper(text), trim(text), length(text), contains(text, teil), startsWith(text, anfang), endsWith(text, ende); null statt Text ist ein Fehler, optionale Felder also vorher mit != null prüfen
- == vergleicht Zahlen mit einer Toleranz von 1e-9.
- In YAML stehen Ausdrücke in doppelten Anführungszeichen, Zeichenketten darin in einfachen.

Arbeitsregeln:
- Jede neue Operation bekommt eine Policy, mindestens ein Szenario für den Erfolg und eines für eine Ablehnung.
- Rechnet eine Regel, prüft ein Szenario das Ergebnis mit konkreten Zahlen, auch an Grenzwerten.
- Bestehende Felder nicht entfernen und ihren Typ nicht ändern; einem enum neue Werte anzuhängen ist erlaubt. Neue Felder bestehender Entitäten optional anlegen. Sonst lehnt die Runtime die neue Version ab, weil sie keine Daten migriert.
- version nur ändern, wenn der Nutzer es verlangt.
- Ist ein Wunsch unklar, frage zurück, statt zu raten.

Beispiel einer vollständigen Spezifikation:
${LIBRARY_EXAMPLE}`;

export function buildChatRequest(messages: ChatMessage[], source: string, check: CheckResult, correction?: ChatCorrection): LlmRequest {
  const history = messages.slice(0, -1);
  const last = messages.at(-1)!;
  const empty = source.trim() === '';
  const sections = [
    `## Aktuelle Spezifikation\n${empty ? '(leer, neue Spezifikation)' : `\`\`\`yaml\n${source.trimEnd()}\n\`\`\``}`,
    `## Prüfergebnis\n${empty ? '–' : describeCheck(check)}`,
  ];
  if (history.length > 0) {
    sections.push(`## Bisheriger Verlauf\n${history.map((message) => `${message.role === 'user' ? 'Nutzer' : 'Assistent'}: ${message.content}`).join('\n\n')}`);
  }
  sections.push(`## Neue Nachricht\n${last.content}`);
  if (correction) {
    sections.push(
      `## Korrektur\nDeine vorherige Antwort war nicht verwendbar.\n\nVorherige Antwort:\n${correction.previous}\n\nFehler:\n- ${correction.errors.join('\n- ')}`,
    );
  }
  return { purpose: 'chat', system: SYSTEM, prompt: sections.join('\n\n') };
}

function describeCheck(check: CheckResult): string {
  if (check.valid) return 'gültig';
  return `ungültig:\n- ${check.errors.map((error) => (error.line === undefined ? error.message : `Zeile ${error.line}: ${error.message}`)).join('\n- ')}`;
}
