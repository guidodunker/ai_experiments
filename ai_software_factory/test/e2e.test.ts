import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLAYWRIGHT, e2eTools, type Npm } from '../src/workspace/e2e.ts'

const TEMPLATE = fileURLToPath(new URL('../product-template', import.meta.url))

/** Ein Aufruf, dessen Argumente `fail` enthalten, scheitert. */
function fakeNpm(fail?: string) {
  const calls: { args: string; env?: Record<string, string> }[] = []
  const npm: Npm = async (_dir, args, env) => {
    const line = args.join(' ')
    calls.push({ args: line, env })
    const code = fail !== undefined && line.includes(fail) ? 1 : 0
    return { code, stdout: '', output: code === 0 ? '' : `${fail} kaputt` }
  }
  return { npm, calls }
}

async function product(pkg: object, files: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'e2e-'))
  await writeFile(join(dir, 'package.json'), JSON.stringify(pkg))
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
  return dir
}

test('prepare: altes Produkt bekommt Playwright, Konfiguration und .gitignore-Einträge', async () => {
  const dir = await product({ name: 'p' }, { '.gitignore': 'node_modules/', 'package-lock.json': '{}' })
  const fake = fakeNpm()
  assert.deepEqual(await e2eTools(TEMPLATE, fake.npm).prepare(dir), { ok: true })
  assert.deepEqual(
    fake.calls.map((c) => c.args),
    ['ci --no-audit --no-fund', `install -D --no-audit --no-fund ${PLAYWRIGHT}`, 'exec -- playwright install chromium'],
  )
  assert.ok(existsSync(join(dir, 'playwright.config.ts')))
  assert.equal(await readFile(join(dir, '.gitignore'), 'utf8'), 'node_modules/\ntest-results/\nplaywright-report/\n')
})

test('prepare: Produkt mit Playwright, nichts nachzurüsten', async () => {
  const dir = await product(
    { name: 'p', devDependencies: { '@playwright/test': '^1.52.0' } },
    { '.gitignore': 'test-results/\nplaywright-report/\n', 'playwright.config.ts': '// eigene' },
  )
  const fake = fakeNpm()
  await e2eTools(TEMPLATE, fake.npm).prepare(dir)
  assert.deepEqual(
    fake.calls.map((c) => c.args),
    ['install --no-audit --no-fund', 'exec -- playwright install chromium'],
  )
  assert.equal(await readFile(join(dir, 'playwright.config.ts'), 'utf8'), '// eigene')
  assert.equal(await readFile(join(dir, '.gitignore'), 'utf8'), 'test-results/\nplaywright-report/\n')
})

test('prepare: Browser-Installation scheitert', async () => {
  const dir = await product({ name: 'p', devDependencies: { '@playwright/test': '1' } })
  const result = await e2eTools(TEMPLATE, fakeNpm('chromium').npm).prepare(dir)
  assert.deepEqual(result, { ok: false, step: 'browser', output: 'chromium kaputt' })
})

test('run: Playwright mit APP_URL', async () => {
  const dir = await product({ name: 'p' })
  const fake = fakeNpm()
  assert.deepEqual(await e2eTools(TEMPLATE, fake.npm).run(dir, 'http://127.0.0.1:3100'), { ok: true })
  assert.deepEqual(fake.calls, [
    { args: 'exec -- playwright test --reporter=line', env: { APP_URL: 'http://127.0.0.1:3100' } },
  ])
})

test('run: Steuerzeichen fehlen in der Ausgabe', async () => {
  const dir = await product({ name: 'p' })
  const npm: Npm = async () => ({ code: 1, stdout: '', output: '\x1b[1A\x1b[2K  1 \x1b[31mfailed\x1b[39m' })
  const result = await e2eTools(TEMPLATE, npm).run(dir, 'http://x')
  assert.equal(result.ok ? '' : result.output, '  1 failed')
})

test('run: rote Tests', async () => {
  const dir = await product({ name: 'p' })
  const result = await e2eTools(TEMPLATE, fakeNpm('playwright test').npm).run(dir, 'http://x')
  assert.equal(result.ok ? '' : result.step, 'e2e')
})
