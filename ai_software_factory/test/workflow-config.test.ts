import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'
import { loadWorkflowConfig, parseWorkflowConfig, type WorkflowConfig } from '../src/workflow/config.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

// Testdaten werden frei verändert, auch ungültig
type Mutable = Record<string, any>

function file(change: (f: Mutable) => void = () => {}): string {
  const f = parse(readFileSync(join(ROOT, 'workflow.yaml'), 'utf8')) as Mutable
  change(f)
  return stringify(f)
}

function configOf(text: string, env: Record<string, string> = {}): WorkflowConfig {
  const result = parseWorkflowConfig(text, ROOT, env)
  assert.ok(result.ok, result.ok ? '' : result.errors.join('\n'))
  return result.config
}

function errorsOf(text: string, env: Record<string, string> = {}): string {
  const result = parseWorkflowConfig(text, ROOT, env)
  assert.ok(!result.ok, 'Fehler erwartet')
  return result.errors.join('\n')
}

test('mitgelieferte workflow.yaml: genau die bisherigen Werte', () => {
  const result = loadWorkflowConfig(ROOT, {})
  assert.ok(result.ok, result.ok ? '' : result.errors.join('\n'))
  const c = result.config
  const limits = (r: keyof WorkflowConfig) => [c[r].maxTurns, c[r].maxBudgetUsd]
  assert.deepEqual(limits('refiner'), [30, 1])
  assert.deepEqual(limits('refinement-reviewer'), [20, 1])
  assert.deepEqual(limits('implementer'), [100, 3])
  assert.deepEqual(limits('code-reviewer'), [30, 1])
  assert.deepEqual(limits('qs'), [80, 3])
  assert.equal('maxRounds' in c.refiner, false)
  for (const r of ['refinement-reviewer', 'implementer', 'code-reviewer', 'qs'] as const) assert.equal(c[r].maxRounds, 3)
  assert.equal(c.qs.model, 'anthropic/claude-opus-5')
  assert.equal(c.qs.backend, 'openrouter')
  assert.equal(c.qs.modelSource, 'defaults')
  assert.equal(c.refiner.promptPath, 'src/agents/prompts/refiner.md')
  assert.match(c.refiner.instructions, /Refiner/)
  assert.match(c['refinement-reviewer'].instructions, /Refinement-Reviewer/)
  assert.match(c.implementer.instructions, /Implementierer/)
})

test('FACTORY_MODEL überschreibt defaults, nicht die Rolle', () => {
  const c = configOf(
    file((f) => {
      f.roles.qs.model = 'anthropic/claude-haiku-5-5'
    }),
    { FACTORY_MODEL: 'anthropic/claude-sonnet-5-5' },
  )
  assert.equal(c.refiner.model, 'anthropic/claude-sonnet-5-5')
  assert.equal(c.refiner.modelSource, 'env')
  assert.equal(c.qs.model, 'anthropic/claude-haiku-5-5')
  assert.equal(c.qs.modelSource, 'role')
})

test('FACTORY_BACKEND anders als defaults.backend: Default-Modell des Backends', () => {
  const c = configOf(file(), { FACTORY_BACKEND: 'claude-login' })
  assert.equal(c.refiner.backend, 'claude-login')
  assert.equal(c.refiner.model, 'claude-opus-5')
  assert.equal(c.refiner.modelSource, 'backend')
})

test('Rolle mit anderem Backend ohne Modell: Default-Modell des Backends', () => {
  const c = configOf(
    file((f) => {
      f.roles['code-reviewer'].backend = 'claude-login'
    }),
  )
  assert.equal(c['code-reviewer'].model, 'claude-opus-5')
  assert.equal(c['code-reviewer'].modelSource, 'backend')
  assert.equal(c.qs.model, 'anthropic/claude-opus-5')
})

test('FACTORY_MODEL gilt nicht für Rollen mit anderem Backend', () => {
  const c = configOf(
    file((f) => {
      f.roles.qs.backend = 'claude-login'
    }),
    { FACTORY_MODEL: 'anthropic/claude-sonnet-5-5' },
  )
  assert.equal(c.qs.model, 'claude-opus-5')
  assert.equal(c.refiner.model, 'anthropic/claude-sonnet-5-5')
})

test('unbekanntes FACTORY_BACKEND', () => {
  assert.match(errorsOf(file(), { FACTORY_BACKEND: 'bedrock' }), /FACTORY_BACKEND=bedrock ist unbekannt/)
})

test('fehlende Rolle', () => {
  assert.match(errorsOf(file((f) => delete f.roles.qs)), /^roles\.qs:/m)
})

test('unbekannte Rolle', () => {
  assert.match(errorsOf(file((f) => (f.roles['code-reveiwer'] = f.roles['code-reviewer']))), /^roles: .*code-reveiwer/m)
})

test('maxTurns 0 und negatives Budget', () => {
  const errors = errorsOf(
    file((f) => {
      f.roles.refiner.maxTurns = 0
      f.roles.qs.maxBudgetUsd = -1
    }),
  )
  assert.match(errors, /^roles\.refiner\.maxTurns: muss ganze Zahl ≥ 1 sein$/m)
  assert.match(errors, /^roles\.qs\.maxBudgetUsd:/m)
})

test('maxRounds fehlt bei qs, ist beim refiner verboten', () => {
  assert.match(errorsOf(file((f) => delete f.roles.qs.maxRounds)), /^roles\.qs\.maxRounds: fehlt$/m)
  assert.match(errorsOf(file((f) => (f.roles.refiner.maxRounds = 2))), /^roles\.refiner\.maxRounds:/m)
})

test('Prompt-Datei fehlt oder liegt außerhalb des Repos', () => {
  assert.match(errorsOf(file((f) => (f.roles.qs.prompt = 'src/agents/prompts/gibtsnicht.md'))), /^roles\.qs\.prompt: Datei fehlt/m)
  assert.match(errorsOf(file((f) => (f.roles.qs.prompt = '../geheim.md'))), /^roles\.qs\.prompt: muss relativ/m)
})

test('Prompt muss eine Markdown-Datei sein, auch wenn die Datei existiert', () => {
  assert.match(errorsOf(file((f) => (f.roles.qs.prompt = '.env.example'))), /^roles\.qs\.prompt: muss eine Markdown-Datei/m)
})

test('Prompt ist ein Verzeichnis', () => {
  const root = mkdtempSync(join(tmpdir(), 'workflow-'))
  mkdirSync(join(root, 'ordner.md'))
  const result = parseWorkflowConfig(file((f) => (f.roles.qs.prompt = 'ordner.md')), root, {})
  assert.ok(!result.ok, 'Fehler erwartet')
  assert.match(result.errors.join('\n'), /^roles\.qs\.prompt: keine lesbare Datei/m)
})

test('ungültiges FACTORY_BACKEND und Schemafehler werden zusammen gemeldet', () => {
  const errors = errorsOf(
    file((f) => {
      f.roles.refiner.maxTurns = 0
    }),
    { FACTORY_BACKEND: 'bedrock' },
  )
  assert.match(errors, /FACTORY_BACKEND=bedrock ist unbekannt/)
  assert.match(errors, /^roles\.refiner\.maxTurns:/m)
})

test('defaults.backend claude-login ohne defaults.model, Rolle mit openrouter', () => {
  const c = configOf(
    file((f) => {
      f.defaults.backend = 'claude-login'
      delete f.defaults.model
      f.roles.qs.backend = 'openrouter'
    }),
  )
  assert.equal(c.qs.model, 'anthropic/claude-opus-5')
  assert.equal(c.qs.modelSource, 'backend')
  assert.equal(c.refiner.model, 'claude-opus-5')
  assert.equal(c.refiner.modelSource, 'backend')
})

test('Prompt-Datei mit Namen ..notes.md im Repo ist erlaubt (nur nicht vorhanden)', () => {
  assert.match(errorsOf(file((f) => (f.roles.qs.prompt = '..notes.md'))), /^roles\.qs\.prompt: Datei fehlt/m)
})

test('kaputtes YAML', () => {
  assert.match(errorsOf('roles: [\n'), /^workflow\.yaml:/)
})

test('Datei fehlt', () => {
  const result = loadWorkflowConfig(mkdtempSync(join(tmpdir(), 'workflow-')), {})
  assert.ok(!result.ok)
  assert.match(result.errors[0] ?? '', /workflow\.yaml fehlt/)
})
