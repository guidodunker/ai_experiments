import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFile } from '../src/command.ts'
import { syncProduct } from '../src/workspace/product.ts'
import { branchOf, gitWorktrees, qsBranchOf } from '../src/workspace/worktree.ts'

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await runFile('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], cwd)
  assert.equal(result.code, 0, result.output)
  return result.stdout
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'worktree-'))
  const origin = join(root, 'origin.git')
  await git(root, ['init', '--bare', '-b', 'main', origin])
  const seed = join(root, 'seed')
  await git(root, ['clone', origin, seed])
  await writeFile(join(seed, 'README.md'), 'Produkt')
  await git(seed, ['add', 'README.md'])
  await git(seed, ['commit', '-m', 'start'])
  await git(seed, ['push', 'origin', 'HEAD:main'])
  const productDir = join(root, 'work', 'product')
  await syncProduct({ url: origin, dir: productDir, base: 'main', env: {} })
  const worktrees = gitWorktrees({ productDir, root: join(root, 'work', 'worktrees'), base: 'main', env: {} })
  return { root, origin, productDir, worktrees }
}

test('branchOf und qsBranchOf', () => {
  assert.equal(branchOf(12), 'factory/issue-12')
  assert.equal(qsBranchOf(12), 'factory/qs-12')
})

test('prepare: neuer Branch ab main', async () => {
  const { worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-1')
  assert.equal(await readFile(join(dir, 'README.md'), 'utf8'), 'Produkt')
  assert.equal((await git(dir, ['branch', '--show-current'])).trim(), 'factory/issue-1')
})

test('commitAll, commitsAhead, push, diff', async () => {
  const { origin, root, worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-1')
  assert.equal(await worktrees.commitAll(dir, 'leer'), false)
  assert.equal(await worktrees.commitsAhead(dir), 0)

  await writeFile(join(dir, 'notes.ts'), 'export const notes = []\n')
  await writeFile(join(dir, 'package-lock.json'), '{}\n')
  assert.equal(await worktrees.commitAll(dir, '#1: Notizen'), true)
  assert.equal(await worktrees.commitsAhead(dir), 1)

  const diff = await worktrees.diff(dir)
  assert.match(diff, /notes\.ts/)
  assert.doesNotMatch(diff, /package-lock\.json/)

  await worktrees.push(dir, 'factory/issue-1')
  const remote = await runFile('git', ['--git-dir', origin, 'ls-tree', '-r', '--name-only', 'factory/issue-1'], root)
  assert.match(remote.stdout, /notes\.ts/)
})

test('prepare: vorhandener Worktree behält seinen Stand', async () => {
  const { worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-1')
  await writeFile(join(dir, 'halb.ts'), 'x')
  assert.equal(await worktrees.prepare('factory/issue-1'), dir)
  assert.ok(existsSync(join(dir, 'halb.ts')))
})

test('remove löscht auch den entfernten Branch, prepare beginnt danach bei main', async () => {
  const { origin, root, worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-1')
  await writeFile(join(dir, 'notes.ts'), 'x')
  await worktrees.commitAll(dir, '#1')
  await worktrees.push(dir, 'factory/issue-1')
  await worktrees.remove('factory/issue-1')
  assert.equal(existsSync(dir), false)
  const remote = await runFile('git', ['--git-dir', origin, 'branch', '--list', 'factory/issue-1'], root)
  assert.equal(remote.stdout.trim(), '')

  const again = await worktrees.prepare('factory/issue-1')
  assert.equal(existsSync(join(again, 'notes.ts')), false)
})

test('prepare mit from: neu ab einem anderen Branch', async () => {
  const { worktrees } = await setup()
  const qs = await worktrees.prepare('factory/qs-1')
  await writeFile(join(qs, 'e2e.spec.ts'), 'test')
  await worktrees.commitAll(qs, 'QS #1')
  await worktrees.push(qs, 'factory/qs-1')

  const fix = await worktrees.prepare('factory/issue-2', 'factory/qs-1')
  assert.equal(await readFile(join(fix, 'e2e.spec.ts'), 'utf8'), 'test')
})

test('prepare mit unbekanntem from: ab main', async () => {
  const { worktrees } = await setup()
  const dir = await worktrees.prepare('factory/issue-2', 'factory/qs-9')
  assert.equal(await readFile(join(dir, 'README.md'), 'utf8'), 'Produkt')
})

test('remove ohne Worktree und Branch: kein Fehler', async () => {
  const { worktrees } = await setup()
  await worktrees.remove('factory/qs-5')
})
