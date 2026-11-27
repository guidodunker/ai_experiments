import type { RunSession, SessionRequest } from '../../src/agents/types.ts'

/** Liefert die vorbereiteten Ausgaben der Reihe nach; ein Error wird geworfen. Jeder Aufruf kostet 0,1 $. */
export function fakeSession(outputs: unknown[]) {
  const requests: SessionRequest[] = []
  const session: RunSession = async (request) => {
    requests.push(request)
    if (outputs.length === 0) throw new Error('keine Ausgabe vorbereitet')
    const next = outputs.shift()
    if (next instanceof Error) throw next
    return { output: next, costUsd: 0.1 }
  }
  return { session, requests }
}
