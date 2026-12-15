import { fileURLToPath } from 'node:url'
import { createUiServer } from './server.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const port = Number(process.env.FACTORY_UI_PORT?.trim() || '4310')
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('FACTORY_UI_PORT muss eine ganze Zahl zwischen 1024 und 65535 sein.')
  process.exit(2)
}
createUiServer({ root: ROOT, env: process.env }).listen(port, '127.0.0.1', () => {
  console.log(`Workflow-Ansicht: http://127.0.0.1:${port}/`)
})
