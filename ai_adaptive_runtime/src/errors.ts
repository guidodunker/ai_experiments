export class SpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpecError';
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
