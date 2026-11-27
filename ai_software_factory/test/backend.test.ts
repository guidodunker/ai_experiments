import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chooseBackend } from '../src/agents/backend.ts'

const ROOT = join('projekt', 'fabrik')

test('Default openrouter: Umgebung zeigt auf OpenRouter, Login und Geheimnisse sind ausgesperrt', () => {
  const choice = chooseBackend({ OPENROUTER_API_KEY: 'sk-or-1', PATH: 'x', ANTHROPIC_API_KEY: 'a', GITHUB_TOKEN: 'g' }, ROOT)
  assert.ok(!('error' in choice))
  assert.equal(choice.backend, 'openrouter')
  assert.equal(choice.model, 'anthropic/claude-opus-5')
  assert.equal(choice.configDir, join(ROOT, '.claude-factory'))
  assert.deepEqual(choice.sessionEnv, {
    PATH: 'x',
    ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
    ANTHROPIC_AUTH_TOKEN: 'sk-or-1',
    ANTHROPIC_API_KEY: '',
    CLAUDE_CONFIG_DIR: join(ROOT, '.claude-factory'),
  })
})

test('openrouter ohne Key: Fehler', () => {
  assert.deepEqual(chooseBackend({ OPENROUTER_API_KEY: ' ' }, ROOT), {
    error: 'OPENROUTER_API_KEY fehlt. Die Fabrik läuft über OpenRouter (FACTORY_BACKEND=openrouter).',
  })
})

test('FACTORY_MODEL überschreibt den Default', () => {
  const choice = chooseBackend({ OPENROUTER_API_KEY: 'k', FACTORY_MODEL: 'anthropic/claude-sonnet-5' }, ROOT)
  assert.ok(!('error' in choice))
  assert.equal(choice.model, 'anthropic/claude-sonnet-5')
})

test('claude-login: Umgebung ohne Geheimnisse, Modell ohne Präfix', () => {
  const choice = chooseBackend({ FACTORY_BACKEND: 'claude-login', GITHUB_TOKEN: 'g', PATH: 'x' }, ROOT)
  assert.ok(!('error' in choice))
  assert.equal(choice.model, 'claude-opus-5')
  assert.deepEqual(choice.sessionEnv, { FACTORY_BACKEND: 'claude-login', PATH: 'x' })
  assert.equal(choice.configDir, undefined)
})

test('unbekanntes Backend', () => {
  assert.deepEqual(chooseBackend({ FACTORY_BACKEND: 'bedrock' }, ROOT), {
    error: 'FACTORY_BACKEND=bedrock ist unbekannt. Erlaubt: openrouter, claude-login.',
  })
})
