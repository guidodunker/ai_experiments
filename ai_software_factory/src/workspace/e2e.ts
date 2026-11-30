import { existsSync } from 'node:fs'
import { appendFile, copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runFile, withoutSecrets, type CommandResult } from '../command.ts'
import { npmCli, type CheckResult } from './checks.ts'

/** Gleiche Version wie in product-template/package.json */
export const PLAYWRIGHT = '@playwright/test@1.52.0'

export type Npm = (dir: string, args: string[], env?: Record<string, string>) => Promise<CommandResult>

/** Playwright im QS-Worktree. In Tests mit gefälschtem npm. */
export type E2e = {
  /** Abhängigkeiten, Playwright und Chromium; ergänzt Konfiguration und .gitignore, wo sie fehlen */
  prepare(dir: string): Promise<CheckResult>
  run(dir: string, appUrl: string): Promise<CheckResult>
}

const TAIL = 4000
const IGNORED = ['test-results/', 'playwright-report/']

export function realNpm(): Npm {
  const cli = npmCli()
  return (dir, args, env = {}) =>
    runFile(process.execPath, [cli, ...args], dir, { ...withoutSecrets(process.env), ...env })
}

async function hasPlaywright(dir: string): Promise<boolean> {
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as Record<
    string,
    Record<string, string> | undefined
  >
  return pkg.devDependencies?.['@playwright/test'] !== undefined || pkg.dependencies?.['@playwright/test'] !== undefined
}

/** Ein Produkt, das vor Plan 3 aus der Vorlage entstand, hat noch kein Playwright; die QS rüstet es nach. */
async function completeSetup(dir: string, templateDir: string): Promise<void> {
  const config = join(dir, 'playwright.config.ts')
  if (!existsSync(config)) await copyFile(join(templateDir, 'playwright.config.ts'), config)
  const gitignore = join(dir, '.gitignore')
  const text = existsSync(gitignore) ? await readFile(gitignore, 'utf8') : ''
  const lines = text.split(/\r?\n/)
  const missing = IGNORED.filter((entry) => !lines.includes(entry))
  if (missing.length === 0) return
  const separator = text === '' || text.endsWith('\n') ? '' : '\n'
  await appendFile(gitignore, `${separator}${missing.join('\n')}\n`)
}

export function e2eTools(templateDir: string, npm: Npm = realNpm()): E2e {
  async function steps(dir: string, list: [string, string[]][], env?: Record<string, string>): Promise<CheckResult> {
    for (const [step, args] of list) {
      const result = await npm(dir, args, env)
      if (result.code !== 0) return { ok: false, step, output: result.output.slice(-TAIL) }
    }
    return { ok: true }
  }

  return {
    async prepare(dir) {
      await completeSetup(dir, templateDir)
      const install = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install'
      const list: [string, string[]][] = [['install', [install, '--no-audit', '--no-fund']]]
      if (!(await hasPlaywright(dir))) list.push(['playwright', ['install', '-D', '--no-audit', '--no-fund', PLAYWRIGHT]])
      list.push(['browser', ['exec', '--', 'playwright', 'install', 'chromium']])
      return steps(dir, list)
    },
    async run(dir, appUrl) {
      // Ohne FORCE_COLOR=0 stehen Farb- und Cursor-Steuerzeichen in der Ausgabe, die als Kommentar nach GitHub geht.
      const env = { APP_URL: appUrl, FORCE_COLOR: '0' }
      return steps(dir, [['e2e', ['exec', '--', 'playwright', 'test', '--reporter=line']]], env)
    },
  }
}
