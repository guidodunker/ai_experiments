import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chooseBackend } from './agents/backend.ts'
import { agentSdkSession } from './agents/session.ts'
import { githubClient } from './github/client.ts'
import { localDeployer } from './deploy/deployer.ts'
import { mergeByHead, publishAndMerge } from './github/pulls.ts'
import { createLog } from './log.ts'
import { createCodeReviewStep } from './steps/code-review.ts'
import { createDeployStep, createDeployedStep } from './steps/deploy.ts'
import { createImplementationStep } from './steps/implementation.ts'
import { closeDoneStep, createQsStep } from './steps/qs.ts'
import { createQsBlockedStep } from './steps/qs-blocked.ts'
import { createRefinementReviewStep } from './steps/refinement-review.ts'
import { createRefinementStep } from './steps/refinement.ts'
import { waitingStep } from './steps/waiting.ts'
import { runTick } from './tick.ts'
import { gitAuthEnv, headOf, seedProduct, syncProduct } from './workspace/product.ts'
import { e2eTools } from './workspace/e2e.ts'
import { gitWorktrees } from './workspace/worktree.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const log = createLog(join(ROOT, 'factory.log'))

function setting(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/** Exit-Codes: 2 = falsch konfiguriert, 1 = Tick oder mindestens ein Issue gescheitert. */
async function main(): Promise<number> {
  const repo = setting('FACTORY_REPO')
  const token = setting('GITHUB_TOKEN')
  if (repo === undefined || token === undefined) {
    log('FACTORY_REPO oder GITHUB_TOKEN fehlt. Trage beides in .env ein (siehe .env.example).')
    return 2
  }
  const base = setting('FACTORY_BASE') ?? 'main'
  const budget = Number(setting('FACTORY_TICK_BUDGET_USD') ?? '5')
  if (!(budget > 0)) {
    log('FACTORY_TICK_BUDGET_USD muss eine positive Zahl sein.')
    return 2
  }
  const appPort = Number(setting('FACTORY_APP_PORT') ?? '3100')
  if (!Number.isInteger(appPort) || appPort < 1024 || appPort > 65534) {
    log('FACTORY_APP_PORT muss eine ganze Zahl zwischen 1024 und 65534 sein.')
    return 2
  }
  const choice = chooseBackend(process.env, ROOT)
  if ('error' in choice) {
    log(choice.error)
    return 2
  }
  if (choice.configDir !== undefined) await mkdir(choice.configDir, { recursive: true })

  try {
    const api = githubClient(token, repo)
    await api.getRepo()
    const productDir = join(ROOT, 'work', 'product')
    const sync = { url: `https://github.com/${repo}.git`, dir: productDir, base, env: gitAuthEnv(token) }
    await syncProduct(sync)
    if ((await headOf(productDir, base)) === 'none') {
      log(`${repo} ist leer: lege ${base} aus product-template/ an.`)
      await seedProduct(sync, join(ROOT, 'product-template'))
    }
    const productHead = await headOf(productDir, base)

    const session = agentSdkSession({ model: choice.model, log, env: choice.sessionEnv })
    const worktrees = gitWorktrees({
      productDir,
      root: join(ROOT, 'work', 'worktrees'),
      base,
      env: gitAuthEnv(token),
    })
    const deployer = localDeployer({ productDir, root: join(ROOT, 'work', 'deploy'), port: appPort })
    const refinement = createRefinementStep({ session, cwd: productDir })
    const implementation = createImplementationStep({ session, worktrees, base, productHead })
    const definitionOfReady = readFileSync(join(ROOT, 'definition-of-ready.md'), 'utf8')

    log(`Tick für ${repo} mit ${choice.model} über ${choice.backend}, Budget ${budget} $, App unter ${deployer.url}.`)
    const summary = await runTick({
      api,
      handlers: {
        neu: refinement,
        refinement,
        'refinement-review': createRefinementReviewStep({ session, cwd: productDir, definitionOfReady, productHead }),
        'wartet-auf-antwort': waitingStep,
        'ready-for-dev': implementation,
        implementierung: implementation,
        'code-review': createCodeReviewStep({
          session,
          worktrees,
          base,
          merge: (head, title) => mergeByHead(api, head, title),
        }),
        merged: createDeployStep({ deployer, productHead }),
        deployed: createDeployedStep(deployer),
        qs: createQsStep({
          session,
          worktrees,
          e2e: e2eTools(join(ROOT, 'product-template')),
          deployer,
          base,
          productHead,
          publish: (pr) => publishAndMerge(api, pr),
          openIssues: () => api.listOpenIssues(),
        }),
        'qs-blockiert': createQsBlockedStep({ openIssues: () => api.listOpenIssues() }),
        erledigt: closeDoneStep,
      },
      lockPath: join(ROOT, 'tick.lock'),
      runLogPath: join(ROOT, 'runs.jsonl'),
      tickBudgetUsd: budget,
      log,
    })
    log(
      `Tick fertig: ${summary.advanced} weitergeschaltet, ${summary.failed} gescheitert, ` +
        `${summary.spentUsd.toFixed(2)} $.`,
    )
    return summary.failed === 0 ? 0 : 1
  } catch (error) {
    log(`Fehler: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

process.exitCode = await main()
