import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { fileURLToPath } from 'node:url'
import { ROLES, loadWorkflowConfig } from '../workflow/config.ts'
import { buildGraph, paramsOf, type NodeParams, type WorkflowGraph } from '../workflow/graph.ts'

type Env = Record<string, string | undefined>

const PAGE = fileURLToPath(new URL('./index.html', import.meta.url))
// Direkt aus node_modules der Fabrik: Die Seite lädt nichts aus dem Netz.
const MERMAID = fileURLToPath(new URL('../../node_modules/mermaid/dist/mermaid.min.js', import.meta.url))

export type WorkflowView = {
  graph: WorkflowGraph
  config: Record<string, NodeParams> | null
  errors: string[]
}

/** Liest workflow.yaml bei jedem Aufruf neu. */
export function workflowView(root: string, env: Env): WorkflowView {
  const result = loadWorkflowConfig(root, env)
  if (!result.ok) return { graph: buildGraph(null), config: null, errors: result.errors }
  const config = Object.fromEntries(ROLES.map((role) => [role, paramsOf(result.config[role])]))
  return { graph: buildGraph(result.config), config, errors: [] }
}

export function createUiServer(options: { root: string; env: Env }): Server {
  return createServer((request, response) => {
    const send = (status: number, type: string, body: string | Buffer) => {
      response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
      response.end(body)
    }
    // Schutz vor DNS-Rebinding: nur Aufrufe über die Loopback-Namen (Port egal).
    let hostname = ''
    try {
      hostname = new URL('http://' + (request.headers.host ?? '')).hostname
    } catch {
      // bleibt leer und wird abgewiesen
    }
    if (hostname !== '127.0.0.1' && hostname !== 'localhost') return send(403, 'text/plain; charset=utf-8', 'Falscher Host')
    const routes: Record<string, () => void> = {
      '/': () => send(200, 'text/html; charset=utf-8', readFileSync(PAGE)),
      '/api/workflow': () =>
        send(200, 'application/json; charset=utf-8', JSON.stringify(workflowView(options.root, options.env))),
      '/vendor/mermaid.js': () => send(200, 'text/javascript; charset=utf-8', readFileSync(MERMAID)),
    }
    const route = routes[new URL(request.url ?? '/', 'http://localhost').pathname]
    if (route === undefined) return send(404, 'text/plain; charset=utf-8', 'Nicht gefunden')
    if (request.method !== 'GET') return send(405, 'text/plain; charset=utf-8', 'Nur GET')
    try {
      route()
    } catch (error) {
      send(500, 'text/plain; charset=utf-8', String(error))
    }
  })
}
