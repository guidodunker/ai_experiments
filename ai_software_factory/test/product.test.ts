import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFile } from '../src/command.ts'
import { gitAuthEnv, headOf, seedProduct, syncProduct } from '../src/workspace/product.ts'

async function git(cwd: string, args: string[]): Promise<void> {
  const result = await runFile('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], cwd)
  assert.equal(result.code, 0, result.output)
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'product-'))
  const origin = join(root, 'origin.git')
  await git(root, ['init', '--bare', '-b', 'main', origin])
  return { root, origin, dir: join(root, 'work', 'product') }
}

async function pushFile(root: string, origin: string, name: string, content: string): Promise<void> {
  const seed = join(root, `seed-${name}`)
  await git(root, ['clone', origin, seed])
  await writeFile(join(seed, name), content)
  await git(seed, ['add', name])
  await git(seed, ['commit', '-m', name])
  await git(seed, ['push', 'origin', 'HEAD:main'])
}

test('leeres Produkt-Repo: Klon entsteht ohne Fehler', async () => {
  const { origin, dir } = await setup()
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  assert.ok(existsSync(join(dir, '.git')))
})

test('neuer Stand auf origin wird übernommen, lokale Änderungen verworfen', async () => {
  const { root, origin, dir } = await setup()
  await pushFile(root, origin, 'a.txt', 'eins')
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'eins')

  await writeFile(join(dir, 'a.txt'), 'lokal geändert')
  await writeFile(join(dir, 'neu.txt'), 'untracked')
  await pushFile(root, origin, 'b.txt', 'zwei')
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'eins')
  assert.equal(await readFile(join(dir, 'b.txt'), 'utf8'), 'zwei')
  assert.equal(existsSync(join(dir, 'neu.txt')), false)
})

test('gitAuthEnv: Token als Basic-Header für github.com', () => {
  const env = gitAuthEnv('ghp_x')
  assert.equal(env.GIT_CONFIG_COUNT, '1')
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader')
  assert.equal(
    env.GIT_CONFIG_VALUE_0,
    `AUTHORIZATION: basic ${Buffer.from('x-access-token:ghp_x').toString('base64')}`,
  )
})

test('headOf: none bei leerem Repo, sonst SHA von origin/main', async () => {
  const { root, origin, dir } = await setup()
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  assert.equal(await headOf(dir, 'main'), 'none')
  await pushFile(root, origin, 'a.txt', 'eins')
  await syncProduct({ url: origin, dir, base: 'main', env: {} })
  const remote = await runFile('git', ['--git-dir', origin, 'rev-parse', 'main'], root)
  assert.equal(await headOf(dir, 'main'), remote.stdout.trim())
})

test('seedProduct: Vorlage ohne node_modules, dist und data als erster Commit auf main', async () => {
  const { root, origin, dir } = await setup()
  const template = join(root, 'template')
  await mkdir(join(template, 'src'), { recursive: true })
  await mkdir(join(template, 'node_modules', 'x'), { recursive: true })
  await mkdir(join(template, 'data'), { recursive: true })
  await writeFile(join(template, 'package.json'), '{}')
  await writeFile(join(template, 'src', 'app.ts'), 'export {}')
  await writeFile(join(template, 'node_modules', 'x', 'index.js'), '')
  await writeFile(join(template, 'data', 'app.db'), '')

  const sync = { url: origin, dir, base: 'main', env: {} }
  await syncProduct(sync)
  await seedProduct(sync, template)

  const files = await runFile('git', ['--git-dir', origin, 'ls-tree', '-r', '--name-only', 'main'], root)
  assert.deepEqual(files.stdout.trim().split('\n').sort(), ['package.json', 'src/app.ts'])
  assert.notEqual(await headOf(dir, 'main'), 'none')

  await syncProduct(sync)
  assert.equal(await readFile(join(dir, 'src', 'app.ts'), 'utf8'), 'export {}')
})
