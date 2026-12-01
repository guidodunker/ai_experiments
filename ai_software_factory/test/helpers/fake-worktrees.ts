import type { CheckResult } from '../../src/workspace/checks.ts'
import type { Worktrees } from '../../src/workspace/worktree.ts'

/** `checks` werden der Reihe nach geliefert, danach grün. */
export function fakeWorktrees(options: { checks?: CheckResult[]; ahead?: number; diff?: string } = {}) {
  const calls: string[] = []
  const checks = [...(options.checks ?? [])]
  const worktrees: Worktrees = {
    async prepare(branch, from) {
      calls.push(`prepare ${branch}${from === undefined ? '' : ` ${from}`}`)
      return `/wt/${branch}`
    },
    async check(dir) {
      calls.push(`check ${dir}`)
      return checks.shift() ?? { ok: true }
    },
    async commitAll(_dir, message) {
      calls.push(`commit ${message}`)
      return true
    },
    async commitsAhead() {
      return options.ahead ?? 1
    },
    async push(_dir, branch) {
      calls.push(`push ${branch}`)
    },
    async diff() {
      return options.diff ?? 'diff --git a/src/a.ts b/src/a.ts'
    },
    async remove(branch) {
      calls.push(`remove ${branch}`)
    },
  }
  return { worktrees, calls }
}
