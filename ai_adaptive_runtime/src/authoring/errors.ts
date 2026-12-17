export class InvalidRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRequestError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends Error {
  /** Hash des Inhalts auf der Platte; `null`, wenn die Datei nicht existiert. */
  readonly currentHash: string | null;

  constructor(message: string, currentHash: string | null) {
    super(message);
    this.name = 'ConflictError';
    this.currentHash = currentHash;
  }
}
