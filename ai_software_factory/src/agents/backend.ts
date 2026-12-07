import { join } from 'node:path'
import { withoutSecrets } from '../command.ts'

type Env = Record<string, string | undefined>

export const BACKENDS = ['openrouter', 'claude-login'] as const

export type Backend = (typeof BACKENDS)[number]

export function isBackend(value: string): value is Backend {
  return (BACKENDS as readonly string[]).includes(value)
}

export const DEFAULT_MODEL: Record<Backend, string> = {
  openrouter: 'anthropic/claude-opus-5',
  'claude-login': 'claude-opus-5',
}

export type BackendChoice = {
  backend: Backend
  model: string
  /** Umgebung der Sitzung, immer ohne Geheimnisse */
  sessionEnv: Env
  /** Eigenes Claude-Code-Verzeichnis, muss vor der Sitzung existieren */
  configDir?: string
}

function setting(env: Env, name: string): string | undefined {
  const value = env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/**
 * Bei `openrouter` sieht die Sitzung den Claude-Code-Login nicht: eigenes, leeres
 * Konfigurationsverzeichnis und leerer ANTHROPIC_API_KEY. Stimmt der Token nicht,
 * scheitert sie, statt auf den Login auszuweichen. Den GitHub-Token bekommt sie nie.
 */
export function chooseBackend(env: Env, root: string): BackendChoice | { error: string } {
  const name = setting(env, 'FACTORY_BACKEND') ?? 'openrouter'
  if (!isBackend(name)) {
    return { error: `FACTORY_BACKEND=${name} ist unbekannt. Erlaubt: ${BACKENDS.join(', ')}.` }
  }
  const backend = name
  const model = setting(env, 'FACTORY_MODEL') ?? DEFAULT_MODEL[backend]
  if (backend === 'claude-login') {
    const apiKey = setting(env, 'ANTHROPIC_API_KEY')
    return {
      backend,
      model,
      sessionEnv: { ...withoutSecrets(env), ...(apiKey === undefined ? {} : { ANTHROPIC_API_KEY: apiKey }) },
    }
  }

  const key = setting(env, 'OPENROUTER_API_KEY')
  if (key === undefined) {
    return { error: 'OPENROUTER_API_KEY fehlt. Die Fabrik läuft über OpenRouter (FACTORY_BACKEND=openrouter).' }
  }
  const configDir = join(root, '.claude-factory')
  return {
    backend,
    model,
    configDir,
    sessionEnv: {
      ...withoutSecrets(env),
      ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
      ANTHROPIC_AUTH_TOKEN: key,
      ANTHROPIC_API_KEY: '',
      CLAUDE_CONFIG_DIR: configDir,
    },
  }
}
