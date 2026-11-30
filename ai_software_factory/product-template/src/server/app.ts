import { existsSync } from 'node:fs'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance } from 'fastify'
import { openDb } from './db.ts'
import { registerRoutes } from './routes.ts'

export type AppOptions = { dbPath: string; staticDir?: string }

export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify()
  const db = openDb(options.dbPath)
  app.addHook('onClose', async () => {
    db.close()
  })
  registerRoutes(app, db)
  if (options.staticDir !== undefined && existsSync(options.staticDir)) {
    void app.register(fastifyStatic, { root: options.staticDir })
  }
  return app
}
