import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { npmCli, runChecks } from '../src/workspace/checks.ts'

const ok = 'node -e "process.exit(0)"'

async function project(scripts: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'checks-'))
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'p', version: '1.0.0', private: true, scripts }))
  return dir
}

test('npmCli findet npm-cli.js', () => {
  assert.match(npmCli(), /npm-cli\.js$/)
})

test('alles grün', async () => {
  const dir = await project({ typecheck: ok, build: ok, test: ok })
  assert.deepEqual(await runChecks(dir), { ok: true })
})

test('Test rot: Schritt und Ausgabe', async () => {
  const dir = await project({ typecheck: ok, build: ok, test: `node -e "console.error('kaputt');process.exit(1)"` })
  const result = await runChecks(dir)
  assert.equal(result.ok, false)
  assert.equal(result.ok ? '' : result.step, 'test')
  assert.match(result.ok ? '' : result.output, /kaputt/)
})

test('Typecheck rot: Build und Test laufen nicht', async () => {
  const dir = await project({ typecheck: 'node -e "process.exit(2)"', build: ok, test: ok })
  const result = await runChecks(dir)
  assert.equal(result.ok ? '' : result.step, 'typecheck')
})
