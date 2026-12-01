import type { Comment } from './types.ts'

export const COMMENT_KINDS = [
  'spec',
  'questions',
  'review',
  'ready',
  'abort',
  'escalated',
  'recheck',
  'failed',
  'implemented',
  'changes',
  'merged',
  'deployed',
  'deploy-failed',
  'redeploy',
  'qs-passed',
  'qs-failed',
  'qs-retry',
  'unblocked',
] as const
export type CommentKind = (typeof COMMENT_KINDS)[number]
/** `base`: SHA von main zum Zeitpunkt des Kommentars, `none` bei leerem Produkt-Repo */
export type Marker = { kind: CommentKind; role: string; run: string; base?: string }

const PATTERN = /^<!-- factory:kind=([a-z-]+) role=([a-z-]+) run=([A-Za-z0-9-]+)(?: base=([0-9a-f]{7,40}|none))? -->/

/**
 * Die Fabrik kommentiert mit dem Token des Menschen; nur der Marker unterscheidet ihre
 * Kommentare von seinen. Markierungen kann jeder schreiben, daher zählen nur Kommentare
 * von Autoren mit Schreibrecht.
 */
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

export function isTrusted(comment: Comment): boolean {
  return TRUSTED.has(comment.association)
}

export function withMarker(marker: Marker, text: string): string {
  const base = marker.base === undefined ? '' : ` base=${marker.base}`
  return `<!-- factory:kind=${marker.kind} role=${marker.role} run=${marker.run}${base} -->\n${text.trim()}`
}

export function markerOf(body: string): Marker | undefined {
  const match = PATTERN.exec(body)
  if (match === null) return undefined
  const [, kind, role, run, base] = match
  if (kind === undefined || role === undefined || run === undefined) return undefined
  if (!(COMMENT_KINDS as readonly string[]).includes(kind)) return undefined
  const marker = { kind: kind as CommentKind, role, run }
  return base === undefined ? marker : { ...marker, base }
}

export function stripMarker(body: string): string {
  return body.replace(PATTERN, '').trim()
}

export function lastFactoryMarker(comments: Comment[]): Marker | undefined {
  for (let i = comments.length - 1; i >= 0; i--) {
    const comment = comments[i]
    if (comment === undefined || !isTrusted(comment)) continue
    const marker = markerOf(comment.body)
    if (marker !== undefined) return marker
  }
  return undefined
}

export function lastMarker(comments: Comment[], kind: CommentKind): Marker | undefined {
  for (let i = comments.length - 1; i >= 0; i--) {
    const comment = comments[i]
    if (comment === undefined || !isTrusted(comment)) continue
    const marker = markerOf(comment.body)
    if (marker?.kind === kind) return marker
  }
  return undefined
}

export function countFactoryComments(comments: Comment[], kind: CommentKind, role: string): number {
  return comments.filter((comment) => {
    const marker = isTrusted(comment) ? markerOf(comment.body) : undefined
    return marker?.kind === kind && marker.role === role
  }).length
}
