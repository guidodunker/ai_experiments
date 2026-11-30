import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runFile, withoutSecrets } from '../command.ts'
import { npmCli } from '../workspace/checks.ts'
import { startServer, stopServer, waitHealthy } from './process.ts'

export type DeployResult = { ok: true } | { ok: false; step: string; output: string }

/** Die lokal laufende App. In Tests ein Fake, sonst `localDeployer`. */
export type Deployer = {
  url: string
  /** Baut `sha` und ersetzt die laufende Instanz erst nach erfolgreichem Probestart. */
  deploy(sha: string): Promise<DeployResult>
  /** true, wenn die App antwortet; startet sonst die zuletzt deployte Version. */
  ensureRunning(): Promise<boolean>
  stop(): Promise<void>
}

/** `port`: fester Port der App, `port + 1` für den Probestart. `root` enthält Releases, Daten und Zustand. */
export type DeployConfig = { productDir: string; root: string; port: number; healthTimeoutMs?: number }

type Current = { pid: number; sha: string; dir: string }

const TAIL = 4000

export function localDeployer(config: DeployConfig): Deployer {
  const url = `http://127.0.0.1:${config.port}`
  const statePath = join(config.root, 'current.json')
  const releases = join(config.root, 'releases')
  // Außerhalb der Releases, damit die Daten ein Deployment überleben
  const dbPath = join(config.root, 'data', 'app.db')
  const timeout = config.healthTimeoutMs ?? 30_000
  const health = (port: number) => `http://127.0.0.1:${port}/api/health`
  const logOf = (dir: string, port: number) => join(dir, `server-${port}.log`)

  async function readCurrent(): Promise<Current | undefined> {
    try {
      return JSON.parse(await readFile(statePath, 'utf8')) as Current
    } catch {
      return undefined
    }
  }

  /** Nur wenn der Port antwortet: Nach einem Neustart des Rechners kann die PID einem fremden Prozess gehören. */
  async function stopCurrent(current: Current | undefined): Promise<void> {
    if (current !== undefined && (await waitHealthy(health(config.port), 2000))) await stopServer(current.pid)
  }

  async function launch(dir: string, port: number): Promise<number | undefined> {
    const server = startServer(dir, port, dbPath, logOf(dir, port))
    if (await waitHealthy(health(port), timeout, server.exited)) return server.pid
    await stopServer(server.pid)
    return undefined
  }

  async function restart(current: Current): Promise<boolean> {
    const pid = await launch(current.dir, config.port)
    if (pid === undefined) return false
    await writeFile(statePath, JSON.stringify({ ...current, pid } satisfies Current))
    return true
  }

  async function logTail(dir: string, port: number): Promise<string> {
    try {
      return (await readFile(logOf(dir, port), 'utf8')).slice(-TAIL)
    } catch {
      return ''
    }
  }

  async function checkout(dir: string, sha: string): Promise<DeployResult> {
    if (existsSync(join(dir, 'package.json'))) return { ok: true }
    await runFile('git', ['worktree', 'remove', '--force', dir], config.productDir)
    await rm(dir, { recursive: true, force: true })
    await runFile('git', ['worktree', 'prune'], config.productDir)
    const added = await runFile('git', ['worktree', 'add', '--detach', dir, sha], config.productDir)
    return added.code === 0 ? { ok: true } : { ok: false, step: 'checkout', output: added.output.slice(-TAIL) }
  }

  async function build(dir: string): Promise<DeployResult> {
    const install = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install'
    const steps: [string, string[]][] = [
      ['install', [install, '--no-audit', '--no-fund']],
      ['build', ['run', 'build']],
    ]
    const cli = npmCli()
    const env = withoutSecrets(process.env)
    for (const [step, args] of steps) {
      const result = await runFile(process.execPath, [cli, ...args], dir, env)
      if (result.code !== 0) return { ok: false, step, output: result.output.slice(-TAIL) }
    }
    return { ok: true }
  }

  /** Behält die neue und die vorherige Version; ältere Releases fallen weg. */
  async function prune(keep: string[]): Promise<void> {
    for (const name of await readdir(releases)) {
      const dir = join(releases, name)
      if (keep.includes(dir)) continue
      await runFile('git', ['worktree', 'remove', '--force', dir], config.productDir)
      await rm(dir, { recursive: true, force: true })
    }
    await runFile('git', ['worktree', 'prune'], config.productDir)
  }

  return {
    url,
    async deploy(sha) {
      const current = await readCurrent()
      if (current?.sha === sha && (await waitHealthy(health(config.port), 2000))) return { ok: true }
      await mkdir(join(config.root, 'data'), { recursive: true })
      await mkdir(releases, { recursive: true })
      const dir = join(releases, sha.slice(0, 12))

      const prepared = await checkout(dir, sha)
      if (!prepared.ok) return prepared
      const built = await build(dir)
      if (!built.ok) return built

      const probePort = config.port + 1
      const probe = await launch(dir, probePort)
      if (probe === undefined) return { ok: false, step: 'start', output: await logTail(dir, probePort) }
      await stopServer(probe)

      await stopCurrent(current)
      const pid = await launch(dir, config.port)
      if (pid === undefined) {
        const output = await logTail(dir, config.port)
        if (current !== undefined) await restart(current)
        return { ok: false, step: 'start', output }
      }
      await writeFile(statePath, JSON.stringify({ pid, sha, dir } satisfies Current))
      await prune(current === undefined ? [dir] : [dir, current.dir])
      return { ok: true }
    },
    async ensureRunning() {
      if (await waitHealthy(health(config.port), 2000)) return true
      const current = await readCurrent()
      return current === undefined ? false : restart(current)
    },
    async stop() {
      await stopCurrent(await readCurrent())
    },
  }
}
