import type { DeployResult, Deployer } from '../../src/deploy/deployer.ts'

/** `results` und `running` werden der Reihe nach geliefert, danach Erfolg. */
export function fakeDeployer(options: { results?: DeployResult[]; running?: boolean[] } = {}) {
  const calls: string[] = []
  const results = [...(options.results ?? [])]
  const running = [...(options.running ?? [])]
  const deployer: Deployer = {
    url: 'http://127.0.0.1:3100',
    async deploy(sha) {
      calls.push(`deploy ${sha}`)
      return results.shift() ?? { ok: true }
    },
    async ensureRunning() {
      calls.push('ensureRunning')
      return running.shift() ?? true
    },
    async stop() {
      calls.push('stop')
    },
  }
  return { deployer, calls }
}
