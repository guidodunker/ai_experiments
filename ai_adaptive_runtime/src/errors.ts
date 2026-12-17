export class SpecError extends Error {
  /** Einzelfehler; ohne Angabe nur die Meldung selbst. */
  readonly details: string[];

  constructor(message: string, details?: string[]) {
    super(message);
    this.name = 'SpecError';
    this.details = details ?? [message];
  }
}

export class ExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExecutionError';
  }
}

export class ExprError extends ExecutionError {
  constructor(message: string) {
    super(message);
    this.name = 'ExprError';
  }
}

export class Rejection extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`Fachlich abgelehnt: ${code}`);
    this.name = 'Rejection';
    this.code = code;
  }
}
