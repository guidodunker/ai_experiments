import { isAbsolute, relative, resolve, sep } from 'node:path'

/** `read`: Refiner, Reviewer. `write`: Implementierer im Worktree. */
export type Mode = 'read' | 'write'
export type PolicyContext = { mode: Mode; cwd: string }
export type Decision = { allow: true } | { allow: false; reason: string }

const ALLOW: Decision = { allow: true }

function forbidden(tool: string): Decision {
  return { allow: false, reason: `Das Tool ${tool} ist für diese Rolle nicht erlaubt.` }
}

/**
 * `path.relative` vergleicht unter Windows ohne Groß- und Kleinschreibung
 * und liefert für ein anderes Laufwerk einen absoluten Pfad.
 */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, resolve(root, path))
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

function checkPath(root: string, value: unknown, optional: boolean): Decision {
  if (value === undefined && optional) return ALLOW
  if (typeof value !== 'string') return { allow: false, reason: 'Pfad fehlt oder ist kein Text.' }
  return isInside(root, value) ? ALLOW : { allow: false, reason: `${value} liegt außerhalb des Arbeitsverzeichnisses.` }
}

function checkWrite(root: string, value: unknown): Decision {
  const inside = checkPath(root, value, false)
  if (!inside.allow) return inside
  const first = relative(root, resolve(root, value as string)).split(/[\\/]/)[0]
  return first === '.git' ? { allow: false, reason: 'Im .git-Verzeichnis wird nichts geschrieben.' } : ALLOW
}

/**
 * Wörtlich zu vergleichende Kommandos. Die Muster lassen keine Shell-Zeichen zu, also keine
 * Verkettung; git bleibt dem Handler vorbehalten.
 */
const COMMANDS = [
  /^npm (test|ci|install|run build|run typecheck)$/,
  /^npm test -- [\w./-]+$/,
  /^npm install( (-D|--save-dev))?( (@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~-]+)?)+$/,
]

function checkCommand(value: unknown): Decision {
  const command = typeof value === 'string' ? value.trim() : ''
  if (COMMANDS.some((pattern) => pattern.test(command))) return ALLOW
  return {
    allow: false,
    reason: 'Erlaubt sind nur: npm test [-- <pfad>], npm run typecheck, npm run build, npm ci, npm install [-D] <paket>…',
  }
}

/** Was hier nicht erlaubt wird, ist verboten. */
export function decide(tool: string, input: Record<string, unknown>, ctx: PolicyContext): Decision {
  switch (tool) {
    case 'Read':
      return checkPath(ctx.cwd, input.file_path, false)
    case 'Grep':
      return checkPath(ctx.cwd, input.path, true)
    case 'Glob': {
      const pattern = input.pattern
      if (typeof pattern !== 'string' || isAbsolute(pattern) || pattern.split(/[\\/]/).includes('..')) {
        return { allow: false, reason: 'Das Glob-Muster muss relativ sein und darf kein .. enthalten.' }
      }
      return checkPath(ctx.cwd, input.path, true)
    }
    case 'Write':
    case 'Edit':
      return ctx.mode === 'write' ? checkWrite(ctx.cwd, input.file_path) : forbidden(tool)
    case 'Bash':
      return ctx.mode === 'write' ? checkCommand(input.command) : forbidden(tool)
    case 'StructuredOutput':
      // Über dieses Tool liefert die Sitzung ihr Ergebnis nach `outputFormat`.
      return ALLOW
    default:
      return forbidden(tool)
  }
}

export function describeCall(tool: string, input: Record<string, unknown>): string {
  const detail = [input.command, input.file_path, input.path, input.pattern].find((v) => typeof v === 'string')
  return detail === undefined ? tool : `${tool} (${String(detail)})`
}
