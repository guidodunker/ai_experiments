import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendRuns } from '../src/runlog.ts'

test('appendRuns schreibt eine JSON-Zeile je Lauf und hängt an', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'runlog-')), 'runs.jsonl')
  const entry = {
    time: '2026-11-27T12:00:00.000Z',
    runId: 'r1',
    issue: 1,
    status: 'neu' as const,
    role: 'refiner',
    costUsd: 0.4,
    durationMs: 1200,
    result: 'ok',
  }
  await appendRuns(path, [entry])
  await appendRuns(path, [{ ...entry, runId: 'r2' }])
  await appendRuns(path, [])
  const lines = (await readFile(path, 'utf8')).trimEnd().split('\n')
  assert.equal(lines.length, 2)
  assert.deepEqual(JSON.parse(lines[0] ?? ''), entry)
  assert.equal(JSON.parse(lines[1] ?? '').runId, 'r2')
})
