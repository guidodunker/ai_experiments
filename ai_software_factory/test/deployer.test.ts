import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFile } from '../src/command.ts'
import { localDeployer } from '../src/deploy/deployer.ts'

const PORT = 3191

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await runFile('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], cwd)
  assert.equal(result.code, 0, result.output)
  return result.stdout.trim()
}

const server = (version: string) => `import { createServer } from 'node:http'
createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ status: 'ok', version: '${version}' }))
}).listen(Number(process.env.PORT), '127.0.0.1')
`

/** Mini-Produkt ohne Abhängigkeiten; jede Version ist ein Commit */
async function product() {
  const root = await mkdtemp(join(tmpdir(), 'deploy-'))
  const dir = join(root, 'product')
  await mkdir(join(dir, 'src', 'server'), { recursive: true })
  await git(root, ['init', '-b', 'main', dir])
  const pkg = { name: 'mini', version: '1.0.0', private: true, scripts: { build: 'node -e "0"' } }
  await writeFile(join(dir, 'package.json'), JSON.stringify(pkg))
  const lock = {
    name: 'mini',
    version: '1.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: { '': { name: 'mini', version: '1.0.0' } },
  }
  await writeFile(join(dir, 'package-lock.json'), JSON.stringify(lock))
  const commit = async (source: string, message: string) => {
    await writeFile(join(dir, 'src', 'server', 'main.ts'), source)
    await git(dir, ['add', '-A'])
    await git(dir, ['commit', '-m', message])
    return git(dir, ['rev-parse', 'HEAD'])
  }
  const deployer = localDeployer({ productDir: dir, root: join(root, 'deploy'), port: PORT, healthTimeoutMs: 15_000 })
  return { root, deployer, commit }
}

async function version(): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${PORT}/api/health`)
  return ((await response.json()) as { version: string }).version
}

test('deploy: starten, kaputte Version verwerfen, ersetzen, nach Stopp neu starten', async (t) => {
  const { root, deployer, commit } = await product()
  t.after(() => deployer.stop())

  const v1 = await commit(server('v1'), 'v1')
  assert.deepEqual(await deployer.deploy(v1), { ok: true })
  assert.equal(await version(), 'v1')
  assert.equal(deployer.url, `http://127.0.0.1:${PORT}`)

  const v2 = await commit('process.exit(1)\n', 'v2')
  const failed = await deployer.deploy(v2)
  assert.equal(failed.ok, false)
  assert.equal(failed.ok ? '' : failed.step, 'start')
  assert.equal(await version(), 'v1')

  const v3 = await commit(server('v3'), 'v3')
  assert.deepEqual(await deployer.deploy(v3), { ok: true })
  assert.equal(await version(), 'v3')
  const state = JSON.parse(await readFile(join(root, 'deploy', 'current.json'), 'utf8')) as { sha: string }
  assert.equal(state.sha, v3)

  await deployer.stop()
  assert.equal(await deployer.ensureRunning(), true)
  assert.equal(await version(), 'v3')
})
