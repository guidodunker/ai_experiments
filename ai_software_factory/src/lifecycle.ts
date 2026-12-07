export const STATUSES = [
  'neu',
  'refinement',
  'refinement-review',
  'wartet-auf-antwort',
  'ready-for-dev',
  'implementierung',
  'code-review',
  'merged',
  'deployed',
  'qs',
  'qs-blockiert',
  'erledigt',
  'eskaliert',
] as const

export type Status = (typeof STATUSES)[number]

/** Folgestatus je Status. `eskaliert` ist von jedem Status erreichbar, in dem ein Agent arbeitet. */
const NEXT: Record<Status, readonly Status[]> = {
  neu: ['refinement-review', 'wartet-auf-antwort', 'eskaliert'],
  refinement: ['refinement-review', 'wartet-auf-antwort', 'eskaliert'],
  'refinement-review': ['ready-for-dev', 'refinement', 'wartet-auf-antwort', 'eskaliert'],
  'wartet-auf-antwort': ['refinement'],
  'ready-for-dev': ['refinement-review', 'code-review', 'implementierung', 'eskaliert'],
  implementierung: ['code-review', 'eskaliert'],
  'code-review': ['merged', 'implementierung', 'eskaliert'],
  merged: ['deployed', 'implementierung', 'eskaliert'],
  deployed: ['qs', 'merged'],
  qs: ['erledigt', 'qs-blockiert', 'merged', 'eskaliert'],
  'qs-blockiert': ['qs'],
  erledigt: [],
  eskaliert: [],
}

const PREFIX = 'status:'

export function isStatus(value: string): value is Status {
  return (STATUSES as readonly string[]).includes(value)
}

export function nextStatuses(status: Status): readonly Status[] {
  return NEXT[status]
}

/** Ohne Status-Label gilt ein Issue als `neu`. Unbekannte oder mehrere Status-Labels: undefined. */
export function statusOf(labels: string[]): Status | undefined {
  const values = labels.filter((label) => label.startsWith(PREFIX)).map((label) => label.slice(PREFIX.length))
  if (values.length === 0) return 'neu'
  const [only] = values
  return values.length === 1 && only !== undefined && isStatus(only) ? only : undefined
}

export function statusLabel(status: Status): string {
  return `${PREFIX}${status}`
}

export function withStatus(labels: string[], status: Status): string[] {
  return [...labels.filter((label) => !label.startsWith(PREFIX)), statusLabel(status)]
}

/** Wirft bei einem Übergang, den die Tabelle nicht kennt: Das ist ein Programmfehler. */
export function assertTransition(from: Status, to: Status): void {
  if (from === to) return
  if (!NEXT[from].includes(to)) throw new Error(`Übergang ${from} → ${to} ist nicht erlaubt.`)
}
