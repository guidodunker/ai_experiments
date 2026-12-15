import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { STATUSES, nextStatuses } from '../src/lifecycle.ts'
import { loadWorkflowConfig } from '../src/workflow/config.ts'
import { PREVIEW_LINES, buildGraph } from '../src/workflow/graph.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function config() {
  const result = loadWorkflowConfig(ROOT, {})
  assert.ok(result.ok)
  return result.config
}

test('jeder Status ist genau ein Knoten, jeder Übergang genau eine Kante', () => {
  const graph = buildGraph(config())
  assert.deepEqual(graph.nodes.map((n) => n.id), [...STATUSES])
  const expected = STATUSES.flatMap((from) => nextStatuses(from).map((to) => `${from}>${to}`))
  assert.deepEqual(graph.edges.map((e) => `${e.from}>${e.to}`), expected)
})

test('Knotentypen', () => {
  const kind = Object.fromEntries(buildGraph(null).nodes.map((n) => [n.id, n.kind]))
  assert.equal(kind.neu, 'agent')
  assert.equal(kind.qs, 'agent')
  assert.equal(kind['wartet-auf-antwort'], 'mensch')
  assert.equal(kind.merged, 'system')
  assert.equal(kind.deployed, 'system')
  assert.equal(kind['qs-blockiert'], 'system')
  assert.equal(kind.erledigt, 'ende')
  assert.equal(kind.eskaliert, 'ende')
})

test('Agent-Knoten tragen die Parameter ihrer Rolle, ohne den vollen Prompt', () => {
  const qs = buildGraph(config()).nodes.find((n) => n.id === 'qs')
  assert.equal(qs?.role, 'qs')
  assert.equal(qs?.params?.maxRounds, 3)
  assert.equal(qs?.params?.maxTurns, 80)
  assert.equal(qs?.params?.promptPath, 'src/agents/prompts/qs.md')
  assert.ok((qs?.params?.promptPreview.split('\n').length ?? 99) <= PREVIEW_LINES)
  assert.equal('instructions' in (qs?.params ?? {}), false)
  for (const node of buildGraph(config()).nodes) assert.equal(node.params !== undefined, node.kind === 'agent', node.id)
})

test('ohne Konfiguration: Rolle ja, Parameter nein', () => {
  const neu = buildGraph(null).nodes.find((n) => n.id === 'neu')
  assert.equal(neu?.role, 'refiner')
  assert.equal(neu?.params, undefined)
})

test('Schleifen- und Eskalationskanten', () => {
  const edge = (from: string, to: string) => buildGraph(null).edges.find((e) => e.from === from && e.to === to)
  assert.deepEqual(edge('code-review', 'implementierung'), { from: 'code-review', to: 'implementierung', loop: true, escalation: false })
  assert.equal(edge('implementierung', 'code-review')?.loop, false)
  assert.equal(edge('wartet-auf-antwort', 'refinement')?.loop, true)
  assert.deepEqual(edge('qs', 'eskaliert'), { from: 'qs', to: 'eskaliert', loop: false, escalation: true })
})
