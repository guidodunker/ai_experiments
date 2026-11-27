import { isTrusted, markerOf, stripMarker } from '../github/markers.ts'
import type { Comment, Issue } from '../github/types.ts'
import { requestOf, specOf } from '../issue.ts'

/** Markierter Block. Die Endmarke im Text wird entschärft, damit er den Block nicht schließt. */
export function fence(name: string, text: string): string {
  const safe = text.trim().replaceAll(`${name}>>>`, `${name}> > >`)
  return `<<<${name}\n${safe}\n${name}>>>`
}

/** Das Issue als Prompt: Anforderung, Spezifikation (falls vorhanden), Verlauf ohne fremde Kommentare. */
export function describeIssue(issue: Issue, comments: Comment[]): string {
  const parts = [fence('ANFORDERUNG', `# ${issue.title}\n\n${requestOf(issue.body)}`)]
  const spec = specOf(issue.body)
  if (spec !== undefined) parts.push(fence('SPEZIFIKATION', spec))
  const history = comments.filter(isTrusted).map((c) => {
    const marker = markerOf(c.body)
    const who = marker === undefined ? `Mensch (${c.login})` : `Fabrik (${marker.role}, ${marker.kind})`
    return `--- ${c.createdAt} ${who}\n${stripMarker(c.body)}`
  })
  if (history.length > 0) parts.push(fence('VERLAUF', history.join('\n\n')))
  return parts.join('\n\n')
}
