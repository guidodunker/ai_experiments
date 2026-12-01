import { numbered } from './text.ts'

/** Unter dieser Überschrift steht die Spezifikation der Fabrik; der Text darüber gehört dem Menschen. */
export const SPEC_HEADING = '## Spezifikation (Fabrik)'

export function requestOf(body: string): string {
  const at = body.indexOf(SPEC_HEADING)
  return (at === -1 ? body : body.slice(0, at)).trim()
}

export function specOf(body: string): string | undefined {
  const at = body.indexOf(SPEC_HEADING)
  if (at === -1) return undefined
  const spec = body.slice(at + SPEC_HEADING.length).trim()
  return spec === '' ? undefined : spec
}

export function withSpec(body: string, spec: string): string {
  return `${requestOf(body)}\n\n${SPEC_HEADING}\n\n${spec.trim()}\n`
}

/** Label der Bug-Issues, die die QS anlegt */
export const BUG_LABEL = 'typ:bug'

const BLOCKS = /^blockiert #(\d+)\s*$/m
const BASIS = /^Basis: `(factory\/[\w./-]+)`\s*$/m

/** Ticket, dessen QS dieses Bug-Issue blockiert. Nur im Text vor der Spezifikation. */
export function blockedIssueOf(body: string): number | undefined {
  const match = BLOCKS.exec(requestOf(body))
  return match?.[1] === undefined ? undefined : Number(match[1])
}

/** Branch mit dem fehlschlagenden E2E-Test, auf dem der Bugfix beginnt */
export function basisOf(body: string): string | undefined {
  return BASIS.exec(requestOf(body))?.[1]
}

export function renderSpec(description: string, acceptanceCriteria: string[]): string {
  return ['### Beschreibung', description.trim(), '', '### Akzeptanzkriterien', numbered(acceptanceCriteria)].join('\n')
}
