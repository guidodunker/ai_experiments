import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'

export function registerRoutes(app: FastifyInstance, _db: DatabaseSync): void {
  app.get('/api/health', async () => ({ status: 'ok' }))
}
