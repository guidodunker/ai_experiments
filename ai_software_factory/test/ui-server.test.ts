import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createUiServer } from '../src/ui/server.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

async function serve(root: string) {
  const server = createUiServer({ root, env: {} })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
  const { port } = server.address() as AddressInfo
  return {
    url: (path: string) => `http://127.0.0.1:${port}${path}`,
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
}

test('GET /api/workflow mit gültiger Datei: Graph und Parameter, kein voller Prompt', async () => {
  const ui = await serve(ROOT)
  try {
    const response = await fetch(ui.url('/api/workflow'))
    assert.equal(response.status, 200)
    const body = (await response.json()) as any
    assert.deepEqual(body.errors, [])
    assert.equal(body.graph.nodes.length, 13)
    assert.equal(body.config.qs.maxRounds, 3)
    assert.equal('instructions' in body.config.qs, false)
  } finally {
    await ui.close()
  }
})

test('GET /api/workflow mit ungültiger Datei: Graph ohne Parameter und Fehler', async () => {
  const root = mkdtempSync(join(tmpdir(), 'workflow-ui-'))
  writeFileSync(join(root, 'workflow.yaml'), 'roles: {}\n')
  const ui = await serve(root)
  try {
    const body = (await (await fetch(ui.url('/api/workflow'))).json()) as any
    assert.equal(body.config, null)
    assert.ok(body.errors.length > 0)
    assert.equal(body.graph.nodes.length, 13)
    assert.equal(body.graph.nodes.some((n: any) => n.params !== undefined), false)
  } finally {
    await ui.close()
  }
})

test('fremder Host-Header wird abgewiesen (DNS-Rebinding)', async () => {
  const ui = await serve(ROOT)
  try {
    const status = await new Promise<number>((done, fail) => {
      const req = httpRequest(ui.url('/api/workflow'), { headers: { host: 'evil.example' } }, (res) => {
        res.resume()
        done(res.statusCode ?? 0)
      })
      req.on('error', fail)
      req.end()
    })
    assert.equal(status, 403)
  } finally {
    await ui.close()
  }
})

test('Seite, Mermaid, 404 und 405', async () => {
  const ui = await serve(ROOT)
  try {
    const page = await fetch(ui.url('/'))
    assert.equal(page.status, 200)
    assert.match(await page.text(), /Workflow der Fabrik/)
    const mermaid = await fetch(ui.url('/vendor/mermaid.js'))
    assert.equal(mermaid.status, 200)
    assert.match(mermaid.headers.get('content-type') ?? '', /javascript/)
    await mermaid.arrayBuffer()
    assert.equal((await fetch(ui.url('/gibtsnicht'))).status, 404)
    assert.equal((await fetch(ui.url('/api/workflow'), { method: 'POST' })).status, 405)
  } finally {
    await ui.close()
  }
})
