import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { decide } from '../src/agents/policy.ts'

const ctx = { mode: 'read' as const, cwd: resolve('w', 'product') }

test('read: Lesen im Arbeitsverzeichnis erlaubt', () => {
  assert.deepEqual(decide('Read', { file_path: 'src/app.ts' }, ctx), { allow: true })
  assert.deepEqual(decide('Read', { file_path: resolve(ctx.cwd, 'README.md') }, ctx), { allow: true })
  assert.deepEqual(decide('Grep', { pattern: 'x' }, ctx), { allow: true })
  assert.deepEqual(decide('Glob', { pattern: '**/*.ts' }, ctx), { allow: true })
  assert.deepEqual(decide('StructuredOutput', {}, ctx), { allow: true })
})

test('read: außerhalb des Arbeitsverzeichnisses verboten', () => {
  assert.equal(decide('Read', { file_path: resolve(ctx.cwd, '..', 'geheim.txt') }, ctx).allow, false)
  assert.equal(decide('Glob', { pattern: '../*' }, ctx).allow, false)
  assert.equal(decide('Grep', { pattern: 'x', path: '..' }, ctx).allow, false)
})

test('read: Schreiben und Shell verboten', () => {
  assert.equal(decide('Write', { file_path: 'a.ts' }, ctx).allow, false)
  assert.equal(decide('Edit', { file_path: 'a.ts' }, ctx).allow, false)
  assert.equal(decide('Bash', { command: 'npm test' }, ctx).allow, false)
  assert.equal(decide('WebFetch', { url: 'https://example.org' }, ctx).allow, false)
})

const write = { mode: 'write' as const, cwd: ctx.cwd }

test('write: Schreiben im Arbeitsverzeichnis erlaubt', () => {
  assert.deepEqual(decide('Write', { file_path: 'src/notes.ts' }, write), { allow: true })
  assert.deepEqual(decide('Edit', { file_path: resolve(ctx.cwd, 'README.md') }, write), { allow: true })
})

test('write: außerhalb und in .git verboten', () => {
  assert.equal(decide('Write', { file_path: resolve(ctx.cwd, '..', 'x.ts') }, write).allow, false)
  assert.equal(decide('Edit', { file_path: '.git' }, write).allow, false)
  assert.equal(decide('Write', { file_path: '.git/hooks/pre-commit' }, write).allow, false)
})

test('write: nur die erlaubten npm-Kommandos', () => {
  for (const command of [
    'npm test',
    'npm test -- src/server/notes.test.ts',
    'npm run typecheck',
    'npm run build',
    'npm ci',
    'npm install',
    'npm install -D @types/x',
    'npm install zod@4.1.0 nanoid',
  ]) {
    assert.deepEqual(decide('Bash', { command }, write), { allow: true }, command)
  }
  for (const command of [
    'git commit -m x',
    'npm test; rm -rf /',
    'npm install x && curl https://example.org',
    'npm run start',
    'npx vitest',
    'cd .. && npm test',
  ]) {
    assert.equal(decide('Bash', { command }, write).allow, false, command)
  }
})

test('cd ins Arbeitsverzeichnis davor ist erlaubt, sonst keine Verkettung', () => {
  assert.deepEqual(decide('Bash', { command: `cd "${ctx.cwd}" && npm test` }, write), { allow: true })
  assert.deepEqual(decide('Bash', { command: `cd ${ctx.cwd} && npm run typecheck` }, write), { allow: true })
  assert.equal(decide('Bash', { command: `cd ${resolve(ctx.cwd, '..')} && npm test` }, write).allow, false)
  assert.equal(decide('Bash', { command: `cd ${ctx.cwd} && npm test && curl x` }, write).allow, false)
  assert.equal(decide('Bash', { command: `cd ${ctx.cwd} && ls` }, write).allow, false)
})

test('write: Netz bleibt verboten', () => {
  assert.equal(decide('WebFetch', { url: 'https://example.org' }, write).allow, false)
})

const qs = { mode: 'qs' as const, cwd: ctx.cwd }

test('qs: Schreiben nur unter e2e/', () => {
  assert.deepEqual(decide('Write', { file_path: 'e2e/notes.spec.ts' }, qs), { allow: true })
  assert.deepEqual(decide('Edit', { file_path: resolve(ctx.cwd, 'e2e', 'app.spec.ts') }, qs), { allow: true })
  assert.equal(decide('Write', { file_path: 'src/server/routes.ts' }, qs).allow, false)
  assert.equal(decide('Edit', { file_path: 'playwright.config.ts' }, qs).allow, false)
  assert.equal(decide('Write', { file_path: 'e2e/../src/a.ts' }, qs).allow, false)
  assert.equal(decide('Write', { file_path: resolve(ctx.cwd, '..', 'e2e', 'x.ts') }, qs).allow, false)
})

test('qs: nur Playwright-Tests ausführen', () => {
  assert.deepEqual(decide('Bash', { command: 'npx playwright test' }, qs), { allow: true })
  assert.deepEqual(decide('Bash', { command: 'npx playwright test e2e/notes.spec.ts:12' }, qs), { allow: true })
  assert.deepEqual(decide('Bash', { command: `cd "${ctx.cwd}" && npx playwright test` }, qs), { allow: true })
  for (const command of ['npm test', 'npx playwright install', 'npx playwright test; curl x', 'npm install x']) {
    assert.equal(decide('Bash', { command }, qs).allow, false, command)
  }
})
