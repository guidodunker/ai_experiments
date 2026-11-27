import { appendFileSync } from 'node:fs'

export function createLog(file: string): (message: string) => void {
  return (message) => {
    process.stderr.write(`${message}\n`)
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`)
  }
}
