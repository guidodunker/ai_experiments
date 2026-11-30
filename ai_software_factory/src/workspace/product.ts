import { existsSync } from 'node:fs'
import { cp, mkdir } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { runFile, withoutSecrets } from '../command.ts'

export type ProductSync = {
  /** Clone-URL oder lokaler Pfad */
  url: string
  dir: string
  base: string
  /** Zusätzliche Umgebung für git, z. B. aus `gitAuthEnv` */
  env: Record<string, string>
}

/** Der Token geht als Header an git, damit er nicht in `.git/config` landet. */
export function gitAuthEnv(token: string): Record<string, string> {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  }
}

async function git(cwd: string, args: string[], env: Record<string, string>): Promise<void> {
  const result = await runFile('git', args, cwd, { ...withoutSecrets(process.env), ...env })
  if (result.code !== 0) throw new Error(`git ${args[0]} fehlgeschlagen:\n${result.output.trim()}`)
}

/** Klont beim ersten Mal; danach fetch und harter Reset auf `origin/<base>`, falls es ihn schon gibt. */
export async function syncProduct(sync: ProductSync): Promise<void> {
  if (!existsSync(join(sync.dir, '.git'))) {
    await mkdir(dirname(sync.dir), { recursive: true })
    await git(dirname(sync.dir), ['clone', sync.url, sync.dir], sync.env)
  } else {
    await git(sync.dir, ['fetch', '--prune', 'origin'], sync.env)
  }
  const remote = `origin/${sync.base}`
  const exists = await runFile('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}`], sync.dir)
  // Ein neues, leeres Produkt-Repo hat noch keinen Branch.
  if (exists.code !== 0) return
  await git(sync.dir, ['checkout', '-B', sync.base, remote], sync.env)
  await git(sync.dir, ['reset', '--hard', remote], sync.env)
  await git(sync.dir, ['clean', '-fdx'], sync.env)
}

/** SHA von origin/<base>, oder `none`, solange das Produkt-Repo leer ist */
export async function headOf(dir: string, base: string): Promise<string> {
  const result = await runFile('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}^{commit}`], dir)
  return result.code === 0 ? result.stdout.trim() : 'none'
}

const IDENTITY = ['-c', 'user.name=software-factory', '-c', 'user.email=software-factory@localhost']
/** Erzeugnisse eines lokalen Laufs der Vorlage, gehören nicht ins Produkt */
const SKIP = new Set(['node_modules', 'dist', 'data'])

/** Erster Stand eines leeren Produkt-Repos: der Inhalt von `templateDir` als Commit auf `<base>`. */
export async function seedProduct(sync: ProductSync, templateDir: string): Promise<void> {
  await git(sync.dir, ['checkout', '--orphan', sync.base], sync.env)
  await cp(templateDir, sync.dir, {
    recursive: true,
    filter: (source) => !SKIP.has(relative(templateDir, source).split(sep)[0] ?? ''),
  })
  await git(sync.dir, ['add', '-A'], sync.env)
  await git(sync.dir, [...IDENTITY, 'commit', '-m', 'Produkt aus product-template'], sync.env)
  await git(sync.dir, ['push', 'origin', `HEAD:refs/heads/${sync.base}`], sync.env)
  await git(sync.dir, ['fetch', 'origin'], sync.env)
}
