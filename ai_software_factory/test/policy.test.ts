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
