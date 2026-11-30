import { join } from 'node:path'
import { buildApp } from './app.ts'

const port = Number(process.env.PORT ?? '3000')
const app = buildApp({
  dbPath: process.env.DB_PATH ?? join(process.cwd(), 'data', 'app.db'),
  staticDir: join(process.cwd(), 'dist'),
})
await app.listen({ port, host: '127.0.0.1' })
console.log(`läuft auf http://127.0.0.1:${port}`)
