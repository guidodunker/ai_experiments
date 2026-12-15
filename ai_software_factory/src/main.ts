import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prepareBackend, type Backend, type BackendEnvironment } from './agents/backend.ts'
import type { Role } from './agents/role.ts'
import type { RunSession } from './agents/types.ts'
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
import { ROLES, loadWorkflowConfig } from './workflow/config.ts'
import { agentHandlers } from './workflow/status-role.ts'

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
  // Vor Lock und Sitzungen: Eine ungültige Konfiguration kostet nichts und ändert kein Issue.
  const workflow = loadWorkflowConfig(ROOT, process.env)
  if (!workflow.ok) {
    log(`workflow.yaml ist ungültig:\n${workflow.errors.map((e) => `  ${e}`).join('\n')}`)
    return 2
  }
  const config = workflow.config
  const backends = new Map<Backend, BackendEnvironment>()
  for (const role of ROLES) {
    const { backend } = config[role]
    if (backends.has(backend)) continue
    const prepared = prepareBackend(backend, process.env, ROOT)
    if ('error' in prepared) {
      log(prepared.error)
      return 2
    }
    if (prepared.configDir !== undefined) await mkdir(prepared.configDir, { recursive: true })
    backends.set(backend, prepared)
  }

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

    // Eine Session je Paar aus Backend und Modell, Rollen mit gleichem Paar teilen sie.
    const sessions = new Map<string, RunSession>()
    const sessionFor = (role: Role): RunSession => {
      const { backend, model } = config[role]
      const key = `${backend}|${model}`
      let session = sessions.get(key)
      if (session === undefined) {
        const prepared = backends.get(backend)
        if (prepared === undefined) throw new Error(`Backend ${backend} nicht vorbereitet`)
        session = agentSdkSession({ model, log, env: prepared.sessionEnv })
        sessions.set(key, session)
      }
      return session
    }
    const worktrees = gitWorktrees({
      productDir,
      root: join(ROOT, 'work', 'worktrees'),
      base,
      env: gitAuthEnv(token),
    })
    const deployer = localDeployer({ productDir, root: join(ROOT, 'work', 'deploy'), port: appPort })
    const definitionOfReady = readFileSync(join(ROOT, 'definition-of-ready.md'), 'utf8')
    const steps = {
      refiner: createRefinementStep({ session: sessionFor('refiner'), cwd: productDir, role: config.refiner }),
      'refinement-reviewer': createRefinementReviewStep({
        session: sessionFor('refinement-reviewer'),
        cwd: productDir,
        definitionOfReady,
        productHead,
        role: config['refinement-reviewer'],
      }),
      implementer: createImplementationStep({
        session: sessionFor('implementer'),
        worktrees,
        base,
        productHead,
        role: config.implementer,
      }),
      'code-reviewer': createCodeReviewStep({
        session: sessionFor('code-reviewer'),
        worktrees,
        base,
        merge: (head, title) => mergeByHead(api, head, title),
        role: config['code-reviewer'],
      }),
      qs: createQsStep({
        session: sessionFor('qs'),
        worktrees,
        e2e: e2eTools(join(ROOT, 'product-template')),
        deployer,
        base,
        productHead,
        publish: (pr) => publishAndMerge(api, pr),
        openIssues: () => api.listOpenIssues(),
        role: config.qs,
      }),
    }

    const models = [...new Set(ROLES.map((r) => `${config[r].model} über ${config[r].backend}`))].join(', ')
    log(`Tick für ${repo} mit ${models}, Budget ${budget} $, App unter ${deployer.url}.`)
    const summary = await runTick({
      api,
      handlers: {
        ...agentHandlers(steps),
        'wartet-auf-antwort': waitingStep,
        merged: createDeployStep({ deployer, productHead }),
        deployed: createDeployedStep(deployer),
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
