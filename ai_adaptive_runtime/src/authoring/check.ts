import { parseDocument } from 'yaml';
import { SpecError } from '../errors.ts';
import { parseSpec } from '../spec/load.ts';

export interface CheckIssue {
  message: string;
  line?: number;
}

export interface CheckResult {
  valid: boolean;
  errors: CheckIssue[];
  application: string | null;
  version: string | null;
  operations: string[];
  /** Element-ID → Hash, wie in `Spec.hashes`; leer, wenn die Spezifikation ungültig ist. */
  hashes: Record<string, string>;
}

/** Prüft einen Spezifikationstext ohne KI; wirft nicht bei fachlichen Fehlern, sondern liefert sie einzeln. */
export function checkSpec(source: string): CheckResult {
  const invalid = (errors: CheckIssue[]): CheckResult => ({ valid: false, errors, application: null, version: null, operations: [], hashes: {} });
  const document = parseDocument(source);
  if (document.errors.length > 0) {
    return invalid(
      document.errors.map((error) => {
        const line = error.linePos?.[0].line;
        const message = error.message.split('\n')[0]!;
        return line === undefined ? { message } : { message, line };
      }),
    );
  }
  try {
    const spec = parseSpec(source);
    return { valid: true, errors: [], application: spec.application, version: spec.version, operations: Object.keys(spec.operations), hashes: spec.hashes };
  } catch (error) {
    if (!(error instanceof SpecError)) throw error;
    return invalid(error.details.map((message) => ({ message })));
  }
}
