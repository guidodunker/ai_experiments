import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { runFile, withoutSecrets } from '../command.ts'

export type CheckResult = { ok: true } | { ok: false; step: string; output: string }

const TAIL = 4000

/**
 * npm wird über Node gestartet: Unter Windows ist `npm` eine .cmd-Datei, und spawn ohne
 * Shell führt .cmd nicht aus. `npm run …` setzt `npm_execpath`; sonst liegt npm neben Node.
 */
export function npmCli(env: NodeJS.ProcessEnv = process.env): string {
  const candidates = [
    env.npm_execpath,
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]
  const found = candidates.find((c) => c !== undefined && c.endsWith('npm-cli.js') && existsSync(c))
  if (found === undefined) throw new Error('npm-cli.js nicht gefunden.')
  return found
}

/** Installation, Typprüfung, Build, Tests. Bricht beim ersten Fehlschlag ab. */
export async function runChecks(dir: string): Promise<CheckResult> {
  const install = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install'
  const steps: [string, string[]][] = [
    ['install', [install, '--no-audit', '--no-fund']],
    ['typecheck', ['run', 'typecheck']],
    ['build', ['run', 'build']],
    ['test', ['test']],
  ]
  const cli = npmCli()
  const env = withoutSecrets(process.env)
  for (const [step, args] of steps) {
    const result = await runFile(process.execPath, [cli, ...args], dir, env)
    if (result.code !== 0) return { ok: false, step, output: result.output.slice(-TAIL) }
  }
  return { ok: true }
}
