import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { prepareBackend } from '../src/agents/backend.ts'

const ROOT = join('projekt', 'fabrik')

test('openrouter: Umgebung zeigt auf OpenRouter, Login und Geheimnisse sind ausgesperrt', () => {
  const prepared = prepareBackend(
    'openrouter',
    { OPENROUTER_API_KEY: 'sk-or-1', PATH: 'x', ANTHROPIC_API_KEY: 'a', GITHUB_TOKEN: 'g' },
    ROOT,
  )
  assert.ok(!('error' in prepared))
  assert.equal(prepared.configDir, join(ROOT, '.claude-factory'))
  assert.deepEqual(prepared.sessionEnv, {
    PATH: 'x',
    ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
    ANTHROPIC_AUTH_TOKEN: 'sk-or-1',
    ANTHROPIC_API_KEY: '',
    CLAUDE_CONFIG_DIR: join(ROOT, '.claude-factory'),
  })
})

test('openrouter ohne Key: Fehler', () => {
  assert.deepEqual(prepareBackend('openrouter', { OPENROUTER_API_KEY: ' ' }, ROOT), {
    error: 'OPENROUTER_API_KEY fehlt. Mindestens eine Rolle läuft über OpenRouter (workflow.yaml, FACTORY_BACKEND).',
  })
})

test('claude-login: Umgebung ohne Geheimnisse, kein eigenes Konfigurationsverzeichnis', () => {
  const prepared = prepareBackend('claude-login', { FACTORY_BACKEND: 'claude-login', GITHUB_TOKEN: 'g', PATH: 'x' }, ROOT)
  assert.ok(!('error' in prepared))
  assert.deepEqual(prepared.sessionEnv, { FACTORY_BACKEND: 'claude-login', PATH: 'x' })
  assert.equal(prepared.configDir, undefined)
})

test('claude-login reicht einen ANTHROPIC_API_KEY durch', () => {
  const prepared = prepareBackend('claude-login', { ANTHROPIC_API_KEY: 'sk-ant', PATH: 'x' }, ROOT)
  assert.ok(!('error' in prepared))
  assert.equal(prepared.sessionEnv.ANTHROPIC_API_KEY, 'sk-ant')
})
