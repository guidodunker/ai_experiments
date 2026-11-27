import type { Comment } from './types.ts'

export const COMMENT_KINDS = ['spec', 'questions', 'review', 'ready', 'abort', 'escalated'] as const
export type CommentKind = (typeof COMMENT_KINDS)[number]
export type Marker = { kind: CommentKind; role: string; run: string }

const PATTERN = /^<!-- factory:kind=([a-z]+) role=([a-z-]+) run=([A-Za-z0-9-]+) -->/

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
  return `<!-- factory:kind=${marker.kind} role=${marker.role} run=${marker.run} -->\n${text.trim()}`
}

export function markerOf(body: string): Marker | undefined {
  const match = PATTERN.exec(body)
  if (match === null) return undefined
  const [, kind, role, run] = match
  if (kind === undefined || role === undefined || run === undefined) return undefined
  if (!(COMMENT_KINDS as readonly string[]).includes(kind)) return undefined
  return { kind: kind as CommentKind, role, run }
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

export function countFactoryComments(comments: Comment[], kind: CommentKind, role: string): number {
  return comments.filter((comment) => {
    const marker = isTrusted(comment) ? markerOf(comment.body) : undefined
    return marker?.kind === kind && marker.role === role
  }).length
}
