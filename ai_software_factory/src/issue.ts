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

export function renderSpec(description: string, acceptanceCriteria: string[]): string {
  return ['### Beschreibung', description.trim(), '', '### Akzeptanzkriterien', numbered(acceptanceCriteria)].join('\n')
}
