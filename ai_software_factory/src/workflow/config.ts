import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { BACKENDS, DEFAULT_MODEL, isBackend, type Backend } from '../agents/backend.ts'
import type { Role, RoleSettings } from '../agents/role.ts'

type Env = Record<string, string | undefined>

export const WORKFLOW_FILE = 'workflow.yaml'

export const ROLES = [
  'refiner',
  'refinement-reviewer',
  'implementer',
  'code-reviewer',
  'qs',
] as const satisfies readonly Role[]

const ROUND_ROLES = ['refinement-reviewer', 'implementer', 'code-reviewer', 'qs'] as const

export type ModelSource = 'role' | 'env' | 'defaults' | 'backend'

export type RoleConfig = RoleSettings & {
  backend: Backend
  model: string
  modelSource: ModelSource
  /** relativ zum Repo-Root, wie in workflow.yaml */
  promptPath: string
}

export type RoundRoleConfig = RoleConfig & { maxRounds: number }

export type WorkflowConfig = {
  refiner: RoleConfig
  'refinement-reviewer': RoundRoleConfig
  implementer: RoundRoleConfig
  'code-reviewer': RoundRoleConfig
  qs: RoundRoleConfig
}

export type LoadResult = { ok: true; config: WorkflowConfig } | { ok: false; errors: string[] }

const BackendName = z.enum(BACKENDS)
const WHOLE = { message: 'muss ganze Zahl ≥ 1 sein' }
const wholeNumber = z.number(WHOLE).int(WHOLE).min(1, WHOLE)

const RoleEntry = z.strictObject({
  backend: BackendName.optional(),
  model: z.string().min(1).optional(),
  maxTurns: wholeNumber,
  maxBudgetUsd: z.number({ message: 'muss eine Zahl sein' }).positive({ message: 'muss größer als 0 sein' }),
  maxRounds: wholeNumber.optional(),
  prompt: z.string().min(1),
})
type RoleEntry = z.infer<typeof RoleEntry>

const WorkflowFile = z
  .strictObject({
    defaults: z.strictObject({ backend: BackendName.optional(), model: z.string().min(1).optional() }).optional(),
    roles: z.strictObject({
      refiner: RoleEntry,
      'refinement-reviewer': RoleEntry,
      implementer: RoleEntry,
      'code-reviewer': RoleEntry,
      qs: RoleEntry,
    }),
  })
  .superRefine((file, ctx) => {
    if (file.roles.refiner.maxRounds !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['roles', 'refiner', 'maxRounds'], message: 'nicht erlaubt, der Refiner zählt keine Runden' })
    }
    for (const role of ROUND_ROLES) {
      if (file.roles[role].maxRounds === undefined) {
        ctx.addIssue({ code: 'custom', path: ['roles', role, 'maxRounds'], message: 'fehlt' })
      }
    }
  })
type WorkflowFile = z.infer<typeof WorkflowFile>

function setting(env: Env, name: string): string | undefined {
  const value = env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

export function loadWorkflowConfig(root: string, env: Env): LoadResult {
  const path = join(root, WORKFLOW_FILE)
  if (!existsSync(path)) return { ok: false, errors: [`${WORKFLOW_FILE} fehlt: ${path}`] }
  return parseWorkflowConfig(readFileSync(path, 'utf8'), root, env)
}

export function parseWorkflowConfig(text: string, root: string, env: Env): LoadResult {
  let raw: unknown
  try {
    raw = parse(text)
  } catch (error) {
    return { ok: false, errors: [`${WORKFLOW_FILE}: ${(error as Error).message}`] }
  }
  const envName = setting(env, 'FACTORY_BACKEND')
  const errors: string[] = []
  let envBackend: Backend | undefined
  if (envName !== undefined) {
    if (isBackend(envName)) envBackend = envName
    else errors.push(`FACTORY_BACKEND=${envName} ist unbekannt. Erlaubt: ${BACKENDS.join(', ')}.`)
  }
  const parsed = WorkflowFile.safeParse(raw)
  if (!parsed.success) {
    errors.push(...parsed.error.issues.map((i) => `${i.path.map(String).join('.') || WORKFLOW_FILE}: ${i.message}`))
  }
  if (!parsed.success || errors.length > 0) return { ok: false, errors }

  const file = parsed.data
  const resolved = {} as Record<Role, RoleConfig>
  for (const role of ROLES) {
    const config = resolveRole(role, file.roles[role], file, envBackend, setting(env, 'FACTORY_MODEL'), root, errors)
    if (config !== undefined) resolved[role] = config
  }
  if (errors.length > 0) return { ok: false, errors }

  // superRefine garantiert maxRounds für diese Rollen.
  const rounds = (role: (typeof ROUND_ROLES)[number]): RoundRoleConfig => ({
    ...resolved[role],
    maxRounds: file.roles[role].maxRounds ?? 0,
  })
  return {
    ok: true,
    config: {
      refiner: resolved.refiner,
      'refinement-reviewer': rounds('refinement-reviewer'),
      implementer: rounds('implementer'),
      'code-reviewer': rounds('code-reviewer'),
      qs: rounds('qs'),
    },
  }
}

function isOutside(root: string, absolute: string): boolean {
  const fromRoot = relative(root, absolute)
  return fromRoot === '..' || fromRoot.startsWith('..' + sep) || isAbsolute(fromRoot)
}

function resolveRole(
  role: Role,
  entry: RoleEntry,
  file: WorkflowFile,
  envBackend: Backend | undefined,
  envModel: string | undefined,
  root: string,
  errors: string[],
): RoleConfig | undefined {
  const fileBackend = file.defaults?.backend ?? 'openrouter'
  const baseBackend = envBackend ?? fileBackend
  const backend = entry.backend ?? baseBackend

  // Modellnamen hängen am Backend: ein Modell aus einer tieferen Ebene gilt nur für dessen Backend.
  let model: string
  let modelSource: ModelSource
  if (entry.model !== undefined) {
    model = entry.model
    modelSource = 'role'
  } else if (envModel !== undefined && backend === baseBackend) {
    model = envModel
    modelSource = 'env'
  } else if (file.defaults?.model !== undefined && backend === fileBackend) {
    model = file.defaults.model
    modelSource = 'defaults'
  } else {
    model = DEFAULT_MODEL[backend]
    modelSource = 'backend'
  }

  const outside = `roles.${role}.prompt: muss relativ zum Repo-Root sein und darin liegen: ${entry.prompt}`
  const absolute = resolve(root, entry.prompt)
  if (isAbsolute(entry.prompt) || isOutside(root, absolute)) {
    errors.push(outside)
    return undefined
  }
  if (!entry.prompt.toLowerCase().endsWith('.md')) {
    errors.push(`roles.${role}.prompt: muss eine Markdown-Datei (.md) sein: ${entry.prompt}`)
    return undefined
  }
  if (!existsSync(absolute)) {
    errors.push(`roles.${role}.prompt: Datei fehlt: ${entry.prompt}`)
    return undefined
  }
  let instructions: string
  try {
    // Symlinks im Repo dürfen nicht aus dem Repo hinausführen.
    if (isOutside(realpathSync(root), realpathSync(absolute))) {
      errors.push(outside)
      return undefined
    }
    if (!statSync(absolute).isFile()) throw new Error('keine Datei')
    instructions = readFileSync(absolute, 'utf8')
  } catch {
    errors.push(`roles.${role}.prompt: keine lesbare Datei: ${entry.prompt}`)
    return undefined
  }
  return {
    backend,
    model,
    modelSource,
    maxTurns: entry.maxTurns,
    maxBudgetUsd: entry.maxBudgetUsd,
    promptPath: entry.prompt,
    instructions,
  }
}
