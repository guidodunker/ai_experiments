import type { Role } from '../agents/role.ts'
import { STATUSES, nextStatuses, type Status } from '../lifecycle.ts'
import type { RoleConfig, WorkflowConfig } from './config.ts'
import { STATUS_ROLE } from './status-role.ts'

export type NodeKind = 'agent' | 'mensch' | 'system' | 'ende'

export type NodeParams = Omit<RoleConfig, 'instructions'> & { maxRounds?: number; promptPreview: string }

export type GraphNode = { id: Status; kind: NodeKind; role?: Role; params?: NodeParams }

export type GraphEdge = { from: Status; to: Status; loop: boolean; escalation: boolean }

export type WorkflowGraph = { nodes: GraphNode[]; edges: GraphEdge[] }

export const PREVIEW_LINES = 20

const OTHER_KINDS: Partial<Record<Status, NodeKind>> = {
  'wartet-auf-antwort': 'mensch',
  merged: 'system',
  deployed: 'system',
  'qs-blockiert': 'system',
  erledigt: 'ende',
  eskaliert: 'ende',
}

export function paramsOf(config: RoleConfig & { maxRounds?: number }): NodeParams {
  const { instructions, ...rest } = config
  return { ...rest, promptPreview: instructions.split(/\r?\n/).slice(0, PREVIEW_LINES).join('\n') }
}

/** `config: null`, wenn workflow.yaml ungültig ist: Struktur ohne Parameter. */
export function buildGraph(config: WorkflowConfig | null): WorkflowGraph {
  const nodes = STATUSES.map((id): GraphNode => {
    const role = STATUS_ROLE[id]
    if (role === undefined) return { id, kind: OTHER_KINDS[id] ?? 'system' }
    return config === null ? { id, kind: 'agent', role } : { id, kind: 'agent', role, params: paramsOf(config[role]) }
  })
  const position = (status: Status) => STATUSES.indexOf(status)
  const edges = STATUSES.flatMap((from) =>
    nextStatuses(from).map((to) => ({
      from,
      to,
      // Zurück in einen früheren Status. eskaliert steht zuletzt, ist also nie eine Schleife.
      loop: position(to) < position(from),
      escalation: to === 'eskaliert',
    })),
  )
  return { nodes, edges }
}
