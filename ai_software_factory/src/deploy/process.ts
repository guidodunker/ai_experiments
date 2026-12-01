import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { withoutSecrets } from '../command.ts'

export type Server = { pid: number; exited: () => boolean }

/**
 * Einstieg laut README des Produkts. Direkt über Node statt `npm start`: Unter Windows beendet
 * process.kill sonst nur npm, und der Server läuft weiter.
 */
const ENTRY = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/server/main.ts']

/** Startet den Server losgelöst vom Tick: Er läuft weiter, wenn der Tick endet. Ausgabe nach `logPath`. */
export function startServer(dir: string, port: number, dbPath: string, logPath: string): Server {
  const log = openSync(logPath, 'a')
  try {
    const child = spawn(process.execPath, ENTRY, {
      cwd: dir,
      env: { ...withoutSecrets(process.env), PORT: String(port), DB_PATH: dbPath },
      detached: true,
      stdio: ['ignore', log, log],
      windowsHide: true,
    })
    let exited = false
    child.on('exit', () => {
      exited = true
    })
    child.on('error', () => {
      exited = true
    })
    child.unref()
    if (child.pid === undefined) throw new Error(`Server in ${dir} nicht gestartet.`)
    return { pid: child.pid, exited: () => exited }
  } finally {
    closeSync(log)
  }
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export async function stopServer(pid: number): Promise<void> {
  try {
    process.kill(pid)
  } catch {
    return
  }
  for (let i = 0; i < 50 && isRunning(pid); i++) await delay(100)
}

/** Fragt `url` ab, bis sie mit 2xx antwortet. false nach `timeoutMs` oder sobald der Prozess endet. */
export async function waitHealthy(url: string, timeoutMs: number, exited: () => boolean = () => false): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (exited()) return false
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return true
    } catch {
      // Server lauscht noch nicht
    }
    await delay(250)
  }
  return false
}
