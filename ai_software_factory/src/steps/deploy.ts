import type { Deployer } from '../deploy/deployer.ts'
import { countFactoryComments, withMarker } from '../github/markers.ts'
import type { Outcome, StepHandler } from './types.ts'

export const MAX_DEPLOY_FAILURES = 3

/** `productHead`: SHA von main zu Beginn des Ticks, also der gemergte Stand des Tickets */
export type DeployStepDeps = { deployer: Deployer; productHead: string }

/** Für `merged` */
export function createDeployStep(deps: DeployStepDeps): StepHandler {
  return async (ctx) => {
    const sha = deps.productHead
    const short = sha.slice(0, 7)
    const result = await deps.deployer.deploy(sha)
    if (result.ok) {
      const text = `Stand \`${short}\` läuft unter ${deps.deployer.url}. Als Nächstes die QS.`
      return {
        status: 'deployed',
        comments: [withMarker({ kind: 'deployed', role: 'fabrik', run: ctx.runId, base: sha }, text)],
        runs: [],
      }
    }

    const reason =
      `Deployment von \`${short}\` fehlgeschlagen, Schritt \`${result.step}\`. Die vorherige Version läuft weiter.` +
      `\n\n\`\`\`\n${result.output.trim()}\n\`\`\``
    const round = countFactoryComments(ctx.comments, 'deploy-failed', 'fabrik') + 1
    if (round >= MAX_DEPLOY_FAILURES) {
      const text =
        `${reason}\n\nNach ${MAX_DEPLOY_FAILURES} gescheiterten Deployments eskaliert. ` +
        'Zum Fortsetzen ein anderes Status-Label setzen.'
      return { status: 'eskaliert', comments: [withMarker({ kind: 'escalated', role: 'fabrik', run: ctx.runId }, text)], runs: [] }
    }
    const text = `${reason}\n\nZurück in die Implementierung, Versuch ${round} von ${MAX_DEPLOY_FAILURES}.`
    return {
      status: 'implementierung',
      comments: [withMarker({ kind: 'deploy-failed', role: 'fabrik', run: ctx.runId }, text)],
      runs: [],
    }
  }
}

/** Für `deployed` */
export function createDeployedStep(deployer: Deployer): StepHandler {
  return async (ctx) => {
    if (await deployer.ensureRunning()) return { status: 'qs', comments: [], runs: [] }
    return redeploy(deployer, ctx.runId)
  }
}

/** Die App läuft nicht und startet nicht neu: zurück nach `merged`, der nächste Tick deployt neu. */
export function redeploy(deployer: Deployer, runId: string): Outcome {
  const text = `Die App antwortet nicht unter ${deployer.url}. Neues Deployment im nächsten Tick.`
  return { status: 'merged', comments: [withMarker({ kind: 'redeploy', role: 'fabrik', run: runId }, text)], runs: [] }
}
