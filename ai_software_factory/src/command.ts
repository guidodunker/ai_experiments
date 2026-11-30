import { spawn, type ChildProcess } from 'node:child_process'

/** `output` enthält stdout und stderr in der Reihenfolge des Eintreffens. */
export type CommandResult = { code: number; stdout: string; output: string }

const TIMEOUT_MS = 5 * 60 * 1000

function collect(child: ChildProcess): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let stdout = ''
    let output = ''
    // Eigener Timer statt der spawn-Option `timeout`: Deren Timer bleibt stehen,
    // wenn der Prozess gar nicht startet, und hält dann Node am Leben.
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS)
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
      output += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      // Ohne Exit-Code (Abbruch durch Signal, Timeout) gilt der Lauf als fehlgeschlagen.
      resolve({ code: code ?? 1, stdout, output })
    })
  })
}

/** Was eine Agenten-Sitzung oder ein Kommando aus dem Produkt nie sehen soll */
const SECRET = /^(GITHUB_TOKEN|OPENROUTER_API_KEY|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|GIT_CONFIG_.*)$/

export function withoutSecrets(env: Record<string, string | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !SECRET.test(key)))
}

/** Führt ein Programm ohne Shell aus; Argumente werden nicht interpretiert. */
export function runFile(file: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): Promise<CommandResult> {
  return collect(spawn(file, args, { cwd, env }))
}
