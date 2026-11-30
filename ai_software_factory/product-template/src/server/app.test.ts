import { describe, expect, it } from 'vitest'
import { buildApp } from './app.ts'

describe('app', () => {
  it('meldet sich gesund', async () => {
    const app = buildApp({ dbPath: ':memory:' })
    const response = await app.inject({ method: 'GET', url: '/api/health' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ status: 'ok' })
    await app.close()
  })
})
