import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { runFile, withoutSecrets } from '../command.ts'
import { runChecks, type CheckResult } from './checks.ts'

/** Ein git-Worktree je Ticket. In Tests ein Fake, sonst `gitWorktrees`. */
export type Worktrees = {
  /**
   * Vorhandener Worktree bleibt mit seinem Stand. Sonst neu ab origin/<branch>, origin/<from>
   * oder origin/<base>, dem ersten, das es gibt.
   */
  prepare(branch: string, from?: string): Promise<string>
  check(dir: string): Promise<CheckResult>
  /** false, wenn es nichts zu committen gab */
  commitAll(dir: string, message: string): Promise<boolean>
  /** Commits auf HEAD, die origin/<base> nicht hat */
  commitsAhead(dir: string): Promise<number>
  push(dir: string, branch: string): Promise<void>
  /** Änderungen gegenüber origin/<base> ohne package-lock.json, gekürzt auf MAX_DIFF Zeichen */
  diff(dir: string): Promise<string>
  /** Entfernt Worktree, lokalen und entfernten Branch */
  remove(branch: string): Promise<void>
}

/** `env`: zusätzliche Umgebung für git, z. B. aus `gitAuthEnv` */
export type WorktreeConfig = { productDir: string; root: string; base: string; env: Record<string, string> }

const IDENTITY = ['-c', 'user.name=software-factory', '-c', 'user.email=software-factory@localhost']
export const MAX_DIFF = 150_000

export function branchOf(issue: number): string {
  return `factory/issue-${issue}`
}

export function qsBranchOf(issue: number): string {
  return `factory/qs-${issue}`
}

export function gitWorktrees(config: WorktreeConfig): Worktrees {
  const env = { ...withoutSecrets(process.env), ...config.env }
  const pathOf = (branch: string) => join(config.root, branch.replaceAll('/', '-'))

  async function git(cwd: string, args: string[]): Promise<string> {
    const result = await runFile('git', args, cwd, env)
    if (result.code !== 0) throw new Error(`git ${args[0]} fehlgeschlagen:\n${result.output.trim()}`)
    return result.stdout
  }

  async function hasRemote(branch: string): Promise<boolean> {
    const ref = `refs/remotes/origin/${branch}`
    return (await runFile('git', ['rev-parse', '--verify', '--quiet', ref], config.productDir, env)).code === 0
  }

  return {
    async prepare(branch, from) {
      const path = pathOf(branch)
      if (existsSync(join(path, '.git'))) return path
      let start = config.base
      for (const candidate of [branch, from]) {
        if (candidate !== undefined && (await hasRemote(candidate))) {
          start = candidate
          break
        }
      }
      await git(config.productDir, ['worktree', 'prune'])
      await git(config.productDir, ['worktree', 'add', '-B', branch, path, `origin/${start}`])
      return path
    },
    check: runChecks,
    async commitAll(dir, message) {
      await git(dir, ['add', '-A'])
      const staged = await runFile('git', ['diff', '--cached', '--quiet'], dir, env)
      if (staged.code === 0) return false
      await git(dir, [...IDENTITY, 'commit', '-m', message])
      return true
    },
    async commitsAhead(dir) {
      return Number((await git(dir, ['rev-list', '--count', `origin/${config.base}..HEAD`])).trim())
    },
    async push(dir, branch) {
      // Der Branch gehört der Fabrik; nach einem verworfenen Stand darf er zurückgesetzt werden.
      await git(dir, ['push', '--force', 'origin', `HEAD:refs/heads/${branch}`])
    },
    async diff(dir) {
      const text = await git(dir, ['diff', `origin/${config.base}...HEAD`, '--', '.', ':(exclude)package-lock.json'])
      if (text.length <= MAX_DIFF) return text
      return `${text.slice(0, MAX_DIFF)}\n… gekürzt, ${text.length - MAX_DIFF} Zeichen fehlen`
    },
    async remove(branch) {
      const path = pathOf(branch)
      // Schlägt fehl, wenn git den Worktree nicht kennt; dann bleibt nur das Verzeichnis.
      await runFile('git', ['worktree', 'remove', '--force', path], config.productDir, env)
      await rm(path, { recursive: true, force: true })
      await git(config.productDir, ['worktree', 'prune'])
      await runFile('git', ['branch', '-D', branch], config.productDir, env)
      // Ein späterer Neuanfang, etwa nach einem gescheiterten Deployment, beginnt so bei main.
      // Einen offenen PR des Branches schließt GitHub dabei. Fehlt der Branch, ist das kein Fehler.
      await runFile('git', ['push', 'origin', '--delete', branch], config.productDir, env)
    },
  }
}
