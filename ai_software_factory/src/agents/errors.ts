/** Turn- oder Budget-Grenze einer Sitzung erreicht. Der Tick kommentiert und versucht es beim nächsten Mal erneut. */
export class LimitError extends Error {
  readonly reason: string
  readonly costUsd: number
  readonly role: string

  constructor(reason: string, costUsd: number, role = '') {
    super(`Limit erreicht: ${reason}`)
    this.name = 'LimitError'
    this.reason = reason
    this.costUsd = costUsd
    this.role = role
  }
}

/** Die Sitzung lieferte kein gültiges Ergebnis. Nach dem Retry eskaliert der Tick. */
export class InvalidOutputError extends Error {
  readonly costUsd: number
  readonly role: string

  constructor(message: string, costUsd: number, role = '') {
    super(message)
    this.name = 'InvalidOutputError'
    this.costUsd = costUsd
    this.role = role
  }
}
